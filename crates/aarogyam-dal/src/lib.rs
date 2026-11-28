//! Aarogyam's data access: SQL queries, row mapping and the database migrations.
//!
//! Migrations live in `db/migrations/` at the repository root, one `<version>_<name>.sql` file
//! each, and are embedded in the binary at compile time, so a deployed image always carries the
//! schema it expects. They are append-only: never edit a merged migration.
//!
//! Queries on clinic data run inside a scoped transaction (`ClinicTx`), never on the bare pool.

use sqlx::migrate::Migrator;

pub mod access;
pub mod accounts;
pub mod analytics;
pub mod applications;
pub mod appointments;
pub mod attachments;
pub mod auto_messages;
pub mod avatars;
pub mod billing;
pub mod booking;
pub mod campaigns;
pub mod chart;
pub mod chat;
pub mod clinic;
pub mod clinic_hours;
pub mod consent_requests;
pub mod consents;
pub mod console;
pub mod contact;
pub mod dashboard;
pub mod dental_terms;
pub mod devices;
pub mod duplicates;
pub mod edge;
pub mod erasure;
pub mod expenses;
pub mod facts;
pub mod family;
pub mod handoff;
pub mod history;
pub mod identifiers;
pub mod image_pins;
pub mod import_sessions;
pub mod imports;
pub mod insights;
pub mod inventory;
pub mod invitations;
pub mod json;
pub mod lab_order_changes;
pub mod lab_orders;
pub mod lab_payments;
pub mod labs;
pub mod legal_hold;
pub mod live;
pub mod lookups;
pub mod medicine_sets;
pub mod member_message_prefs;
pub mod member_ui_prefs;
pub mod merge;
pub mod message_templates;
pub mod message_worker;
pub mod messages;
pub mod my_stats;
pub mod notices;
pub mod notifications;
pub mod outbox;
pub mod patient_app;
pub mod patient_intakes;
pub mod patient_notes;
pub mod patient_photos;
pub mod patient_sessions;
pub mod patient_smile_shades;
pub mod patient_threads;
pub mod patient_visits;
pub mod patients;
pub mod prescriptions;
pub mod present_discussions;
pub mod present_settings;
pub mod promo;
pub mod purchase_orders;
pub mod queue;
pub mod recalls;
pub mod record_shares;
pub mod recurring_expenses;
pub mod retention;
pub mod review_demo;
pub mod roles;
pub mod schedule;
pub mod self_check_ins;
pub mod sessions;
pub mod settings;
pub mod setup;
pub mod staff;
pub mod staff_ops;
pub mod sterilisation;
pub mod stock_imports;
pub mod stock_insights;
pub mod support;
pub mod support_grants;
pub mod task_jobs;
pub mod tasks;
pub mod telemetry;
pub mod time_off;
pub mod timeline;
pub mod today;
pub mod tooth_notes;
pub mod treatment;
pub mod visit_messages;
pub mod visit_plan_responses;
pub mod visit_summaries;
pub mod visits;
pub mod vitals;
pub mod website;
use sqlx::{Executor as _, PgPool};

/// The migrations in `db/migrations/`, embedded at compile time.
static MIGRATOR: Migrator = sqlx::migrate!("../../db/migrations");

/// Applies every pending migration in version order.
///
/// Run it as the schema owner: the API's login role must not be able to change the schema.
/// A Postgres advisory lock stops two instances from migrating at the same time, and
/// migrations that already ran are skipped, so running it again is safe. Returns how many
/// migrations this call applied.
///
/// # Errors
///
/// Returns [`MigrateError`] if the database is unreachable, a migration fails (its changes are
/// rolled back), or a migration that already ran has since been edited.
pub async fn migrate(pool: &PgPool) -> Result<u64, MigrateError> {
    let mut conn = pool
        .acquire()
        .await
        .map_err(sqlx::migrate::MigrateError::from)?;
    // sqlx keeps its ledger (`_sqlx_migrations`) in the first schema on the search path. Keep
    // it in `private`, out of `public`, which Supabase exposes through its Data API.
    conn.execute("create schema if not exists private; set search_path to private")
        .await
        .map_err(sqlx::migrate::MigrateError::from)?;
    let before = ledger_count(&mut conn).await?;
    MIGRATOR.run(&mut *conn).await?;
    let after = ledger_count(&mut conn).await?;
    Ok(after.saturating_sub(before))
}

/// How many migrations the ledger records (0 before the ledger exists).
async fn ledger_count(conn: &mut sqlx::PgConnection) -> Result<u64, MigrateError> {
    let exists: bool =
        sqlx::query_scalar("select to_regclass('private._sqlx_migrations') is not null")
            .fetch_one(&mut *conn)
            .await
            .map_err(sqlx::migrate::MigrateError::from)?;
    if !exists {
        return Ok(0);
    }
    let count: i64 = sqlx::query_scalar("select count(*) from private._sqlx_migrations")
        .fetch_one(&mut *conn)
        .await
        .map_err(sqlx::migrate::MigrateError::from)?;
    Ok(u64::try_from(count).unwrap_or(0))
}

/// The database migrations could not be applied.
#[derive(Debug, thiserror::Error)]
#[error("database migration failed")]
pub struct MigrateError {
    #[from]
    source: sqlx::migrate::MigrateError,
}
