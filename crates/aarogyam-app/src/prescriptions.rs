//! Prescriptions: drafts, issue with the allergy check, cancel and reissue, Quick Rx, and the
//! print data (letterhead, doctor, footer, QR). Every function runs in one clinic transaction.

use std::future::Future;
use std::pin::Pin;

use aarogyam_dal::prescriptions::{self as dal, ClientKey, RxFilter, RxHeader, RxItemRow};
use aarogyam_dal::visits::lock_client_id;
use aarogyam_dal::{access, patients, settings};
use aarogyam_domain::access::ClinicActor;
use aarogyam_domain::ids::{DrugId, PatientId, PrescriptionId};
use aarogyam_domain::messaging::Channel;
use aarogyam_domain::patient::BirthDate;
use aarogyam_domain::permission::Permission;
use aarogyam_domain::prescription::{
    self as rules, CheckedDrug, DoseTiming, MAX_LINES, RecordedAllergy, RxError, RxStatus,
    printed_name,
};
use aarogyam_domain::share::LINK_LIFETIME;
use sakalya_db::{Db, ScopedTx};
use serde_json::{Value, json};
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::billing::PatientRef;
use crate::clock::clinic_today;
use crate::error::AppError;
use crate::idempotency::{replayed, request_hash};
use crate::scope::staff_scope as scope;
use crate::share;
use crate::tokens::new_token;

/// The line every printed prescription carries, with the QR.
pub const FOOTER_BRAND: &str = "Prescribed with Aarogyam";

fn rx(field: &'static str) -> impl Fn(RxError) -> AppError {
    move |error| AppError::invalid(field, error)
}

// ------------------------------------------------------------------ allergy port

/// A future returned by an [`AllergySource`].
pub type AllergyFuture<'a> =
    Pin<Box<dyn Future<Output = Result<Vec<RecordedAllergy>, AppError>> + Send + 'a>>;

/// Where the allergy check reads a patient's recorded allergies, inside the issuing
/// transaction. [`RecordedAllergies`] reads the clinical record; tests use fakes.
pub trait AllergySource: Send + Sync + std::fmt::Debug {
    /// The patient's active allergies.
    fn allergies<'a>(&'a self, tx: &'a mut ScopedTx, patient_id: PatientId) -> AllergyFuture<'a>;
}

/// The patient's active allergies from the clinical record (`aarogyam.allergies`).
#[derive(Debug, Clone, Copy, Default)]
pub struct RecordedAllergies;

impl AllergySource for RecordedAllergies {
    fn allergies<'a>(&'a self, tx: &'a mut ScopedTx, patient: PatientId) -> AllergyFuture<'a> {
        Box::pin(async move {
            let rows = dal::active_allergies(tx.conn(), patient.uuid()).await?;
            Ok(rows
                .into_iter()
                .map(|row| RecordedAllergy {
                    severe: row.severity == "severe",
                    substance: row.substance,
                })
                .collect())
        })
    }
}

// ------------------------------------------------------------------ drugs

/// A medicine from the catalogue.
#[derive(Debug, Clone)]
pub struct DrugView {
    /// Identifier.
    pub id: DrugId,
    /// Generic name.
    pub generic_name: String,
    /// Brand, when listed.
    pub brand_name: Option<String>,
    /// Strength.
    pub strength: String,
    /// Form.
    pub form: String,
    /// Usual dose.
    pub default_dose: String,
    /// Usual frequency.
    pub default_frequency: String,
    /// Usual timing.
    pub default_timing: Option<String>,
    /// Usual days.
    pub default_duration_days: Option<i16>,
}

/// Finds medicines by name or strength.
///
/// # Errors
/// [`AppError::Denied`] without `prescriptions.issue`.
pub async fn search_drugs(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    query: &str,
    limit: i64,
) -> Result<Vec<DrugView>, AppError> {
    actor.require(Permission::PrescriptionsIssue)?;
    let needle: String = query
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '+' | '.' | '%' | '-' | '/'))
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    db.scoped(&scope(actor, request_id), async |tx| {
        let rows = dal::search_drugs(tx.conn(), &needle, limit.clamp(1, 50)).await?;
        Ok(rows
            .into_iter()
            .map(|row| DrugView {
                id: DrugId::from_uuid(row.id),
                generic_name: row.generic_name,
                brand_name: row.brand_name,
                strength: row.strength,
                form: row.form,
                default_dose: row.default_dose,
                default_frequency: row.default_frequency,
                default_timing: row.default_timing,
                default_duration_days: row.default_duration_days,
            })
            .collect())
    })
    .await
}

/// Other medicines with the same generic name, strength and form.
///
/// # Errors
/// [`AppError::Denied`] without `prescriptions.issue`; [`AppError::NotFound`] for an unknown drug.
pub async fn drug_alternatives(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    drug_id: DrugId,
    limit: i64,
) -> Result<Vec<DrugView>, AppError> {
    actor.require(Permission::PrescriptionsIssue)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let rows = dal::drug_alternatives(tx.conn(), drug_id.uuid(), limit.clamp(1, 50))
            .await?
            .ok_or(AppError::NotFound("drug"))?;
        Ok(rows
            .into_iter()
            .map(|row| DrugView {
                id: DrugId::from_uuid(row.id),
                generic_name: row.generic_name,
                brand_name: row.brand_name,
                strength: row.strength,
                form: row.form,
                default_dose: row.default_dose,
                default_frequency: row.default_frequency,
                default_timing: row.default_timing,
                default_duration_days: row.default_duration_days,
            })
            .collect())
    })
    .await
}

// ------------------------------------------------------------------ prescriptions

