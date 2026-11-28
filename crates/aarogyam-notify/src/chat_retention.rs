//! The staff chat purge: messages posted more than 365 days ago (the retention class
//! `chat_messages`) are deleted in every clinic. One definer function does it
//! (`app.purge_chat_messages`, migration 0766), so the job is one call. A message carrying a file
//! is kept until its file can go from storage too.

use aarogyam_dal::chat as dal;
use aarogyam_domain::retention::Class;
use sakalya_db::{Db, DbError};
use time::OffsetDateTime;

/// Deletes the chat messages past retention at `now`; returns how many went.
///
/// # Errors
/// [`DbError`] when the database fails.
pub async fn purge_chat_messages(db: &Db, now: OffsetDateTime) -> Result<usize, DbError> {
    let deleted = dal::purge(db.pool(), Class::ChatMessages.cutoff(now)).await?;
    Ok(usize::try_from(deleted).unwrap_or_default())
}
