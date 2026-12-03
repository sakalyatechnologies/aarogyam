//! Meta's `WhatsApp` webhook (docs/whatsapp.md), with no sign-in. `GET` answers the
//! subscription handshake with the verify token; `POST` is checked with `X-Hub-Signature-256`
//! over the raw body and answers 200 at once for every authentic request. It records message
//! statuses, template reviews, STOP replies, and inbound messages into the clinic's patient
//! threads (docs/decisions.md, "Two-way patient threads"). **An inbound message's text is stored
//! in the thread only: it is never logged or passed on.**

use aarogyam_app::messaging as app;
use aarogyam_app::patient_threads as threads;
use aarogyam_dal::patient_threads::Inbound as ThreadInbound;
use aarogyam_domain::event::Event;
use aarogyam_domain::patient_thread::{ContentKind, phone_of_wa_id};
use aarogyam_domain::whatsapp::{TemplateStatus, is_stop};
use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use sakalya_http::ApiError;
use serde::Deserialize;
use time::OffsetDateTime;

use crate::AppState;
use crate::failure::ApiFailure;

/// Largest webhook body.
pub(crate) const MAX_BODY: usize = aarogyam_notify::hub_signature::MAX_BODY;

/// The subscription handshake's query.
#[derive(Debug, Deserialize)]
pub(crate) struct Handshake {
    #[serde(rename = "hub.mode")]
    mode: Option<String>,
    #[serde(rename = "hub.verify_token")]
    verify_token: Option<String>,
    #[serde(rename = "hub.challenge")]
    challenge: Option<String>,
}

/// Meta's subscription check: echoes `hub.challenge` when `hub.mode` is `subscribe` and
/// `hub.verify_token` is the configured one.
#[utoipa::path(
    get,
    path = "/api/v1/webhooks/whatsapp",
    operation_id = "whatsappWebhookHandshake",
    tag = "messages",
    params(
        ("hub.mode" = String, Query, description = "`subscribe`"),
        ("hub.verify_token" = String, Query, description = "The configured verify token"),
        ("hub.challenge" = String, Query, description = "Echoed back")
    ),
    responses(
        (status = 200, description = "The challenge, as plain text", body = String),
        (status = 403, description = "Wrong mode or token, or none configured")
    )
)]
pub(crate) async fn handshake(
    State(state): State<AppState>,
    Query(query): Query<Handshake>,
) -> Result<String, ApiFailure> {
    let token = query.verify_token.as_deref().unwrap_or_default();
    match (query.mode.as_deref(), query.challenge) {
        (Some("subscribe"), Some(challenge))
            if challenge.len() <= 200 && state.notifier().whatsapp_verify_token_matches(token) =>
        {
            Ok(challenge)
        }
        _ => Err(ApiError::forbidden("forbidden", "not subscribed").into()),
    }
}

#[derive(Deserialize)]
struct Payload {
    #[serde(default)]
    entry: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    #[serde(default)]
    changes: Vec<Change>,
}

#[derive(Deserialize)]
struct Change {
    field: String,
    value: serde_json::Value,
}

#[derive(Deserialize, Default)]
struct MessagesValue {
    metadata: Option<Metadata>,
    #[serde(default)]
    contacts: Vec<Contact>,
    #[serde(default)]
    statuses: Vec<Status>,
    #[serde(default)]
    messages: Vec<Inbound>,
}

/// The number that received the messages.
#[derive(Deserialize)]
struct Metadata {
    phone_number_id: Option<String>,
}

/// A sender's profile. No `Debug`: it holds a name and a number.
#[derive(Deserialize)]
struct Contact {
    wa_id: Option<String>,
    profile: Option<Profile>,
}

#[derive(Deserialize)]
struct Profile {
    name: Option<String>,
}

#[derive(Deserialize)]
struct Status {
    id: String,
    #[serde(rename = "status")]
    state: String,
    timestamp: Option<String>,
}