/// A medicine as received: from the catalogue (whose values fill what is left out) or free
/// text with a name.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct RxItemInput {
    /// The catalogue entry.
    pub drug_id: Option<Uuid>,
    /// The name; the catalogue's generic name by default.
    pub drug_name: Option<String>,
    /// Strength.
    pub strength: Option<String>,
    /// Form.
    pub form: Option<String>,
    /// Dose, such as `1 tablet`.
    pub dose: Option<String>,
    /// Frequency, such as `1-0-1`.
    pub frequency: Option<String>,
    /// `before_food`, `after_food`, `empty_stomach`, `bedtime`, `sos` or `as_directed`.
    pub timing: Option<String>,
    /// Days.
    pub duration_days: Option<u16>,
    /// Instructions in the patient's language.
    pub instructions: Option<String>,
}

/// A draft's values. On an edit, `None` keeps a value, an empty string clears text, and
/// given items replace all medicines.
#[derive(Debug, Clone, Default)]
pub struct RxInput {
    /// The client's id for a new draft. A retry with the same id and the same values returns the
    /// draft that exists; the same id for other values is `id_conflict`. Ignored on an edit.
    pub client_id: Option<Uuid>,
    /// The visit; on an edit `Some(None)` clears it.
    pub encounter_id: Option<Option<Uuid>>,
    /// Diagnosis.
    pub diagnosis_text: Option<String>,
    /// Advice: diet, care, warnings.
    pub advice: Option<String>,
    /// Follow-up date; on an edit `Some(None)` clears it.
    pub follow_up_on: Option<Option<Date>>,
    /// Language of the instructions, such as `hi-IN`.
    pub language: Option<String>,
    /// Medicines.
    pub items: Option<Vec<RxItemInput>>,
}

/// A medicine as the API shows it.
#[derive(Debug, Clone)]
pub struct RxItemView {
    /// Position.
    pub line_no: i16,
    /// Catalogue entry.
    pub drug_id: Option<Uuid>,
    /// As printed (generic name in capitals).
    pub drug_name: String,
    /// Strength.
    pub strength: Option<String>,
    /// Form.
    pub form: Option<String>,
    /// Dose.
    pub dose: String,
    /// Frequency.
    pub frequency: String,
    /// Timing.
    pub timing: Option<String>,
    /// Days.
    pub duration_days: Option<i16>,
    /// Instructions.
    pub instructions: Option<String>,
}

/// A safety alert.
#[derive(Debug, Clone)]
pub struct AlertView {
    /// The medicine's line.
    pub line_no: Option<i16>,
    /// `allergy`.
    pub kind: String,
    /// `info`, `caution` or `serious`.
    pub severity: String,
    /// What the doctor is told.
    pub message: String,
    /// What the doctor did, once issued: `overridden`.
    pub action: Option<String>,
    /// The doctor's reason.
    pub override_reason: Option<String>,
}

/// What the paper shows besides the medicines.
#[derive(Debug, Clone)]
pub struct PrintView {
    /// Clinic name, legal name, address, phone and brand colour.
    pub letterhead: Value,
    /// Doctor's name and registration number.
    pub doctor: Value,
    /// Patient's name, number, age and sex.
    pub recipient: Value,
    /// The clinic's footer text.
    pub footer: Option<String>,
    /// `Prescribed with Aarogyam`.
    pub brand_line: &'static str,
    /// The QR's token.
    pub verify_token: String,
}

/// A prescription as the API shows it.
#[derive(Debug, Clone)]
pub struct RxView {
    /// Identifier.
    pub id: PrescriptionId,
    /// Number, once issued.
    pub number: Option<String>,
    /// The patient.
    pub patient: PatientRef,
    /// The visit.
    pub encounter_id: Option<Uuid>,
    /// Draft, issued or cancelled.
    pub status: RxStatus,
    /// Diagnosis.
    pub diagnosis_text: Option<String>,
    /// Advice.
    pub advice: Option<String>,
    /// Follow-up date.
    pub follow_up_on: Option<Date>,
    /// Language.
    pub language: String,
    /// When issued.
    pub issued_at: Option<OffsetDateTime>,
    /// Why alerts were overridden.
    pub override_reason: Option<String>,
    /// Why it was cancelled.
    pub cancel_reason: Option<String>,
    /// When it was cancelled.
    pub cancelled_at: Option<OffsetDateTime>,
    /// The prescription it replaces.
    pub supersedes_id: Option<Uuid>,
    /// The prescription that replaces it.
    pub superseded_by: Option<Uuid>,
    /// When the draft was started.
    pub created_at: OffsetDateTime,
    /// Medicines.
    pub items: Vec<RxItemView>,
    /// Alerts recorded at issue.
    pub alerts: Vec<AlertView>,
    /// Print data, once issued.
    pub print: Option<PrintView>,
}

fn item_view(row: RxItemRow) -> RxItemView {
    RxItemView {
        line_no: row.line_no,
        drug_id: row.drug_id,
        drug_name: row.drug_name,
        strength: row.strength,
        form: row.form,
        dose: row.dose,
        frequency: row.frequency,
        timing: row.timing,
        duration_days: row.duration_days,
        instructions: row.instructions,
    }
}

/// The prescription, or not found: also when out of `member`'s reach (`None` reaches all).
pub(crate) async fn load(
    tx: &mut ScopedTx,
    id: Uuid,
    member: Option<Uuid>,
) -> Result<RxView, AppError> {
    let row = dal::prescriptions(
        tx.conn(),
        &RxFilter {
            id: Some(id),
            limit: 1,
            member,
            ..RxFilter::default()
        },
    )
    .await?
    .into_iter()
    .next()
    .ok_or(AppError::NotFound("prescription"))?;
    let items = dal::items(tx.conn(), id).await?;
    let alerts = dal::alerts(tx.conn(), id).await?;
    Ok(view_of(row, items, alerts))
}

