//! Patient threads: `WhatsApp` conversations between a clinic and one phone (migration 0770).
//! The webhook records inbound messages through the definer function `app.whatsapp_inbound`
//! (no clinic, no sign-in); everything else runs inside a clinic transaction, so row-level
//! security limits it to that clinic.

use sakalya_db::DbError;
use sqlx::{PgConnection, PgPool};
use time::OffsetDateTime;
use uuid::Uuid;

/// An inbound message as the webhook hands it over.
#[derive(Clone, Copy)]
pub struct Inbound<'a> {
    /// Meta's id of the number that received it.
    pub number_id: Option<&'a str>,
    /// The sender, E.164.
    pub phone_e164: &'a str,
    /// Meta's message id.
    pub wamid: &'a str,
    /// The message it quotes, if any.
    pub context_wamid: Option<&'a str>,
    /// `text`, `image`...
    pub content_kind: &'a str,
    /// The text or caption.
    pub body: Option<&'a str>,
    /// The sender's `WhatsApp` profile name.
    pub contact_name: Option<&'a str>,
    /// When Meta says it was sent.
    pub sent_at: OffsetDateTime,
}

/// Records an inbound message: `stored`, `repeat` or `no_clinic`.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn inbound(pool: &PgPool, message: &Inbound<'_>) -> Result<String, DbError> {
    let outcome = sqlx::query_scalar!(
        r#"select app.whatsapp_inbound($1, $2, $3, $4, $5, $6, $7, $8) as "outcome!""#,
        message.number_id,
        message.phone_e164,
        message.wamid,
        message.context_wamid,
        message.content_kind,
        message.body,
        message.contact_name,
        message.sent_at,
    )
    .fetch_one(pool)
    .await?;
    Ok(outcome)
}

/// A thread as the inbox lists it.
#[derive(Debug, Clone)]
pub struct ThreadRow {
    /// Identifier.
    pub id: Uuid,
    /// The patient's number.
    pub phone_e164: String,
    /// The patient, when exactly one has the phone.
    pub patient_id: Option<Uuid>,
    /// Their name.
    pub patient_name: Option<String>,
    /// Their clinic number (`SC-1042`).
    pub patient_number: Option<String>,
    /// The `WhatsApp` profile name.
    pub contact_name: Option<String>,
    /// The patient's last message.
    pub last_inbound_at: Option<OffsetDateTime>,
    /// The last message either way.
    pub last_message_at: OffsetDateTime,
    /// Inbound messages since the desk last read it.
    pub unread_count: i32,
    /// The last message's text, cut to 120 characters.
    pub last_body: Option<String>,
    /// The last message's direction.
    pub last_direction: Option<String>,
    /// The last message's kind.
    pub last_content_kind: Option<String>,
}

/// The clinic's threads, unread first, then the latest; threads naming a patient outside the
/// member's reach are left out (`member` `None`: every patient).
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn list(
    conn: &mut PgConnection,
    member: Option<Uuid>,
    limit: i64,
) -> Result<Vec<ThreadRow>, DbError> {
    let rows = sqlx::query_as!(
        ThreadRow,
        r#"select t.id, t.phone_e164, t.patient_id as "patient_id?",
                  p.full_name as "patient_name?", p.number as "patient_number?",
                  t.contact_name as "contact_name?", t.last_inbound_at as "last_inbound_at?",
                  t.last_message_at, t.unread_count,
                  left(l.body, 120) as "last_body?", l.direction as "last_direction?",
                  l.content_kind as "last_content_kind?"
           from aarogyam.patient_threads t
           left join aarogyam.patients p on p.org_id = t.org_id and p.id = t.patient_id
           left join lateral (
             select m.body, m.direction, m.content_kind
             from aarogyam.patient_thread_messages m
             where m.org_id = t.org_id and m.thread_id = t.id
             order by m.sent_at desc, m.id desc
             limit 1
           ) l on true
           where t.patient_id is null or app.patient_in_reach(t.patient_id, $1)
           order by (t.unread_count > 0) desc, t.last_message_at desc, t.id desc
           limit $2"#,
        member,
        limit,
    )
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// One thread, when it is in this clinic and in the member's reach.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn get(
    conn: &mut PgConnection,
    id: Uuid,
    member: Option<Uuid>,
) -> Result<Option<ThreadRow>, DbError> {
    let row = sqlx::query_as!(
        ThreadRow,
        r#"select t.id, t.phone_e164, t.patient_id as "patient_id?",
                  p.full_name as "patient_name?", p.number as "patient_number?",
                  t.contact_name as "contact_name?", t.last_inbound_at as "last_inbound_at?",
                  t.last_message_at, t.unread_count,
                  null::text as "last_body?", null::text as "last_direction?",
                  null::text as "last_content_kind?"
           from aarogyam.patient_threads t
           left join aarogyam.patients p on p.org_id = t.org_id and p.id = t.patient_id
           where t.id = $1
             and (t.patient_id is null or app.patient_in_reach(t.patient_id, $2))"#,
        id,
        member,
    )
    .fetch_optional(conn)
    .await?;
    Ok(row)
}

