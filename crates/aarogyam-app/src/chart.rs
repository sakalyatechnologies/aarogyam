//! The dental chart: the current state of each tooth, its history, and recording findings.

use aarogyam_dal::chart::{self, ChartRow, NewChartRow};
use aarogyam_dal::dental_terms::{self as terms, TermRow};
use aarogyam_dal::visits::lock_client_id;
use aarogyam_domain::access::ClinicActor;
use aarogyam_domain::clinical::{EncounterStatus, NoteRefusal, RecordSource};
pub use aarogyam_domain::dental::Canal;
use aarogyam_domain::dental::{
    CariesDepth, ChartData, ChartEntry, ChartError, Detail, Finding, KIND, MODULE, SCHEMA_VERSION,
    STATUS_KIND, STATUS_SCHEMA_VERSION, Surface, Tooth, ToothHealth, ToothStatus, ToothStatusData,
};
use aarogyam_domain::dental_terms::{TermKind, TermRef, seeded, seeded_match, term_label};
use aarogyam_domain::ids::{DentalTermId, EncounterId, MembershipId, PatientId, SpecialtyRecordId};
use aarogyam_domain::permission::Permission;
use sakalya_db::{Db, DbErrorKind, ScopedTx};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::error::AppError;
use crate::idempotency::{replayed, request_hash};
use crate::scope::staff_scope as scope;
use crate::tooth_details::{self, ToothConditionView, ToothEruptionView};
use crate::visits::require_patient;

/// Most entries recorded at once: every surface of a full mouth would be more than a visit
/// records.
pub const MAX_ENTRIES: usize = 64;

/// A chart entry.
#[derive(Debug, Clone)]
pub struct ChartEntryView {
    /// Identifier.
    pub id: SpecialtyRecordId,
    /// The visit that recorded it.
    pub visit_id: Option<EncounterId>,
    /// The tooth.
    pub tooth: Tooth,
    /// The surface, or none for the whole tooth.
    pub surface: Option<Surface>,
    /// The finding.
    pub finding: Finding,
    /// What was done.
    pub procedure: Option<TermView>,
    /// What it was done with.
    pub material: Option<TermView>,
    /// The clinician's remark.
    pub note: Option<String>,
    /// `current`, `superseded` or `entered_in_error`.
    pub status: String,
    /// The entry it replaced.
    pub supersedes_id: Option<SpecialtyRecordId>,
    /// When the finding was made.
    pub effective_at: OffsetDateTime,
    /// The member who recorded it.
    pub recorded_by: Option<MembershipId>,
    /// A root canal's canals, with working lengths when measured.
    pub canals: Vec<Canal>,
    /// A root canal's sitting: which visit of the treatment this entry belongs to.
    pub sitting: Option<u8>,
    /// The treatment is started but not finished.
    pub in_progress: bool,
    /// The work was done by another dentist.
    pub elsewhere: bool,
    /// How deep the decay reaches (caries only), when recorded.
    pub caries_depth: Option<CariesDepth>,
    /// Where the entry came from: `clinician`, `import`...
    pub source: String,
}

/// A doctor's judgement of a tooth: it overrides the health the chart's findings suggest.
#[derive(Debug, Clone)]
pub struct ToothStatusView {
    /// Identifier.
    pub id: SpecialtyRecordId,
    /// The tooth.
    pub tooth: Tooth,
    /// Healthy, watch or needs treatment.
    pub health: ToothHealth,
    /// The doctor's note.
    pub note: Option<String>,
    /// Advice: treat within this many months.
    pub treat_within_months: Option<u8>,
    /// The visit it was set in, if one was open.
    pub visit_id: Option<EncounterId>,
    /// The member who set it.
    pub recorded_by: Option<MembershipId>,
    /// When it was set.
    pub recorded_at: OffsetDateTime,
}

fn status_view(row: ChartRow) -> Result<ToothStatusView, AppError> {
    let stored = || AppError::Internal("a stored tooth status is malformed");
    let data: ToothStatusData = serde_json::from_value(row.data).map_err(|_| stored())?;
    Ok(ToothStatusView {
        id: SpecialtyRecordId::from_uuid(row.id),
        tooth: Tooth::new(i64::from(data.tooth)).map_err(|_| stored())?,
        health: ToothHealth::parse(&data.health).map_err(|_| stored())?,
        note: data.note,
        treat_within_months: data.treat_within_months,
        visit_id: row.encounter_id.map(EncounterId::from_uuid),
        recorded_by: row.verified_by.map(MembershipId::from_uuid),
        recorded_at: row.effective_at,
    })
}

