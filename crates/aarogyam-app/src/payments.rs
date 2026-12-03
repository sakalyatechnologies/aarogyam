//! Payments: money received, allocated to issued bills, receipted, and voided with a reason.
//! A retry with the same `Idempotency-Key` returns the first payment instead of a second one.

use aarogyam_dal::billing::{self as dal, PaymentFilter};
use aarogyam_dal::patients;
use aarogyam_dal::queue as queue_dal;
use aarogyam_domain::access::ClinicActor;
use aarogyam_domain::billing::{
    FinancialYear, InvoiceStatus, PaymentMethod, PaymentStatus, RECEIPT_PREFIX, serial_number,
};
use aarogyam_domain::clinical::AttachmentKind;
use aarogyam_domain::ids::{InvoiceId, PatientId, PaymentId};
use aarogyam_domain::messaging::receipt_dedupe_key;
use aarogyam_domain::outbox::MessageKind;
use aarogyam_domain::permission::Permission;
use aarogyam_domain::schedule::QueueStatus;
use sakalya_db::{Db, ScopedTx};
use sakalya_types::Paise;
use serde_json::json;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::billing::{PatientRef, void_reason};
use crate::clock::{clinic_today, day_range};
use crate::error::AppError;
use crate::messaging::{PatientEmail, enqueue_patient_email};
use crate::scope::staff_scope as scope;
use crate::tokens::hash_token;

/// A payment as received.
#[derive(Debug, Clone)]
pub struct RecordPayment {
    /// The client's key for this payment; a retry sends the same key.
    pub idempotency_key: String,
    /// Who paid.
    pub patient_id: PatientId,
    /// `cash`, `upi`, `card` or `bank`.
    pub method: String,
    /// How much.
    pub amount_paise: i64,
    /// UPI or card reference.
    pub reference: Option<String>,
    /// Which bills it pays, and how much of each.
    pub allocations: Vec<(InvoiceId, i64)>,
    /// A file of kind `payment_proof` of the same patient that proves it.
    pub attachment_id: Option<Uuid>,
}

/// Part of a payment going to a bill.
#[derive(Debug, Clone)]
pub struct AllocationView {
    /// The bill.
    pub invoice_id: InvoiceId,
    /// Its number.
    pub invoice_number: Option<String>,
    /// How much.
    pub amount: Paise,
}

/// A payment as the API shows it.
#[derive(Debug, Clone)]
pub struct PaymentView {
    /// Identifier.
    pub id: PaymentId,
    /// Receipt number.
    pub number: String,
    /// Who paid.
    pub patient: PatientRef,
    /// When.
    pub received_at: OffsetDateTime,
    /// How much.
    pub amount: Paise,
    /// How.
    pub method: PaymentMethod,
    /// Reference.
    pub reference: Option<String>,
    /// Received or void.
    pub status: PaymentStatus,
    /// Why it was voided.
    pub void_reason: Option<String>,
    /// Allocated to bills.
    pub allocated: Paise,
    /// Left as an advance.
    pub unallocated: Paise,
    /// The allocations.
    pub allocations: Vec<AllocationView>,
    /// The file that proves it, if one was attached.
    pub attachment_id: Option<Uuid>,
}

/// Valid keys: 8 to 100 of letters, digits, `_`, `-`, `.` and `:` (a UUID works).
pub(crate) fn check_key(key: &str) -> Result<String, AppError> {
    let key = key.trim();
    let ok = (8..=100).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'));
    if ok {
        Ok(key.to_owned())
    } else {
        Err(AppError::invalid(
            "Idempotency-Key",
            "send a header of 8 to 100 letters, digits, '-', '_', '.' or ':'",
        ))
    }
}

/// What a payment request says, in a fixed form, so a reused key can be compared.
fn request_hash(input: &RecordPayment, method: PaymentMethod, reference: Option<&str>) -> String {
    let mut allocations: Vec<String> = input
        .allocations
        .iter()
        .map(|(invoice, amount)| format!("{}={amount}", invoice.uuid()))
        .collect();
    allocations.sort();
    let mut request = format!(
        "{}|{}|{}|{}|{}",
        input.patient_id.uuid(),
        method.as_str(),
        input.amount_paise,
        reference.unwrap_or_default(),
        allocations.join(",")
    );
    // Added after the first release: without a proof the hash is what it always was, so keys
    // already stored still match.
    if let Some(proof) = input.attachment_id {
        request = format!("{request}|{proof}");
    }
    hash_token(&request)
}

