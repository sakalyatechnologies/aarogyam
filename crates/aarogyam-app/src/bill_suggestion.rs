//! The bill a visit suggests: a Consultation line, then a line for each piece of work charted or
//! done in the visit, priced from the clinic's price list. A staged treatment (root canal,
//! crown) bills each visit's stages; the visit that completes it bills one balance line instead:
//! the treatment's list price less what the patient's other bills already charged for that tooth
//! and treatment. The portal and the phones both start their wrap-up bill from this, so they
//! agree. Nothing is written.

use std::collections::{BTreeMap, HashSet};

use aarogyam_dal::billing::{self as dal, PriceItemRow};
use aarogyam_dal::visits;
use aarogyam_domain::access::ClinicActor;
use aarogyam_domain::clinical::ProcedureStatus;
use aarogyam_domain::dental::{Finding, Tooth};
use aarogyam_domain::dental_terms::{TermKind, completes, seeded_match, stages, treatment_of};
use aarogyam_domain::ids::{EncounterId, ProcedureId, SpecialtyRecordId};
use aarogyam_domain::permission::Permission;
use sakalya_db::Db;
use sakalya_types::Paise;
use uuid::Uuid;

use crate::error::AppError;
use crate::scope::staff_scope as scope;

/// What a suggested line bills.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SuggestionKind {
    /// The visit's consultation.
    Consultation,
    /// Work that has no stages (a filling, an extraction).
    Treatment,
    /// One stage of a staged treatment, in a visit that doesn't complete it.
    Stage,
    /// The rest of a staged treatment's price, in the visit that completes it.
    Balance,
}

impl SuggestionKind {
    /// The wire value.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Consultation => "consultation",
            Self::Treatment => "treatment",
            Self::Stage => "stage",
            Self::Balance => "balance",
        }
    }
}

/// A suggested bill line. Clients send `tooth` and `treatment_code` back on the bill's line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SuggestedLine {
    /// What it bills.
    pub kind: SuggestionKind,
    /// As printed, without the tooth.
    pub description: String,
    /// The tooth, for work on one.
    pub tooth: Option<Tooth>,
    /// The procedure id or finding it bills.
    pub treatment_code: Option<String>,
    /// How many: always 1.
    pub quantity: u32,
    /// The price to charge; none when the list has no price for it.
    pub unit_price: Option<Paise>,
    /// The price list's price, when it has one.
    pub list_price: Option<Paise>,
    /// The price list entry.
    pub price_item_id: Option<Uuid>,
    /// The procedure, for one recorded as done.
    pub procedure_id: Option<ProcedureId>,
    /// GST percentage: the entry's when taxable, else 0.
    pub gst_rate: u32,
    /// On a balance line: what the patient's other bills already charged for it.
    pub billed_before: Option<Paise>,
}

/// One piece of work in the visit.
#[derive(Debug, Clone)]
struct Work {
    tooth: Option<Tooth>,
    /// Seeded procedure id, clinic term id, procedure code or finding.
    code: String,
    label: String,
    /// Not marked in progress.
    finished: bool,
    procedure_id: Option<ProcedureId>,
    recorded_price: Option<Paise>,
}

/// Words that find a price list entry for a treatment by name, when no explicit mapping, code or
/// exact name does.
const WORDS: &[(&str, &[&str])] = &[
    ("root_canal", &["root canal", "rct"]),
    ("crown", &["crown", "cap"]),
    ("filled", &["filling", "restoration"]),
    ("filling", &["filling", "restoration"]),
    ("implant", &["implant"]),
    ("bridge", &["bridge"]),
    ("extraction", &["extraction"]),
    ("veneer", &["veneer"]),
];

fn is_stage_code(code: Option<&str>) -> bool {
    code.is_some_and(|code| {
        stages()
            .values()
            .any(|steps| steps.iter().any(|s| s == code))
    })
}