/// A prescription as the API shows it, from its rows.
fn view_of(row: dal::RxRow, items: Vec<RxItemRow>, alerts: Vec<dal::AlertRow>) -> RxView {
    let alerts = alerts
        .into_iter()
        .map(|alert| AlertView {
            line_no: alert
                .prescription_item_id
                .and_then(|item| items.iter().find(|i| i.id == item).map(|i| i.line_no)),
            kind: alert.kind,
            severity: alert.severity,
            message: alert.message,
            action: Some(alert.action),
            override_reason: alert.override_reason,
        })
        .collect();
    let print = match (row.letterhead, row.doctor, row.recipient, row.verify_token) {
        (Some(letterhead), Some(doctor), Some(recipient), Some(verify_token)) => Some(PrintView {
            letterhead,
            doctor,
            recipient,
            footer: row.footer,
            brand_line: FOOTER_BRAND,
            verify_token,
        }),
        _ => None,
    };
    RxView {
        id: PrescriptionId::from_uuid(row.id),
        number: row.number,
        patient: PatientRef {
            id: PatientId::from_uuid(row.patient_id),
            name: row.patient_name,
            number: row.patient_number,
        },
        encounter_id: row.encounter_id,
        status: RxStatus::parse(&row.status).unwrap_or(RxStatus::Draft),
        diagnosis_text: row.diagnosis_text,
        advice: row.advice,
        follow_up_on: row.follow_up_on,
        language: row.language,
        issued_at: row.issued_at,
        override_reason: row.override_reason,
        cancel_reason: row.cancel_reason,
        cancelled_at: row.cancelled_at,
        supersedes_id: row.supersedes_id,
        superseded_by: row.superseded_by,
        created_at: row.created_at,
        items: items.into_iter().map(item_view).collect(),
        alerts,
        print,
    }
}

/// Builds the medicines, filling defaults from the catalogue.
async fn build_items(
    tx: &mut ScopedTx,
    items: Vec<RxItemInput>,
) -> Result<Vec<RxItemRow>, AppError> {
    if items.len() > MAX_LINES {
        return Err(AppError::invalid("items", RxError::TooManyLines));
    }
    let ids: Vec<Uuid> = items.iter().filter_map(|item| item.drug_id).collect();
    let drugs = dal::drugs(tx.conn(), &ids).await?;
    let mut rows = Vec::with_capacity(items.len());
    for (index, item) in items.into_iter().enumerate() {
        let drug =
            match item.drug_id {
                Some(id) => Some(drugs.iter().find(|drug| drug.id == id).ok_or(
                    AppError::invalid("items.drug_id", "is not in the medicine list"),
                )?),
                None => None,
            };
        let pick = |given: Option<String>, default: Option<&str>| {
            given
                .or_else(|| default.map(str::to_owned))
                .unwrap_or_default()
        };
        let name = pick(item.drug_name, drug.map(|d| d.generic_name.as_str()));
        let drug_name =
            printed_name(&rules::required_text(&name, 200).map_err(rx("items.drug_name"))?);
        let dose =
            rules::required_text(&pick(item.dose, drug.map(|d| d.default_dose.as_str())), 60)
                .map_err(rx("items.dose"))?;
        let frequency = rules::required_text(
            &pick(item.frequency, drug.map(|d| d.default_frequency.as_str())),
            40,
        )
        .map_err(rx("items.frequency"))?;
        let timing = match item
            .timing
            .or_else(|| drug.and_then(|d| d.default_timing.clone()))
        {
            Some(text) if !text.trim().is_empty() => Some(
                DoseTiming::parse(&text)
                    .map_err(|e| AppError::invalid("items.timing", e))?
                    .as_str()
                    .to_owned(),
            ),
            _ => None,
        };
        let duration_days = match item.duration_days {
            Some(days) if !(1..=365).contains(&days) => {
                return Err(AppError::invalid("items.duration_days", RxError::Duration));
            }
            Some(days) => i16::try_from(days).ok(),
            None => drug.and_then(|d| d.default_duration_days),
        };
        rows.push(RxItemRow {
            id: Uuid::now_v7(),
            line_no: i16::try_from(index + 1).unwrap_or(i16::MAX),
            drug_id: drug.map(|d| d.id),
            drug_name,
            strength: rules::optional_text(
                item.strength
                    .as_deref()
                    .or(drug.map(|d| d.strength.as_str())),
                60,
            )
            .map_err(rx("items.strength"))?,
            form: rules::optional_text(item.form.as_deref().or(drug.map(|d| d.form.as_str())), 30)
                .map_err(rx("items.form"))?,
            dose,
            frequency,
            timing,
            duration_days,
            instructions: rules::optional_text(item.instructions.as_deref(), 500)
                .map_err(rx("items.instructions"))?,
        });
    }
    Ok(rows)
}

fn language(text: Option<&str>, current: &str) -> Result<String, AppError> {
    match text.map(str::trim) {
        None | Some("") => Ok(current.to_owned()),
        Some(text) => aarogyam_domain::patient::Language::parse(text)
            .map(|language| language.as_str().to_owned())
            .map_err(AppError::patient),
    }
}

async fn write_items(tx: &mut ScopedTx, id: Uuid, items: &[RxItemRow]) -> Result<(), AppError> {
    for item in items {
        dal::insert_item(tx.conn(), id, item).await?;
    }
    Ok(())
}