async fn load_many(
    tx: &mut ScopedTx,
    filter: &PaymentFilter<'_>,
) -> Result<Vec<(PaymentView, String)>, AppError> {
    let rows = dal::payments(tx.conn(), filter).await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let allocations = dal::allocations(tx.conn(), &ids).await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let mine = allocations
                .iter()
                .filter(|a| a.payment_id == row.id)
                .map(|a| AllocationView {
                    invoice_id: InvoiceId::from_uuid(a.invoice_id),
                    invoice_number: a.invoice_number.clone(),
                    amount: Paise::new(a.amount_paise),
                })
                .collect();
            let view = PaymentView {
                id: PaymentId::from_uuid(row.id),
                number: row.number,
                patient: PatientRef {
                    id: PatientId::from_uuid(row.patient_id),
                    name: row.patient_name,
                    number: row.patient_number,
                },
                received_at: row.received_at,
                amount: Paise::new(row.amount_paise),
                method: PaymentMethod::parse(&row.method).unwrap_or(PaymentMethod::Cash),
                reference: row.reference,
                status: PaymentStatus::parse(&row.status).unwrap_or(PaymentStatus::Received),
                void_reason: row.void_reason,
                allocated: Paise::new(row.allocated_paise),
                unallocated: Paise::new((row.amount_paise - row.allocated_paise).max(0)),
                allocations: mine,
                attachment_id: row.attachment_id,
            };
            (view, row.request_hash)
        })
        .collect())
}

async fn load_one(tx: &mut ScopedTx, id: Uuid) -> Result<PaymentView, AppError> {
    load_many(
        tx,
        &PaymentFilter {
            id: Some(id),
            limit: 1,
            ..PaymentFilter::default()
        },
    )
    .await?
    .into_iter()
    .next()
    .map(|(view, _)| view)
    .ok_or(AppError::NotFound("payment"))
}

/// A payment request's values, checked.
struct Checked {
    key: String,
    method: PaymentMethod,
    reference: Option<String>,
    allocated: i64,
}

fn check(input: &RecordPayment, collect_only: bool) -> Result<Checked, AppError> {
    if collect_only && input.allocations.is_empty() {
        return Err(AppError::invalid(
            "allocations",
            "name the bill this payment is for",
        ));
    }
    let key = check_key(&input.idempotency_key)?;
    let method = PaymentMethod::parse(&input.method).map_err(|e| AppError::invalid("method", e))?;
    if input.amount_paise <= 0 {
        return Err(AppError::invalid("amount_paise", "must be more than zero"));
    }
    let reference = match input.reference.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(text) if text.chars().count() > 64 => {
            return Err(AppError::invalid(
                "reference",
                "must be at most 64 characters",
            ));
        }
        Some(text) => Some(text.to_owned()),
    };
    let mut seen = Vec::new();
    let mut allocated: i64 = 0;
    for (invoice, amount) in &input.allocations {
        if *amount <= 0 {
            return Err(AppError::invalid(
                "allocations.amount_paise",
                "must be more than zero",
            ));
        }
        if seen.contains(invoice) {
            return Err(AppError::invalid("allocations", "name each bill once"));
        }
        seen.push(*invoice);
        allocated = allocated.saturating_add(*amount);
    }
    if allocated > input.amount_paise {
        return Err(AppError::invalid(
            "allocations",
            "add up to more than the payment",
        ));
    }
    Ok(Checked {
        key,
        method,
        reference,
        allocated,
    })
}

fn check_balance(
    amount_paise: i64,
    allocated: i64,
    balance_due: i64,
    collect_only: bool,
    has_allocations: bool,
) -> Result<(), AppError> {
    if has_allocations && amount_paise > balance_due {
        return Err(AppError::Overpayment {
            balance_paise: balance_due,
        });
    }
    if collect_only && allocated != amount_paise {
        return Err(AppError::invalid(
            "allocations",
            "must allocate the whole payment",
        ));
    }
    Ok(())
}