/// An inbound message: what a thread and a STOP check need. No `Debug`, so it can't be logged.
#[derive(Deserialize)]
struct Inbound {
    from: String,
    id: Option<String>,
    timestamp: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    context: Option<Context>,
    text: Option<Text>,
    button: Option<Button>,
    interactive: Option<Interactive>,
    image: Option<Media>,
    video: Option<Media>,
    document: Option<Media>,
}

/// A photo, video or file: only its caption is kept (the media itself is not fetched).
#[derive(Deserialize)]
struct Media {
    caption: Option<String>,
}

#[derive(Deserialize)]
struct Context {
    id: Option<String>,
}

#[derive(Deserialize)]
struct Text {
    body: String,
}

#[derive(Deserialize)]
struct Button {
    text: Option<String>,
    payload: Option<String>,
}

#[derive(Deserialize)]
struct Interactive {
    button_reply: Option<Reply>,
    list_reply: Option<Reply>,
}

#[derive(Deserialize)]
struct Reply {
    title: Option<String>,
}

#[derive(Deserialize)]
struct TemplateReview {
    event: String,
    message_template_name: String,
    message_template_language: String,
}

impl Inbound {
    /// Whether any text the patient sent or tapped is a STOP keyword.
    fn asks_to_stop(&self) -> bool {
        let texts = [
            self.text.as_ref().map(|text| text.body.as_str()),
            self.button
                .as_ref()
                .and_then(|button| button.text.as_deref()),
            self.button
                .as_ref()
                .and_then(|button| button.payload.as_deref()),
            self.interactive
                .as_ref()
                .and_then(|interactive| interactive.button_reply.as_ref())
                .and_then(|reply| reply.title.as_deref()),
        ];
        texts.into_iter().flatten().any(is_stop)
    }

    /// The text a thread shows: the message, the button or reply tapped, or a media caption.
    fn shown_text(&self) -> Option<&str> {
        let interactive = self.interactive.as_ref().and_then(|interactive| {
            interactive
                .button_reply
                .as_ref()
                .or(interactive.list_reply.as_ref())
                .and_then(|reply| reply.title.as_deref())
        });
        let caption = [&self.image, &self.video, &self.document]
            .into_iter()
            .flatten()
            .find_map(|media| media.caption.as_deref());
        self.text
            .as_ref()
            .map(|text| text.body.as_str())
            .or_else(|| self.button.as_ref().and_then(|b| b.text.as_deref()))
            .or(interactive)
            .or(caption)
            .filter(|text| !text.trim().is_empty())
    }
}

/// Meta's Unix-seconds timestamp, or `now`.
fn at_or(timestamp: Option<&str>, now: OffsetDateTime) -> OffsetDateTime {
    timestamp
        .and_then(|text| text.parse::<i64>().ok())
        .and_then(|seconds| OffsetDateTime::from_unix_timestamp(seconds).ok())
        .filter(|at| *at <= now + time::Duration::minutes(5))
        .unwrap_or(now)
}

fn review_status(event: &str) -> Option<TemplateStatus> {
    match event {
        "APPROVED" => Some(TemplateStatus::Approved),
        "REJECTED" | "DISABLED" => Some(TemplateStatus::Rejected),
        "PAUSED" | "FLAGGED" => Some(TemplateStatus::Paused),
        _ => None,
    }
}

/// Stores an inbound message in the patient thread of the clinic it is for; true when stored
/// (not a repeat, and a clinic was found).
async fn keep_in_thread(
    state: &AppState,
    value: &MessagesValue,
    inbound: &Inbound,
    number_id: Option<&str>,
    context: Option<&str>,
    now: OffsetDateTime,
) -> Result<bool, ApiFailure> {
    let (Some(phone), Some(wamid)) = (
        phone_of_wa_id(&inbound.from),
        inbound.id.as_deref().filter(|id| !id.is_empty()),
    ) else {
        return Ok(false);
    };
    let contact_name = value
        .contacts
        .iter()
        .find(|contact| contact.wa_id.as_deref() == Some(inbound.from.as_str()))
        .and_then(|contact| contact.profile.as_ref())
        .and_then(|profile| profile.name.as_deref());
    let message = ThreadInbound {
        number_id,
        phone_e164: &phone,
        wamid,
        context_wamid: context,
        content_kind: ContentKind::of_meta(inbound.kind.as_deref().unwrap_or("text")).as_str(),
        body: inbound.shown_text(),
        contact_name,
        sent_at: at_or(inbound.timestamp.as_deref(), now),
    };
    Ok(threads::receive(state.db(), &message).await? == "stored")
}

