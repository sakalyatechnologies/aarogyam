//! A clinic's notification switches: which reminders and alerts it wants, and its quiet hours.
//! Stored in `org_settings.notifications` beside keys other features own (the campaign caps), so
//! changes merge into the stored object and never replace it. A key that is missing or not the
//! right type means its default, so clinics that never opened the screen keep today's behaviour.
//! Pure rules.

use serde_json::{Map, Value};
use time::Time;
use time::macros::format_description;

/// Why a change was refused. Messages never contain patient data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PrefsError {
    /// The quiet hours start is not `HH:MM`.
    #[error("must be a time like 21:00")]
    QuietStart,
    /// The quiet hours end is not `HH:MM`.
    #[error("must be a time like 09:00")]
    QuietEnd,
    /// Quiet hours that start and end at the same time cover nothing.
    #[error("must differ from the start; switch quiet hours off instead")]
    QuietSame,
    /// The weekly cap per patient is above 14.
    #[error("must be from 0 to 14")]
    PromoPerPatientPerWeek,
    /// The daily cap per clinic is above 2000.
    #[error("must be from 0 to 2000")]
    PromoDailyCap,
}

impl PrefsError {
    /// The field at fault, as the API names it.
    #[must_use]
    pub const fn field(self) -> &'static str {
        match self {
            Self::QuietStart | Self::QuietSame => "quiet_hours.start",
            Self::QuietEnd => "quiet_hours.end",
            Self::PromoPerPatientPerWeek => "promo_per_patient_per_week",
            Self::PromoDailyCap => "promo_daily_cap",
        }
    }
}

/// When patient reminders and offers wait instead of going, in the clinic's time zone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct QuietHours {
    /// Whether they apply.
    pub enabled: bool,
    /// When they begin.
    pub start: Time,
    /// When they end; earlier than `start` means they run overnight.
    pub end: Time,
}

impl Default for QuietHours {
    fn default() -> Self {
        Self {
            enabled: true,
            start: Time::from_hms(21, 0, 0).unwrap_or(Time::MIDNIGHT),
            end: Time::from_hms(9, 0, 0).unwrap_or(Time::MIDNIGHT),
        }
    }
}

/// The notification switches of one clinic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "one switch per notification the clinic can turn off"
)]
pub struct NotificationPrefs {
    /// Remind patients a day before their appointment (default on).
    pub reminder_24h: bool,
    /// Remind patients two hours before (default off).
    pub reminder_2h: bool,
    /// Email patients a receipt when a payment is recorded (default off).
    pub receipts: bool,
    /// Tell staff when a patient's follow-up falls due (default on).
    pub recall: bool,
    /// Show low stock on Today (default on).
    pub low_stock: bool,
    /// Tell staff when lab work is overdue (default on).
    pub lab_due: bool,
    /// The thank-you with app and website links and the estimated wait, after a walk-in
    /// registers (default on).
    pub welcome: bool,
    /// The visit summary link, then its PIN in a second message, after a visit closes
    /// (default on).
    pub visit_summary: bool,
    /// The booking link two days before a follow-up planned at close is due (default off).
    pub follow_up_booking: bool,
    /// A thank-you with the clinic's booking or review link when a payment settles the bill
    /// (default on).
    pub thanks: bool,
    /// "Your dental work is ready" when a lab order comes back (default off).
    pub lab_updates: bool,
    /// Quiet hours for reminders and offers.
    pub quiet_hours: QuietHours,
    /// Most promotional messages one patient gets in 7 days, 0 to 14 (default 2); 0 sends none.
    pub promo_per_patient_per_week: u8,
    /// Most promotional messages a clinic sends per UTC day, 0 to 2000 (default 200); the rest
    /// go on later days.
    pub promo_daily_cap: u16,
}

/// Highest weekly cap per patient.
pub const PROMO_WEEK_MAX: u32 = 14;
/// Highest daily cap per clinic.
pub const PROMO_DAILY_MAX: u32 = 2000;