/// Records a payment once. Returns the payment and whether this call created it (`false` when
/// the key was seen before with the same request).
///
/// # Errors
/// [`AppError::Denied`] without `billing.write` or `payments.collect`; [`AppError::NotFound`]
/// for an unknown patient or bill; [`AppError::Invalid`] for bad values or an allocation past a bill's balance or the
/// payment; [`AppError::Conflict`] for a key reused with a different request or a bill that
/// isn't issued.
#[expect(
    clippy::too_many_lines,
    reason = "the lock, balance check and insert form a single transaction"
)]
pub async fn record(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    input: RecordPayment,
    now: OffsetDateTime,
) -> Result<(PaymentView, bool), AppError> {
    // `payments.collect` alone takes payment against unpaid bills, issuing a draft as it goes;
    // it never records an advance. `billing.write` keeps its full reach.
    let collect_only = actor.require(Permission::BillingWrite).is_err();
    if collect_only {
        actor.require(Permission::PaymentsCollect)?;
    }
    let Checked {
        key,
        method,
        reference,
        allocated,
    } = check(&input, collect_only)?;
    let hash = request_hash(&input, method, reference.as_deref());
    let attempt = async || {
        db.scoped(&scope(actor, request_id), async |tx| {
            let existing = load_many(
                tx,
                &PaymentFilter {
                    idempotency_key: Some(&key),
                    limit: 1,
                    ..PaymentFilter::default()
                },
            )
            .await?;
            if let Some((view, stored_hash)) = existing.into_iter().next() {
                if stored_hash == hash {
                    return Ok((view, false));
                }
                return Err(AppError::Conflict(
                    "this Idempotency-Key was used for a different payment",
                ));
            }
            let patient = patients::get(tx.conn(), input.patient_id.uuid(), None)
                .await?
                .ok_or(AppError::NotFound("patient"))?;
            if let Some(proof) = input.attachment_id {
                let (kind, owner) = dal::attachment_kind(tx.conn(), proof)
                    .await?
                    .ok_or(AppError::NotFound("attachment"))?;
                if kind != AttachmentKind::PaymentProof.as_str() || owner != input.patient_id.uuid()
                {
                    return Err(AppError::invalid(
                        "attachment_id",
                        "must be a payment proof file of the patient",
                    ));
                }
            }
            let ids: Vec<Uuid> = input.allocations.iter().map(|(id, _)| id.uuid()).collect();
            let mut bills = dal::lock_invoices(tx.conn(), &ids).await?;
            if collect_only {
                // A draft the desk collects against is issued first (numbered, totals fixed),
                // in this transaction; a void or someone else's bill is refused below.
                let mut issued_any = false;
                for bill in &bills {
                    if bill.status == InvoiceStatus::Draft.as_str()
                        && bill.patient_id == input.patient_id.uuid()
                    {
                        crate::billing::issue_in(tx, actor, InvoiceId::from_uuid(bill.id), now)
                            .await?;
                        issued_any = true;
                    }
                }
                if issued_any {
                    bills = dal::lock_invoices(tx.conn(), &ids).await?;
                }
            }
            // Validate bills and compute the total balance due.
            let mut balance_due: i64 = 0;
            for (invoice, _amount) in &input.allocations {
                let bill = bills
                    .iter()
                    .find(|bill| {
                        bill.id == invoice.uuid() && bill.patient_id == input.patient_id.uuid()
                    })
                    .ok_or(AppError::NotFound("invoice"))?;
                if bill.status != InvoiceStatus::Issued.as_str() {
                    return Err(AppError::Conflict("only issued bills take payments"));
                }
                balance_due = balance_due.saturating_add(bill.total_paise - bill.paid_paise);
            }
            // The total payment must not exceed the balance due, and collect-only staff must
            // allocate the whole payment (never leave an unallocated advance).
            // Bills are row-locked above, so a concurrent payment has already been counted.
            check_balance(
                input.amount_paise,
                allocated,
                balance_due,
                collect_only,
                !input.allocations.is_empty(),
            )?;
            // Each allocation must not exceed its bill's remaining balance.
            for (invoice, amount) in &input.allocations {
                let Some(bill) = bills.iter().find(|bill| {
                    bill.id == invoice.uuid() && bill.patient_id == input.patient_id.uuid()
                }) else {
                    return Err(AppError::Internal("invoice not found after validation"));
                };
                if *amount > bill.total_paise - bill.paid_paise {
                    return Err(AppError::invalid(
                        "allocations.amount_paise",
                        "is more than the bill's balance",
                    ));
                }
            }
            let timezone = dal::supplier(tx.conn())
                .await?
                .map_or_else(|| "Asia/Kolkata".to_owned(), |s| s.timezone);
            let year = FinancialYear::of(clinic_today(&timezone, now));
            let serial = dal::next_number(tx.conn(), "receipt", &year.label()).await?;
            let serial =
                u64::try_from(serial).map_err(|_| AppError::Internal("negative serial"))?;
            let number = serial_number(RECEIPT_PREFIX, year, serial)
                .map_err(|e| AppError::invalid("number", e))?;
            let id = PaymentId::new_v7().uuid();
            dal::insert_payment(
                tx.conn(),
                &dal::NewPayment {
                    id,
                    number: &number,
                    patient_id: input.patient_id.uuid(),
                    received_at: now,
                    amount_paise: input.amount_paise,
                    method: method.as_str(),
                    reference: reference.as_deref(),
                    received_by: actor.membership_id.uuid(),
                    idempotency_key: &key,
                    request_hash: &hash,
                    attachment_id: input.attachment_id,
                },
            )
            .await?;
            for (invoice, amount) in &input.allocations {
                dal::insert_allocation(
                    tx.conn(),
                    id,
                    invoice.uuid(),
                    input.patient_id.uuid(),
                    *amount,
                )
                .await?;
            }
            // The visit's doctor hears of a payment on a bill their visit sent for payment.
            for (invoice, amount) in &input.allocations {
                aarogyam_dal::notifications::write_payment_collected(
                    tx.conn(),
                    invoice.uuid(),
                    *amount,
                    actor.membership_id.uuid(),
                )
                .await?;
            }
            // A bill paid in full finishes its visit's token (`ready_to_bill` -> `done`).
            let settled = dal::lock_invoices(tx.conn(), &ids).await?;
            for bill in settled.iter().filter(|b| b.total_paise - b.paid_paise <= 0) {
                // The clinic's `thanks` switch: a thank-you, once per visit, queued with the payment.
                crate::auto_messages::bill_settled(tx, bill.patient_id, bill.id).await?;
                if let Some(token) =
                    queue_dal::ready_to_bill_for_invoice(tx.conn(), bill.id).await?
                {
                    // A refusal from the appointment's table leaves the token where it is.
                    crate::queue::move_token(
                        tx,
                        &timezone,
                        &token,
                        QueueStatus::Done,
                        actor.membership_id,
                        now,
                    )
                    .await?;
                }
            }
            // The clinic's `receipts` switch: an email receipt, queued with the payment.
            if patient.email.is_some() && crate::settings::prefs_in(tx).await?.receipts {
                enqueue_patient_email(
                    tx,
                    &PatientEmail {
                        kind: MessageKind::PaymentReceipt,
                        patient_id: input.patient_id,
                        payload: json!({
                            "receipt_number": number,
                            "amount_paise": input.amount_paise,
                        }),
                        secret: None,
                        appointment_id: None,
                        dedupe_key: Some(&receipt_dedupe_key(id)),
                    },
                )
                .await?;
            }
            Ok((load_one(tx, id).await?, true))
        })
        .await
    };
    match attempt().await {
        // Two requests with the same key at once: the loser finds the winner's payment.
        Err(AppError::Db(error)) if error.constraint() == Some("payments_idempotency") => {
            attempt().await
        }
        other => other,
    }
}

