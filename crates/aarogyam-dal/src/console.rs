//! Queries behind Sakalya's console. The console sees counts and service health, never patient
//! records; each call is one `SECURITY DEFINER` function (`db/migrations/0013_platform.sql`).
//! The API checks the caller's platform role before calling these.

use sakalya_db::DbError;
use sqlx::PgPool;
use time::OffsetDateTime;
use uuid::Uuid;

/// A clinic as the console lists it.
#[derive(Debug, Clone, serde::Serialize)]
pub struct ConsoleClinic {
    /// The clinic.
    pub id: Uuid,
    /// Its subdomain.
    pub slug: String,
    /// Its name.
    pub name: String,
    /// `dental` or `general`.
    pub specialty: String,
    /// `trial`, `active`, `suspended` or `churned`.
    pub status: String,
    /// When it was created.
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    /// The portal host name.
    pub portal_host: Option<String>,
    /// Whether the edge serves it: `pending`, `ready` or `failed`.
    pub address_status: Option<String>,
    /// Members with an active membership.
    pub active_members: i64,
    /// Patients, excluding deleted records.
    pub patients: i64,
}

/// Every clinic, newest first.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn clinics(pool: &PgPool) -> Result<Vec<ConsoleClinic>, DbError> {
    let rows = sqlx::query_as!(
        ConsoleClinic,
        r#"select id as "id!", slug as "slug!", name as "name!", specialty as "specialty!", status as "status!",
                  created_at as "created_at!", portal_host, address_status,
                  active_members as "active_members!",
                  patients as "patients!"
           from app.console_clinics()"#
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// What creating a clinic needs. Values are validated by the caller.
#[derive(Debug, Clone)]
pub struct NewClinic<'a> {
    /// Subdomain.
    pub slug: &'a str,
    /// Name.
    pub name: &'a str,
    /// Patient-number prefix.
    pub number_prefix: &'a str,
    /// Specialty.
    pub specialty: &'a str,
    /// Portal host name, `<slug>.<portal domain>`.
    pub portal_host: &'a str,
    /// The owner's email, invited as the clinic owner.
    pub owner_email: &'a str,
    /// SHA-256 (hex) of the invitation token; the token itself is never stored.
    pub invite_token_hash: &'a str,
    /// When the invitation expires.
    pub invite_expires_at: OffsetDateTime,
    /// The Sakalya staff member creating it.
    pub created_by: Uuid,
    /// The invitation email's outbox message.
    pub message: &'a InviteMessage<'a>,
}

/// The invitation email to queue with the invitation, in the same transaction.
#[derive(Debug, Clone)]
pub struct InviteMessage<'a> {
    /// The outbox message id.
    pub id: Uuid,
    /// The message kind (`staff.invited`).
    pub event: &'a str,
    /// The template's values; the invitation id is added by the database.
    pub payload: &'a serde_json::Value,
    /// The invitation token, kept until the email is sent.
    pub secret: &'a str,
}

/// The clinic and owner invitation just created.
#[derive(Debug, Clone, Copy)]
pub struct CreatedClinic {
    /// The new clinic.
    pub org_id: Uuid,
    /// The owner's invitation.
    pub invitation_id: Uuid,
}

/// Creates a clinic with its portal host, branch, settings, template roles, an owner invitation
/// and the invitation's email, in one transaction.
///
/// # Errors
/// [`DbError`] on a database failure; a taken slug or host is a conflict.
pub async fn create_clinic(pool: &PgPool, new: &NewClinic<'_>) -> Result<CreatedClinic, DbError> {
    let row = sqlx::query!(
        r#"select org_id as "org_id!", invitation_id as "invitation_id!"
           from app.console_create_clinic_invited($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)"#,
        new.slug,
        new.name,
        new.number_prefix,
        new.specialty,
        new.portal_host,
        new.owner_email,
        new.invite_token_hash,
        new.invite_expires_at,
        new.created_by,
        new.message.id,
        new.message.event,
        new.message.payload,
        new.message.secret
    )
    .fetch_one(pool)
    .await?;
    Ok(CreatedClinic {
        org_id: row.org_id,
        invitation_id: row.invitation_id,
    })
}

