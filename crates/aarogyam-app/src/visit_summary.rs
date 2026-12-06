//! Links to a visit summary: the clinic makes one for a visit, and the patient opens it on the
//! clinic's host with the PIN (the same token and PIN as prescription links, limited the same
//! way). The summary shows only what the patient should take away: why they came, the treatments
//! done, the plan (with estimates unless the clinic hides them), the medicines, care at home, the
//! follow-up date, the clinic's phone and where to book. Never notes, findings, images, other
//! staff or other visits. Making a link and opening it are written to the access record.

use aarogyam_dal::visit_messages as extras_dal;
use aarogyam_dal::visit_plan_responses as answers;
use aarogyam_dal::visit_summaries as dal;
use aarogyam_dal::{access, patients, prescriptions as links, visits};
use aarogyam_domain::access::ClinicActor;
use aarogyam_domain::dental::Tooth;
use aarogyam_domain::ids::{ClinicId, EncounterId, ShareLinkId};
use aarogyam_domain::permission::Permission;
use aarogyam_domain::share::LinkState;
use aarogyam_domain::visit_message::{self as message, Aftercare, PlanChoice, aftercare};
use sakalya_db::{Db, ScopedTx};
use sakalya_types::Paise;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::clock::clinic_today;
use crate::error::AppError;
use crate::patient_message::{self as plan_source, PlanItem};
use crate::scope::{PATIENT, public_scope, staff_scope};
use crate::share::{NewLink, ShareOptions, new_pin, pin_hash};
use crate::tokens::{hash_token, new_token};

/// A new link to a visit summary: the token for the URL and the PIN to tell the patient, shown
/// once.
#[derive(Debug, Clone)]
pub struct NewVisitLink {
    /// The link, token and PIN as for any share link.
    pub link: NewLink,
    /// How it was marked as handed over.
    pub channel: aarogyam_domain::share::ShareChannel,
}

/// Makes a link to a visit's summary. The visit may be open or closed. No message is queued:
/// the caller hands the link over (the thank-you message is a separate step).
///
/// # Errors
/// [`AppError::Denied`] without `clinical.write`; [`AppError::NotFound`] for a visit out of
/// reach; [`AppError::Invalid`] for a bad channel or lifetime.
pub async fn create(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    visit_id: EncounterId,
    options: ShareOptions,
    now: OffsetDateTime,
) -> Result<NewVisitLink, AppError> {
    actor.require(Permission::ClinicalWrite)?;
    db.scoped(&staff_scope(actor, request_id), async |tx| {
        let visit = visits::get_encounter(
            tx.conn(),
            visit_id.uuid(),
            false,
            actor.reach(Permission::ClinicalWrite).member(),
        )
        .await?
        .ok_or(AppError::NotFound("visit"))?;
        create_in(
            tx,
            actor,
            request_id,
            visit.id,
            visit.patient_id,
            options,
            now,
        )
        .await
    })
    .await
}

/// Makes the link inside the caller's transaction, for a visit the caller already checked (the
/// automatic summary message when a visit closes, `crate::auto_messages`).
///
/// # Errors
/// [`AppError::Db`] on database failures.
pub(crate) async fn create_in(
    tx: &mut ScopedTx,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    visit_id: Uuid,
    patient_id: Uuid,
    options: ShareOptions,
    now: OffsetDateTime,
) -> Result<NewVisitLink, AppError> {
    let (token, token_hash) = new_token()?;
    let pin = new_pin()?;
    let id = ShareLinkId::new_v7();
    let expires_at = now + options.lifetime;
    dal::insert(
        tx.conn(),
        &dal::NewVisitLink {
            id: id.uuid(),
            token_hash: &token_hash,
            pin_hash: &pin_hash(&token, &pin),
            patient_id,
            encounter_id: visit_id,
            channel: options.channel.as_str(),
            expires_at,
        },
    )
    .await?;
    let request_text = request_id.map(|id| id.to_string());
    access::record(
        tx.conn(),
        &access::DocumentAccess {
            actor_user_id: Some(actor.user_id.uuid()),
            actor_kind: crate::scope::actor_kind(actor).as_str(),
            patient_id,
            share_link_id: Some(id.uuid()),
            resource: "visit",
            resource_id: visit_id,
            action: "share",
            purpose: actor.access_purpose(),
            request_id: request_text.as_deref(),
        },
    )
    .await?;
    Ok(NewVisitLink {
        link: NewLink {
            id,
            token,
            pin,
            expires_at,
        },
        channel: options.channel,
    })
}