/// A procedure or material: seeded, or one the clinic added.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TermView {
    /// The seeded id (`zirconia`) or the clinic term's UUID.
    pub id: String,
    /// Which list.
    pub kind: TermKind,
    /// What the clinician reads.
    pub label: String,
    /// Added by the clinic rather than seeded.
    pub own: bool,
    /// Retired: shown on old entries, not offered for new ones.
    pub retired: bool,
}

impl TermView {
    fn seeded(term: &aarogyam_domain::dental_terms::SeedTerm) -> Self {
        Self {
            id: term.id.clone(),
            kind: term.kind,
            label: term.label.clone(),
            own: false,
            retired: term.retired,
        }
    }

    fn own(row: TermRow) -> Result<Self, AppError> {
        Ok(Self {
            id: row.id.to_string(),
            kind: TermKind::parse(&row.kind)
                .map_err(|_| AppError::Internal("a stored dental term is malformed"))?,
            label: row.label,
            own: true,
            retired: row.retired,
        })
    }
}

/// The ids of the clinic terms a stored entry names.
fn clinic_ids(data: &ChartData) -> impl Iterator<Item = Uuid> + '_ {
    [data.procedure.as_deref(), data.material.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(|id| Uuid::try_parse(id).ok())
}

fn resolve(
    kind: TermKind,
    id: Option<&str>,
    own: &[TermView],
) -> Result<Option<TermView>, AppError> {
    let stored = || AppError::Internal("a stored chart entry names an unknown term");
    match id.map(|id| TermRef::stored(kind, id)) {
        None => Ok(None),
        Some(None) => Err(stored()),
        Some(Some(TermRef::Seeded(term))) => Ok(Some(TermView::seeded(term))),
        Some(Some(TermRef::Clinic(id))) => own
            .iter()
            .find(|t| t.kind == kind && t.id == id.uuid().to_string())
            .cloned()
            .map(Some)
            .ok_or_else(stored),
    }
}

fn view(row: ChartRow, own: &[TermView]) -> Result<ChartEntryView, AppError> {
    let stored = || AppError::Internal("a stored chart entry is malformed");
    let data: ChartData = serde_json::from_value(row.data).map_err(|_| stored())?;
    Ok(ChartEntryView {
        id: SpecialtyRecordId::from_uuid(row.id),
        visit_id: row.encounter_id.map(EncounterId::from_uuid),
        tooth: Tooth::new(i64::from(data.tooth)).map_err(|_| stored())?,
        surface: data
            .surface
            .as_deref()
            .map(Surface::parse)
            .transpose()
            .map_err(|_| stored())?,
        finding: Finding::parse(&data.finding).map_err(|_| stored())?,
        procedure: resolve(TermKind::Procedure, data.procedure.as_deref(), own)?,
        material: resolve(TermKind::Material, data.material.as_deref(), own)?,
        note: data.note,
        status: row.status,
        supersedes_id: row.supersedes_id.map(SpecialtyRecordId::from_uuid),
        effective_at: row.effective_at,
        recorded_by: row.verified_by.map(MembershipId::from_uuid),
        canals: data.canals,
        sitting: data.sitting,
        in_progress: data.in_progress,
        elsewhere: data.elsewhere,
        caries_depth: data
            .caries_depth
            .as_deref()
            .map(CariesDepth::parse)
            .transpose()
            .map_err(|_| stored())?,
        source: row.source,
    })
}

/// Rows as views, reading the clinic terms they name in one query (none when they name only
/// seeded terms).
async fn views(tx: &mut ScopedTx, rows: Vec<ChartRow>) -> Result<Vec<ChartEntryView>, AppError> {
    let mut ids: Vec<Uuid> = Vec::new();
    for row in &rows {
        if let Ok(data) = serde_json::from_value::<ChartData>(row.data.clone()) {
            ids.extend(clinic_ids(&data));
        }
    }
    let own = if ids.is_empty() {
        Vec::new()
    } else {
        ids.sort_unstable();
        ids.dedup();
        terms::some(tx.conn(), &ids)
            .await?
            .into_iter()
            .map(TermView::own)
            .collect::<Result<Vec<_>, _>>()?
    };
    rows.into_iter().map(|row| view(row, &own)).collect()
}

