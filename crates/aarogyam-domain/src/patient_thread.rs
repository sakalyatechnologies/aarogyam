//! Two-way patient conversations on `WhatsApp` (docs/decisions.md, "Two-way patient threads"):
//! what a reply may say and when it may go. Meta allows free-form text only within 24 hours of
//! the patient's last message (the customer-service window); outside it, only an approved
//! template may be sent.

use time::{Duration, OffsetDateTime};

/// How long after the patient's last message a free-form reply may be sent.
pub const REPLY_WINDOW: Duration = Duration::hours(24);

/// Longest reply, in characters (Meta's text limit is 4096).
pub const MAX_REPLY_CHARS: usize = 4096;

/// The message kind and template key of a reply on the patient message queue.
pub const REPLY_KIND: &str = "conversation.reply";

/// A clinic's `WhatsApp` number as Meta names it (the phone number id): 1 to 30 digits. It routes
/// inbound patient messages to the clinic, so only Sakalya staff set it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WhatsappNumberId(Box<str>);

impl WhatsappNumberId {
    /// Validates a number id.
    ///
    /// # Errors
    /// [`InvalidWhatsappNumberId`] unless the text is 1 to 30 ASCII digits.
    pub fn parse(text: &str) -> Result<Self, InvalidWhatsappNumberId> {
        if (1..=30).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit()) {
            Ok(Self(text.into()))
        } else {
            Err(InvalidWhatsappNumberId)
        }
    }

    /// The digits.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The text is not 1 to 30 digits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("must be 1 to 30 digits")]
pub struct InvalidWhatsappNumberId;

text_value! {
    /// Which way a thread message went.
    Direction ("direction") {
        /// From the patient.
        Inbound => "inbound",
        /// From the clinic.
        Outbound => "outbound",
    }
}

text_value! {
    /// What an inbound message held, as Meta types it; anything new is `other`.
    ContentKind ("content_kind") {
        /// Plain text.
        Text => "text",
        /// A photo.
        Image => "image",
        /// A voice note or audio file.
        Audio => "audio",
        /// A video.
        Video => "video",
        /// A file.
        Document => "document",
        /// A sticker.
        Sticker => "sticker",
        /// A shared location.
        Location => "location",
        /// A shared contact card.
        Contacts => "contacts",
        /// A template's quick-reply button.
        Button => "button",
        /// A list or button reply.
        Interactive => "interactive",
        /// An emoji reaction.
        Reaction => "reaction",
        /// Anything else.
        Other => "other",
    }
}

impl ContentKind {
    /// Meta's `type`, with unknown types as [`ContentKind::Other`].
    #[must_use]
    pub fn of_meta(kind: &str) -> Self {
        Self::parse(kind).unwrap_or(Self::Other)
    }
}

/// Until when a free-form reply may be sent, given the patient's last message; `None` when the
/// patient never wrote.
#[must_use]
pub fn window_open_until(last_inbound_at: Option<OffsetDateTime>) -> Option<OffsetDateTime> {
    last_inbound_at.map(|at| at + REPLY_WINDOW)
}

/// Whether a free-form reply may be sent at `now`.
#[must_use]
pub fn window_open(last_inbound_at: Option<OffsetDateTime>, now: OffsetDateTime) -> bool {
    window_open_until(last_inbound_at).is_some_and(|until| now < until)
}

/// Why a thread can't take a free-form reply now (`409`, with [`Refusal::code`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Refusal {
    /// More than 24 hours since the patient last wrote, or they never did.
    #[error("the patient last wrote over 24 hours ago: send an approved template instead")]
    WindowClosed,
    /// No single patient has the phone, so there is nobody to send it as.
    #[error(
        "this conversation isn't linked to a patient: register the patient with this number first"
    )]
    Unmatched,
    /// The conversation already names a patient; it is never overwritten.
    #[error("this conversation is already linked to a patient")]
    AlreadyLinked,
}

impl Refusal {
    /// The API's error code.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::WindowClosed => "window_closed",
            Self::Unmatched => "thread_unmatched",
            Self::AlreadyLinked => "already_linked",
        }
    }
}