/// A line of today's bill.
#[derive(Debug, Clone)]
pub struct PageBillLine {
    /// As printed on the bill.
    pub description: String,
    /// The tooth it charges for, when the line names one.
    pub tooth: Option<Tooth>,
    /// How many.
    pub quantity: i32,
    /// The line's amount with tax (a preview while the bill is a draft).
    pub amount: Paise,
}

/// Today's bill as the patient sees it: lines, total, and what is paid and still to pay.
#[derive(Debug, Clone)]
pub struct PageBill {
    /// `draft` (the clinic may still change it) or `issued`.
    pub status: &'static str,
    /// The bill's number, once issued.
    pub number: Option<String>,
    /// Lines, in order.
    pub lines: Vec<PageBillLine>,
    /// The total.
    pub total: Paise,
    /// Subtotal before discount and tax.
    pub subtotal: Paise,
    /// Total discount applied.
    pub discount: Paise,
    /// Total tax applied.
    pub tax: Paise,
    /// Paid so far.
    pub paid: Paise,
    /// Still to pay.
    pub balance: Paise,
}

impl From<crate::billing::InvoiceView> for PageBill {
    fn from(bill: crate::billing::InvoiceView) -> Self {
        let balance = bill.to_pay();
        Self {
            status: bill.status.as_str(),
            number: bill.number,
            lines: bill
                .lines
                .into_iter()
                .map(|line| PageBillLine {
                    description: without_tooth(&line.description, line.tooth),
                    tooth: line.tooth,
                    quantity: line.quantity,
                    amount: line.amounts.total,
                })
                .collect(),
            total: bill.amounts.total,
            subtotal: bill.amounts.subtotal,
            discount: bill.amounts.discount,
            tax: bill.amounts.tax,
            paid: bill.paid,
            balance,
        }
    }
}

/// A bill line's description without a trailing "(tooth 36)" or "(36)" naming its own tooth:
/// the page shows the tooth apart.
fn without_tooth(description: &str, tooth: Option<Tooth>) -> String {
    let Some(tooth) = tooth else {
        return description.to_owned();
    };
    let n = tooth.number();
    [format!(" (tooth {n})"), format!(" ({n})")]
        .iter()
        .find_map(|suffix| description.strip_suffix(suffix.as_str()))
        .filter(|rest| !rest.trim().is_empty())
        .map_or_else(|| description.to_owned(), |rest| rest.trim_end().to_owned())
}

/// A treatment done in the visit.
#[derive(Debug, Clone)]
pub struct Treatment {
    /// What was done, such as "Root canal treatment".
    pub name: String,
    /// The tooth, when it concerns one.
    pub tooth: Option<Tooth>,
}

/// A medicine prescribed in the visit.
#[derive(Debug, Clone)]
pub struct Medicine {
    /// Generic name.
    pub generic: String,
    /// Strength, such as `500 mg`.
    pub strength: Option<String>,
    /// Dosage form, such as `tablet` or `mouthwash`.
    pub form: Option<String>,
    /// Dose per intake, such as `1 tab`.
    pub dose: Option<String>,
    /// How often, such as `1-0-1`.
    pub frequency: String,
    /// When to take it, such as `after_food`.
    pub timing: Option<String>,
    /// For how many days.
    pub days: Option<u16>,
    /// Special instructions for the patient.
    pub instructions: Option<String>,
}

/// Care at home after one of today's treatments.
#[derive(Debug, Clone, Copy)]
pub struct Care {
    /// The aftercare key, such as `extraction`.
    pub key: &'static str,
    /// What to do.
    pub care: &'static Aftercare,
}