/// What sending a clinic's owner invitation again needs.
#[derive(Debug, Clone)]
pub struct ResendOwnerInvitation<'a> {
    /// The clinic.
    pub org_id: Uuid,
    /// SHA-256 (hex) of the new token.
    pub token_hash: &'a str,
    /// When the invitation now expires.
    pub expires_at: OffsetDateTime,
    /// The Sakalya staff member resending.
    pub resent_by: Uuid,
    /// The new email.
    pub message: &'a InviteMessage<'a>,
}

/// The outcome of resending an owner invitation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resent {
    /// A new token and email; the owner's address.
    Resent {
        /// The invitation, with its token replaced.
        invitation_id: Uuid,
        /// The owner's address.
        email: String,
    },
    /// The owner already joined.
    Accepted,
    /// The clinic has no owner invitation (or doesn't exist).
    None,
}

/// Replaces the owner invitation's token and queues the email again, unless the owner joined.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn resend_owner_invitation(
    pool: &PgPool,
    resend: &ResendOwnerInvitation<'_>,
) -> Result<Resent, DbError> {
    let row = sqlx::query!(
        r#"select invitation_id, email, outcome as "outcome!"
           from app.console_resend_owner_invitation($1, $2, $3, $4, $5, $6, $7, $8)"#,
        resend.org_id,
        resend.token_hash,
        resend.expires_at,
        resend.resent_by,
        resend.message.id,
        resend.message.event,
        resend.message.payload,
        resend.message.secret
    )
    .fetch_one(pool)
    .await?;
    Ok(match (row.outcome.as_str(), row.invitation_id, row.email) {
        ("resent", Some(invitation_id), Some(email)) => Resent::Resent {
            invitation_id,
            email,
        },
        ("accepted", ..) => Resent::Accepted,
        _ => Resent::None,
    })
}

/// How setting a clinic's `WhatsApp` number went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhatsappNumberSet {
    /// Saved.
    Saved,
    /// No such clinic.
    NoClinic,
    /// Another clinic has the number.
    InUse,
}

/// Sets a clinic's `WhatsApp` number, or clears it with `None`.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn set_whatsapp_number(
    pool: &PgPool,
    org_id: Uuid,
    number: Option<&str>,
    set_by: Uuid,
) -> Result<WhatsappNumberSet, DbError> {
    let outcome = sqlx::query_scalar!(
        r#"select app.set_clinic_whatsapp_number($1, $2, $3) as "outcome!""#,
        org_id,
        number,
        set_by
    )
    .fetch_one(pool)
    .await?;
    Ok(match outcome.as_str() {
        "ok" => WhatsappNumberSet::Saved,
        "in_use" => WhatsappNumberSet::InUse,
        _ => WhatsappNumberSet::NoClinic,
    })
}

/// How the clinic owner's invitation email went, without the address, payload or body.
#[derive(Debug, Clone)]
pub struct OwnerInviteDelivery {
    /// The owner invitation the email carried.
    pub invitation_id: Uuid,
    /// `pending`, `sent` or `failed`.
    pub status: String,
    /// `log` or `resend`, once a send was tried.
    pub provider: Option<String>,
    /// Send attempts so far.
    pub attempts: i32,
    /// Why the last attempt failed (at most 200 characters).
    pub last_error: Option<String>,
    /// When the email was queued.
    pub queued_at: OffsetDateTime,
    /// When it was sent.
    pub sent_at: Option<OffsetDateTime>,
}