/// Starts a draft for a patient.
///
/// # Errors
/// [`AppError::Denied`] without `prescriptions.issue`; [`AppError::NotFound`] for an unknown
/// patient; [`AppError::Invalid`] for bad values; [`AppError::IdConflict`] when the `client_id`
/// made a different draft.
pub async fn create(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    patient_id: PatientId,
    input: RxInput,
) -> Result<RxView, AppError> {
    actor.require(Permission::PrescriptionsIssue)?;
    let hash = input.client_id.map(|_| {
        request_hash(&serde_json::json!({
            "patient": patient_id.uuid(),
            "encounter": input.encounter_id.flatten(),
            "diagnosis_text": input.diagnosis_text,
            "advice": input.advice,
            "follow_up_on": input.follow_up_on.flatten(),
            "language": input.language,
            "items": input.items,
        }))
    });
    db.scoped(&scope(actor, request_id), async |tx| {
        let patient = patients::get(
            tx.conn(),
            patient_id.uuid(),
            actor.reach(Permission::PrescriptionsIssue).member(),
        )
        .await?
        .ok_or(AppError::NotFound("patient"))?;
        // A retry gets the draft that exists, as it was made (or since edited).
        if let (Some(client_id), Some(hash)) = (input.client_id, hash.as_deref()) {
            lock_client_id(tx.conn(), client_id).await?;
            let found = dal::by_client_id(tx.conn(), client_id).await?;
            if let Some(id) = replayed(found, patient.id, hash)? {
                return load(tx, id, None).await;
            }
        }
        let items = build_items(tx, input.items.unwrap_or_default()).await?;
        let diagnosis = rules::optional_text(input.diagnosis_text.as_deref(), 500)
            .map_err(rx("diagnosis_text"))?;
        let advice = rules::optional_text(input.advice.as_deref(), 2000).map_err(rx("advice"))?;
        let language = language(input.language.as_deref(), &patient.preferred_language)?;
        let id = PrescriptionId::new_v7().uuid();
        dal::insert(
            tx.conn(),
            id,
            patient.id,
            None,
            &RxHeader {
                encounter_id: input.encounter_id.flatten(),
                diagnosis_text: diagnosis.as_deref(),
                advice: advice.as_deref(),
                follow_up_on: input.follow_up_on.flatten(),
                language: &language,
            },
            input
                .client_id
                .zip(hash.as_deref())
                .map(|(id, request_hash)| ClientKey { id, request_hash }),
        )
        .await?;
        write_items(tx, id, &items).await?;
        load(tx, id, None).await
    })
    .await
}

/// Edits a draft.
///
/// # Errors
/// As [`create`], and [`AppError::Conflict`] once issued or cancelled.
pub async fn edit(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PrescriptionId,
    input: RxInput,
) -> Result<RxView, AppError> {
    actor.require(Permission::PrescriptionsIssue)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        dal::lock(
            tx.conn(),
            id.uuid(),
            actor.reach(Permission::PrescriptionsIssue).member(),
        )
        .await?
        .ok_or(AppError::NotFound("prescription"))?;
        let current = load(tx, id.uuid(), None).await?;
        if current.status != RxStatus::Draft {
            return Err(AppError::Conflict(
                "an issued prescription never changes; cancel it and reissue",
            ));
        }
        let keep = |given: Option<String>, old: Option<String>| given.or(old);
        let diagnosis = rules::optional_text(
            keep(input.diagnosis_text, current.diagnosis_text).as_deref(),
            500,
        )
        .map_err(rx("diagnosis_text"))?;
        let advice = rules::optional_text(keep(input.advice, current.advice).as_deref(), 2000)
            .map_err(rx("advice"))?;
        let language = language(input.language.as_deref(), &current.language)?;
        dal::update_draft(
            tx.conn(),
            id.uuid(),
            &RxHeader {
                encounter_id: input.encounter_id.unwrap_or(current.encounter_id),
                diagnosis_text: diagnosis.as_deref(),
                advice: advice.as_deref(),
                follow_up_on: input.follow_up_on.unwrap_or(current.follow_up_on),
                language: &language,
            },
        )
        .await?;
        if let Some(items) = input.items {
            let items = build_items(tx, items).await?;
            dal::clear_draft_lines(tx.conn(), id.uuid()).await?;
            write_items(tx, id.uuid(), &items).await?;
        }
        load(tx, id.uuid(), None).await
    })
    .await
}

/// What issuing did.
#[derive(Debug, Clone)]
pub enum IssueOutcome {
    /// Issued; the alerts the doctor overrode are recorded on it.
    Issued(Box<RxView>, Sharing),
    /// Not issued: these alerts need the doctor's reason to go ahead.
    NeedsOverride(Vec<AlertView>),
}

/// What happened to the patient's copy when a prescription was issued.
#[derive(Debug, Clone)]
pub enum Sharing {
    /// A link was emailed to the patient; the doctor gives them this PIN.
    Sent {
        /// The six-digit PIN. Shown once; never in the email.
        pin: String,
        /// When the link stops working.
        expires_at: OffsetDateTime,
    },
    /// Nothing was sent, for this reason.
    NotSent(NotSent),
}

/// Why no message went to the patient.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotSent {
    /// The doctor chose not to send.
    Declined,
    /// The patient has no email address.
    NoEmail,
    /// The clinic has no verified portal address to link to.
    NoPortal,
    /// The patient has no phone number.
    NoPhone,
}

impl NotSent {
    /// The value the API returns.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Declined => "declined",
            Self::NoEmail => "no_email",
            Self::NoPortal => "no_portal",
            Self::NoPhone => "no_phone",
        }
    }
}