/// The chart entries recorded in a visit.
pub(crate) async fn of_visit(
    tx: &mut ScopedTx,
    encounter_id: Uuid,
) -> Result<Vec<ChartEntryView>, AppError> {
    let rows = chart::of_encounter(tx.conn(), encounter_id).await?;
    views(tx, rows).await
}

/// The chart entries recorded in any of the visits, in one statement.
pub(crate) async fn of_visits(
    tx: &mut ScopedTx,
    encounter_ids: &[Uuid],
    member: Option<Uuid>,
) -> Result<Vec<ChartEntryView>, AppError> {
    let rows = chart::of_encounters(tx.conn(), encounter_ids, member).await?;
    views(tx, rows).await
}

/// A patient's chart: the current entries of every tooth that has any, by tooth and surface,
/// and the full history of one tooth when asked.
#[derive(Debug, Clone)]
pub struct DentalChart {
    /// Current entries, by tooth (whole-tooth entry first, then surfaces).
    pub current: Vec<ChartEntryView>,
    /// Every entry of the requested tooth, newest first; empty when no tooth was asked for.
    pub history: Vec<ChartEntryView>,
    /// The procedures and materials to offer: the seeded vocabulary, then the clinic's own.
    /// Clients filter it as the clinician types; nothing is asked per keystroke.
    pub terms: Vec<TermView>,
    /// Procedure id to its ordered stage procedure ids (root canal, crown).
    pub stages: std::collections::BTreeMap<String, Vec<String>>,
    /// The current health status of each tooth that has one, by tooth.
    pub statuses: Vec<ToothStatusView>,
    /// The current condition (infection, gums, mobility) of each tooth that has one, by tooth.
    pub conditions: Vec<ToothConditionView>,
    /// The current eruption of each permanent tooth that has one, by tooth.
    pub eruptions: Vec<ToothEruptionView>,
    /// The newest note of each tooth that has notes, by tooth.
    pub tooth_notes: Vec<crate::tooth_notes::LatestNoteView>,
}

async fn load(
    tx: &mut ScopedTx,
    patient_id: Uuid,
    tooth: Option<Tooth>,
) -> Result<DentalChart, AppError> {
    let own = terms::list(tx.conn())
        .await?
        .into_iter()
        .map(TermView::own)
        .collect::<Result<Vec<_>, _>>()?;
    let current = chart::current(tx.conn(), patient_id)
        .await?
        .into_iter()
        .map(|row| view(row, &own))
        .collect::<Result<_, _>>()?;
    let history = match tooth {
        Some(tooth) => chart::history(tx.conn(), patient_id, i16::from(tooth.number()))
            .await?
            .into_iter()
            .map(|row| view(row, &own))
            .collect::<Result<_, _>>()?,
        None => Vec::new(),
    };
    let statuses = chart::current_statuses(tx.conn(), patient_id)
        .await?
        .into_iter()
        .map(status_view)
        .collect::<Result<_, _>>()?;
    let terms = seeded()
        .iter()
        .filter(|t| !t.retired)
        .map(TermView::seeded)
        .chain(own.into_iter().filter(|t| !t.retired))
        .collect();
    let (conditions, eruptions) = tooth_details::current(tx, patient_id).await?;
    let tooth_notes = crate::tooth_notes::latest(tx, patient_id).await?;
    Ok(DentalChart {
        current,
        history,
        terms,
        stages: aarogyam_domain::dental_terms::stages().clone(),
        statuses,
        conditions,
        eruptions,
        tooth_notes,
    })
}

/// A patient's dental chart, with one tooth's history when `tooth` is given.
///
/// # Errors
/// [`AppError::NotFound`] when the patient isn't in this clinic; [`AppError::Invalid`] for a
/// tooth that isn't an FDI number.
pub async fn get(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    patient_id: PatientId,
    tooth: Option<i64>,
) -> Result<DentalChart, AppError> {
    actor.require(Permission::ClinicalRead)?;
    let tooth = tooth
        .map(Tooth::new)
        .transpose()
        .map_err(|error| AppError::invalid("tooth", error))?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let patient =
            require_patient(tx, patient_id, actor.reach(Permission::ClinicalRead)).await?;
        load(tx, patient.id, tooth).await
    })
    .await
}