/// The latest owner-invitation email's outcome, or `None` when nothing was queued.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn owner_invite_delivery(
    pool: &PgPool,
    org_id: Uuid,
) -> Result<Option<OwnerInviteDelivery>, DbError> {
    let row = sqlx::query_as!(
        OwnerInviteDelivery,
        r#"select invitation_id as "invitation_id!", status as "status!", provider,
                  attempts as "attempts!", last_error, queued_at as "queued_at!", sent_at
           from app.console_owner_invite_delivery($1)"#,
        org_id
    )
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

/// Database health for the service dashboard, as JSON: connections, cache hit ratio, size,
/// the biggest tables and the slowest statements.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn db_health(pool: &PgPool) -> Result<serde_json::Value, DbError> {
    let value = sqlx::query_scalar!(r#"select app.db_health() as "health!""#)
        .fetch_one(pool)
        .await?;
    Ok(value)
}

/// One clinic as the console shows it: counts and hosts, never patient records.
#[derive(Debug, Clone)]
pub struct ClinicDetail {
    /// The clinic.
    pub id: Uuid,
    /// Its subdomain.
    pub slug: String,
    /// Its name.
    pub name: String,
    /// `dental` or `general`.
    pub specialty: String,
    /// `trial`, `active`, `suspended` or `churned`.
    pub status: String,
    /// Its time zone.
    pub timezone: String,
    /// When it was created.
    pub created_at: OffsetDateTime,
    /// Its host names, primary first.
    pub hosts: Vec<String>,
    /// Whether the edge serves its portal host: `pending`, `ready` or `failed`.
    pub address_status: Option<String>,
    /// Why the last attempt to make it work failed.
    pub address_error: Option<String>,
    /// Members with an active membership.
    pub active_members: i64,
    /// Patients, excluding deleted records.
    pub patients: i64,
    /// Invitations neither accepted nor expired.
    pub pending_invitations: i64,
    /// The clinic's own `WhatsApp` number (Meta's phone number id), if it has one.
    pub whatsapp_phone_number_id: Option<String>,
}

/// A clinic, if it exists.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn clinic(pool: &PgPool, org_id: Uuid) -> Result<Option<ClinicDetail>, DbError> {
    let row = sqlx::query_as!(
        ClinicDetail,
        r#"select id as "id!", slug as "slug!", name as "name!", specialty as "specialty!",
                  status as "status!", timezone as "timezone!", created_at as "created_at!",
                  hosts as "hosts!", address_status, address_error, active_members as "active_members!", patients as "patients!",
                  pending_invitations as "pending_invitations!", whatsapp_phone_number_id
           from app.console_clinic($1)"#,
        org_id
    )
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

/// A clinic's member as the console lists them.
#[derive(Debug, Clone)]
pub struct ClinicMember {
    /// The membership.
    pub membership_id: Uuid,
    /// Their name.
    pub display_name: String,
    /// Their sign-in address.
    pub email: Option<String>,
    /// Role key, such as `doctor`.
    pub role_key: String,
    /// Role name.
    pub role_name: String,
    /// `invited`, `active`, `suspended` or `left`.
    pub status: String,
    /// When they joined.
    pub joined_at: Option<OffsetDateTime>,
}

/// A clinic's members.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn clinic_members(pool: &PgPool, org_id: Uuid) -> Result<Vec<ClinicMember>, DbError> {
    let rows = sqlx::query_as!(
        ClinicMember,
        r#"select membership_id as "membership_id!", display_name as "display_name!", email,
                  role_key as "role_key!", role_name as "role_name!", status as "status!", joined_at
           from app.console_clinic_members($1)"#,
        org_id
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// An invitation not yet accepted or expired.
#[derive(Debug, Clone)]
pub struct ClinicInvitation {
    /// The invitation.
    pub id: Uuid,
    /// Who was invited.
    pub email: Option<String>,
    /// Role key.
    pub role_key: String,
    /// Role name.
    pub role_name: String,
    /// When it expires.
    pub expires_at: OffsetDateTime,
    /// When it was sent.
    pub created_at: OffsetDateTime,
}

/// A clinic's open invitations.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn clinic_invitations(
    pool: &PgPool,
    org_id: Uuid,
) -> Result<Vec<ClinicInvitation>, DbError> {
    let rows = sqlx::query_as!(
        ClinicInvitation,
        r#"select id as "id!", email, role_key as "role_key!", role_name as "role_name!",
                  expires_at as "expires_at!", created_at as "created_at!"
           from app.console_clinic_invitations($1)"#,
        org_id
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Why a platform-staff change was refused.
#[derive(Debug, thiserror::Error)]
pub enum PlatformError {
    /// The person holds an active clinic membership; staff accounts are separate from clinic accounts.
    #[error(
        "this person holds an active clinic membership; platform access needs an account with no clinic membership"
    )]
    ClinicMember,
    /// The change would leave the console with no active owner.
    #[error("refusing to remove the last active platform owner; grant another owner first")]
    LastOwner,
    /// Nobody with that email address is active platform staff.
    #[error("no active platform staff with that email address")]
    NotStaff,
    /// The database failed.
    #[error(transparent)]
    Db(#[from] DbError),
}

/// Sorts a database error into the refusals the separation triggers raise
/// (`db/migrations/0172_platform_separation.sql`).
fn refusal(error: sqlx::Error) -> PlatformError {
    match error
        .as_database_error()
        .and_then(sqlx::error::DatabaseError::code)
        .as_deref()
    {
        Some("AP001") => PlatformError::ClinicMember,
        Some("AP002") => PlatformError::LastOwner,
        _ => PlatformError::Db(error.into()),
    }
}

/// Makes the person with `auth_uid` active Sakalya staff with `role`, creating their user
/// record if needed. Over the owner connection only (`aarogyam platform grant`): the API
/// role can't write these tables. The change is audited by the table's trigger.
///
/// # Errors
/// [`PlatformError::ClinicMember`] when they hold an active clinic membership;
/// [`PlatformError::LastOwner`] when this would demote the last owner; [`PlatformError::Db`]
/// on a database failure.
pub async fn grant_platform(
    owner: &PgPool,
    auth_uid: Uuid,
    email: &str,
    display_name: &str,
    role: &str,
) -> Result<Uuid, PlatformError> {
    sqlx::query_scalar!(
        r#"with person as (
             insert into aarogyam.users as u (auth_uid, email, display_name)
             values ($1, $2, $3)
             on conflict (auth_uid) do update set email = coalesce(u.email, excluded.email)
             returning u.id
           )
           insert into aarogyam.platform_users as p (user_id, role, active)
           select id, $4, true from person
           on conflict (user_id) do update set role = excluded.role, active = true
           returning p.user_id"#,
        auth_uid,
        email,
        display_name,
        role
    )
    .fetch_one(owner)
    .await
    .map_err(refusal)
}

/// Ends the platform access of the active staff member with `email`; their user record stays.
///
/// # Errors
/// [`PlatformError::NotStaff`] when nobody active has that email;
/// [`PlatformError::LastOwner`] when they are the last active owner; [`PlatformError::Db`]
/// on a database failure.
pub async fn revoke_platform(owner: &PgPool, email: &str) -> Result<Uuid, PlatformError> {
    sqlx::query_scalar!(
        r#"update aarogyam.platform_users p set active = false
           from aarogyam.users u
           where u.id = p.user_id and u.email = lower($1) and p.active
           returning p.user_id"#,
        email
    )
    .fetch_optional(owner)
    .await
    .map_err(refusal)?
    .ok_or(PlatformError::NotStaff)
}

/// A platform staff member, for `aarogyam platform list`.
#[derive(Debug, Clone)]
pub struct PlatformStaff {
    /// Their sign-in email address.
    pub email: Option<String>,
    /// Their name.
    pub display_name: String,
    /// `owner`, `support`, `onboarding` or `analyst`.
    pub role: String,
    /// Whether they can use the console now.
    pub active: bool,
}

/// All platform staff, active first.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn list_platform(owner: &PgPool) -> Result<Vec<PlatformStaff>, DbError> {
    let rows = sqlx::query_as!(
        PlatformStaff,
        r#"select u.email, u.display_name, p.role, p.active
           from aarogyam.platform_users p
           join aarogyam.users u on u.id = p.user_id
           order by p.active desc, p.role, u.email"#
    )
    .fetch_all(owner)
    .await?;
    Ok(rows)
}