/// One of the patient's live offers or rewards, as the page shows it.
#[derive(Debug, Clone)]
pub struct PageOffer {
    /// The code, `K7QM-4XRD`. Shown to the patient it belongs to, on a `no-store` response.
    pub code: String,
    /// `patient_offer` or `referrer_reward`.
    pub purpose: &'static str,
    /// `percent_bps` or `fixed`.
    pub kind: &'static str,
    /// Basis points or paise.
    pub value: i64,
    /// The cap on a percentage, in paise.
    pub max_discount_paise: Option<i64>,
    /// The value in words, with its cap.
    pub words: Option<String>,
    /// What it is for: "the next treatment" or "the crown on 21".
    pub target: Option<String>,
    /// The last day.
    pub valid_to: Date,
}

/// The patient's referral code, for "Share with a friend".
#[derive(Debug, Clone)]
pub struct PageReferral {
    /// The code.
    pub code: String,
    /// `percent_bps` or `fixed`.
    pub kind: &'static str,
    /// Basis points or paise: what the friend gets.
    pub value: i64,
    /// The cap on a percentage, in paise.
    pub max_discount_paise: Option<i64>,
    /// What the friend gets in words.
    pub words: Option<String>,
    /// The last day.
    pub valid_to: Date,
    /// The text to share: clinic, friend's value, code, last day and the booking address.
    /// No patient name and no health data. None when the clinic has no booking page.
    pub share_text: Option<String>,
}

/// What an opened visit link shows.
#[derive(Debug, Clone)]
pub struct Summary {
    /// The patient's live offers and rewards.
    pub offers: Vec<PageOffer>,
    /// The patient's referral code.
    pub referral: Option<PageReferral>,
    /// The clinic's name.
    pub clinic_name: String,
    /// The patient's name.
    pub patient_name: String,
    /// The visit's readable number, such as `V-318`.
    pub visit_number: String,
    /// The clinic day of the visit.
    pub visited_on: Date,
    /// The doctor's name.
    pub doctor_name: Option<String>,
    /// The treatments done, in the order they were recorded.
    pub treatments: Vec<Treatment>,
    /// When the next follow-up falls due, if one is planned.
    pub follow_up_on: Option<Date>,
    /// The next booked or confirmed appointment for the patient, if one exists.
    pub next_booked_at: Option<OffsetDateTime>,
    /// The clinic's verified portal host, which serves the booking page at `/book`.
    pub booking_host: Option<String>,
    /// When the link stops working.
    pub expires_at: OffsetDateTime,
    /// Why the patient came.
    pub chief_complaint: Option<String>,
    /// What is still to be done; estimates left out when the clinic hides them
    /// (`billing.patient_estimates`).
    pub plan: Vec<PlanItem>,
    /// The medicines of the visit's issued prescriptions.
    pub medicines: Vec<Medicine>,
    /// Care at home after today's treatments, most important first.
    pub aftercare: Vec<Care>,
    /// The clinic's phone (the visit branch's, else the default branch's).
    pub clinic_phone: Option<String>,
    /// The visit doctor's practitioner record, for booking.
    pub practitioner_id: Option<Uuid>,
    /// The mouth snapshot (section 1.12 of the visit story v2 design): the same allowlisted
    /// shape the doctor's Present mode shows.
    pub chart: Option<aarogyam_domain::mouth::MouthSnapshot>,
    /// The visit's bill, when it has one that isn't void.
    pub bill: Option<PageBill>,
    /// "Options we discussed": only the rows the doctor ticked for the patient (Show patient
    /// slice 2f). A price only when the clinic shows prices.
    pub discussed: Vec<aarogyam_domain::present_discussion::SharedDiscussion>,
}