/// Makes the share link and queues the patient's email, in the issuing transaction.
async fn share_with_patient(
    tx: &mut ScopedTx,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PrescriptionId,
    patient_id: Uuid,
    doctor_name: &str,
    now: OffsetDateTime,
) -> Result<Sharing, AppError> {
    let patient = patients::get(tx.conn(), patient_id, None)
        .await?
        .ok_or(AppError::NotFound("patient"))?;
    // The address is read again when the email is sent; here only whether there is one.
    if patient
        .email
        .and_then(|text| aarogyam_domain::patient::Email::parse(&text).ok())
        .is_none()
    {
        return Ok(Sharing::NotSent(NotSent::NoEmail));
    }
    let Some(host) = aarogyam_dal::staff::portal_host(tx.conn()).await? else {
        return Ok(Sharing::NotSent(NotSent::NoPortal));
    };
    let link = share::create_in(
        tx,
        actor,
        request_id,
        id,
        patient_id,
        "email",
        LINK_LIFETIME,
        now,
    )
    .await?;
    share::queue_link_message(
        tx,
        Channel::Email,
        id,
        PatientId::from_uuid(patient_id),
        doctor_name,
        &host,
        &link,
    )
    .await?;
    Ok(Sharing::Sent {
        pin: link.pin,
        expires_at: link.expires_at,
    })
}

fn letterhead(row: &settings::SettingsRow) -> Value {
    json!({
        "name": row.name,
        "legal_name": row.legal_name,
        "address": row.address,
        "phone": row.phone_e164,
        "brand": row.branding.get("brand"),
    })
}

/// What the paper shows besides the medicines, captured at issue.
struct PrintFacts {
    letterhead: Value,
    doctor: Value,
    recipient: Value,
    footer: Option<String>,
}

async fn print_facts(
    tx: &mut ScopedTx,
    actor: &ClinicActor,
    patient_id: Uuid,
    now: OffsetDateTime,
) -> Result<PrintFacts, AppError> {
    let clinic = settings::get(tx.conn())
        .await?
        .ok_or(AppError::NotFound("clinic"))?;
    let patient = patients::get(tx.conn(), patient_id, None)
        .await?
        .ok_or(AppError::NotFound("patient"))?;
    let today = clinic_today(&clinic.timezone, now);
    let age = patient.date_of_birth.map(|date| {
        let birth = if patient.birth_date_estimated {
            BirthDate::Estimated(date)
        } else {
            BirthDate::Exact(date)
        };
        birth.age_on(today)
    });
    let (doctor_name, registration_number) = dal::doctor(tx.conn(), actor.membership_id.uuid())
        .await?
        .unwrap_or_default();
    let footer = clinic
        .prescription
        .get("footer")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Ok(PrintFacts {
        letterhead: letterhead(&clinic),
        doctor: json!({ "name": doctor_name, "registration_number": registration_number }),
        recipient: json!({ "name": patient.full_name, "number": patient.number,
                           "age_years": age, "sex": patient.sex }),
        footer,
    })
}

/// The doctor's choices when issuing.
#[derive(Debug, Clone, Copy)]
pub struct IssueChoices<'a> {
    /// Why to go ahead despite allergy alerts.
    pub override_reason: Option<&'a str>,
    /// Email the patient a link, when they have an email.
    pub notify_patient: bool,
}

/// Records each alert the doctor overrode, with their reason.
async fn record_overrides(
    tx: &mut ScopedTx,
    actor: &ClinicActor,
    id: PrescriptionId,
    items: &[RxItemRow],
    alerts: &[rules::AllergyAlert],
    reason: Option<&String>,
) -> Result<(), AppError> {
    for alert in alerts {
        let item = items
            .iter()
            .find(|item| i32::from(item.line_no) == i32::from(alert.line_no));
        dal::insert_alert(
            tx.conn(),
            id.uuid(),
            &dal::AlertRow {
                prescription_item_id: item.map(|item| item.id),
                kind: "allergy".into(),
                severity: alert.severity.as_str().into(),
                message: alert.message.clone(),
                action: "overridden".into(),
                override_reason: reason.cloned(),
            },
            actor.membership_id.uuid(),
        )
        .await?;
    }
    Ok(())
}

/// Issues a draft: checks the medicines against the patient's recorded allergies, numbers it
/// (`RX-412`), and freezes it with what the paper shows. With alerts and no override reason,
/// nothing changes and the alerts come back.
///
/// # Errors
/// [`AppError::Denied`] without `prescriptions.issue`; [`AppError::NotFound`];
/// [`AppError::Conflict`] when not a draft; [`AppError::Invalid`] with no medicines or a bad
/// reason.
pub async fn issue(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PrescriptionId,
    choices: IssueChoices<'_>,
    allergy_source: &dyn AllergySource,
    now: OffsetDateTime,
) -> Result<IssueOutcome, AppError> {
    actor.require(Permission::PrescriptionsIssue)?;
    let override_reason = override_text(choices.override_reason)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        issue_in(
            tx,
            actor,
            request_id,
            id,
            override_reason.as_deref(),
            choices.notify_patient,
            allergy_source,
            now,
        )
        .await
    })
    .await
}

/// The doctor's override reason, trimmed and checked; none when blank.
pub(crate) fn override_text(text: Option<&str>) -> Result<Option<String>, AppError> {
    match text.map(str::trim) {
        None | Some("") => Ok(None),
        Some(text) => Ok(Some(rules::reason(text).map_err(rx("override_reason"))?)),
    }
}

/// A medicine line as the allergy check reads it.
#[derive(Debug, Clone, Copy)]
struct CheckLine<'a> {
    line_no: i16,
    drug_id: Option<Uuid>,
    /// As printed.
    name: &'a str,
}