/// Voids a payment with a reason. Its allocations stop counting, so the bills it paid show
/// their balance again.
///
/// # Errors
/// [`AppError::Denied`] without `billing.write`; [`AppError::NotFound`]; [`AppError::Conflict`]
/// when already void; [`AppError::Invalid`] without a reason.
pub async fn void(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PaymentId,
    reason: &str,
    now: OffsetDateTime,
) -> Result<PaymentView, AppError> {
    actor.require(Permission::BillingWrite)?;
    let reason = void_reason(reason)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let status = dal::lock_payment(tx.conn(), id.uuid())
            .await?
            .ok_or(AppError::NotFound("payment"))?;
        if status != PaymentStatus::Received.as_str() {
            return Err(AppError::Conflict("this payment is already void"));
        }
        dal::void_payment(
            tx.conn(),
            id.uuid(),
            &reason,
            now,
            actor.membership_id.uuid(),
        )
        .await?;
        load_one(tx, id.uuid()).await
    })
    .await
}

/// One payment, for its receipt.
///
/// # Errors
/// [`AppError::Denied`] without `billing.read`; [`AppError::NotFound`].
pub async fn get(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PaymentId,
) -> Result<PaymentView, AppError> {
    actor.require(Permission::BillingRead)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        load_one(tx, id.uuid()).await
    })
    .await
}