/// The patient's live offers and referral for the page, with the text to share.
async fn page_offers(
    tx: &mut ScopedTx,
    patient_id: Uuid,
    today: Date,
    clinic_name: &str,
    booking_host: Option<&str>,
) -> Result<(Vec<PageOffer>, Option<PageReferral>), AppError> {
    let codes = crate::promo::page_codes(tx, patient_id, today).await?;
    let offers = codes
        .offers
        .iter()
        .map(|code| PageOffer {
            code: code.code.clone(),
            purpose: code.purpose.as_str(),
            kind: code.kind.as_str(),
            value: code.value,
            max_discount_paise: code.max_discount_paise,
            words: message::discount_words(code.discount()),
            target: message::offer_target_words(code.target()),
            valid_to: code.valid_to,
        })
        .collect();
    let referral = codes.referral.as_ref().map(|code| PageReferral {
        code: code.code.clone(),
        kind: code.kind.as_str(),
        value: code.value,
        max_discount_paise: code.max_discount_paise,
        words: message::discount_words(code.discount()),
        valid_to: code.valid_to,
        share_text: booking_host.and_then(|host| {
            message::referral_share_text(
                clinic_name,
                code.discount(),
                &code.code,
                code.valid_to,
                &format!("https://{host}/book"),
            )
        }),
    });
    Ok((offers, referral))
}

/// What the page shows beyond the visit row: treatments, plan, medicines, care, contact.
struct Extras {
    treatments: Vec<Treatment>,
    plan: Vec<PlanItem>,
    medicines: Vec<Medicine>,
    aftercare: Vec<Care>,
    clinic_phone: Option<String>,
    practitioner_id: Option<Uuid>,
}

async fn extras_in(
    tx: &mut ScopedTx,
    encounter_id: Uuid,
    patient_id: Uuid,
) -> Result<Extras, AppError> {
    let done = plan_source::done_in(tx, encounter_id).await?;
    let mut plan = plan_source::plan_in(tx, encounter_id, patient_id).await?;
    let aftercare = plan_source::care_keys(&done, &plan)
        .into_iter()
        .filter_map(|key| aftercare(key).map(|care| Care { key, care }))
        .collect();
    let context = extras_dal::page_context(tx.conn(), encounter_id)
        .await?
        .ok_or(AppError::NotFound("visit"))?;
    if !context.patient_estimates {
        for item in &mut plan {
            item.estimate = None;
        }
    }
    let medicines = extras_dal::medicines(tx.conn(), encounter_id)
        .await?
        .into_iter()
        .map(|row| Medicine {
            generic: row.generic,
            strength: row.strength,
            form: row.form,
            dose: row.dose,
            frequency: row.frequency,
            timing: row.timing,
            days: row.duration_days.and_then(|d| u16::try_from(d).ok()),
            instructions: row.instructions,
        })
        .collect();
    Ok(Extras {
        treatments: done
            .into_iter()
            .map(|work| Treatment {
                name: work.name,
                tooth: work.tooth,
            })
            .collect(),
        plan,
        medicines,
        aftercare,
        clinic_phone: context.clinic_phone,
        practitioner_id: context.practitioner_id,
    })
}

/// What opening a link to a visit summary did.
#[derive(Debug, Clone)]
pub enum OpenOutcome {
    /// The link is live: the summary.
    Opened(Box<Summary>),
    /// An old link locked by too many wrong PINs (visit links no longer ask for one).
    Locked,
    /// Past its expiry, or revoked.
    Expired,
}

/// Why a link to a visit did not unlock.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// An old link locked by too many wrong PINs.
    Locked,
    /// Past its expiry, or revoked.
    Expired,
}

impl From<Refused> for OpenOutcome {
    fn from(refused: Refused) -> Self {
        match refused {
            Refused::Locked => Self::Locked,
            Refused::Expired => Self::Expired,
        }
    }
}

/// Finds the link to a visit and checks its state, for every call the patient's page makes.
/// Visit links open without a PIN (the long random token is the secret). Does not count an open.
async fn unlock(
    tx: &mut ScopedTx,
    token: &str,
    now: OffsetDateTime,
) -> Result<Result<links::ShareLinkRow, Refused>, AppError> {
    let link = links::share_link(tx.conn(), &hash_token(token))
        .await?
        .filter(|link| link.resource == "visit")
        .ok_or(AppError::NotFound("link"))?;
    match LinkState::of(
        now,
        link.expires_at,
        link.revoked_at.is_some(),
        link.locked_at.is_some(),
    ) {
        LinkState::Locked => Ok(Err(Refused::Locked)),
        LinkState::Expired => Ok(Err(Refused::Expired)),
        LinkState::Usable => Ok(Ok(link)),
    }
}