impl Default for NotificationPrefs {
    fn default() -> Self {
        Self {
            reminder_24h: true,
            reminder_2h: false,
            receipts: false,
            recall: true,
            low_stock: true,
            lab_due: true,
            welcome: true,
            visit_summary: true,
            follow_up_booking: false,
            thanks: true,
            lab_updates: false,
            quiet_hours: QuietHours::default(),
            promo_per_patient_per_week: 2,
            promo_daily_cap: 200,
        }
    }
}

/// Changes to quiet hours; what is left out stays.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct QuietHoursChanges {
    /// Switch them on or off.
    pub enabled: Option<bool>,
    /// New start, `HH:MM`.
    pub start: Option<String>,
    /// New end, `HH:MM`.
    pub end: Option<String>,
}

/// Changes to the switches; what is left out stays.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NotificationChanges {
    /// A day-before reminder.
    pub reminder_24h: Option<bool>,
    /// A two-hour reminder.
    pub reminder_2h: Option<bool>,
    /// Receipts.
    pub receipts: Option<bool>,
    /// Recalls.
    pub recall: Option<bool>,
    /// Low stock.
    pub low_stock: Option<bool>,
    /// Overdue lab work.
    pub lab_due: Option<bool>,
    /// The welcome message.
    pub welcome: Option<bool>,
    /// The visit summary link and PIN.
    pub visit_summary: Option<bool>,
    /// The follow-up booking message.
    pub follow_up_booking: Option<bool>,
    /// The thank-you after the bill is paid.
    pub thanks: Option<bool>,
    /// Telling patients their lab work is ready.
    pub lab_updates: Option<bool>,
    /// Quiet hours.
    pub quiet_hours: Option<QuietHoursChanges>,
    /// Weekly cap per patient, 0 to 14.
    pub promo_per_patient_per_week: Option<u32>,
    /// Daily cap per clinic, 0 to 2000.
    pub promo_daily_cap: Option<u32>,
}

const HHMM: &[time::format_description::BorrowedFormatItem<'static>] =
    format_description!("[hour]:[minute]");

/// `HH:MM` text of a time.
#[must_use]
pub fn hhmm(time: Time) -> String {
    format!("{:02}:{:02}", time.hour(), time.minute())
}

fn parse_time(text: &str, error: PrefsError) -> Result<Time, PrefsError> {
    Time::parse(text.trim(), HHMM).map_err(|_| error)
}

fn flag(object: &Value, key: &str, default: bool) -> bool {
    object.get(key).and_then(Value::as_bool).unwrap_or(default)
}

fn capped(object: &Value, key: &str, max: u32) -> Option<u32> {
    object
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n <= max)
}

impl NotificationPrefs {
    /// Reads the stored object, using the default for anything missing or unreadable.
    #[must_use]
    pub fn from_stored(stored: &Value) -> Self {
        let defaults = Self::default();
        let quiet = stored.get("quiet_hours").unwrap_or(&Value::Null);
        let time_of = |key: &str, default: Time| {
            quiet
                .get(key)
                .and_then(Value::as_str)
                .and_then(|text| Time::parse(text, HHMM).ok())
                .unwrap_or(default)
        };
        Self {
            reminder_24h: flag(stored, "reminder_24h", defaults.reminder_24h),
            reminder_2h: flag(stored, "reminder_2h", defaults.reminder_2h),
            receipts: flag(stored, "receipts", defaults.receipts),
            recall: flag(stored, "recall", defaults.recall),
            low_stock: flag(stored, "low_stock", defaults.low_stock),
            lab_due: flag(stored, "lab_due", defaults.lab_due),
            welcome: flag(stored, "welcome", defaults.welcome),
            visit_summary: flag(stored, "visit_summary", defaults.visit_summary),
            follow_up_booking: flag(stored, "follow_up_booking", defaults.follow_up_booking),
            thanks: flag(stored, "thanks", defaults.thanks),
            lab_updates: flag(stored, "lab_updates", defaults.lab_updates),
            quiet_hours: QuietHours {
                enabled: flag(quiet, "enabled", true),
                start: time_of("start", defaults.quiet_hours.start),
                end: time_of("end", defaults.quiet_hours.end),
            },
            promo_per_patient_per_week: capped(
                stored,
                "promo_per_patient_per_week",
                PROMO_WEEK_MAX,
            )
            .and_then(|n| u8::try_from(n).ok())
            .unwrap_or(defaults.promo_per_patient_per_week),
            promo_daily_cap: capped(stored, "promo_daily_cap", PROMO_DAILY_MAX)
                .and_then(|n| u16::try_from(n).ok())
                .unwrap_or(defaults.promo_daily_cap),
        }
    }

