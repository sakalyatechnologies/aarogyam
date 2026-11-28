//! The consent matrix: which consent purpose each kind of patient message needs. The database
//! answers whether that consent is in force (`app.may_contact`, migration 0333); this decides
//! which purpose to ask about. With no consent recorded, `care` messages may be sent and
//! `reminders` and `promotional` ones may not.

use crate::consent::Purpose;
use crate::outbox::MessageKind;

/// A kind of message to a patient, as the consent rules see it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PatientMessage {
    /// A booking was received, confirmed or declined.
    BookingConfirmation,
    /// A link to a prescription the doctor issued.
    PrescriptionLink,
    /// An invitation to the patient app.
    PatientAppInvite,
    /// A receipt for a payment the patient made.
    PaymentReceipt,
    /// A reminder before an appointment.
    AppointmentReminder,
    /// A recall: a follow-up, cleaning or review is due.
    Recall,
    /// A campaign: an offer, a health camp, a tip.
    Campaign,
    /// A birthday greeting.
    Birthday,
    /// A link to read the clinic's notice and sign consent: the message that asks for consent,
    /// so it can't wait for one.
    ConsentRequest,
    /// The thank-you after a walk-in registers.
    Welcome,
    /// The link to a visit summary (and its PIN).
    VisitSummary,
    /// The booking link for a follow-up that is due.
    FollowUpBooking,
    /// The thank-you after a bill is paid in full.
    VisitThanks,
    /// The patient's lab work is ready to fit: call to book.
    LabUpdate,
}

impl PatientMessage {
    /// Every kind, for tests and documentation.
    pub const ALL: &'static [Self] = &[
        Self::BookingConfirmation,
        Self::PrescriptionLink,
        Self::PatientAppInvite,
        Self::PaymentReceipt,
        Self::AppointmentReminder,
        Self::Recall,
        Self::Campaign,
        Self::Birthday,
        Self::ConsentRequest,
        Self::Welcome,
        Self::VisitSummary,
        Self::FollowUpBooking,
        Self::VisitThanks,
        Self::LabUpdate,
    ];

    /// The consent purpose the message needs.
    #[must_use]
    pub const fn purpose(self) -> Purpose {
        match self {
            Self::BookingConfirmation
            | Self::PrescriptionLink
            | Self::PatientAppInvite
            | Self::ConsentRequest
            | Self::PaymentReceipt
            | Self::Welcome
            | Self::VisitSummary
            | Self::VisitThanks => Purpose::Care,
            Self::AppointmentReminder | Self::Recall | Self::FollowUpBooking | Self::LabUpdate => {
                Purpose::Reminders
            }
            Self::Campaign | Self::Birthday => Purpose::Promotional,
        }
    }

    /// Whether it may be sent when the patient has no consent recorded for its purpose.
    #[must_use]
    pub const fn allowed_without_consent(self) -> bool {
        matches!(self.purpose(), Purpose::Care)
    }

    /// The patient message a message kind is, if it goes to a patient. A message staff sent
    /// (`clinic.message`) has none: its template decides its purpose
    /// ([`crate::messaging::Template::purpose`]).
    #[must_use]
    pub const fn of(kind: MessageKind) -> Option<Self> {
        match kind {
            // A lab contact is not a patient: no patient consent applies.
            MessageKind::StaffInvited
            | MessageKind::ClinicMessage
            | MessageKind::LabOrderReminder
            | MessageKind::CampaignTest => None,
            MessageKind::AppointmentReminder => Some(Self::AppointmentReminder),
            MessageKind::PrescriptionShared | MessageKind::PrescriptionSharedPin => {
                Some(Self::PrescriptionLink)
            }
            MessageKind::BookingRequested
            | MessageKind::BookingConfirmed
            | MessageKind::BookingDeclined => Some(Self::BookingConfirmation),
            MessageKind::PatientAppInvited => Some(Self::PatientAppInvite),
            MessageKind::ConsentRequested => Some(Self::ConsentRequest),
            MessageKind::PaymentReceipt => Some(Self::PaymentReceipt),
            MessageKind::Welcome => Some(Self::Welcome),
            MessageKind::VisitSummary | MessageKind::VisitSummaryPin => Some(Self::VisitSummary),
            MessageKind::FollowUpBooking => Some(Self::FollowUpBooking),
            MessageKind::VisitThanks => Some(Self::VisitThanks),
            MessageKind::LabUpdate => Some(Self::LabUpdate),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_matrix_matches_the_decision() {
        use PatientMessage as M;
        let care = [
            M::BookingConfirmation,
            M::PrescriptionLink,
            M::PatientAppInvite,
            M::ConsentRequest,
            M::PaymentReceipt,
            M::Welcome,
            M::VisitSummary,
            M::VisitThanks,
        ];
        let reminders = [
            M::AppointmentReminder,
            M::Recall,
            M::FollowUpBooking,
            M::LabUpdate,
        ];
        let promotional = [M::Campaign, M::Birthday];
        for kind in care {
            assert_eq!(kind.purpose(), Purpose::Care);
            assert!(kind.allowed_without_consent());
        }
        for kind in reminders {
            assert_eq!(kind.purpose(), Purpose::Reminders);
            assert!(!kind.allowed_without_consent());
        }
        for kind in promotional {
            assert_eq!(kind.purpose(), Purpose::Promotional);
            assert!(!kind.allowed_without_consent());
        }
        assert_eq!(
            M::ALL.len(),
            care.len() + reminders.len() + promotional.len()
        );
    }

    #[test]
    fn outbox_messages_map_to_patient_messages() {
        assert_eq!(PatientMessage::of(MessageKind::StaffInvited), None);
        assert_eq!(PatientMessage::of(MessageKind::LabOrderReminder), None);
        assert_eq!(
            PatientMessage::of(MessageKind::BookingConfirmed),
            Some(PatientMessage::BookingConfirmation)
        );
        assert_eq!(
            PatientMessage::of(MessageKind::PrescriptionShared).map(PatientMessage::purpose),
            Some(Purpose::Care)
        );
        assert_eq!(
            PatientMessage::of(MessageKind::PrescriptionSharedPin),
            PatientMessage::of(MessageKind::PrescriptionShared)
        );
    }
}
