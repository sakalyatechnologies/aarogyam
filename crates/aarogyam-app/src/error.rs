//! Why a use case failed, in terms the API can turn into a response.

use aarogyam_domain::access::Denied;
use aarogyam_domain::clinic::SettingsError;
use aarogyam_domain::patient::PatientError;
use sakalya_db::DbError;

/// A use case's failure. Messages never contain patient data.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// The caller may not do this.
    #[error("access denied: {0}")]
    Denied(Denied),
    /// The record doesn't exist in this clinic (or the caller may not know it exists).
    #[error("{0} not found")]
    NotFound(&'static str),
    /// The input failed validation.
    #[error("{field}: {message}")]
    Invalid {
        /// The field at fault, as the API names it.
        field: &'static str,
        /// What is wrong, without echoing the value.
        message: String,
    },
    /// The request conflicts with existing data (for example a taken subdomain).
    #[error("{0}")]
    Conflict(&'static str),
    /// Another clinic already has that `WhatsApp` number (`409 number_in_use`).
    #[error("another clinic already has that WhatsApp number")]
    WhatsappNumberInUse,
    /// The client-chosen id already belongs to a record with different content. The same id with
    /// the same content is a retry and succeeds; this is for anything else.
    #[error("that id is already used by a different record")]
    IdConflict,
    /// The visit is closed, so it can't be finished again. Retrying changes nothing.
    #[error("this visit is already closed")]
    VisitClosed,
    /// The app can't register devices yet (`422 unsupported_app`): the patient app is reserved.
    #[error("this app can't register devices yet")]
    UnsupportedApp,
    /// The doctor is on approved leave at the time asked for (`422 practitioner_on_leave`).
    #[error("the doctor is on leave at this time")]
    PractitionerOnLeave,
    /// Approving or moving into a time another appointment holds (`409 slot_occupied`); a
    /// double booking needs `double_book: true`.
    #[error("the doctor already has an appointment at this time")]
    SlotOccupied,
    /// The client's `If-Match` names an older version than the record has: it changed since the
    /// client read it.
    #[error("the record changed since it was read")]
    Stale {
        /// The record's version now.
        current: i64,
    },
    /// The consent already has a different signature (`409 signature_already_set`).
    #[error("this consent already has a signature")]
    SignatureAlreadySet,
    /// The consent was withdrawn, so it can't take a signature (`409 consent_withdrawn`).
    #[error("this consent was withdrawn")]
    ConsentWithdrawn,
    /// Only a waiting patient can be reminded about (`409 not_waiting`).
    #[error("the patient is not waiting")]
    NotWaiting,
    /// Someone else already accepted or dismissed the arrival (`409 already_handled`).
    #[error("this arrival was already handled")]
    ArrivalHandled,
    /// The clinic has the most arrival requests waiting (`429 list_full`).
    #[error("the clinic's arrival list is full")]
    ArrivalListFull,
    /// Too many arrival requests for the clinic or the phone this hour (`429 rate_limited`).
    #[error("too many arrival requests")]
    ArrivalBusy,
    /// A waiting patient was reminded less than a minute ago (`409 remind_too_soon`).
    #[error("this patient was reminded a moment ago")]
    RemindTooSoon {
        /// Seconds until another reminder is accepted.
        retry_after_seconds: i64,
    },
    /// The payment is more than the bills' balance (`409 overpayment`): someone else may have
    /// collected first.
    #[error("the payment is more than the balance due")]
    Overpayment {
        /// What is still due on the named bills, in paise.
        balance_paise: i64,
    },
    /// A rule beyond the permission forbids it (only owners may make owners).
    #[error("forbidden: {0}")]
    Forbidden(&'static str),
    /// The person is the only active owner of these clinics, so they can't delete their account
    /// (`409 last_owner`) until another member owns each.
    #[error("the only owner of {} clinic(s)", clinics.len())]
    LastOwner {
        /// The clinics, by id and name.
        clinics: Vec<aarogyam_dal::accounts::SoleOwned>,
    },
    /// The sign-in has no staff account to delete (`404 no_staff_account`).
    #[error("no staff account")]
    NoStaffAccount,
    /// Active Sakalya staff are managed in the console, not deleted by themselves
    /// (`409 platform_staff`).
    #[error("platform staff are managed in the console")]
    PlatformStaff,
    /// The database failed or refused.
    #[error(transparent)]
    Db(#[from] DbError),
    /// Supabase could not create or find a sign-in account.
    #[error(transparent)]
    Accounts(#[from] crate::accounts::AccountsError),
    /// A visit summary can't be prepared for the doctor's `WhatsApp` (`409`, the refusal's code).
    #[error(transparent)]
    MessageRefused(#[from] aarogyam_domain::visit_message::Refusal),
    /// An offer or referral code can't be issued, applied, removed or revoked (`409`, `403` or
    /// `400` by the refusal; its code is the problem code).
    #[error(transparent)]
    Promo(#[from] aarogyam_domain::promo::Refusal),
    /// A patient thread can't take a free-form reply now (`409`, the refusal's code).
    #[error(transparent)]
    ThreadRefused(#[from] aarogyam_domain::patient_thread::Refusal),
    /// Something that should be impossible happened, such as a random number generator failure.
    #[error("internal error: {0}")]
    Internal(&'static str),
}

impl AppError {
    /// Fine unless the client named a `row_version` (in `If-Match`) and the record is at another.
    ///
    /// # Errors
    /// [`AppError::Stale`] with the record's current version.
    pub fn check_version(expected: Option<i64>, current: i64) -> Result<(), Self> {
        match expected {
            Some(seen) if seen != current => Err(Self::Stale { current }),
            _ => Ok(()),
        }
    }

    /// A validation failure on `field`.
    pub fn invalid(field: &'static str, error: impl std::fmt::Display) -> Self {
        Self::Invalid {
            field,
            message: error.to_string(),
        }
    }

    /// A patient-value validation failure, attributed to the field it concerns.
    #[must_use]
    pub fn patient(error: PatientError) -> Self {
        let field = match error {
            PatientError::Name => "full_name",
            PatientError::Prefix | PatientError::Number => "number",
            PatientError::BirthDate | PatientError::BirthDateAndAge => "date_of_birth",
            PatientError::Age => "age_years",
            PatientError::Email => "email",
            PatientError::Language => "preferred_language",
            PatientError::UnknownValue => "sex",
            PatientError::Tag | PatientError::ReservedTag | PatientError::TooManyTags => "tags",
        };
        Self::invalid(field, error)
    }
}

impl AppError {
    /// A clinic-setting validation failure, attributed to the field it concerns.
    #[must_use]
    pub fn settings(error: SettingsError) -> Self {
        let field = match error {
            SettingsError::Name => "name",
            SettingsError::LegalName => "legal_name",
            SettingsError::Gstin => "gstin",
            SettingsError::Timezone => "timezone",
            SettingsError::BrandColor => "branding.brand",
            SettingsError::ThemeMode => "branding.mode",
            SettingsError::Footer => "prescription_footer",
            SettingsError::AddressLine => "address",
            SettingsError::Pincode => "address.pincode",
            SettingsError::Phone => "phone",
            SettingsError::UpiId => "upi_id",
            SettingsError::MonthTarget => "month_revenue_target_paise",
        };
        Self::invalid(field, error)
    }
}

impl AppError {
    /// `message` as a conflict when `error` broke `constraint`; the database error otherwise.
    #[must_use]
    pub fn on_constraint(error: DbError, constraint: &str, message: &'static str) -> Self {
        if error.constraint() == Some(constraint) {
            Self::Conflict(message)
        } else {
            Self::Db(error)
        }
    }
}

impl From<Denied> for AppError {
    fn from(denied: Denied) -> Self {
        Self::Denied(denied)
    }
}