    /// Applies `changes`, checking quiet hours.
    ///
    /// # Errors
    /// The [`PrefsError`] for the first bad value; nothing is changed then.
    pub fn apply(&mut self, changes: &NotificationChanges) -> Result<(), PrefsError> {
        let mut next = *self;
        if let Some(quiet) = &changes.quiet_hours {
            if let Some(start) = &quiet.start {
                next.quiet_hours.start = parse_time(start, PrefsError::QuietStart)?;
            }
            if let Some(end) = &quiet.end {
                next.quiet_hours.end = parse_time(end, PrefsError::QuietEnd)?;
            }
            next.quiet_hours.enabled = quiet.enabled.unwrap_or(next.quiet_hours.enabled);
            if next.quiet_hours.enabled && next.quiet_hours.start == next.quiet_hours.end {
                return Err(PrefsError::QuietSame);
            }
        }
        if let Some(week) = changes.promo_per_patient_per_week {
            next.promo_per_patient_per_week = u8::try_from(week)
                .ok()
                .filter(|n| u32::from(*n) <= PROMO_WEEK_MAX)
                .ok_or(PrefsError::PromoPerPatientPerWeek)?;
        }
        if let Some(daily) = changes.promo_daily_cap {
            next.promo_daily_cap = u16::try_from(daily)
                .ok()
                .filter(|n| u32::from(*n) <= PROMO_DAILY_MAX)
                .ok_or(PrefsError::PromoDailyCap)?;
        }
        next.reminder_24h = changes.reminder_24h.unwrap_or(next.reminder_24h);
        next.reminder_2h = changes.reminder_2h.unwrap_or(next.reminder_2h);
        next.receipts = changes.receipts.unwrap_or(next.receipts);
        next.recall = changes.recall.unwrap_or(next.recall);
        next.low_stock = changes.low_stock.unwrap_or(next.low_stock);
        next.lab_due = changes.lab_due.unwrap_or(next.lab_due);
        next.welcome = changes.welcome.unwrap_or(next.welcome);
        next.visit_summary = changes.visit_summary.unwrap_or(next.visit_summary);
        next.follow_up_booking = changes.follow_up_booking.unwrap_or(next.follow_up_booking);
        next.thanks = changes.thanks.unwrap_or(next.thanks);
        next.lab_updates = changes.lab_updates.unwrap_or(next.lab_updates);
        *self = next;
        Ok(())
    }