/// The active price list entry for a code: by explicit `treatment_code` ("Bills as"), then by
/// `code`, then a unique exact name, then (for a few treatments) a name holding a known word,
/// never a stage's entry or one explicitly mapped to another treatment.
fn price_for<'a>(prices: &'a [PriceItemRow], code: &str, label: &str) -> Option<&'a PriceItemRow> {
    let active = || prices.iter().filter(|p| p.active);
    if let Some(item) = active().find(|p| p.treatment_code.as_deref() == Some(code)) {
        return Some(item);
    }
    if let Some(item) = active().find(|p| p.code.as_deref() == Some(code)) {
        return Some(item);
    }
    let unmapped_or_same = |p: &&PriceItemRow| {
        p.treatment_code
            .as_deref()
            .is_none_or(|mapped| mapped == code)
    };
    let named: Vec<_> = active()
        .filter(unmapped_or_same)
        .filter(|p| p.name.trim().eq_ignore_ascii_case(label.trim()))
        .collect();
    if let [one] = named.as_slice() {
        return Some(one);
    }
    let words = WORDS.iter().find(|(c, _)| *c == code)?.1;
    active().filter(unmapped_or_same).find(|p| {
        let name = p.name.to_lowercase();
        !is_stage_code(p.treatment_code.as_deref().or(p.code.as_deref()))
            && words.iter().any(|w| name.contains(w))
    })
}

fn gst_of(item: &PriceItemRow) -> u32 {
    if item.taxable {
        u32::try_from(item.tax_rate_bps / 100).unwrap_or(0)
    } else {
        0
    }
}

fn is_consultation(item: &PriceItemRow) -> bool {
    item.active
        && (item.category.as_deref() == Some("consultation")
            || item.name.to_lowercase().contains("consultation"))
}

fn label_of(code: &str) -> String {
    seeded_match(TermKind::Procedure, code).map_or_else(
        || {
            let text = code.replace('_', " ");
            let mut chars = text.chars();
            chars.next().map_or_else(String::new, |first| {
                first.to_uppercase().chain(chars).collect()
            })
        },
        |term| term.label.clone(),
    )
}

/// Normalizes a treatment or procedure code into the wire/DB `treatment_code` format
/// (`^[a-z0-9][a-z0-9_-]{0,79}$`), returning `None` if nothing valid remains.
fn normalize_treatment_code(raw: &str) -> Option<String> {
    let mut out = String::with_capacity(raw.len().min(80));
    let mut prev_sep = false;
    for ch in raw.trim().chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_lowercase() || lower.is_ascii_digit() {
            out.push(lower);
            prev_sep = false;
        } else if lower == '-' || lower == '_' || ch.is_whitespace() {
            if !out.is_empty() && !prev_sep {
                out.push(if lower == '-' { '-' } else { '_' });
                prev_sep = true;
            }
        } else if !out.is_empty() && !prev_sep {
            out.push('_');
            prev_sep = true;
        }
        if out.len() >= 80 {
            break;
        }
    }
    while out.ends_with('_') || out.ends_with('-') {
        out.pop();
    }
    let first_ok = out
        .bytes()
        .next()
        .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    first_ok.then_some(out)
}

fn line_for(work: &Work, prices: &[PriceItemRow], kind: SuggestionKind) -> SuggestedLine {
    let item = price_for(prices, &work.code, &work.label);
    let list_price = item.map(|i| Paise::new(i.price_paise));
    SuggestedLine {
        kind,
        description: work.label.clone(),
        tooth: work.tooth,
        treatment_code: normalize_treatment_code(&work.code),
        quantity: 1,
        unit_price: work.recorded_price.or(list_price),
        list_price,
        price_item_id: item.map(|i| i.id),
        procedure_id: work.procedure_id,
        gst_rate: item.map_or(0, gst_of),
        billed_before: None,
    }
}

/// Whether `work` completes staged treatment `parent`: its completing stage, or the treatment
/// itself marked finished.
fn completes_treatment(work: &Work, parent: &str) -> bool {
    completes()
        .get(parent)
        .is_some_and(|step| *step == work.code)
        || (work.code == parent && work.finished)
}

