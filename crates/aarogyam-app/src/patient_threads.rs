//! Two-way patient conversations on `WhatsApp` (docs/decisions.md, "Two-way patient threads"):
//! the webhook stores what patients write; staff with `messages.send` list threads, read one,
//! reply and mark it read. A reply is queued on the patient message queue (AGENTS.md rule 10)
//! as free text, allowed only within Meta's 24-hour window and only when the thread names a
//! patient; the worker checks consent and opt-outs when it leaves. Text is never logged.

use aarogyam_dal::messages::{self as messages_dal, NewMessage};
use aarogyam_dal::patient_threads::{self as dal, Inbound, NewReply, ThreadMessageRow, ThreadRow};
use aarogyam_domain::access::ClinicActor;
use aarogyam_domain::consent::Purpose;
use aarogyam_domain::ids::{MessageId, PatientId, PatientThreadId, PatientThreadMessageId};
use aarogyam_domain::messaging::Channel;
use aarogyam_domain::patient_thread::{REPLY_KIND, Refusal, check_reply, may_reply};
use aarogyam_domain::permission::Permission;
use sakalya_db::Db;
use serde_json::json;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::error::AppError;
use crate::scope::staff_scope as scope;

/// Most threads the inbox lists.
pub const MAX_THREADS: i64 = 100;
/// Most messages a thread shows (the latest).
pub const MAX_MESSAGES: i64 = 200;

/// Records an inbound `WhatsApp` message for the clinic it is for: `stored`, `repeat` or
/// `no_clinic`. A sender id that isn't a phone number is ignored (`no_clinic`).
///
/// # Errors
/// [`AppError::Db`] on database failures.
pub async fn receive(db: &Db, message: &Inbound<'_>) -> Result<String, AppError> {
    Ok(dal::inbound(db.pool(), message).await?)
}

/// A thread with its latest messages.
#[derive(Debug, Clone)]
pub struct ThreadView {
    /// The thread.
    pub thread: ThreadRow,
    /// Its latest messages, oldest first.
    pub messages: Vec<ThreadMessageRow>,
}

/// The clinic's threads in the caller's reach, unread first. Needs `messages.send`.
///
/// # Errors
/// [`AppError::Denied`] without `messages.send`.
pub async fn list(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
) -> Result<Vec<ThreadRow>, AppError> {
    actor.require(Permission::MessagesSend)?;
    let member = actor.reach(Permission::PatientsRead).member();
    db.scoped(&scope(actor, request_id), async |tx| {
        Ok::<_, AppError>(dal::list(tx.conn(), member, MAX_THREADS).await?)
    })
    .await
}

/// One thread and its latest messages. Needs `messages.send`.
///
/// # Errors
/// [`AppError::NotFound`] when the thread isn't in this clinic or its patient out of reach.
pub async fn get(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PatientThreadId,
) -> Result<ThreadView, AppError> {
    actor.require(Permission::MessagesSend)?;
    let member = actor.reach(Permission::PatientsRead).member();
    db.scoped(&scope(actor, request_id), async |tx| {
        let thread = dal::get(tx.conn(), id.uuid(), member)
            .await?
            .ok_or(AppError::NotFound("thread"))?;
        let messages = dal::messages(tx.conn(), id.uuid(), MAX_MESSAGES).await?;
        Ok(ThreadView { thread, messages })
    })
    .await
}

/// Marks a thread read for the desk. Needs `messages.send`.
///
/// # Errors
/// [`AppError::NotFound`] when the thread isn't in this clinic or its patient out of reach.
pub async fn mark_read(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PatientThreadId,
    now: OffsetDateTime,
) -> Result<(), AppError> {
    actor.require(Permission::MessagesSend)?;
    let member = actor.reach(Permission::PatientsRead).member();
    db.scoped(&scope(actor, request_id), async |tx| {
        dal::get(tx.conn(), id.uuid(), member)
            .await?
            .ok_or(AppError::NotFound("thread"))?;
        dal::mark_read(tx.conn(), id.uuid(), now).await?;
        Ok(())
    })
    .await
}