/// Makes the person with `auth_uid` an active member of the clinic `slug` with the role
/// `role_key`, creating their user record if needed; an existing membership takes the new
/// role and becomes active. Over the owner connection only (`aarogyam admin add-member`),
/// for the first owner of a clinic created outside the console. `None` when the clinic or
/// role doesn't exist.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn add_member(
    owner: &PgPool,
    slug: &str,
    role_key: &str,
    auth_uid: Uuid,
    email: &str,
    display_name: &str,
) -> Result<Option<Uuid>, DbError> {
    let mut tx = owner.begin().await?;
    let role = sqlx::query!(
        r#"select r.org_id as "org_id!", r.id as "role_id!"
           from aarogyam.organizations o
           join aarogyam.roles r on r.org_id = o.id and r.key = $2 and r.deleted_at is null
           where o.slug = $1"#,
        slug,
        role_key
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some(role) = role else {
        return Ok(None);
    };
    let membership_id = sqlx::query_scalar!(
        r#"with person as (
             insert into aarogyam.users as u (auth_uid, email, display_name)
             values ($3, $4, $5)
             on conflict (auth_uid) do update set email = coalesce(u.email, excluded.email)
             returning u.id
           )
           insert into aarogyam.memberships as m (org_id, user_id, role_id, status, joined_at)
           select $1, id, $2, 'active', now() from person
           on conflict (org_id, user_id) do update
             set role_id = excluded.role_id, status = 'active',
                 joined_at = coalesce(m.joined_at, excluded.joined_at)
           returning m.id"#,
        role.org_id,
        role.role_id,
        auth_uid,
        email,
        display_name
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Some(membership_id))
}