/// Whether `code` is folded into `parent`'s balance: the treatment itself or a stage up to the
/// completing one. Later stages (POR after obturation) are billed on their own.
fn folds_into(code: &str, parent: &str) -> bool {
    if code == parent {
        return true;
    }
    let Some(steps) = stages().get(parent) else {
        return false;
    };
    let last = completes()
        .get(parent)
        .and_then(|step| steps.iter().position(|s| s == step))
        .unwrap_or(steps.len().saturating_sub(1));
    steps
        .iter()
        .position(|s| s == code)
        .is_some_and(|at| at <= last)
}

/// The suggestion, from the visit's work, the price list and what other bills charged per
/// tooth and treatment code.
fn suggest(
    works: &[Work],
    prices: &[PriceItemRow],
    billed: &BTreeMap<(u8, String), i64>,
) -> Vec<SuggestedLine> {
    let consultation = prices.iter().find(|p| is_consultation(p));
    let fee = consultation.map(|i| Paise::new(i.price_paise));
    let mut lines = vec![SuggestedLine {
        kind: SuggestionKind::Consultation,
        description: "Consultation".to_owned(),
        tooth: None,
        treatment_code: None,
        quantity: 1,
        unit_price: fee,
        list_price: fee,
        price_item_id: consultation.map(|i| i.id),
        procedure_id: None,
        gst_rate: consultation.map_or(0, gst_of),
        billed_before: None,
    }];
    // Staged treatments this visit completes, per tooth, with their list price.
    let mut completed: Vec<(Tooth, &'static str, &PriceItemRow)> = Vec::new();
    for work in works {
        let (Some(tooth), Some(parent)) = (work.tooth, treatment_of(&work.code)) else {
            continue;
        };
        if !completes_treatment(work, parent)
            || completed.iter().any(|c| c.0 == tooth && c.1 == parent)
        {
            continue;
        }
        if let Some(item) = price_for(prices, parent, &label_of(parent)) {
            completed.push((tooth, parent, item));
        }
    }
    let mut balanced: Vec<(Tooth, &'static str)> = Vec::new();
    for work in works {
        let parent = treatment_of(&work.code);
        let done = work.tooth.zip(parent).and_then(|(tooth, parent)| {
            completed
                .iter()
                .find(|c| c.0 == tooth && c.1 == parent && folds_into(&work.code, parent))
        });
        if let Some(&(tooth, parent, item)) = done {
            if balanced.contains(&(tooth, parent)) {
                continue;
            }
            balanced.push((tooth, parent));
            // Only subtract amounts from stages/work folded into this treatment's balance —
            // never post-completion stages like POR that are billed separately.
            let family = |code: &str| folds_into(code, parent);
            let before: i64 = billed
                .iter()
                .filter(|((t, code), _)| *t == tooth.number() && family(code))
                .map(|(_, paise)| *paise)
                .sum();
            let list = item.price_paise;
            let label = label_of(parent);
            lines.push(SuggestedLine {
                kind: SuggestionKind::Balance,
                description: if before > 0 {
                    format!("{label} – balance")
                } else {
                    label
                },
                tooth: Some(tooth),
                treatment_code: Some(parent.to_owned()),
                quantity: 1,
                unit_price: Some(Paise::new((list - before).max(0))),
                list_price: Some(Paise::new(list)),
                price_item_id: Some(item.id),
                procedure_id: None,
                gst_rate: gst_of(item),
                billed_before: Some(Paise::new(before)),
            });
            continue;
        }
        if parent.is_some_and(|p| p != work.code) {
            lines.push(line_for(work, prices, SuggestionKind::Stage));
        } else {
            lines.push(treatment_line(work, prices, billed));
        }
    }
    lines
}

/// Work without stages (or a staged treatment charted without one), by the same rule as a
/// root canal: in progress, a blank line the clinician prices for what was done; finished, its
/// price less what the patient's other bills already charged for that tooth and code.
fn treatment_line(
    work: &Work,
    prices: &[PriceItemRow],
    billed: &BTreeMap<(u8, String), i64>,
) -> SuggestedLine {
    let mut line = line_for(work, prices, SuggestionKind::Treatment);
    if !work.finished {
        line.unit_price = None;
        return line;
    }
    let before = work
        .tooth
        .and_then(|tooth| billed.get(&(tooth.number(), work.code.clone())))
        .copied()
        .unwrap_or(0);
    if before > 0
        && let Some(price) = line.unit_price
    {
        line.kind = SuggestionKind::Balance;
        line.description = format!("{} – balance", line.description);
        line.unit_price = Some(Paise::new((price.get() - before).max(0)));
        line.billed_before = Some(Paise::new(before));
    }
    line
}

/// The visit's work: its chart entries that record a procedure done here (excluding entries
/// corrected to another tooth, cleared to `sound`, changed to `elsewhere`, or replaced by a
/// non-stage correction in the same visit, while preserving same-visit stage progressions such as
/// access opening -> BMP -> obturation -> POR), then its procedures done — merging `procedure_id`
/// and `recorded_price` onto matching charted work so neither linkage nor custom pricing is lost.
fn works_of(
    entries: &[crate::chart::ChartEntryView],
    procedures: Vec<crate::treatment::ProcedureView>,
) -> Vec<Work> {
    let is_stage_progression =
        |prev: &crate::chart::ChartEntryView, later: &crate::chart::ChartEntryView| -> bool {
            if later.tooth != prev.tooth || later.elsewhere || later.finding == Finding::Sound {
                return false;
            }
            let (Some(p1), Some(p2)) = (prev.procedure.as_ref(), later.procedure.as_ref()) else {
                return false;
            };
            if p1.id == p2.id {
                return false;
            }
            matches!(
                (treatment_of(&p1.id), treatment_of(&p2.id)),
                (Some(parent1), Some(parent2)) if parent1 == parent2
            )
        };
    // Entries superseded by a later entry in this visit are excluded UNLESS that later entry is
    // a stage progression of the same staged treatment on the same tooth (e.g. access opening -> BMP).
    let replaced_by_correction: HashSet<SpecialtyRecordId> = entries
        .iter()
        .filter_map(|later| {
            let prev_id = later.supersedes_id?;
            let prev = entries.iter().find(|e| e.id == prev_id)?;
            (!is_stage_progression(prev, later)).then_some(prev_id)
        })
        .collect();
    // Superseded entries that were cleared (`sound`) or marked `elsewhere` by a later entry on
    // the same tooth (matching surface, or whole-tooth clearing any surface) are excluded.
    let cleared_index = |idx: usize, entry: &crate::chart::ChartEntryView| -> bool {
        if entry.status != "superseded" {
            return false;
        }
        entries[idx + 1..].iter().any(|later| {
            later.status != "entered_in_error"
                && later.tooth == entry.tooth
                && (later.surface == entry.surface || later.surface.is_none())
                && (later.finding == Finding::Sound || later.elsewhere)
        })
    };

    let mut works: Vec<Work> = Vec::new();
    for (idx, entry) in entries.iter().enumerate() {
        if entry.status == "entered_in_error"
            || entry.elsewhere
            || replaced_by_correction.contains(&entry.id)
            || cleared_index(idx, entry)
        {
            continue;
        }
        // A finding with no procedure is work found already there ("done before"), not done
        // today: an exam charting old fillings bills nothing.
        let Some(term) = entry.procedure.as_ref() else {
            continue;
        };
        let work = Work {
            tooth: Some(entry.tooth),
            code: term.id.clone(),
            label: term.label.clone(),
            finished: !entry.in_progress,
            procedure_id: None,
            recorded_price: None,
        };
        if let Some(existing) = works
            .iter_mut()
            .find(|w| w.tooth == work.tooth && w.code == work.code)
        {
            *existing = work;
        } else {
            works.push(work);
        }
    }
    for done in procedures {
        if done.status != ProcedureStatus::Done || done.work.name.trim().is_empty() {
            continue;
        }
        let label = done.work.name.trim().to_owned();
        let raw_code = done
            .work
            .code
            .map_or_else(|| label.to_lowercase(), |(_, code)| code);
        let code = normalize_treatment_code(&raw_code).unwrap_or(raw_code);
        let existing = works.iter_mut().find(|w| {
            w.tooth == done.work.tooth
                && (w.code == code
                    || normalize_treatment_code(&w.code).as_deref() == Some(code.as_str())
                    || w.label.trim().eq_ignore_ascii_case(&label))
        });
        if let Some(existing) = existing {
            if existing.procedure_id.is_none() {
                existing.procedure_id = Some(done.id);
            }
            if existing.recorded_price.is_none() {
                existing.recorded_price = done.price;
            }
        } else {
            works.push(Work {
                tooth: done.work.tooth,
                code,
                label,
                finished: true,
                procedure_id: Some(done.id),
                recorded_price: done.price,
            });
        }
    }
    works.sort_by_key(|w| w.tooth.map_or(u8::MAX, Tooth::number));
    works
}

/// The bill `visit_id` suggests. Needs `clinical.read` (over the visit) or `billing.read`.
///
/// # Errors
/// [`AppError::Denied`] without either permission; [`AppError::NotFound`] when the visit isn't
/// in this clinic or within the member's reach.
pub async fn for_visit(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    visit_id: EncounterId,
) -> Result<Vec<SuggestedLine>, AppError> {
    let reach = if actor.require(Permission::ClinicalRead).is_ok() {
        actor.reach(Permission::ClinicalRead)
    } else {
        actor.require(Permission::BillingRead)?;
        actor.reach(Permission::BillingRead)
    };
    db.scoped(&scope(actor, request_id), async |tx| {
        let visit = visits::get_encounter(tx.conn(), visit_id.uuid(), false, reach.member())
            .await?
            .ok_or(AppError::NotFound("visit"))?;
        let entries = crate::chart::of_visit(tx, visit.id).await?;
        let procedures = crate::treatment::of_visit(tx, visit.id).await?;
        let prices = dal::price_items(tx.conn()).await?;
        let billed = dal::billed_per_tooth(tx.conn(), visit.patient_id, visit.id)
            .await?
            .into_iter()
            .filter_map(|(tooth, code, paise)| Some(((u8::try_from(tooth).ok()?, code), paise)))
            .collect();
        Ok(suggest(&works_of(&entries, procedures), &prices, &billed))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(code: Option<&str>, name: &str, paise: i64) -> PriceItemRow {
        PriceItemRow {
            id: Uuid::now_v7(),
            code: code.map(str::to_owned),
            name: name.to_owned(),
            category: None,
            treatment_code: None,
            sac_hsn: None,
            price_paise: paise,
            taxable: false,
            tax_rate_bps: 0,
            active: true,
        }
    }

    fn mapped(code: Option<&str>, treatment_code: &str, name: &str, paise: i64) -> PriceItemRow {
        PriceItemRow {
            treatment_code: Some(treatment_code.to_owned()),
            ..item(code, name, paise)
        }
    }

    fn work(tooth: u8, code: &str, finished: bool) -> Work {
        Work {
            tooth: Some(Tooth::new(i64::from(tooth)).unwrap()),
            code: code.to_owned(),
            label: label_of(code),
            finished,
            procedure_id: None,
            recorded_price: None,
        }
    }

    fn prices() -> Vec<PriceItemRow> {
        vec![
            item(None, "Consultation", 30_000),
            item(None, "Root Canal Treatment", 600_000),
            item(Some("rct_access_opening"), "Access opening", 150_000),
            item(Some("rct_bmp"), "BMP", 200_000),
            item(Some("post_obturation_restoration"), "POR", 80_000),
        ]
    }

    #[test]
    fn a_visit_that_does_not_complete_bills_its_stages() {
        let lines = suggest(
            &[
                work(36, "rct_access_opening", false),
                work(36, "rct_bmp", false),
            ],
            &prices(),
            &BTreeMap::new(),
        );
        let kinds: Vec<_> = lines.iter().map(|l| l.kind).collect();
        assert_eq!(
            kinds,
            [
                SuggestionKind::Consultation,
                SuggestionKind::Stage,
                SuggestionKind::Stage
            ]
        );
        assert_eq!(lines[0].unit_price, Some(Paise::new(30_000)));
        assert_eq!(lines[1].unit_price, Some(Paise::new(150_000)));
        assert_eq!(lines[2].treatment_code.as_deref(), Some("rct_bmp"));
    }

    #[test]
    fn the_completing_visit_bills_the_balance_and_later_stages_apart() {
        let mut billed = BTreeMap::new();
        billed.insert((36, "rct_access_opening".to_owned()), 150_000);
        billed.insert((36, "rct_bmp".to_owned()), 200_000);
        billed.insert((46, "rct_bmp".to_owned()), 999_999);
        let lines = suggest(
            &[
                work(36, "rct_obturation", true),
                work(36, "post_obturation_restoration", true),
            ],
            &prices(),
            &billed,
        );
        assert_eq!(lines.len(), 3, "{lines:?}");
        let balance = &lines[1];
        assert_eq!(balance.kind, SuggestionKind::Balance);
        assert_eq!(balance.description, "Root canal treatment – balance");
        assert_eq!(balance.treatment_code.as_deref(), Some("root_canal"));
        assert_eq!(balance.billed_before, Some(Paise::new(350_000)));
        assert_eq!(balance.unit_price, Some(Paise::new(250_000)));
        assert_eq!(lines[2].kind, SuggestionKind::Stage);
        assert_eq!(lines[2].unit_price, Some(Paise::new(80_000)));
    }

    #[test]
    fn a_one_sitting_treatment_bills_the_full_price_and_never_below_zero() {
        let lines = suggest(
            &[
                work(11, "rct_access_opening", true),
                work(11, "rct_obturation", true),
            ],
            &prices(),
            &BTreeMap::new(),
        );
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[1].description, "Root canal treatment");
        assert_eq!(lines[1].unit_price, Some(Paise::new(600_000)));

        let mut billed = BTreeMap::new();
        billed.insert((11, "root_canal".to_owned()), 700_000);
        let lines = suggest(&[work(11, "root_canal", true)], &prices(), &billed);
        assert_eq!(lines[1].unit_price, Some(Paise::new(0)));
    }

    #[test]
    fn without_a_treatment_price_the_stages_stay_and_unpriced_work_has_no_price() {
        let no_parent: Vec<_> = prices()
            .into_iter()
            .filter(|p| p.name != "Root Canal Treatment")
            .collect();
        let lines = suggest(
            &[work(36, "rct_obturation", true)],
            &no_parent,
            &BTreeMap::new(),
        );
        assert_eq!(lines[1].kind, SuggestionKind::Stage);
        assert_eq!(lines[1].unit_price, None);

        let lines = suggest(&[work(21, "veneer", true)], &[], &BTreeMap::new());
        assert_eq!(lines[0].unit_price, None);
        assert_eq!(lines[1].kind, SuggestionKind::Treatment);
        assert_eq!(lines[1].description, "Veneer");
    }

    #[test]
    fn an_in_progress_root_canal_entry_does_not_complete_it_and_is_priced_by_hand() {
        let lines = suggest(
            &[work(36, "root_canal", false)],
            &prices(),
            &BTreeMap::new(),
        );
        assert_eq!(lines[1].kind, SuggestionKind::Treatment);
        assert_eq!(lines[1].unit_price, None);
        assert_eq!(lines[1].list_price, Some(Paise::new(600_000)));
    }

    #[test]
    fn work_without_stages_bills_its_visits_then_the_balance_when_finished() {
        let mut prices = prices();
        prices.push(item(None, "Dental implant", 3_000_000));
        // In progress: blank, for the clinician to price what was done.
        let lines = suggest(&[work(17, "implant", false)], &prices, &BTreeMap::new());
        assert_eq!(lines[1].kind, SuggestionKind::Treatment);
        assert_eq!(lines[1].unit_price, None);
        assert_eq!(lines[1].list_price, Some(Paise::new(3_000_000)));
        // Finished after 10,000 was billed on this tooth: the balance.
        let mut billed = BTreeMap::new();
        billed.insert((17, "implant".to_owned()), 1_000_000);
        billed.insert((16, "implant".to_owned()), 2_500_000);
        let lines = suggest(&[work(17, "implant", true)], &prices, &billed);
        assert_eq!(lines[1].kind, SuggestionKind::Balance);
        assert_eq!(lines[1].description, "Implant – balance");
        assert_eq!(lines[1].unit_price, Some(Paise::new(2_000_000)));
        assert_eq!(lines[1].billed_before, Some(Paise::new(1_000_000)));
        // Nothing billed before on a tooth: the full price, an ordinary line.
        let lines = suggest(&[work(15, "implant", true)], &prices, &billed);
        assert_eq!(lines[1].kind, SuggestionKind::Treatment);
        assert_eq!(lines[1].unit_price, Some(Paise::new(3_000_000)));
    }

    #[test]
    fn explicit_bills_as_mapping_prices_custom_codes_and_never_hijacks_word_fallback() {
        let custom_prices = vec![
            item(Some("CONS"), "Consultation", 30_000),
            mapped(
                Some("RCT-AO"),
                "rct_access_opening",
                "RCT Sitting 1 (Opening)",
                150_000,
            ),
            mapped(Some("RCT-FULL"), "root_canal", "Endo Package", 650_000),
            mapped(Some("VEN"), "veneer", "Smile Laminate", 900_000),
        ];

        // Stage and veneer match via treatment_code even with custom codes and custom names.
        let lines = suggest(
            &[
                work(11, "veneer", true),
                work(36, "rct_access_opening", false),
            ],
            &custom_prices,
            &BTreeMap::new(),
        );
        assert_eq!(lines[1].description, "Veneer");
        assert_eq!(lines[1].unit_price, Some(Paise::new(900_000)));
        assert_eq!(lines[2].kind, SuggestionKind::Stage);
        assert_eq!(lines[2].unit_price, Some(Paise::new(150_000)));

        // Completing visit resolves parent root_canal via explicit mapping and computes balance.
        let mut billed = BTreeMap::new();
        billed.insert((36, "rct_access_opening".to_owned()), 150_000);
        let lines = suggest(&[work(36, "rct_obturation", true)], &custom_prices, &billed);
        assert_eq!(lines[1].kind, SuggestionKind::Balance);
        assert_eq!(lines[1].unit_price, Some(Paise::new(500_000)));

        // If only the mapped stage item exists (whose name contains "RCT"), word fallback for
        // parent `root_canal` must NOT hijack it.
        let stage_only = vec![mapped(
            Some("RCT-AO"),
            "rct_access_opening",
            "RCT Sitting 1",
            150_000,
        )];
        let lines = suggest(
            &[work(36, "rct_obturation", true)],
            &stage_only,
            &BTreeMap::new(),
        );
        assert_eq!(lines[1].kind, SuggestionKind::Stage);
        assert_eq!(lines[1].unit_price, None);
    }

    #[test]
    fn earlier_post_obturation_restoration_is_not_deducted_from_root_canal_balance() {
        let mut billed = BTreeMap::new();
        billed.insert((36, "rct_access_opening".to_owned()), 150_000);
        billed.insert((36, "post_obturation_restoration".to_owned()), 80_000);
        let lines = suggest(&[work(36, "rct_obturation", true)], &prices(), &billed);
        assert_eq!(lines[1].kind, SuggestionKind::Balance);
        assert_eq!(lines[1].billed_before, Some(Paise::new(150_000)));
        assert_eq!(lines[1].unit_price, Some(Paise::new(450_000)));
    }

    #[test]
    fn treatment_code_is_normalized_for_uncoded_and_uppercase_procedures() {
        let uncoded = Work {
            tooth: Some(Tooth::new(36).unwrap()),
            code: "Composite Filling (MOD)".to_owned(),
            label: "Composite Filling (MOD)".to_owned(),
            finished: true,
            procedure_id: None,
            recorded_price: Some(Paise::new(180_000)),
        };
        let uppercase = Work {
            tooth: Some(Tooth::new(46).unwrap()),
            code: "D2391".to_owned(),
            label: "Resin filling".to_owned(),
            finished: true,
            procedure_id: None,
            recorded_price: Some(Paise::new(120_000)),
        };
        let lines = suggest(&[uncoded, uppercase], &prices(), &BTreeMap::new());
        assert_eq!(
            lines[1].treatment_code.as_deref(),
            Some("composite_filling_mod")
        );
        assert_eq!(lines[2].treatment_code.as_deref(), Some("d2391"));
    }
}