/// Opens a link to a visit summary: returns the summary and writes the access record. No PIN.
///
/// # Errors
/// [`AppError::NotFound`] for an unknown token or a link that is not to a visit.
pub async fn open(
    db: &Db,
    clinic_id: ClinicId,
    request_id: Option<Uuid>,
    token: &str,
    now: OffsetDateTime,
) -> Result<OpenOutcome, AppError> {
    db.scoped(&public_scope(clinic_id, request_id), async |tx| {
        let link = match unlock(tx, token, now).await? {
            Ok(link) => link,
            Err(refused) => return Ok(refused.into()),
        };
        links::share_link_opened(tx.conn(), link.id, now).await?;
        let encounter_id = link.encounter_id.ok_or(AppError::NotFound("visit"))?;
        let visit = visits::get_encounter(tx.conn(), encounter_id, false, None)
            .await?
            .ok_or(AppError::NotFound("visit"))?;
        let (clinic_name, timezone) = links::clinic_name(tx.conn())
            .await?
            .ok_or(AppError::NotFound("clinic"))?;
        let patient_name = patients::get(tx.conn(), link.patient_id, None)
            .await?
            .map(|patient| patient.full_name)
            .ok_or(AppError::NotFound("patient"))?;
        let doctor_name = links::doctor(tx.conn(), visit.clinician_id)
            .await?
            .map(|(name, _)| name);
        let extras = extras_in(tx, visit.id, visit.patient_id).await?;
        let chart = crate::mouth::of_visit(tx, &visit, now).await?;
        let bill = crate::billing::visit_bill(tx, visit.id)
            .await?
            .map(PageBill::from);
        let discussed = shared_discussed(tx, visit.id).await?;
        let visited_on = clinic_today(&timezone, visit.started_at);
        let follow_up_on = dal::next_follow_up(tx.conn(), visit.patient_id, visited_on).await?;
        let next_booked_at = extras_dal::next_booked(tx.conn(), visit.patient_id, now).await?;
        let booking_host = aarogyam_dal::staff::portal_host(tx.conn()).await?;
        let (offers, referral) = page_offers(
            tx,
            visit.patient_id,
            clinic_today(&timezone, now),
            &clinic_name,
            booking_host.as_deref(),
        )
        .await?;
        let request_text = request_id.map(|id| id.to_string());
        access::record(
            tx.conn(),
            &access::DocumentAccess {
                actor_user_id: None,
                actor_kind: PATIENT.as_str(),
                patient_id: link.patient_id,
                share_link_id: Some(link.id),
                resource: "visit",
                resource_id: visit.id,
                action: "view",
                purpose: "patient_self",
                request_id: request_text.as_deref(),
            },
        )
        .await?;
        Ok(OpenOutcome::Opened(Box::new(Summary {
            offers,
            referral,
            clinic_name,
            patient_name,
            visit_number: visit.number,
            visited_on,
            doctor_name,
            treatments: extras.treatments,
            follow_up_on,
            next_booked_at,
            booking_host,
            expires_at: link.expires_at,
            chief_complaint: visit.chief_complaint,
            plan: extras.plan,
            medicines: extras.medicines,
            aftercare: extras.aftercare,
            clinic_phone: extras.clinic_phone,
            practitioner_id: extras.practitioner_id,
            chart: Some(chart),
            bill,
            discussed,
        })))
    })
    .await
}

/// The patient's answer to their plan, as saved.
#[derive(Debug, Clone)]
pub struct Answer {
    /// What they chose.
    pub choice: PlanChoice,
    /// When.
    pub responded_at: OffsetDateTime,
    /// Whether the choice is new for this link (the first answer, or a different one): the
    /// clinic was told again.
    pub changed: bool,
    /// The visit.
    pub encounter_id: EncounterId,
    /// The link.
    pub share_link_id: ShareLinkId,
}