    /// Writes the switches into the stored object, keeping every other key.
    pub fn merge_into(&self, stored: &mut Value) {
        if !stored.is_object() {
            *stored = Value::Object(Map::new());
        }
        if let Value::Object(map) = stored {
            for (key, value) in [
                ("reminder_24h", self.reminder_24h),
                ("reminder_2h", self.reminder_2h),
                ("receipts", self.receipts),
                ("recall", self.recall),
                ("low_stock", self.low_stock),
                ("lab_due", self.lab_due),
                ("welcome", self.welcome),
                ("visit_summary", self.visit_summary),
                ("follow_up_booking", self.follow_up_booking),
                ("thanks", self.thanks),
                ("lab_updates", self.lab_updates),
            ] {
                map.insert(key.to_owned(), Value::Bool(value));
            }
            map.insert(
                "quiet_hours".to_owned(),
                serde_json::json!({
                    "enabled": self.quiet_hours.enabled,
                    "start": hhmm(self.quiet_hours.start),
                    "end": hhmm(self.quiet_hours.end),
                }),
            );
            map.insert(
                "promo_per_patient_per_week".to_owned(),
                Value::from(self.promo_per_patient_per_week),
            );
            map.insert(
                "promo_daily_cap".to_owned(),
                Value::from(self.promo_daily_cap),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn missing_keys_mean_the_defaults() {
        let prefs = NotificationPrefs::from_stored(&json!({}));
        assert_eq!(prefs, NotificationPrefs::default());
        assert!(prefs.reminder_24h && !prefs.reminder_2h && !prefs.receipts);
        assert_eq!(hhmm(prefs.quiet_hours.start), "21:00");
        assert_eq!(hhmm(prefs.quiet_hours.end), "09:00");
        let odd = NotificationPrefs::from_stored(&json!({
            "receipts": "yes", "quiet_hours": { "start": "late" }
        }));
        assert_eq!(odd, NotificationPrefs::default());
    }

    #[test]
    fn changes_merge_and_keep_other_keys() {
        let mut stored = json!({ "promo_daily_cap": 50, "quiet_hours": { "start": "22:00" } });
        let mut prefs = NotificationPrefs::from_stored(&stored);
        assert_eq!(hhmm(prefs.quiet_hours.start), "22:00");
        prefs
            .apply(&NotificationChanges {
                receipts: Some(true),
                reminder_2h: Some(true),
                quiet_hours: Some(QuietHoursChanges {
                    end: Some("08:30".into()),
                    ..QuietHoursChanges::default()
                }),
                ..NotificationChanges::default()
            })
            .unwrap();
        prefs.merge_into(&mut stored);
        assert_eq!(stored["promo_daily_cap"], 50);
        assert_eq!(stored["receipts"], true);
        assert_eq!(stored["reminder_2h"], true);
        assert_eq!(stored["quiet_hours"]["start"], "22:00");
        assert_eq!(stored["quiet_hours"]["end"], "08:30");
        assert_eq!(stored["quiet_hours"]["enabled"], true);
    }

    #[test]
    fn promo_caps_default_validate_and_tolerate_junk() {
        let prefs = NotificationPrefs::from_stored(&json!({ "promo_daily_cap": "x" }));
        assert_eq!(
            (prefs.promo_per_patient_per_week, prefs.promo_daily_cap),
            (2, 200)
        );
        let mut prefs = prefs;
        let set = |week, daily| NotificationChanges {
            promo_per_patient_per_week: week,
            promo_daily_cap: daily,
            ..Default::default()
        };
        assert!(prefs.apply(&set(Some(0), Some(2000))).is_ok());
        assert_eq!(
            (prefs.promo_per_patient_per_week, prefs.promo_daily_cap),
            (0, 2000)
        );
        assert_eq!(
            prefs.apply(&set(Some(15), None)),
            Err(PrefsError::PromoPerPatientPerWeek)
        );
        assert_eq!(
            prefs.apply(&set(None, Some(2001))),
            Err(PrefsError::PromoDailyCap)
        );
        assert_eq!(
            prefs.apply(&set(None, Some(70_000))),
            Err(PrefsError::PromoDailyCap)
        );
        assert_eq!(prefs.promo_daily_cap, 2000);
    }

    #[test]
    fn bad_quiet_hours_are_refused_and_change_nothing() {
        let mut prefs = NotificationPrefs::default();
        let bad =
            |start: Option<&str>, end: Option<&str>, enabled: Option<bool>| NotificationChanges {
                receipts: Some(true),
                quiet_hours: Some(QuietHoursChanges {
                    enabled,
                    start: start.map(str::to_owned),
                    end: end.map(str::to_owned),
                }),
                ..NotificationChanges::default()
            };
        assert_eq!(
            prefs.apply(&bad(Some("25:00"), None, None)),
            Err(PrefsError::QuietStart)
        );
        assert_eq!(
            prefs.apply(&bad(None, Some("noon"), None)),
            Err(PrefsError::QuietEnd)
        );
        assert_eq!(
            prefs.apply(&bad(Some("09:00"), Some("09:00"), None)),
            Err(PrefsError::QuietSame)
        );
        assert!(!prefs.receipts, "a refused change applies nothing");
        // Equal times are fine once quiet hours are off.
        assert!(
            prefs
                .apply(&bad(Some("09:00"), Some("09:00"), Some(false)))
                .is_ok()
        );
    }
}
