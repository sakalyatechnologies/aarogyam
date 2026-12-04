//! Business events: one `info` log line each, with the name in the `event` field, so
//! dashboards and queries can count them. Names are `noun.past_tense_verb`.

/// A business event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Event {
    /// A patient's details were edited.
    PatientUpdated,
    /// Someone was invited to join a clinic's staff.
    StaffInvited,
    /// A pending staff invitation was sent again with a new link.
    StaffInvitationResent,
    /// A pending staff invitation was cancelled.
    StaffInvitationCancelled,
    /// A member's role or status changed.
    MembershipChanged,
    /// A role was created, removed, or its permissions changed.
    RoleChanged,
    /// A clinic's settings changed.
    SettingsChanged,
    /// A first-run setup step was answered or the card dismissed.
    SetupChanged,
    /// A person signed one of their sessions out.
    SessionRevoked,
    /// A person signed out every session but the one they are using.
    SessionsRevokedOthers,
    /// A person changed their own name or phone.
    ProfileChanged,
    /// A staff member deleted their own account.
    AccountDeleted,
    /// A deleted account's sign-in identity was removed from Supabase Auth.
    AccountIdentityDeleted,
    /// Removing a deleted account's sign-in identity failed; it will be tried again.
    AccountIdentityRetried,
    /// Removing a deleted account's sign-in identity failed for the last time.
    AccountIdentityFailed,
    /// A queued message was delivered.
    MessageSent,
    /// A queued message failed and will be tried again.
    MessageRetried,
    /// A queued message failed for the last time.
    MessageFailed,
    /// A patient message was not sent, for a reason (consent, an opt-out, no address).
    MessageSkipped,
    /// Staff queued a message to patients.
    MessagesQueued,
    /// A patient opted out of a channel (staff, an unsubscribe link, a bounce).
    ContactOptedOut,
    /// A provider's webhook reported on a message.
    MessageEventReceived,
    /// A patient's `WhatsApp` message was stored in a thread.
    PatientThreadReceived,
    /// Staff replied in a patient thread (queued).
    PatientThreadReplied,
    /// Staff linked an unmatched patient thread to a patient.
    PatientThreadLinked,
    /// Staff were reminded of a booking request nobody had answered.
    BookingReminded,
    /// The owners were told of a booking request still unanswered after the reminder.
    BookingEscalated,
    /// A member marked notifications read.
    NotificationsRead,
    /// A central sign-in handed a session over to a clinic or console host.
    HandoffCreated,
    /// A handoff code was redeemed for a session.
    HandoffRedeemed,
    /// A handoff code was refused (unknown, used, expired or for another host).
    HandoffRefused,
    /// A clinic's portal host is served at the edge.
    AddressProvisioned,
    /// Making a portal host work failed and will be tried again.
    AddressRetried,
    /// Making a portal host work failed for the last time.
    AddressFailed,
    /// A taken-down clinic site's address was removed from the edge.
    AddressRemoved,
    /// A bill was issued.
    InvoiceIssued,
    /// A bill was voided.
    InvoiceVoided,
    /// A payment was recorded.
    PaymentReceived,
    /// A payment was voided.
    PaymentVoided,
    /// A prescription was issued.
    PrescriptionIssued,
    /// A prescription was issued despite an allergy alert.
    PrescriptionAlertOverridden,
    /// A prescription was cancelled.
    PrescriptionCancelled,
    /// A link to a document was made for a patient.
    ShareLinkCreated,
    /// A patient opened a link with the right PIN.
    ShareLinkOpened,
    /// A link locked after too many wrong PINs.
    ShareLinkLocked,
    /// A visit summary was prepared for the doctor to send from their own `WhatsApp`: prepared,
    /// not sent.
    VisitSummaryPrepared,
    /// A patient answered their plan from the visit page (go ahead, or a question).
    VisitPlanAnswered,
    /// A follow-up was planned.
    RecallCreated,
    /// An appointment was booked.
    AppointmentBooked,
    /// An appointment was moved, reassigned or edited.
    AppointmentChanged,
    /// An appointment's status changed.
    AppointmentStatusChanged,
    /// A waiting-room token was issued.
    QueueTokenIssued,
    /// Patients were imported from a file.
    PatientsImported,
    /// A clinic deleted the original file of a patient import.
    ImportFileDeleted,
    /// A self-registered patient record was merged into an existing patient.
    PatientsMerged,
    /// A clinic published a new version of its privacy notice.
    ConsentNoticePublished,
    /// A patient's registration was completed at check-in.
    RegistrationCompleted,
    /// A chair, doctor, working hours or leave changed.
    ScheduleSetupChanged,
    /// A visit was started.
    VisitStarted,
    /// A visit was closed.
    VisitClosed,
    /// A clinical note was signed.
    NoteSigned,
    /// An addendum was added to a signed note.
    NoteAmended,
    /// A signed note was corrected: a new signed version replaced it and the original was kept.
    NoteCorrected,
    /// A patient's summary note was saved.
    PatientNoteSaved,
    /// A patient's consent was recorded.
    ConsentRecorded,
    /// A patient withdrew a consent.
    ConsentWithdrawn,
    /// A signature was attached to a recorded consent.
    ConsentSignatureSet,
    /// A clinical record was marked entered in error.
    RecordRetracted,
    /// A treatment plan was accepted.
    TreatmentPlanAccepted,
    /// A procedure was done.
    ProcedureCompleted,
    /// A patient file was uploaded.
    AttachmentUploaded,
    /// A patient file was downloaded.
    AttachmentDownloaded,
    /// A delivery was added to stock.
    StockReceived,
    /// Stock was used.
    StockUsed,
    /// Stock was corrected or written off.
    StockAdjusted,
    /// The website's design or content was changed.
    WebsiteChanged,
    /// The website was published or taken down.
    WebsitePublished,
    /// A website picture was uploaded or removed.
    WebsitePhotoChanged,
    /// A clinic issued a patient-app link code for a patient.
    PatientAppInvited,
    /// A patient account was linked to a clinic's record.
    PatientLinked,
    /// A patient asked a clinic to confirm a match with their record.
    PatientLinkRequested,
    /// A patient link was declined or revoked.
    PatientLinkEnded,
    /// A patient cancelled their own appointment in the app.
    AppointmentCancelledByPatient,
    /// Staff sent a patient a link to sign consent.
    ConsentRequested,
    /// A patient signed consent through a link.
    ConsentSigned,
    /// A patient's photo was set or removed.
    PatientPhotoChanged,
    /// Two patients were linked as family.
    FamilyLinked,
    /// A family link was removed.
    FamilyUnlinked,
    /// A file's sharing with the patient changed.
    AttachmentSharingChanged,
    /// A clinic expense was recorded.
    ExpenseRecorded,
    /// A clinic expense was voided.
    ExpenseVoided,
    /// A recurring expense was set up.
    RecurringExpenseCreated,
    /// A sterilisation cycle was recorded.
    SterilisationCycleRecorded,
    /// A free-text note was added to a tooth.
    ToothNoteAdded,
    /// A recurring expense was edited, paused, resumed or stopped.
    RecurringExpenseChanged,
    /// The recurring pass recorded a rule's due expenses.
    RecurringExpenseRecorded,
    /// A walk-in was registered (or found), checked in and given a token in one step.
    WalkInRegistered,
    /// A patient sent an arrival request by scanning the clinic's QR code.
    SelfCheckInSubmitted,
    /// The front desk accepted a QR arrival request.
    SelfCheckInAccepted,
    /// The front desk dismissed a QR arrival request.
    SelfCheckInDismissed,
    /// A clinician confirmed a patient-reported allergy.
    AllergyConfirmed,
    /// A clinic granted a Sakalya staff member read access.
    SupportGranted,
    /// A clinic revoked a support grant.
    SupportRevoked,
    /// A clinic retired one of its own dental terms.
    DentalTermRetired,
    /// A clinic restored a retired dental term.
    DentalTermRestored,
    /// A clinic renamed one of its own dental terms.
    DentalTermRenamed,
    /// A patient signed out one of their own app sessions.
    PatientSessionRevoked,
    /// A patient's legal hold was put on or released.
    LegalHoldChanged,
    /// A staff chat conversation was started.
    ConversationStarted,
    /// A staff chat message was posted.
    ChatMessagePosted,
    /// A staff chat message was edited by its author.
    ChatMessageEdited,
    /// A Show patient discussion was saved or marked entered in error.
    PresentDiscussionSaved,
    /// A staff chat message was deleted by its author.
    ChatMessageDeleted,
    /// A file was attached to a staff chat message.
    ChatAttachmentPosted,
    /// A pinned notice was posted in a staff chat conversation.
    ChatNoticePosted,
    /// An offer or referral code was given (ids only, never the code).
    OfferIssued,
    /// A code was applied to a draft bill (held), or became final at issue.
    OfferRedeemed,
    /// A code's use was reversed (removed, void, revoked, moved or stale).
    OfferReversed,
    /// A referrer's reward was minted at the issue of a friend's first bill.
    ReferralRewardIssued,
    /// A lab or a lab contact was added, changed or removed.
    LabChanged,
    /// A lab order was recorded.
    LabOrderCreated,
    /// A lab order moved to another status or stage, or got a new due date.
    LabOrderUpdated,
    /// A lab was reminded of an order.
    LabOrderReminded,
    /// A member logged contacting a lab about an order.
    LabOrderContacted,
    /// A payment to a lab was recorded.
    LabPaymentRecorded,
    /// A payment to a lab was voided.
    LabPaymentVoided,
    /// An owner scheduled a campaign.
    CampaignScheduled,
    /// An owner cancelled a campaign.
    CampaignCancelled,
    /// The job expanded a batch of a campaign's recipients into messages.
    CampaignFanOut,
    /// A purchase order was made.
    PurchaseOrderCreated,
    /// A purchase order was sent to the supplier.
    PurchaseOrderOrdered,
    /// Stock was received against a purchase order.
    PurchaseOrderReceived,
    /// A purchase order was cancelled.
    PurchaseOrderCancelled,
    /// A stock import file was checked and held as a preview.
    StockImportPreviewed,
    /// A stock import preview was committed.
    StockImportCommitted,
    /// A person's phone registered for push notifications.
    DeviceRegistered,
    /// A person's phone stopped receiving push notifications (they signed out).
    DeviceRemoved,
    /// A staff notification was pushed to the devices of the members who see it.
    PushSent,
}