/// One entry as received.
#[derive(Debug, Clone, serde::Serialize)]
pub struct EntryInput {
    /// FDI tooth number.
    pub tooth: i64,
    /// `M`, `O`, `D`, `B` or `L`; none for the whole tooth.
    pub surface: Option<String>,
    /// The finding, such as `caries`.
    pub finding: String,
    /// A procedure id: seeded (`crown`) or a clinic term's UUID.
    pub procedure: Option<String>,
    /// A material id: seeded (`zirconia`) or a clinic term's UUID.
    pub material: Option<String>,
    /// A remark.
    pub note: Option<String>,
    /// A current entry of this patient that this one corrects, on any tooth or surface. It is
    /// superseded alongside the current entry for this entry's own tooth and surface.
    pub supersedes_id: Option<Uuid>,
    /// A root canal's canals (only with the `root_canal` finding).
    pub canals: Vec<Canal>,
    /// A root canal's sitting, 1 to 20 (only with the `root_canal` finding).
    pub sitting: Option<i64>,
    /// Treatment started, not finished. Left out when false so older retries keep their hash.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub in_progress: bool,
    /// Work done by another dentist (only on work findings, never in progress). Left out when
    /// false so older retries keep their hash.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub elsewhere: bool,
    /// How deep the decay reaches (only with `caries`): absent keeps the depth of the caries
    /// entry it replaces on the same tooth and surface (DT1), `null` clears it. Left out when
    /// absent so older retries keep their hash.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caries_depth: Option<Option<String>>,
}

/// Entries recorded together, as received.
#[derive(Debug, Clone, Default)]
pub struct RecordChart {
    /// The client's id for this batch. A retry with the same id and the same entries returns the
    /// chart without recording them again; the same id for other entries is `id_conflict`.
    pub client_id: Option<Uuid>,
    /// The visit they were found in, if any; it must be open.
    pub visit_id: Option<Uuid>,
    /// The entries, applied in order.
    pub entries: Vec<EntryInput>,
}

/// The surface of a stored entry.
fn stored_surface(row: &ChartRow) -> Result<Option<Surface>, AppError> {
    let stored = || AppError::Internal("a stored chart entry is malformed");
    row.data
        .get("surface")
        .and_then(serde_json::Value::as_str)
        .map(Surface::parse)
        .transpose()
        .map_err(|_| stored())
}

/// Refuses entries naming a clinic term this clinic doesn't have, or one of the wrong list.
async fn check_own_terms(tx: &mut ScopedTx, entries: &[ChartEntry]) -> Result<(), AppError> {
    let wanted: Vec<(TermKind, DentalTermId)> = entries
        .iter()
        .flat_map(|e| {
            [
                (TermKind::Procedure, e.procedure()),
                (TermKind::Material, e.material()),
            ]
        })
        .filter_map(|(kind, term)| term.and_then(TermRef::clinic).map(|id| (kind, id)))
        .collect();
    if wanted.is_empty() {
        return Ok(());
    }
    let mut ids: Vec<Uuid> = wanted.iter().map(|(_, id)| id.uuid()).collect();
    ids.sort_unstable();
    ids.dedup();
    let found = terms::some(tx.conn(), &ids).await?;
    for (kind, id) in wanted {
        if !found
            .iter()
            .any(|row| row.id == id.uuid() && row.kind == kind.as_str() && !row.retired)
        {
            return Err(AppError::invalid(
                "entries",
                format!("unknown {}", kind.as_str()),
            ));
        }
    }
    Ok(())
}

/// Supersedes the entry a correction names: it must be one of this patient's current dental
/// entries. The audit trigger records the change of status. Returns the corrected entry.
async fn correct(tx: &mut ScopedTx, patient_id: Uuid, id: Uuid) -> Result<ChartRow, AppError> {
    let row = chart::entry_for_update(tx.conn(), patient_id, id)
        .await?
        .ok_or_else(|| AppError::invalid("supersedes_id", "not a chart entry of this patient"))?;
    if row.status != "current" {
        return Err(AppError::Conflict(
            "the entry being corrected is no longer current; reload the chart",
        ));
    }
    chart::supersede(tx.conn(), row.id).await?;
    Ok(row)
}