/// Whether staff may reply in free text now: the thread names a patient and the window is open.
///
/// # Errors
/// [`Refusal::Unmatched`] or [`Refusal::WindowClosed`].
pub fn may_reply(
    has_patient: bool,
    last_inbound_at: Option<OffsetDateTime>,
    now: OffsetDateTime,
) -> Result<(), Refusal> {
    if !has_patient {
        return Err(Refusal::Unmatched);
    }
    if !window_open(last_inbound_at, now) {
        return Err(Refusal::WindowClosed);
    }
    Ok(())
}

/// Why a reply can't be queued.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ReplyError {
    /// Empty, too long, or with control characters other than line breaks.
    #[error("body must be 1 to 4096 characters")]
    Body,
}

/// The reply's text, trimmed: 1 to 4096 characters, line breaks and tabs allowed.
///
/// # Errors
/// [`ReplyError::Body`] for an empty, too long or control-character text.
pub fn check_reply(body: &str) -> Result<&str, ReplyError> {
    let body = body.trim();
    let bad = |c: char| c.is_control() && c != '\n' && c != '\t' && c != '\r';
    if body.is_empty() || body.chars().count() > MAX_REPLY_CHARS || body.chars().any(bad) {
        return Err(ReplyError::Body);
    }
    Ok(body)
}

/// A `WhatsApp` sender id (`wa_id`, digits) as E.164, or `None` when it isn't a phone number.
#[must_use]
pub fn phone_of_wa_id(wa_id: &str) -> Option<String> {
    let digits = wa_id.trim().trim_start_matches('+');
    let valid = (8..=15).contains(&digits.len())
        && digits.chars().all(|c| c.is_ascii_digit())
        && !digits.starts_with('0');
    valid.then(|| format!("+{digits}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    #[test]
    fn the_window_is_24_hours_from_the_patients_last_message() {
        let wrote = datetime!(2026-11-27 10:00 UTC);
        assert!(window_open(Some(wrote), datetime!(2026-11-28 9:59 UTC)));
        assert!(!window_open(Some(wrote), datetime!(2026-11-28 10:00 UTC)));
        assert!(!window_open(None, wrote));
        let later = datetime!(2026-11-28 11:00 UTC);
        assert_eq!(
            may_reply(true, Some(wrote), later),
            Err(Refusal::WindowClosed)
        );
        assert_eq!(
            may_reply(false, Some(wrote), wrote),
            Err(Refusal::Unmatched)
        );
        assert_eq!(may_reply(true, Some(wrote), wrote), Ok(()));
        assert_eq!(Refusal::WindowClosed.code(), "window_closed");
        assert_eq!(
            window_open_until(Some(wrote)),
            Some(datetime!(2026-11-28 10:00 UTC))
        );
    }

    #[test]
    fn replies_are_trimmed_and_bounded() {
        assert_eq!(check_reply("  Yes, 5 pm works\n "), Ok("Yes, 5 pm works"));
        assert_eq!(check_reply("Line one\nLine two"), Ok("Line one\nLine two"));
        assert_eq!(check_reply("   "), Err(ReplyError::Body));
        assert_eq!(check_reply("bell\u{7}"), Err(ReplyError::Body));
        assert!(check_reply(&"x".repeat(MAX_REPLY_CHARS)).is_ok());
        assert_eq!(
            check_reply(&"x".repeat(MAX_REPLY_CHARS + 1)),
            Err(ReplyError::Body)
        );
    }

    #[test]
    fn wa_ids_become_e164_and_meta_types_map() {
        assert_eq!(
            phone_of_wa_id("919876543210").as_deref(),
            Some("+919876543210")
        );
        assert_eq!(phone_of_wa_id("12ab"), None);
        assert_eq!(phone_of_wa_id("0123456789"), None);
        assert_eq!(ContentKind::of_meta("image"), ContentKind::Image);
        assert_eq!(ContentKind::of_meta("ephemeral"), ContentKind::Other);
        assert_eq!(Direction::parse("inbound"), Ok(Direction::Inbound));
    }
}

#[cfg(test)]
mod whatsapp_number_tests {
    use super::WhatsappNumberId;

    #[test]
    fn digits_only_up_to_thirty() {
        assert!(WhatsappNumberId::parse("109876543210").is_ok());
        assert!(WhatsappNumberId::parse(&"1".repeat(30)).is_ok());
        for bad in ["", "12a", "+9198", " 12", &"1".repeat(31)] {
            assert!(WhatsappNumberId::parse(bad).is_err(), "{bad}");
        }
    }
}
