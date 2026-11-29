//! The staff chat purge, in two steps. First the files: those attached more than 365 days ago
//! (the retention class `chat_attachments`) leave storage, then the database
//! (`app.expired_chat_attachments`, `app.forget_chat_attachments`, migration 0772), which empties
//! their messages. Then the messages: those posted more than 365 days ago (the class
//! `chat_messages`) are deleted in every clinic by one definer function
//! (`app.purge_chat_messages`, migration 0766). A message carrying a file is kept until its file
//! has gone, so run the files first. A file storage could not delete stays for the next run.

use aarogyam_app::files::{Storage, StorageKey};
use aarogyam_dal::chat as dal;
use aarogyam_domain::ids::{AttachmentId, ClinicId};
use aarogyam_domain::retention::Class;
use sakalya_db::{Db, DbError};
use time::OffsetDateTime;

/// How many files one round handles.
const BATCH: usize = 100;

/// Deletes the chat messages past retention at `now`; returns how many went.
///
/// # Errors
/// [`DbError`] when the database fails.
pub async fn purge_chat_messages(db: &Db, now: OffsetDateTime) -> Result<usize, DbError> {
    let deleted = dal::purge(db.pool(), Class::ChatMessages.cutoff(now)).await?;
    Ok(usize::try_from(deleted).unwrap_or_default())
}

/// Deletes the chat files past retention at `now` from storage, then forgets their rows; returns
/// how many went. A failed deletion leaves that file for the next run.
///
/// # Errors
/// [`DbError`] when the database fails.
pub async fn purge_chat_files(
    db: &Db,
    storage: &dyn Storage,
    now: OffsetDateTime,
) -> Result<usize, DbError> {
    let cutoff = Class::ChatAttachments.cutoff(now);
    let mut total = 0;
    let mut skipped: usize = 0;
    loop {
        // Failed files stay first in line, so ask for enough to get past them.
        let limit = BATCH + skipped;
        let expired =
            dal::expired_files(db.pool(), cutoff, i32::try_from(limit).unwrap_or(i32::MAX)).await?;
        let fresh = expired.len();
        let mut gone = Vec::new();
        let mut failed = 0;
        for &(org, file) in expired.iter().skip(skipped).take(BATCH) {
            let key = StorageKey::new(ClinicId::from_uuid(org), AttachmentId::from_uuid(file));
            if storage.delete(key).await.is_ok() {
                gone.push((org, file));
            } else {
                failed += 1;
            }
        }
        if !gone.is_empty() {
            total +=
                usize::try_from(dal::forget_files(db.pool(), &gone).await?).unwrap_or_default();
        }
        skipped += failed;
        if fresh < limit || (gone.is_empty() && failed == 0) {
            break;
        }
    }
    Ok(total)
}