/// The depth a new caries entry carries forward when the request leaves `caries_depth` out
/// (DT1): the replaced entry's, when it was caries on the same tooth and surface.
fn carried_depth(
    entry: &ChartEntry,
    given: &EntryInput,
    replaced: Option<&ChartRow>,
) -> Option<String> {
    if entry.finding() != Finding::Caries || given.caries_depth.is_some() {
        return None;
    }
    let old: ChartData = serde_json::from_value(replaced?.data.clone()).ok()?;
    let surface = entry.surface().map(|s| s.as_str().to_owned());
    (old.finding == Finding::Caries.as_str()
        && old.tooth == entry.tooth().number()
        && old.surface == surface)
        .then_some(old.caries_depth)
        .flatten()
}

/// Records chart entries. Each supersedes the current entry for its tooth and surface; a
/// crown, implant or missing tooth also supersedes the tooth's surface entries. An entry with
/// `supersedes_id` corrects that entry instead, even on another tooth or surface, and links to
/// it. Nothing is overwritten: the history keeps every entry.
///
/// # Errors
/// [`AppError::Invalid`] for a bad tooth, surface or finding, or a visit of another patient;
/// [`AppError::NotFound`] when the patient isn't in this clinic; [`AppError::Conflict`] when
/// the visit is closed, the corrected entry is no longer current, or another change to the
/// same tooth happened at the same moment; [`AppError::IdConflict`] when the `client_id` made
/// other entries.
#[expect(
    clippy::too_many_lines,
    reason = "one transaction: check, replay, write and read back"
)]
pub async fn record(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    patient_id: PatientId,
    input: RecordChart,
    now: OffsetDateTime,
) -> Result<DentalChart, AppError> {
    actor.require(Permission::ClinicalWrite)?;
    if input.entries.is_empty() || input.entries.len() > MAX_ENTRIES {
        return Err(AppError::invalid(
            "entries",
            format!("give 1 to {MAX_ENTRIES} entries"),
        ));
    }
    let entries = input
        .entries
        .iter()
        .map(|entry| {
            ChartEntry::new(
                entry.tooth,
                entry.surface.as_deref(),
                &entry.finding,
                Detail {
                    procedure: entry.procedure.as_deref(),
                    material: entry.material.as_deref(),
                    note: entry.note.as_deref(),
                    canals: &entry.canals,
                    sitting: entry.sitting,
                    in_progress: entry.in_progress,
                    elsewhere: entry.elsewhere,
                    caries_depth: entry.caries_depth.as_ref().and_then(Option::as_deref),
                },
            )
        })
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| match error {
            ChartError::Elsewhere | ChartError::ElsewhereInProgress => {
                AppError::invalid("elsewhere", error)
            }
            ChartError::CariesDepth | ChartError::CariesDepthOnly => {
                AppError::invalid("caries_depth", error)
            }
            _ => AppError::invalid("entries", error),
        })?;
    let hash = input.client_id.map(|_| {
        request_hash(&serde_json::json!({
            "patient": patient_id.uuid(),
            "visit": input.visit_id,
            "entries": input.entries,
        }))
    });
    db.scoped(&scope(actor, request_id), async |tx| {
        let patient =
            require_patient(tx, patient_id, actor.reach(Permission::ClinicalWrite)).await?;
        // A retry gets the chart back before anything else is checked: the visit may have
        // closed or an entry been corrected since the first try landed.
        if let (Some(client_id), Some(hash)) = (input.client_id, hash.as_deref()) {
            lock_client_id(tx.conn(), client_id).await?;
            let found = chart::by_client_id(tx.conn(), client_id).await?;
            if replayed(found, patient.id, hash)?.is_some() {
                return load(tx, patient.id, None).await;
            }
        }
        if let Some(visit_id) = input.visit_id {
            let visit = aarogyam_dal::visits::get_encounter(
                tx.conn(),
                visit_id,
                false,
                actor.reach(Permission::ClinicalWrite).member(),
            )
            .await?
            .filter(|visit| visit.patient_id == patient.id)
            .ok_or_else(|| AppError::invalid("visit_id", "not a visit of this patient"))?;
            if visit.status != EncounterStatus::Open.as_str() {
                return Err(AppError::Conflict(NoteRefusal::VisitClosed.message()));
            }
        }
        check_own_terms(tx, &entries).await?;
        for (index, (entry, given)) in entries.iter().zip(&input.entries).enumerate() {
            let tooth = i16::from(entry.tooth().number());
            let mut replaced: Option<ChartRow> = None;
            if let Some(id) = given.supersedes_id {
                replaced = Some(correct(tx, patient.id, id).await?);
            }
            for row in chart::current_for_tooth(tx.conn(), patient.id, tooth).await? {
                let surface = stored_surface(&row)?;
                if entry.replaces(surface) {
                    chart::supersede(tx.conn(), row.id).await?;
                    if surface == entry.surface() && given.supersedes_id.is_none() {
                        replaced = Some(row);
                    }
                }
            }
            let mut stored = entry.data();
            if let Some(depth) = carried_depth(entry, given, replaced.as_ref()) {
                stored.caries_depth = Some(depth);
            }
            let replaced = replaced.map(|row| row.id);
            let data = serde_json::to_value(stored)
                .map_err(|_| AppError::Internal("chart entry did not serialise"))?;
            chart::insert(
                tx.conn(),
                &NewChartRow {
                    id: SpecialtyRecordId::new_v7().uuid(),
                    patient_id: patient.id,
                    encounter_id: input.visit_id,
                    module: MODULE,
                    kind: KIND,
                    schema_version: SCHEMA_VERSION,
                    data: &data,
                    supersedes_id: replaced,
                    effective_at: now,
                    source: RecordSource::Clinician.as_str(),
                    verified_by: actor.membership_id.uuid(),
                    // The batch's first entry carries the client's id.
                    client_id: input.client_id.filter(|_| index == 0),
                    request_hash: hash
                        .as_deref()
                        .filter(|_| index == 0 && input.client_id.is_some()),
                },
            )
            .await
            .map_err(|error| match error.kind() {
                DbErrorKind::Conflict => {
                    AppError::Conflict("the chart changed at the same moment; try again")
                }
                _ => AppError::Db(error),
            })?;
        }
        load(tx, patient.id, None).await
    })
    .await
}