/// Meta's `WhatsApp` events, signed with the app secret (`X-Hub-Signature-256: sha256=<hex>`
/// over the raw body; 1 MB cap). Records statuses (sent, delivered, read, failed; each once, in
/// any order), template reviews, STOP replies (the sender opts out of `WhatsApp`), and every
/// inbound message into the patient thread of the clinic it is for (its own number, else the
/// clinic quoted or that last wrote to the phone in 30 days; none, and it is dropped). Answers
/// 200 for every authentic request.
#[utoipa::path(
    post,
    path = "/api/v1/webhooks/whatsapp",
    operation_id = "whatsappWebhook",
    tag = "messages",
    responses(
        (status = 200, description = "Accepted"),
        (status = 400, description = "Authentic but not a WhatsApp event"),
        (status = 401, description = "The signature is missing or wrong, or no app secret is configured"),
        (status = 413, description = "The body is too large")
    )
)]
pub(crate) async fn receive(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, ApiFailure> {
    let signature = headers
        .get("x-hub-signature-256")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    state
        .notifier()
        .verify_whatsapp_webhook(signature, &body)
        .map_err(|_| ApiError::unauthenticated())?;
    let payload: Payload = serde_json::from_slice(&body)
        .map_err(|_| ApiError::bad_request("invalid_request", "not a WhatsApp event"))?;
    let now = OffsetDateTime::now_utc();
    let (mut statuses, mut stops, mut reviews, mut received) = (0_usize, 0_i32, 0_i32, 0_usize);
    for change in payload.entry.into_iter().flat_map(|entry| entry.changes) {
        match change.field.as_str() {
            "messages" => {
                let value: MessagesValue = serde_json::from_value(change.value).unwrap_or_default();
                for status in &value.statuses {
                    let at = at_or(status.timestamp.as_deref(), now);
                    app::whatsapp_status(state.db(), &status.id, &status.state, at).await?;
                    statuses += 1;
                }
                let number_id = value
                    .metadata
                    .as_ref()
                    .and_then(|metadata| metadata.phone_number_id.as_deref())
                    .filter(|id| !id.is_empty() && id.len() <= 30);
                for inbound in &value.messages {
                    let context = inbound.context.as_ref().and_then(|c| c.id.as_deref());
                    let context = context.filter(|id| !id.is_empty() && id.len() <= 180);
                    if inbound.asks_to_stop() {
                        stops += app::whatsapp_stop(state.db(), &inbound.from, context, number_id)
                            .await?;
                    }
                    if keep_in_thread(&state, &value, inbound, number_id, context, now).await? {
                        received += 1;
                    }
                }
            }
            "message_template_status_update" => {
                let Ok(review) = serde_json::from_value::<TemplateReview>(change.value) else {
                    continue;
                };
                if let Some(status) = review_status(&review.event) {
                    reviews += app::whatsapp_template_reviewed(
                        state.db(),
                        &review.message_template_name,
                        &review.message_template_language,
                        status,
                    )
                    .await?;
                }
            }
            _ => {}
        }
    }
    if received > 0 {
        tracing::info!(
            event = Event::PatientThreadReceived.as_str(),
            messages = received,
            "patient thread messages received"
        );
    }
    if stops > 0 {
        tracing::info!(
            event = Event::ContactOptedOut.as_str(),
            source = "stop_keyword",
            clinics = stops,
            "contact opted out"
        );
    }
    tracing::info!(
        event = Event::MessageEventReceived.as_str(),
        provider = "meta",
        statuses,
        reviews,
        "provider event received"
    );
    Ok(StatusCode::OK)
}