/// A message in a thread.
#[derive(Debug, Clone)]
pub struct ThreadMessageRow {
    /// Identifier.
    pub id: Uuid,
    /// `inbound` or `outbound`.
    pub direction: String,
    /// `text`, `image`...
    pub content_kind: String,
    /// The text or caption.
    pub body: Option<String>,
    /// When it was sent (Meta's time for inbound ones).
    pub sent_at: OffsetDateTime,
    /// Who replied.
    pub sent_by_name: Option<String>,
    /// A reply's queue status: `queued`, `sending`, `sent`, `failed` or `skipped`.
    pub status: Option<String>,
    /// Why a reply was skipped.
    pub skip_reason: Option<String>,
    /// What Meta last reported about a reply: `delivered`, `read`...
    pub delivery: Option<String>,
}

/// The thread's latest `limit` messages, oldest first.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn messages(
    conn: &mut PgConnection,
    thread_id: Uuid,
    limit: i64,
) -> Result<Vec<ThreadMessageRow>, DbError> {
    let mut rows = sqlx::query_as!(
        ThreadMessageRow,
        r#"select tm.id, tm.direction, tm.content_kind, tm.body as "body?", tm.sent_at,
                  coalesce(ms.display_name, u.display_name) as "sent_by_name?",
                  q.status as "status?", q.skip_reason as "skip_reason?",
                  q.delivery as "delivery?"
           from aarogyam.patient_thread_messages tm
           left join aarogyam.memberships ms on ms.org_id = tm.org_id and ms.id = tm.sent_by
           left join aarogyam.users u on u.id = ms.user_id
           left join aarogyam.messages q on q.org_id = tm.org_id and q.id = tm.message_id
           where tm.thread_id = $1
           order by tm.sent_at desc, tm.id desc
           limit $2"#,
        thread_id,
        limit,
    )
    .fetch_all(conn)
    .await?;
    rows.reverse();
    Ok(rows)
}

/// A reply to record with its queued message.
#[derive(Debug, Clone, Copy)]
pub struct NewReply<'a> {
    /// Identifier.
    pub id: Uuid,
    /// The thread.
    pub thread_id: Uuid,
    /// The queued message that carries it.
    pub message_id: Uuid,
    /// The text.
    pub body: &'a str,
    /// The member who wrote it.
    pub sent_by: Uuid,
    /// When.
    pub sent_at: OffsetDateTime,
}

/// Records a reply and marks the thread read (the replier saw it).
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn insert_reply(conn: &mut PgConnection, reply: &NewReply<'_>) -> Result<(), DbError> {
    sqlx::query!(
        r#"insert into aarogyam.patient_thread_messages (id, thread_id, direction, content_kind,
                                                         body, message_id, sent_by, sent_at)
           values ($1, $2, 'outbound', 'text', $3, $4, $5, $6)"#,
        reply.id,
        reply.thread_id,
        reply.body,
        reply.message_id,
        reply.sent_by,
        reply.sent_at,
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        r#"update aarogyam.patient_threads
           set last_message_at = greatest(last_message_at, $2), unread_count = 0,
               last_read_at = $2
           where id = $1"#,
        reply.thread_id,
        reply.sent_at,
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Marks the thread read; false when it isn't in this clinic.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn mark_read(
    conn: &mut PgConnection,
    thread_id: Uuid,
    at: OffsetDateTime,
) -> Result<bool, DbError> {
    let done = sqlx::query!(
        r#"update aarogyam.patient_threads set unread_count = 0, last_read_at = $2
           where id = $1"#,
        thread_id,
        at,
    )
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Whether the active (not deleted or merged) patient is in this clinic and within `member`'s reach.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn patient_reachable(
    conn: &mut PgConnection,
    patient_id: Uuid,
    member: Option<Uuid>,
) -> Result<bool, DbError> {
    let found = sqlx::query_scalar!(
        r#"select exists (select 1 from aarogyam.patients
                          where id = $1 and deleted_at is null and status <> 'merged'
                            and app.patient_in_reach(id, $2)) as "found!""#,
        patient_id,
        member,
    )
    .fetch_one(conn)
    .await?;
    Ok(found)
}

/// Links an unmatched thread to a patient; false when the thread is already linked.
///
/// # Errors
/// [`DbError`] on a database failure (the composite key refuses another clinic's patient).
pub async fn link_patient(
    conn: &mut PgConnection,
    thread_id: Uuid,
    patient_id: Uuid,
) -> Result<bool, DbError> {
    let done = sqlx::query!(
        r#"update aarogyam.patient_threads set patient_id = $2
           where id = $1 and patient_id is null"#,
        thread_id,
        patient_id,
    )
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Whether a reply with this dedupe key was queued before (a retry).
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn reply_queued(conn: &mut PgConnection, dedupe_key: &str) -> Result<bool, DbError> {
    let found = sqlx::query_scalar!(
        r#"select exists (select 1 from aarogyam.messages where dedupe_key = $1) as "found!""#,
        dedupe_key,
    )
    .fetch_one(conn)
    .await?;
    Ok(found)
}
