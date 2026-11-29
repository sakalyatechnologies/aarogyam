//! Two-way patient conversations on `WhatsApp` (docs/decisions.md, "Two-way patient threads"),
//! behind `messages.send`: the inbox of threads (unread first), one thread, a free-form reply
//! (queued; only within Meta's 24-hour window, else `409 window_closed`) and marking read.
//! Texts and phone numbers are in responses only, never in logs.

use aarogyam_app::patient_threads::{self as app, Reply, ThreadView};
use aarogyam_dal::patient_threads::{ThreadMessageRow, ThreadRow};
use aarogyam_domain::event::Event;
use aarogyam_domain::ids::{PatientId, PatientThreadId};
use aarogyam_domain::patient_thread::window_open_until;
use aarogyam_domain::permission::require::MessagesSend;
use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use sakalya_http::{ApiJson, ApiPath};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{parse_id, rfc3339};
use crate::AppState;
use crate::extract::Require;
use crate::failure::ApiFailure;

/// A conversation with one phone, as the inbox lists it.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientThread {
    /// Identifier.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// The patient's `WhatsApp` number, E.164.
    pub phone: String,
    /// The patient, when exactly one patient of the clinic has the number; else unmatched.
    #[schema(value_type = Option<String>)]
    pub patient_id: Option<Uuid>,
    /// Their name.
    pub patient_name: Option<String>,
    /// Their clinic number (`SC-1042`).
    pub patient_number: Option<String>,
    /// The name on their `WhatsApp` profile.
    pub contact_name: Option<String>,
    /// Inbound messages since the desk last read it.
    pub unread_count: i32,
    /// The last message either way (RFC 3339).
    pub last_message_at: String,
    /// The patient's last message (RFC 3339).
    pub last_inbound_at: Option<String>,
    /// Until when a free-form reply may be sent (RFC 3339); none when the patient never wrote.
    pub reply_open_until: Option<String>,
    /// Whether a free-form reply may be sent now: a patient is linked and the window is open.
    pub can_reply: bool,
    /// The last message's text, cut to 120 characters (lists only).
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_body: Option<String>,
    /// The last message's direction, `inbound` or `outbound` (lists only).
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_direction: Option<String>,
    /// The last message's kind: `text`, `image`... (lists only).
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_content_kind: Option<String>,
}

impl PatientThread {
    fn of(row: ThreadRow, now: OffsetDateTime) -> Self {
        let until = window_open_until(row.last_inbound_at);
        Self {
            id: row.id,
            phone: row.phone_e164,
            can_reply: row.patient_id.is_some() && until.is_some_and(|until| now < until),
            patient_id: row.patient_id,
            patient_name: row.patient_name,
            patient_number: row.patient_number,
            contact_name: row.contact_name,
            unread_count: row.unread_count,
            last_message_at: rfc3339(row.last_message_at),
            last_inbound_at: row.last_inbound_at.map(rfc3339),
            reply_open_until: until.map(rfc3339),
            last_body: row.last_body,
            last_direction: row.last_direction,
            last_content_kind: row.last_content_kind,
        }
    }
}

/// One message in a thread.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientThreadMessage {
    /// Identifier.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// `inbound` (from the patient) or `outbound` (a reply).
    pub direction: String,
    /// `text`, `image`, `audio`, `video`, `document`, `sticker`, `location`, `contacts`,
    /// `button`, `interactive`, `reaction` or `other`. Media itself isn't kept, only a caption.
    pub content_kind: String,
    /// The text or caption.
    pub body: Option<String>,
    /// When it was sent (RFC 3339).
    pub sent_at: String,
    /// Who replied.
    pub sent_by_name: Option<String>,
    /// A reply's queue status: `queued`, `sending`, `sent`, `failed` or `skipped`.
    pub status: Option<String>,
    /// Why a reply was skipped: `no_consent`, `opted_out`, `channel_disabled`...
    pub skip_reason: Option<String>,
    /// What `WhatsApp` last reported about a reply: `delivered`, `read`, `failed`.
    pub delivery: Option<String>,
}