/// Saves the patient's answer to their plan through a link to a visit, with the link checked as
/// for [`open`]. One answer per link: the latest wins, and `shown` keeps
/// the plan items the page shows now. A new or different choice writes or reopens the visit's
/// `plan_response` notification. Not an open: the open count is unchanged, and no access row is
/// written (the table's change history is the record).
///
/// # Errors
/// [`AppError::NotFound`] for an unknown token or a link that is not to a visit.
pub async fn answer(
    db: &Db,
    clinic_id: ClinicId,
    request_id: Option<Uuid>,
    token: &str,
    choice: PlanChoice,
    now: OffsetDateTime,
) -> Result<Result<Answer, Refused>, AppError> {
    db.scoped(&public_scope(clinic_id, request_id), async |tx| {
        let link = match unlock(tx, token, now).await? {
            Ok(link) => link,
            Err(refused) => return Ok(Err(refused)),
        };
        let encounter_id = link.encounter_id.ok_or(AppError::NotFound("visit"))?;
        let shown: Vec<serde_json::Value> = plan_source::plan_in(tx, encounter_id, link.patient_id)
            .await?
            .into_iter()
            .map(|item| serde_json::json!({ "source": item.source.as_str(), "id": item.id }))
            .collect();
        let saved = answers::save(
            tx.conn(),
            &answers::NewAnswer {
                encounter_id,
                patient_id: link.patient_id,
                share_link_id: link.id,
                choice: choice.as_str(),
                shown: &serde_json::Value::Array(shown),
                responded_at: now,
            },
        )
        .await?;
        let changed = saved.previous.as_deref() != Some(choice.as_str());
        if changed {
            answers::notify(
                tx.conn(),
                encounter_id,
                &format!("/patients/{}", link.patient_id),
            )
            .await?;
        }
        Ok(Ok(Answer {
            choice,
            responded_at: saved.responded_at,
            changed,
            encounter_id: EncounterId::from_uuid(encounter_id),
            share_link_id: ShareLinkId::from_uuid(link.id),
        }))
    })
    .await
}

/// The visit's ticked "Options we discussed" rows in the patient's words; a price only when frozen
/// and the clinic shows prices. Shared by the visit page and the video story.
pub(crate) async fn shared_discussed(
    tx: &mut ScopedTx,
    visit_id: Uuid,
) -> Result<Vec<aarogyam_domain::present_discussion::SharedDiscussion>, AppError> {
    let show_prices = aarogyam_domain::present::PresentSettings::from_stored(
        &aarogyam_dal::present_settings::get(tx.conn()).await?,
    )
    .show_prices;
    Ok(
        aarogyam_dal::present_discussions::current_of_visit(tx.conn(), visit_id)
            .await?
            .into_iter()
            .filter(|row| row.send_to_patient)
            .filter_map(|row| {
                let options: Vec<aarogyam_domain::present_discussion::DiscussedOption> =
                    serde_json::from_value(row.options).ok()?;
                aarogyam_domain::present_discussion::shared_view(
                    row.tooth.and_then(|t| u8::try_from(t).ok()),
                    &row.situation,
                    &options,
                    show_prices,
                )
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bill_line_loses_only_its_own_tooth_suffix() {
        let t36 = Tooth::new(36).ok();
        assert_eq!(
            without_tooth("Composite filling (tooth 36)", t36),
            "Composite filling"
        );
        assert_eq!(
            without_tooth("Composite filling (36)", t36),
            "Composite filling"
        );
        assert_eq!(
            without_tooth("Composite filling (tooth 46)", t36),
            "Composite filling (tooth 46)"
        );
        assert_eq!(
            without_tooth("Composite filling (tooth 36)", None),
            "Composite filling (tooth 36)"
        );
        assert_eq!(without_tooth(" (36)", t36), " (36)");
    }
}