/// What to check before the store reviewer's account is touched.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReviewPreflight {
    /// A clinic with that slug exists.
    pub clinic_exists: bool,
    /// The address belongs to active Sakalya platform staff.
    pub platform_staff: bool,
}

/// Whether the clinic `slug` exists and whether `email` is active platform staff, for
/// `aarogyam admin review-account`, so nothing is changed for staff or a missing clinic.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn review_preflight(
    owner: &PgPool,
    slug: &str,
    email: &str,
) -> Result<ReviewPreflight, DbError> {
    let (clinic_exists, platform_staff): (bool, bool) = sqlx::query_as(
        "select exists (select 1 from aarogyam.organizations where slug = $1),
                exists (select 1 from aarogyam.platform_users p
                        join aarogyam.users u on u.id = p.user_id
                        where p.active and lower(u.email) = lower($2))",
    )
    .bind(slug)
    .bind(email)
    .fetch_one(owner)
    .await?;
    Ok(ReviewPreflight {
        clinic_exists,
        platform_staff,
    })
}

/// Ends the membership (status `left`) of the person with `email` at the clinic `slug`, as the
/// staff change path does. `false` when they had no membership there or it had already ended.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn end_membership_by_email(
    owner: &PgPool,
    slug: &str,
    email: &str,
) -> Result<bool, DbError> {
    let ended = sqlx::query(
        "update aarogyam.memberships m set status = 'left'
         from aarogyam.organizations o, aarogyam.users u
         where o.slug = $1 and m.org_id = o.id and u.id = m.user_id
           and lower(u.email) = lower($2) and m.status <> 'left'",
    )
    .bind(slug)
    .bind(email)
    .execute(owner)
    .await?
    .rows_affected();
    Ok(ended > 0)
}

/// Which of `slugs` (at most 20 are looked at) belong to a clinic already.
///
/// # Errors
/// [`DbError`] on a database failure.
pub async fn slugs_taken(pool: &PgPool, slugs: &[String]) -> Result<Vec<String>, DbError> {
    let taken = sqlx::query_scalar!(
        r#"select taken as "slug!" from app.console_slugs_taken($1) as taken"#,
        slugs
    )
    .fetch_all(pool)
    .await?;
    Ok(taken)
}