/// Adds a procedure or material to the clinic's list, for "Add new" in the chart. A label that
/// matches a seeded term or one the clinic already has (ignoring case) returns that term
/// instead, so the list never holds the same thing twice. Returns the term and whether it was
/// added.
///
/// # Errors
/// [`AppError::Invalid`] for an unknown list or a bad label; [`AppError::Conflict`] when the
/// same label was added at the same moment.
pub async fn add_term(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    kind: &str,
    label: &str,
) -> Result<(TermView, bool), AppError> {
    actor.require(Permission::ClinicalWrite)?;
    let kind = TermKind::parse(kind.trim())
        .map_err(|_| AppError::invalid("kind", "must be procedure or material"))?;
    let label = term_label(label).map_err(|error| AppError::invalid("label", error))?;
    if let Some(term) = seeded_match(kind, &label).filter(|t| !t.retired) {
        return Ok((TermView::seeded(term), false));
    }
    db.scoped(&scope(actor, request_id), async |tx| {
        let (row, added) = terms::add(
            tx.conn(),
            DentalTermId::new_v7().uuid(),
            kind.as_str(),
            &label,
            actor.membership_id.uuid(),
        )
        .await
        .map_err(|error| match error.kind() {
            DbErrorKind::NotFound | DbErrorKind::Conflict => {
                AppError::Conflict("the same term was added at the same moment; try again")
            }
            _ => AppError::Db(error),
        })?;
        Ok((TermView::own(row)?, added))
    })
    .await
}

/// A tooth's health status as received.
#[derive(Debug, Clone, Default)]
pub struct SetToothStatus {
    /// The client's id for this request. A retry with the same id and body returns the status
    /// it made; the same id for anything else is `id_conflict`.
    pub client_id: Option<Uuid>,
    /// `healthy`, `watch` or `needs_treatment`.
    pub health: String,
    /// A one-line note, up to 500 characters.
    pub note: Option<String>,
    /// Advice: treat within 1, 3, 6 or 12 months (only with watch or needs treatment).
    pub treat_within_months: Option<i64>,
}

fn status_error(error: ChartError) -> AppError {
    let field = match error {
        ChartError::Tooth => "tooth",
        ChartError::Note => "note",
        ChartError::TreatWithin | ChartError::TreatWithinHealthy => "treat_within_months",
        _ => "health",
    };
    AppError::invalid(field, error)
}