impl<'a> From<&'a RxItemRow> for CheckLine<'a> {
    fn from(item: &'a RxItemRow) -> Self {
        Self {
            line_no: item.line_no,
            drug_id: item.drug_id,
            name: &item.drug_name,
        }
    }
}

/// Whether a line needs name-based class resolution: when it has no matched catalogue row
/// (typed, from a medicine set, or a stale/unknown `drug_id`), or when its name differs from the
/// matched row's generic name (e.g. edited after picking from the catalogue).
fn needs_name_classes(line: &CheckLine<'_>, matched: Option<&dal::DrugRow>) -> bool {
    match matched {
        None => true,
        Some(drug) => printed_name(line.name) != printed_name(&drug.generic_name),
    }
}

/// Resolves the allergy classes for each line: the matched catalogue drug's classes (if found),
/// merged with classes inferred from `line.name` whenever the drug is missing from `drugs` or
/// `line.name` differs from the matched drug's generic name, so allergy alerts are never silently
/// skipped.
fn resolve_classes(
    lines: &[CheckLine<'_>],
    drugs: &[dal::DrugRow],
    catalog: &[rules::CatalogNames<'_>],
) -> Vec<Vec<String>> {
    lines
        .iter()
        .map(|line| {
            let matched = line
                .drug_id
                .and_then(|drug| drugs.iter().find(|d| d.id == drug));
            let mut classes = matched
                .map(|drug| drug.allergy_classes.clone())
                .unwrap_or_default();
            if needs_name_classes(line, matched) {
                for class in rules::classes_for_name(line.name, catalog) {
                    if !classes.contains(&class) {
                        classes.push(class);
                    }
                }
            }
            classes
        })
        .collect()
}

/// The patient's recorded allergies that these medicine lines meet. Issue and the check as
/// medicines are added both ask this, so the doctor sees the same alerts at both.
async fn allergy_alerts_for(
    tx: &mut ScopedTx,
    allergy_source: &dyn AllergySource,
    patient: PatientId,
    lines: &[CheckLine<'_>],
) -> Result<Vec<rules::AllergyAlert>, AppError> {
    let ids: Vec<Uuid> = lines.iter().filter_map(|line| line.drug_id).collect();
    let drugs = dal::drugs(tx.conn(), &ids).await?;
    let need_catalog = lines.iter().any(|line| {
        let matched = line
            .drug_id
            .and_then(|drug| drugs.iter().find(|d| d.id == drug));
        needs_name_classes(line, matched)
    });
    let rows = if need_catalog {
        dal::drug_names(tx.conn()).await?
    } else {
        Vec::new()
    };
    let catalog: Vec<rules::CatalogNames<'_>> = rows
        .iter()
        .map(|row| rules::CatalogNames {
            generic_name: &row.generic_name,
            brand_name: row.brand_name.as_deref(),
            allergy_classes: &row.allergy_classes,
        })
        .collect();
    let resolved = resolve_classes(lines, &drugs, &catalog);
    let checked: Vec<CheckedDrug<'_>> = lines
        .iter()
        .zip(&resolved)
        .map(|(line, classes)| CheckedDrug {
            line_no: u16::try_from(line.line_no).unwrap_or(0),
            name: line.name,
            classes,
        })
        .collect();
    let allergies = allergy_source.allergies(tx, patient).await?;
    Ok(rules::allergy_alerts(&checked, &allergies))
}

/// An alert the doctor has not acted on yet.
fn asking(alert: rules::AllergyAlert) -> AlertView {
    AlertView {
        line_no: i16::try_from(alert.line_no).ok(),
        kind: "allergy".into(),
        severity: alert.severity.as_str().into(),
        message: alert.message,
        action: None,
        override_reason: None,
    }
}

/// A medicine to check before it is on the prescription.
#[derive(Debug, Clone)]
pub struct AllergyCheckItem {
    /// The catalogue entry.
    pub drug_id: Option<Uuid>,
    /// The name as added or typed.
    pub drug_name: String,
}

/// Checks medicines against the patient's recorded allergies as they are added, so the doctor
/// learns before Issue. Writes nothing; Issue checks again.
///
/// # Errors
/// [`AppError::Denied`] without `prescriptions.issue`; [`AppError::NotFound`] for an unknown
/// patient; [`AppError::Invalid`] for too many lines or a blank or long name.
pub async fn check_allergies(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    patient_id: PatientId,
    items: Vec<AllergyCheckItem>,
    allergy_source: &dyn AllergySource,
) -> Result<Vec<AlertView>, AppError> {
    actor.require(Permission::PrescriptionsIssue)?;
    if items.len() > MAX_LINES {
        return Err(AppError::invalid("items", RxError::TooManyLines));
    }
    let names = items
        .iter()
        .map(|item| {
            rules::required_text(&item.drug_name, 200)
                .map(|name| printed_name(&name))
                .map_err(rx("items.drug_name"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    db.scoped(&scope(actor, request_id), async |tx| {
        patients::get(
            tx.conn(),
            patient_id.uuid(),
            actor.reach(Permission::PrescriptionsIssue).member(),
        )
        .await?
        .ok_or(AppError::NotFound("patient"))?;
        let lines: Vec<CheckLine<'_>> = items
            .iter()
            .zip(&names)
            .enumerate()
            .map(|(index, (item, name))| CheckLine {
                line_no: i16::try_from(index + 1).unwrap_or(i16::MAX),
                drug_id: item.drug_id,
                name,
            })
            .collect();
        let alerts = allergy_alerts_for(tx, allergy_source, patient_id, &lines).await?;
        Ok(alerts.into_iter().map(asking).collect())
    })
    .await
}

/// [`issue`] inside the caller's clinic transaction. Nothing is written when it answers
/// `NeedsOverride`, so a caller may go on to other changes only after an `Issued`.
#[expect(
    clippy::too_many_arguments,
    reason = "one transaction, the caller's choices"
)]
pub(crate) async fn issue_in(
    tx: &mut ScopedTx,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PrescriptionId,
    override_reason: Option<&str>,
    notify_patient: bool,
    allergy_source: &dyn AllergySource,
    now: OffsetDateTime,
) -> Result<IssueOutcome, AppError> {
    let override_reason = override_reason.map(str::to_owned);
    let (status, patient_id) = dal::lock(
        tx.conn(),
        id.uuid(),
        actor.reach(Permission::PrescriptionsIssue).member(),
    )
    .await?
    .ok_or(AppError::NotFound("prescription"))?;
    if status != RxStatus::Draft.as_str() {
        return Err(AppError::Conflict(
            "this prescription is already issued or cancelled",
        ));
    }
    let items = dal::items(tx.conn(), id.uuid()).await?;
    if items.is_empty() {
        return Err(AppError::invalid("items", RxError::NoLines));
    }
    let lines: Vec<CheckLine<'_>> = items.iter().map(CheckLine::from).collect();
    let alerts =
        allergy_alerts_for(tx, allergy_source, PatientId::from_uuid(patient_id), &lines).await?;
    if !alerts.is_empty() && override_reason.is_none() {
        return Ok(IssueOutcome::NeedsOverride(
            alerts.into_iter().map(asking).collect(),
        ));
    }
    record_overrides(tx, actor, id, &items, &alerts, override_reason.as_ref()).await?;
    let facts = print_facts(tx, actor, patient_id, now).await?;
    let serial = patients::next_number(tx.conn(), "prescription").await?;
    let number = format!("RX-{serial}");
    let (verify_token, _) = new_token()?;
    dal::issue(
        tx.conn(),
        id.uuid(),
        &dal::IssuedRx {
            number: &number,
            issued_at: now,
            issued_by: actor.membership_id.uuid(),
            override_reason: if alerts.is_empty() {
                None
            } else {
                override_reason.as_deref()
            },
            verify_token: &verify_token,
            letterhead: facts.letterhead,
            doctor: facts.doctor.clone(),
            recipient: facts.recipient,
            footer: facts.footer.as_deref(),
        },
    )
    .await?;
    let sharing = if notify_patient {
        let doctor_name = facts.doctor["name"].as_str().unwrap_or_default();
        share_with_patient(tx, actor, request_id, id, patient_id, doctor_name, now).await?
    } else {
        Sharing::NotSent(NotSent::Declined)
    };
    Ok(IssueOutcome::Issued(
        Box::new(load(tx, id.uuid(), None).await?),
        sharing,
    ))
}

/// Copies a prescription into a new draft that supersedes it.
async fn copy_as_draft(tx: &mut ScopedTx, from: &RxView) -> Result<RxView, AppError> {
    let id = PrescriptionId::new_v7().uuid();
    dal::insert(
        tx.conn(),
        id,
        from.patient.id.uuid(),
        Some(from.id.uuid()),
        &RxHeader {
            encounter_id: from.encounter_id,
            diagnosis_text: from.diagnosis_text.as_deref(),
            advice: from.advice.as_deref(),
            follow_up_on: from.follow_up_on,
            language: &from.language,
        },
        None,
    )
    .await
    .map_err(|error| match error.constraint() {
        Some("prescriptions_supersedes") => {
            AppError::Conflict("this prescription was already reissued")
        }
        _ => error.into(),
    })?;
    let items: Vec<RxItemRow> = from
        .items
        .iter()
        .map(|item| RxItemRow {
            id: Uuid::now_v7(),
            line_no: item.line_no,
            drug_id: item.drug_id,
            drug_name: item.drug_name.clone(),
            strength: item.strength.clone(),
            form: item.form.clone(),
            dose: item.dose.clone(),
            frequency: item.frequency.clone(),
            timing: item.timing.clone(),
            duration_days: item.duration_days,
            instructions: item.instructions.clone(),
        })
        .collect();
    write_items(tx, id, &items).await?;
    load(tx, id, None).await
}

/// Cancels an issued prescription with a reason and, when `reissue`, starts a corrected draft
/// copied from it that supersedes it.
///
/// # Errors
/// [`AppError::Denied`] without `prescriptions.issue`; [`AppError::NotFound`];
/// [`AppError::Conflict`] unless issued; [`AppError::Invalid`] without a reason.
pub async fn cancel(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PrescriptionId,
    reason: &str,
    reissue: bool,
    now: OffsetDateTime,
) -> Result<(RxView, Option<RxView>), AppError> {
    actor.require(Permission::PrescriptionsIssue)?;
    let reason = rules::reason(reason).map_err(rx("reason"))?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let (status, _) = dal::lock(
            tx.conn(),
            id.uuid(),
            actor.reach(Permission::PrescriptionsIssue).member(),
        )
        .await?
        .ok_or(AppError::NotFound("prescription"))?;
        if status != RxStatus::Issued.as_str() {
            return Err(AppError::Conflict(
                "only an issued prescription can be cancelled",
            ));
        }
        dal::cancel(
            tx.conn(),
            id.uuid(),
            &reason,
            now,
            actor.membership_id.uuid(),
        )
        .await?;
        let cancelled = load(tx, id.uuid(), None).await?;
        let draft = if reissue {
            Some(copy_as_draft(tx, &cancelled).await?)
        } else {
            None
        };
        let cancelled = load(tx, id.uuid(), None).await?;
        Ok((cancelled, draft))
    })
    .await
}

async fn record_view(
    tx: &mut ScopedTx,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    view: &RxView,
    action: &str,
) -> Result<(), AppError> {
    let request_text = request_id.map(|id| id.to_string());
    access::record(
        tx.conn(),
        &access::DocumentAccess {
            actor_user_id: Some(actor.user_id.uuid()),
            actor_kind: crate::scope::actor_kind(actor).as_str(),
            patient_id: view.patient.id.uuid(),
            share_link_id: None,
            resource: "prescription",
            resource_id: view.id.uuid(),
            action,
            purpose: actor.access_purpose(),
            request_id: request_text.as_deref(),
        },
    )
    .await?;
    Ok(())
}

/// Opens a prescription with its print data, and writes the access record.
///
/// # Errors
/// [`AppError::Denied`] without `clinical.read`; [`AppError::NotFound`].
pub async fn get(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PrescriptionId,
) -> Result<RxView, AppError> {
    actor.require(Permission::ClinicalRead)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let view = load(
            tx,
            id.uuid(),
            actor.reach(Permission::ClinicalRead).member(),
        )
        .await?;
        record_view(tx, actor, request_id, &view, "view").await?;
        Ok(view)
    })
    .await
}

/// The patient's prescriptions, newest first, without print data reads.
///
/// # Errors
/// [`AppError::Denied`] without `clinical.read`; [`AppError::NotFound`] for an unknown patient.
pub async fn for_patient(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    patient_id: PatientId,
    last_issued_only: bool,
) -> Result<Vec<RxView>, AppError> {
    actor.require(Permission::ClinicalRead)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let reach = actor.reach(Permission::ClinicalRead).member();
        patients::get(tx.conn(), patient_id.uuid(), reach)
            .await?
            .ok_or(AppError::NotFound("patient"))?;
        let rows = dal::prescriptions(
            tx.conn(),
            &RxFilter {
                patient_id: Some(patient_id.uuid()),
                member: reach,
                issued_only: last_issued_only,
                limit: if last_issued_only { 1 } else { 100 },
                ..RxFilter::default()
            },
        )
        .await?;
        let mut views = Vec::with_capacity(rows.len());
        for row in rows {
            views.push(load(tx, row.id, None).await?);
        }
        if let Some(view) = views.first().filter(|_| last_issued_only) {
            record_view(tx, actor, request_id, view, "view").await?;
        }
        Ok(views)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn catalog_drug(id: Uuid, generic: &str, classes: &[&str]) -> dal::DrugRow {
        dal::DrugRow {
            id,
            generic_name: generic.to_owned(),
            brand_name: None,
            strength: "500 mg".to_owned(),
            form: "tablet".to_owned(),
            default_dose: "1 tablet".to_owned(),
            default_frequency: "1-0-1".to_owned(),
            default_timing: None,
            default_duration_days: Some(5),
            allergy_classes: classes.iter().map(|c| (*c).to_owned()).collect(),
        }
    }

    #[test]
    fn allergy_classes_are_resolved_for_unknown_drug_id_and_overridden_name() {
        let unknown_id = Uuid::now_v7();
        let paracetamol_id = Uuid::now_v7();
        let ibuprofen_id = Uuid::now_v7();
        let drugs = vec![
            catalog_drug(paracetamol_id, "Paracetamol", &[]),
            catalog_drug(ibuprofen_id, "Ibuprofen", &["nsaid"]),
        ];
        let amox_classes = vec!["penicillin".to_owned(), "beta_lactam".to_owned()];
        let catalog = vec![rules::CatalogNames {
            generic_name: "Amoxicillin",
            brand_name: Some("Mox 500"),
            allergy_classes: &amox_classes,
        }];
        let lines = vec![
            // Case 1: drug_id is Some(id) but not found in drugs.
            CheckLine {
                line_no: 1,
                drug_id: Some(unknown_id),
                name: "AMOXICILLIN 500 MG",
            },
            // Case 2: drug_id matches Paracetamol, but drug_name was overridden to Amoxicillin.
            CheckLine {
                line_no: 2,
                drug_id: Some(paracetamol_id),
                name: "AMOXICILLIN 500 MG",
            },
            // Case 3: drug_id matches Ibuprofen (nsaid), name overridden to Amoxicillin -> merged.
            CheckLine {
                line_no: 3,
                drug_id: Some(ibuprofen_id),
                name: "MOX 500",
            },
        ];

        let resolved = resolve_classes(&lines, &drugs, &catalog);
        let checked: Vec<CheckedDrug<'_>> = lines
            .iter()
            .zip(&resolved)
            .map(|(line, classes)| CheckedDrug {
                line_no: u16::try_from(line.line_no).unwrap_or(0),
                name: line.name,
                classes,
            })
            .collect();
        let allergies = vec![
            RecordedAllergy {
                substance: "Penicillin".to_owned(),
                severe: true,
            },
            RecordedAllergy {
                substance: "NSAID".to_owned(),
                severe: false,
            },
        ];

        let alerts = rules::allergy_alerts(&checked, &allergies);
        assert!(
            alerts.iter().any(|a| a.line_no == 1),
            "unknown drug_id must still trigger penicillin allergy alert: {alerts:?}"
        );
        assert!(
            alerts.iter().any(|a| a.line_no == 2),
            "overridden drug_name must still trigger penicillin allergy alert: {alerts:?}"
        );
        assert_eq!(
            alerts.iter().filter(|a| a.line_no == 3).count(),
            2,
            "merged classes must trigger both catalogue (NSAID) and name (penicillin) alerts: {alerts:?}"
        );
    }
}