impl From<ThreadMessageRow> for PatientThreadMessage {
    fn from(row: ThreadMessageRow) -> Self {
        Self {
            id: row.id,
            direction: row.direction,
            content_kind: row.content_kind,
            body: row.body,
            sent_at: rfc3339(row.sent_at),
            sent_by_name: row.sent_by_name,
            status: row.status,
            skip_reason: row.skip_reason,
            delivery: row.delivery,
        }
    }
}

/// The inbox.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientThreadList {
    /// Up to 100 threads, unread first, then the latest.
    pub items: Vec<PatientThread>,
    /// Threads with unread messages among them.
    pub unread_threads: usize,
}

/// A thread and its latest messages.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientThreadDetail {
    /// The thread.
    pub thread: PatientThread,
    /// Up to the latest 200 messages, oldest first.
    pub messages: Vec<PatientThreadMessage>,
}

impl PatientThreadDetail {
    fn of(view: ThreadView, now: OffsetDateTime) -> Self {
        Self {
            thread: PatientThread::of(view.thread, now),
            messages: view.messages.into_iter().map(Into::into).collect(),
        }
    }
}

/// A free-form reply.
#[derive(Debug, Deserialize, ToSchema)]
pub struct NewPatientThreadReply {
    /// 1 to 4096 characters.
    pub body: String,
    /// Chosen by the client; sending it again after a lost answer queues nothing twice.
    pub client_id: String,
}

/// The clinic's patient conversations on `WhatsApp`, unread first, then the latest. Threads of
/// patients outside the role's reach are left out; unmatched numbers are always shown.
#[utoipa::path(
    get,
    path = "/api/v1/patient-threads",
    operation_id = "listPatientThreads",
    tag = "messages",
    security(("bearer" = [])),
    responses(
        (status = 200, body = PatientThreadList),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks messages.send"),
        (status = 404, description = "Not a clinic, or not a member of it")
    )
)]
pub(crate) async fn list(
    State(state): State<AppState>,
    Require { request, .. }: Require<MessagesSend>,
) -> Result<Json<PatientThreadList>, ApiFailure> {
    let rows = app::list(state.db(), &request.actor, request.request_id).await?;
    let now = OffsetDateTime::now_utc();
    let items: Vec<PatientThread> = rows
        .into_iter()
        .map(|row| PatientThread::of(row, now))
        .collect();
    Ok(Json(PatientThreadList {
        unread_threads: items.iter().filter(|t| t.unread_count > 0).count(),
        items,
    }))
}

/// One conversation and its latest messages. Doesn't mark it read.
#[utoipa::path(
    get,
    path = "/api/v1/patient-threads/{id}",
    operation_id = "getPatientThread",
    tag = "messages",
    params(("id" = String, Path, description = "The thread")),
    security(("bearer" = [])),
    responses(
        (status = 200, body = PatientThreadDetail),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks messages.send"),
        (status = 404, description = "No such thread in this clinic, or its patient is out of the role's reach")
    )
)]
pub(crate) async fn get(
    State(state): State<AppState>,
    Require { request, .. }: Require<MessagesSend>,
    ApiPath(id): ApiPath<Uuid>,
) -> Result<Json<PatientThreadDetail>, ApiFailure> {
    let view = app::get(
        state.db(),
        &request.actor,
        request.request_id,
        PatientThreadId::from_uuid(id),
    )
    .await?;
    Ok(Json(PatientThreadDetail::of(
        view,
        OffsetDateTime::now_utc(),
    )))
}