/// The patient's open visit, if any, in the actor's reach: a status set during it belongs to it.
pub(crate) async fn open_visit(
    tx: &mut ScopedTx,
    patient_id: Uuid,
    member: Option<Uuid>,
) -> Result<Option<Uuid>, AppError> {
    Ok(
        aarogyam_dal::visits::list_encounters(tx.conn(), patient_id, 3, member)
            .await?
            .into_iter()
            .find(|visit| visit.status == EncounterStatus::Open.as_str())
            .map(|visit| visit.id),
    )
}

/// Sets a tooth's health status: supersedes its current status and records the new one, in
/// the open visit when there is one. No visit is needed: an assessment can happen at a
/// consult. Nothing is overwritten; the history keeps every status.
///
/// # Errors
/// [`AppError::Invalid`] for a bad tooth, health, note or advice; [`AppError::NotFound`] when
/// the patient isn't in this clinic or reach; [`AppError::Conflict`] when the tooth changed at
/// the same moment; [`AppError::IdConflict`] when the `client_id` made something else.
pub async fn set_status(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    patient_id: PatientId,
    tooth: i64,
    input: SetToothStatus,
    now: OffsetDateTime,
) -> Result<ToothStatusView, AppError> {
    actor.require(Permission::ClinicalWrite)?;
    let status = ToothStatus::new(
        tooth,
        &input.health,
        input.note.as_deref(),
        input.treat_within_months,
    )
    .map_err(status_error)?;
    let data = serde_json::to_value(status.data())
        .map_err(|_| AppError::Internal("tooth status did not serialise"))?;
    let hash = input.client_id.map(|_| {
        request_hash(&serde_json::json!({
            "patient": patient_id.uuid(),
            "kind": STATUS_KIND,
            "status": data,
        }))
    });
    db.scoped(&scope(actor, request_id), async |tx| {
        let reach = actor.reach(Permission::ClinicalWrite);
        let patient = require_patient(tx, patient_id, reach).await?;
        if let (Some(client_id), Some(hash)) = (input.client_id, hash.as_deref()) {
            lock_client_id(tx.conn(), client_id).await?;
            let found = chart::by_client_id(tx.conn(), client_id).await?;
            if let Some(id) = replayed(found, patient.id, hash)? {
                let row = chart::status_by_id(tx.conn(), patient.id, id)
                    .await?
                    .ok_or(AppError::IdConflict)?;
                return status_view(row);
            }
        }
        let tooth = i16::from(status.tooth().number());
        let replaced = chart::current_status_for_tooth(tx.conn(), patient.id, tooth).await?;
        if let Some(row) = &replaced {
            chart::supersede(tx.conn(), row.id).await?;
        }
        let encounter_id = open_visit(tx, patient.id, reach.member()).await?;
        let row = chart::insert(
            tx.conn(),
            &NewChartRow {
                id: SpecialtyRecordId::new_v7().uuid(),
                patient_id: patient.id,
                encounter_id,
                module: MODULE,
                kind: STATUS_KIND,
                schema_version: STATUS_SCHEMA_VERSION,
                data: &data,
                supersedes_id: replaced.map(|row| row.id),
                effective_at: now,
                source: RecordSource::Clinician.as_str(),
                verified_by: actor.membership_id.uuid(),
                client_id: input.client_id,
                request_hash: hash.as_deref(),
            },
        )
        .await
        .map_err(|error| match error.kind() {
            DbErrorKind::Conflict => {
                AppError::Conflict("the tooth changed at the same moment; try again")
            }
            _ => AppError::Db(error),
        })?;
        status_view(row)
    })
    .await
}

/// Clears a tooth's health status, so the chart's findings suggest it again. The status is
/// superseded, never deleted; clearing a tooth without one does nothing.
///
/// # Errors
/// [`AppError::Invalid`] for a tooth that isn't an FDI number; [`AppError::NotFound`] when the
/// patient isn't in this clinic or reach.
pub async fn clear_status(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    patient_id: PatientId,
    tooth: i64,
) -> Result<(), AppError> {
    actor.require(Permission::ClinicalWrite)?;
    let tooth = Tooth::new(tooth).map_err(|error| AppError::invalid("tooth", error))?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let patient =
            require_patient(tx, patient_id, actor.reach(Permission::ClinicalWrite)).await?;
        let current =
            chart::current_status_for_tooth(tx.conn(), patient.id, i16::from(tooth.number()))
                .await?;
        if let Some(row) = current {
            chart::supersede(tx.conn(), row.id).await?;
        }
        Ok(())
    })
    .await
}