/// Links an unmatched thread to a patient and returns the thread. Needs `messages.send` and
/// `patients.read`. Never overwrites a link; the phone is not copied to the patient.
///
/// # Errors
/// [`AppError::NotFound`] for a thread or patient outside this clinic or reach;
/// [`AppError::ThreadRefused`] when the thread is already linked.
pub async fn link_patient(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PatientThreadId,
    patient_id: PatientId,
) -> Result<ThreadView, AppError> {
    actor.require(Permission::MessagesSend)?;
    actor.require(Permission::PatientsRead)?;
    let member = actor.reach(Permission::PatientsRead).member();
    db.scoped(&scope(actor, request_id), async |tx| {
        let thread = dal::get(tx.conn(), id.uuid(), member)
            .await?
            .ok_or(AppError::NotFound("thread"))?;
        if thread.patient_id.is_some() {
            return Err(Refusal::AlreadyLinked.into());
        }
        if !dal::patient_reachable(tx.conn(), patient_id.uuid(), member).await? {
            return Err(AppError::NotFound("patient"));
        }
        if !dal::link_patient(tx.conn(), id.uuid(), patient_id.uuid()).await? {
            return Err(Refusal::AlreadyLinked.into());
        }
        let thread = dal::get(tx.conn(), id.uuid(), member)
            .await?
            .ok_or(AppError::NotFound("thread"))?;
        let messages = dal::messages(tx.conn(), id.uuid(), MAX_MESSAGES).await?;
        Ok(ThreadView { thread, messages })
    })
    .await
}

/// A reply staff write.
#[derive(Debug, Clone)]
pub struct Reply {
    /// The text.
    pub body: String,
    /// Chosen by the client: sending the same id again queues nothing twice.
    pub client_id: Uuid,
}

/// Queues a free-form reply to the thread's patient on `WhatsApp` and returns the thread. Needs
/// `messages.send`. Sending the same `client_id` again returns the thread unchanged.
///
/// # Errors
/// [`AppError::Invalid`] for a bad text; [`AppError::NotFound`] when the thread isn't in this
/// clinic or out of reach; [`AppError::ThreadRefused`] when the thread names no patient or the
/// 24-hour window has closed (send a template instead).
pub async fn reply(
    db: &Db,
    actor: &ClinicActor,
    request_id: Option<Uuid>,
    id: PatientThreadId,
    reply: &Reply,
    now: OffsetDateTime,
) -> Result<(ThreadView, Option<MessageId>), AppError> {
    actor.require(Permission::MessagesSend)?;
    let body = check_reply(&reply.body).map_err(|error| AppError::invalid("body", error))?;
    let member = actor.reach(Permission::PatientsRead).member();
    let dedupe = format!("reply:{}", reply.client_id);
    db.scoped(&scope(actor, request_id), async |tx| {
        let thread = dal::get(tx.conn(), id.uuid(), member)
            .await?
            .ok_or(AppError::NotFound("thread"))?;
        // A retry of a reply already queued changes nothing, whatever the window says now.
        let mut queued = None;
        if !dal::reply_queued(tx.conn(), &dedupe).await? {
            may_reply(thread.patient_id.is_some(), thread.last_inbound_at, now)?;
            let patient_id = thread
                .patient_id
                .ok_or(AppError::Internal("checked above"))?;
            let message_id = MessageId::new_v7();
            messages_dal::enqueue(
                tx.conn(),
                &NewMessage {
                    id: message_id.uuid(),
                    patient_id,
                    channel: Channel::Whatsapp.as_str(),
                    kind: REPLY_KIND,
                    purpose: Purpose::Care.as_str(),
                    template_key: REPLY_KIND,
                    variables: &json!({ "thread_id": id.uuid() }),
                    body: Some(body),
                    secret: None,
                    appointment_id: None,
                    dedupe_key: Some(&dedupe),
                    scheduled_for: None,
                },
            )
            .await?;
            dal::insert_reply(
                tx.conn(),
                &NewReply {
                    id: PatientThreadMessageId::new_v7().uuid(),
                    thread_id: id.uuid(),
                    message_id: message_id.uuid(),
                    body,
                    sent_by: actor.membership_id.uuid(),
                    sent_at: now,
                },
            )
            .await?;
            queued = Some(message_id);
        }
        let thread = dal::get(tx.conn(), id.uuid(), member)
            .await?
            .ok_or(AppError::NotFound("thread"))?;
        let messages = dal::messages(tx.conn(), id.uuid(), MAX_MESSAGES).await?;
        Ok((ThreadView { thread, messages }, queued))
    })
    .await
}