/// Queues a free-form `WhatsApp` reply to the thread's patient and returns the thread (marked
/// read). Allowed only within 24 hours of the patient's last message; outside it, `409
/// window_closed`: send an approved template from Messages instead. A thread that names no
/// patient is `409 thread_unmatched`. The outbox job sends it after the usual checks (consent
/// for care messages, opt-outs).
#[utoipa::path(
    post,
    path = "/api/v1/patient-threads/{id}/replies",
    operation_id = "replyPatientThread",
    tag = "messages",
    params(("id" = String, Path, description = "The thread")),
    request_body = NewPatientThreadReply,
    security(("bearer" = [])),
    responses(
        (status = 202, body = PatientThreadDetail),
        (status = 400, description = "An empty or too long text, or a bad client_id"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks messages.send"),
        (status = 404, description = "No such thread in this clinic, or its patient is out of the role's reach"),
        (status = 409, description = "`window_closed` (use a template) or `thread_unmatched`")
    )
)]
pub(crate) async fn reply(
    State(state): State<AppState>,
    Require { request, .. }: Require<MessagesSend>,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<NewPatientThreadReply>,
) -> Result<(StatusCode, Json<PatientThreadDetail>), ApiFailure> {
    let client_id = parse_id("client_id", &body.client_id)?;
    let now = OffsetDateTime::now_utc();
    let (view, queued) = app::reply(
        state.db(),
        &request.actor,
        request.request_id,
        PatientThreadId::from_uuid(id),
        &Reply {
            body: body.body,
            client_id,
        },
        now,
    )
    .await?;
    if let Some(message_id) = queued {
        tracing::info!(
            event = Event::PatientThreadReplied.as_str(),
            thread_id = %id,
            message_id = %message_id.uuid(),
            "patient thread reply queued"
        );
    }
    Ok((
        StatusCode::ACCEPTED,
        Json(PatientThreadDetail::of(view, now)),
    ))
}

/// Links an unmatched conversation to a patient.
#[derive(Debug, Deserialize, ToSchema)]
pub struct LinkPatientThread {
    /// The patient of this clinic.
    pub patient_id: String,
}

/// Links an unmatched conversation to a patient of this clinic. Only an unmatched thread links
/// (`409 already_linked` otherwise); an existing link is never overwritten.
#[utoipa::path(
    post,
    path = "/api/v1/patient-threads/{id}/patient",
    operation_id = "linkPatientThread",
    tag = "messages",
    params(("id" = String, Path, description = "The thread")),
    request_body = LinkPatientThread,
    security(("bearer" = [])),
    responses(
        (status = 200, body = PatientThreadDetail),
        (status = 400, description = "A bad patient_id"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks messages.send or patients.read"),
        (status = 404, description = "No such thread or patient in this clinic"),
        (status = 409, description = "`already_linked`")
    )
)]
pub(crate) async fn link_patient(
    State(state): State<AppState>,
    Require { request, .. }: Require<MessagesSend>,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<LinkPatientThread>,
) -> Result<Json<PatientThreadDetail>, ApiFailure> {
    let patient_id = parse_id("patient_id", &body.patient_id)?;
    let view = app::link_patient(
        state.db(),
        &request.actor,
        request.request_id,
        PatientThreadId::from_uuid(id),
        PatientId::from_uuid(patient_id),
    )
    .await?;
    tracing::info!(
        event = Event::PatientThreadLinked.as_str(),
        thread_id = %id,
        patient_id = %patient_id,
        "patient thread linked"
    );
    Ok(Json(PatientThreadDetail::of(
        view,
        OffsetDateTime::now_utc(),
    )))
}

/// Marks the conversation read for the whole desk.
#[utoipa::path(
    post,
    path = "/api/v1/patient-threads/{id}/read",
    operation_id = "readPatientThread",
    tag = "messages",
    params(("id" = String, Path, description = "The thread")),
    security(("bearer" = [])),
    responses(
        (status = 204, description = "Read"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks messages.send"),
        (status = 404, description = "No such thread in this clinic, or its patient is out of the role's reach")
    )
)]
pub(crate) async fn mark_read(
    State(state): State<AppState>,
    Require { request, .. }: Require<MessagesSend>,
    ApiPath(id): ApiPath<Uuid>,
) -> Result<StatusCode, ApiFailure> {
    app::mark_read(
        state.db(),
        &request.actor,
        request.request_id,
        PatientThreadId::from_uuid(id),
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