impl Event {
    /// The name logged in the `event` field.
    #[must_use]
    // A flat table of names: one arm per event, so it grows with the events.
    #[expect(clippy::too_many_lines)]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::PatientUpdated => "patient.updated",
            Self::StaffInvited => "staff.invited",
            Self::StaffInvitationResent => "staff.invitation_resent",
            Self::StaffInvitationCancelled => "staff.invitation_cancelled",
            Self::MembershipChanged => "membership.changed",
            Self::RoleChanged => "role.changed",
            Self::SettingsChanged => "settings.changed",
            Self::SetupChanged => "setup.changed",
            Self::SessionRevoked => "session.revoked",
            Self::SessionsRevokedOthers => "session.revoked_others",
            Self::ProfileChanged => "profile.changed",
            Self::AccountDeleted => "account.deleted",
            Self::AccountIdentityDeleted => "account.identity_deleted",
            Self::AccountIdentityRetried => "account.identity_retried",
            Self::AccountIdentityFailed => "account.identity_failed",
            Self::MessageSent => "message.sent",
            Self::MessageRetried => "message.retried",
            Self::BookingReminded => "booking.reminded",
            Self::BookingEscalated => "booking.escalated",
            Self::NotificationsRead => "notifications.read",
            Self::MessageFailed => "message.failed",
            Self::MessageSkipped => "message.skipped",
            Self::MessagesQueued => "messages.queued",
            Self::ContactOptedOut => "contact.opted_out",
            Self::MessageEventReceived => "message.event_received",
            Self::PatientThreadReceived => "patient_thread.received",
            Self::PatientThreadReplied => "patient_thread.replied",
            Self::PatientThreadLinked => "patient_thread.linked",
            Self::HandoffCreated => "handoff.created",
            Self::HandoffRedeemed => "handoff.redeemed",
            Self::HandoffRefused => "handoff.refused",
            Self::AddressProvisioned => "address.provisioned",
            Self::AddressRetried => "address.retried",
            Self::AddressFailed => "address.failed",
            Self::AddressRemoved => "address.removed",
            Self::InvoiceIssued => "invoice.issued",
            Self::InvoiceVoided => "invoice.voided",
            Self::PaymentReceived => "payment.received",
            Self::PaymentVoided => "payment.voided",
            Self::PrescriptionIssued => "prescription.issued",
            Self::PrescriptionAlertOverridden => "prescription.alert_overridden",
            Self::PrescriptionCancelled => "prescription.cancelled",
            Self::ShareLinkCreated => "share_link.created",
            Self::ShareLinkOpened => "share_link.opened",
            Self::ShareLinkLocked => "share_link.locked",
            Self::VisitSummaryPrepared => "visit.summary_prepared",
            Self::VisitPlanAnswered => "visit.plan_answered",
            Self::RecallCreated => "recall.created",
            Self::AppointmentBooked => "appointment.booked",
            Self::AppointmentChanged => "appointment.changed",
            Self::AppointmentStatusChanged => "appointment.status_changed",
            Self::QueueTokenIssued => "queue_token.issued",
            Self::PatientsImported => "patients.imported",
            Self::ImportFileDeleted => "import_file.deleted",
            Self::PatientsMerged => "patients.merged",
            Self::ConsentNoticePublished => "consent_notice.published",
            Self::RegistrationCompleted => "registration.completed",
            Self::ScheduleSetupChanged => "schedule_setup.changed",
            Self::VisitStarted => "visit.started",
            Self::VisitClosed => "visit.closed",
            Self::NoteSigned => "note.signed",
            Self::NoteAmended => "note.amended",
            Self::NoteCorrected => "note.corrected",
            Self::PatientNoteSaved => "patient_note.saved",
            Self::ConsentRecorded => "consent.recorded",
            Self::ConsentWithdrawn => "consent.withdrawn",
            Self::ConsentSignatureSet => "consent.signature_set",
            Self::RecordRetracted => "record.retracted",
            Self::TreatmentPlanAccepted => "treatment_plan.accepted",
            Self::ProcedureCompleted => "procedure.completed",
            Self::AttachmentUploaded => "attachment.uploaded",
            Self::AttachmentDownloaded => "attachment.downloaded",
            Self::StockReceived => "stock.received",
            Self::StockUsed => "stock.used",
            Self::StockAdjusted => "stock.adjusted",
            Self::WebsiteChanged => "website.changed",
            Self::WebsitePublished => "website.published",
            Self::WebsitePhotoChanged => "website.photo_changed",
            Self::PatientAppInvited => "patient_app.invited",
            Self::PatientLinked => "patient_link.linked",
            Self::PatientLinkRequested => "patient_link.requested",
            Self::PatientLinkEnded => "patient_link.ended",
            Self::AppointmentCancelledByPatient => "appointment.cancelled_by_patient",
            Self::AttachmentSharingChanged => "attachment.sharing_changed",
            Self::ExpenseRecorded => "expense.recorded",
            Self::ExpenseVoided => "expense.voided",
            Self::RecurringExpenseCreated => "recurring_expense.created",
            Self::SterilisationCycleRecorded => "sterilisation_cycle.recorded",
            Self::ToothNoteAdded => "tooth_note.added",
            Self::RecurringExpenseChanged => "recurring_expense.changed",
            Self::RecurringExpenseRecorded => "recurring_expense.recorded",
            Self::WalkInRegistered => "walk_in.registered",
            Self::SelfCheckInSubmitted => "self_check_in.submitted",
            Self::SelfCheckInAccepted => "self_check_in.accepted",
            Self::SelfCheckInDismissed => "self_check_in.dismissed",
            Self::ConsentRequested => "consent.requested",
            Self::ConsentSigned => "consent.signed",
            Self::PatientPhotoChanged => "patient.photo_changed",
            Self::FamilyLinked => "family.linked",
            Self::FamilyUnlinked => "family.unlinked",
            Self::AllergyConfirmed => "allergy.confirmed",
            Self::SupportGranted => "support.granted",
            Self::SupportRevoked => "support.revoked",
            Self::DentalTermRetired => "dental_term.retired",
            Self::DentalTermRestored => "dental_term.restored",
            Self::DentalTermRenamed => "dental_term.renamed",
            Self::PatientSessionRevoked => "patient_session.revoked",
            Self::LegalHoldChanged => "legal_hold.changed",
            Self::ConversationStarted => "conversation.started",
            Self::ChatMessagePosted => "chat_message.posted",
            Self::ChatMessageEdited => "chat_message.edited",
            Self::PresentDiscussionSaved => "present.discussion_saved",
            Self::ChatMessageDeleted => "chat_message.deleted",
            Self::ChatAttachmentPosted => "chat_attachment.posted",
            Self::ChatNoticePosted => "chat_notice.posted",
            Self::OfferIssued => "offer.issued",
            Self::OfferRedeemed => "offer.redeemed",
            Self::OfferReversed => "offer.reversed",
            Self::ReferralRewardIssued => "referral_reward.issued",
            Self::LabChanged => "lab.changed",
            Self::LabOrderCreated => "lab_order.created",
            Self::LabOrderUpdated => "lab_order.updated",
            Self::LabOrderReminded => "lab_order.reminded",
            Self::LabOrderContacted => "lab_order.contacted",
            Self::LabPaymentRecorded => "lab_payment.recorded",
            Self::LabPaymentVoided => "lab_payment.voided",
            Self::CampaignScheduled => "campaign.scheduled",
            Self::CampaignCancelled => "campaign.cancelled",
            Self::CampaignFanOut => "campaign.fan_out",
            Self::PurchaseOrderCreated => "purchase_order.created",
            Self::PurchaseOrderOrdered => "purchase_order.ordered",
            Self::PurchaseOrderReceived => "purchase_order.received",
            Self::PurchaseOrderCancelled => "purchase_order.cancelled",
            Self::StockImportPreviewed => "stock_import.previewed",
            Self::StockImportCommitted => "stock_import.committed",
            Self::DeviceRegistered => "device.registered",
            Self::DeviceRemoved => "device.removed",
            Self::PushSent => "push.sent",
        }
    }
}