/// Payments received on clinic days `from` to `to` (both included), newest first.
///
/// # Errors
/// [`AppError::Denied`] without `billing.read`; [`AppError::Db`] on failures.
pub async fn list(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    from: Option<Date>,
    to: Option<Date>,
    limit: i64,
) -> Result<Vec<PaymentView>, AppError> {
    actor.require(Permission::BillingRead)?;
    db.scoped(&scope(actor, request_id), async |tx| {
        let timezone = dal::supplier(tx.conn())
            .await?
            .map_or_else(|| "Asia/Kolkata".to_owned(), |s| s.timezone);
        let from = from.map(|day| day_range(&timezone, day, day).0);
        let to = to.map(|day| day_range(&timezone, day, day).1);
        let rows = load_many(
            tx,
            &PaymentFilter {
                from,
                to,
                limit: limit.clamp(1, 500),
                ..PaymentFilter::default()
            },
        )
        .await?;
        Ok(rows.into_iter().map(|(view, _)| view).collect())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_and_request_hashes() {
        assert!(check_key("short").is_err());
        assert!(check_key("has space in it").is_err());
        assert_eq!(
            check_key(" 0192f1c4-0000-7000 ").unwrap(),
            "0192f1c4-0000-7000"
        );
        let invoice = InvoiceId::new_v7();
        let other = InvoiceId::new_v7();
        let input = RecordPayment {
            idempotency_key: "k".repeat(10),
            patient_id: PatientId::new_v7(),
            method: "upi".into(),
            amount_paise: 500,
            reference: None,
            allocations: vec![(invoice, 200), (other, 300)],
            attachment_id: None,
        };
        let mut reordered = input.clone();
        reordered.allocations.reverse();
        let first = request_hash(&input, PaymentMethod::Upi, None);
        assert_eq!(first, request_hash(&reordered, PaymentMethod::Upi, None));
        assert_ne!(first, request_hash(&input, PaymentMethod::Cash, None));
    }

    #[test]
    fn collect_only_requires_full_allocation_to_prevent_unallocated_advances() {
        let invoice = InvoiceId::new_v7();
        let base = RecordPayment {
            idempotency_key: "k".repeat(12),
            patient_id: PatientId::new_v7(),
            method: "cash".into(),
            amount_paise: 100_000,
            reference: None,
            allocations: vec![(invoice, 100)],
            attachment_id: None,
        };
        // Empty allocations by a payments.collect-only caller must be rejected up front.
        let unallocated = RecordPayment {
            allocations: Vec::new(),
            ..base.clone()
        };
        let err = check(&unallocated, true).err();
        assert!(
            matches!(
                err,
                Some(AppError::Invalid {
                    field: "allocations",
                    ..
                })
            ),
            "expected invalid allocations error, got {err:?}"
        );
        // Partial allocation within balance_due by a collect-only caller must be rejected.
        let checked = check(&base, true).expect("syntactically valid");
        let err = check_balance(base.amount_paise, checked.allocated, 100_000, true, true).err();
        assert!(
            matches!(
                err,
                Some(AppError::Invalid {
                    field: "allocations",
                    ..
                })
            ),
            "expected invalid allocations error, got {err:?}"
        );
        // Overpayment still reports Overpayment (409) even when collect-only.
        let over = check_balance(150_000, 100_000, 100_000, true, true).err();
        assert!(
            matches!(
                over,
                Some(AppError::Overpayment {
                    balance_paise: 100_000
                })
            ),
            "expected overpayment error, got {over:?}"
        );
        // Full allocation by a payments.collect-only caller is accepted.
        let full = RecordPayment {
            allocations: vec![(invoice, 100_000)],
            ..base.clone()
        };
        let checked_full = check(&full, true).expect("full allocation valid");
        assert!(
            check_balance(
                full.amount_paise,
                checked_full.allocated,
                100_000,
                true,
                true
            )
            .is_ok()
        );
        // billing.write callers may still record partial allocations / advances.
        assert!(check_balance(base.amount_paise, checked.allocated, 100_000, false, true).is_ok());
        assert!(check(&unallocated, false).is_ok());
    }
}
