/**
 * The API contract, as JSON on the wire.
 *
 * Generated from `docs/api/openapi.json` into `generated/openapi.ts` (`pnpm --filter
 * @aarogyam/api-client generate`). Only three kinds of type are written by hand here:
 * 1. Refinements where the spec leaves an object untyped (metrics `api`, `db` and `edge`).
 * 2. The error body, which the spec does not describe.
 * `schemas.ts` is type-checked against every type here.
 */

import type { components } from "./generated/openapi.js";

type Schemas = components["schemas"];

// From the spec -------------------------------------------------------------------------------

export type Me = Schemas["Me"];
export type MyClinic = Schemas["MyClinic"];
export type SessionMembership = Schemas["SessionMembership"];
export type SessionUser = Schemas["SessionUser"];
export type Patient = Schemas["Patient"];
export type PatientList = Schemas["PatientList"];
export type NewPatient = Schemas["NewPatient"];
export type SearchRequest = Schemas["SearchRequest"];
export type ConsoleClinic = Schemas["ConsoleClinic"];
export type ConsoleClinics = Schemas["ConsoleClinics"];
export type NewClinic = Schemas["NewClinic"];
export type CreatedClinic = Schemas["CreatedClinic"];
export type SlugCheck = Schemas["SlugCheck"];
export type DevTokenRequest = Schemas["DevTokenRequest"];
export type AcceptInvitation = Schemas["AcceptInvitation"];
export type Joined = Schemas["Joined"];
export type NewHandoff = Schemas["NewHandoff"];
export type Handoff = Schemas["Handoff"];
export type RedeemHandoff = Schemas["RedeemHandoff"];
export type HandoffSession = Schemas["HandoffSession"];
export type DevTokenResponse = Schemas["DevTokenResponse"];
export type PatientChanges = Schemas["PatientChanges"];

export type Member = Schemas["Member"];
export type MemberBranch = Schemas["MemberBranch"];
export type MemberChanges = Schemas["MemberChanges"];
export type PendingInvitation = Schemas["PendingInvitation"];
export type Staff = Schemas["Staff"];
export type NewInvitation = Schemas["NewInvitation"];
export type CreatedInvitation = Schemas["CreatedInvitation"];
export type RolePermission = Schemas["RolePermission"];
export type Role = Schemas["Role"];
export type Roles = Schemas["Roles"];
export type AccessCatalogue = Schemas["AccessCatalogue"];
export type CataloguePermission = Schemas["CataloguePermission"];
export type RoleTemplate = Schemas["RoleTemplate"];
export type RoleDetail = Schemas["RoleDetail"];
export type RoleChange = Schemas["RoleChange"];
export type SavedRole = Schemas["SavedRole"];
export type RolePermissionsUpdate = Schemas["RolePermissionsUpdate"];
export type RolePermissionInput = Schemas["RolePermissionInput"];
export type NewRole = Schemas["NewRole"];

export type Address = Schemas["Address"];
export type Branding = Schemas["Branding"];
export type ClinicSettings = Schemas["ClinicSettings"];
export type OnlineBooking = Schemas["OnlineBooking"];
export type OnlineBookingChanges = Schemas["OnlineBookingChanges"];
export type ClinicSettingsChanges = Schemas["ClinicSettingsChanges"];
export type DashboardLayout = Schemas["DashboardLayout"];
export type DashboardLayoutItem = Schemas["LayoutItem"];
export type DashboardLayoutView = Schemas["DashboardLayoutView"];
export type DashboardCatalogue = Schemas["LayoutCatalogue"];
export type DashboardTemplate = Schemas["TemplateInfo"];
export type DashboardWidget = Schemas["WidgetInfo"];
export type DashboardWidgetOption = Schemas["OptionInfo"];
export type DashboardMetric = Schemas["MetricInfo"];
export type Letterhead = Schemas["Letterhead"];
export type LetterheadChanges = Schemas["LetterheadChanges"];
export type LetterheadShown = Schemas["LetterheadShown"];
export type LetterheadShownChanges = Schemas["LetterheadShownChanges"];
export type LetterheadDocument = Schemas["LetterheadDocument"];
export type LetterheadDoctor = Schemas["LetterheadDoctor"];
export type LetterheadClinic = Schemas["LetterheadClinic"];

export type MySession = Schemas["MySession"];
export type MySessions = Schemas["MySessions"];
export type Avatar = Schemas["Avatar"];
export type Profile = Schemas["Profile"];
export type ProfileUpdate = Schemas["ProfileUpdate"];
export type RevokedSessions = Schemas["RevokedSessions"];
export type DeleteAccount = Schemas["DeleteAccount"];
export type OwnedClinic = Schemas["OwnedClinic"];
export type LastOwnerRefused = Schemas["LastOwnerRefused"];
export type ClinicHours = Schemas["ClinicHours"];
export type ClinicHoursChange = Schemas["ClinicHoursChange"];
export type OpeningShift = Schemas["OpeningShift"];
export type ConsentNotice = Schemas["ConsentNotice"];
export type ConsentNoticeList = Schemas["ConsentNoticeList"];
export type PublishNotice = Schemas["PublishNotice"];
export type NotificationSettings = Schemas["NotificationSettings"];
export type NotificationSettingsChanges = Schemas["NotificationSettingsChanges"];
export type QuietHoursView = Schemas["QuietHoursView"];
export type QuietHoursChangesBody = Schemas["QuietHoursChangesBody"];
export type NotifiedAppointment = Schemas["NotifiedAppointment"];
export type NotifiedLabOrder = Schemas["NotifiedLabOrder"];
export type NotifiedQueueToken = Schemas["NotifiedQueueToken"];
export type NotifiedInvoice = Schemas["NotifiedInvoice"];
export type NotifiedRecall = Schemas["NotifiedRecall"];
export type NotificationHandledBy = Schemas["HandledBy"];

// Refinements of untyped parts of the spec ----------------------------------------------------

export type Session = Schemas["Session"];
export type SessionClinic = Schemas["SessionClinic"];

export type MetricsRange = "1h" | "6h" | "24h" | "7d" | "30d";

export interface ApiMetricsPoint {
  at: string;
  requests: number;
  errors: number;
  p95_ms: number;
}

/** One interval of the timeline: errors split by class, 429 apart from the other 4xx. */
export interface ApiTimelinePoint {
  at: string;
  requests: number;
  /** 4xx other than 429. */
  errors_4xx: number;
  errors_429: number;
  errors_5xx: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
}

/** Traffic for one route template, such as `GET /api/v1/patients/{id}`. Never a raw URL. */
export interface RouteMetrics {
  method: string;
  route: string;
  requests: number;
  /** 0 to 1. */
  error_rate: number;
  p95_ms: number;
  p99_ms: number;
}

export interface ApiMetrics {
  [key: string]: unknown;
  /** Requests in the whole range. Rates are ratios from 0 to 1. */
  requests: number;
  success_rate: number;
  rate_4xx: number;
  rate_5xx: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  series: ApiMetricsPoint[];
  /** Seconds between timeline points: 60 (1h, 6h), 300 (24h) or 3600 (7d). */
  timeline_interval_seconds: number;
  /** Oldest first. Absent from servers older than this field. */
  timeline: ApiTimelinePoint[];
  routes: RouteMetrics[];
}

/** One `pg_stat_statements` entry. Only SELECT, INSERT, UPDATE and DELETE carry text (normalised, `$1` for values); older servers sent none. */
export interface SlowQuery {
  query_id: string;
  calls: number;
  mean_ms: number;
  total_ms: number;
  query?: string | undefined;
}

export interface TableHealth {
  name: string;
  live_rows: number;
  dead_rows: number;
  size_bytes: number;
}

export interface DatabaseMetrics {
  [key: string]: unknown;
  connections_used: number;
  connections_max: number;
  /** 0 to 1. */
  cache_hit_ratio: number;
  size_bytes: number;
  slow_queries: SlowQuery[];
  tables: TableHealth[];
}

export interface EdgeMetrics {
  [key: string]: unknown;
  requests: number;
  rate_4xx: number;
  rate_5xx: number;
  cpu_p95_ms: number;
  page_views: number;
  lcp_p75_ms: number;
  inp_p75_ms: number;
  cls_p75: number;
}

/** One Cloud Monitoring point: the start of its interval and the value over it. */
export interface CloudPoint {
  at: string;
  value: number;
}

/** Points for one label value, such as response class `2xx` or execution result `failed`. */
export interface CloudLabelledSeries {
  label: string;
  points: CloudPoint[];
}

/** Cloud Run's own metrics for the API service and the outbox job, every instance together. */
export interface CloudMetrics {
  interval_seconds: number;
  service: {
    requests: CloudLabelledSeries[];
    latency_p50_ms: CloudPoint[];
    latency_p95_ms: CloudPoint[];
    latency_p99_ms: CloudPoint[];
    instances: CloudPoint[];
    cold_starts: CloudPoint[];
    /** 0 to 1. */
    cpu_p95: CloudPoint[];
    memory_p95: CloudPoint[];
  };
  job: {
    executions: CloudLabelledSeries[];
    billable_seconds: CloudPoint[];
    cpu_seconds: CloudPoint[];
    memory_gib_seconds: CloudPoint[];
  };
}

export type MetricsSource = "cloud_monitoring" | "instance";

/** `GET /api/v1/console/metrics`. The spec says `edge` is an object; the API sends `null` until it is connected. `source` and `cloud` are absent from older servers. */
export type ServiceMetrics = Omit<Schemas["ServiceMetrics"], "api" | "db" | "edge" | "source" | "cloud" | "cloud_error"> & {
  api: ApiMetrics;
  db: DatabaseMetrics;
  edge: EdgeMetrics | null;
  source: MetricsSource;
  cloud: CloudMetrics | null;
  cloud_error: string | null;
};

/** `GET /api/v1/console/insights/routes`: API routes from the durable per-route counters. */
export type ApiRouteInsights = Schemas["ApiRouteInsights"];
/** `GET /api/v1/console/insights/frontend`: page speed per page and error classes. */
export type FrontEndInsights = Schemas["FrontEndInsights"];
export type VitalThreshold = Schemas["VitalThreshold"];
export type VitalStat = Schemas["VitalStat"];
export type ErrorStat = Schemas["ErrorStat"];
/** `GET /api/v1/console/insights/pages`: pages per app, roles across clinics, clinic totals. */
export type PageInsights = Schemas["PageInsights"];
export type PageStat = Schemas["PageStat"];
export type RolePages = Schemas["RolePages"];
export type ClinicPages = Schemas["ClinicPages"];

/** `GET /api/v1/console/insights/db`: the database over time; `current` is `db` in `/console/metrics`. */
export type DbInsights = Omit<Schemas["DbInsights"], "current"> & { current: DatabaseMetrics };
export type DbSamplePoint = Schemas["DbSamplePoint"];

/** `GET /api/v1/console/insights/usage`: clinic usage as counts, timings and dates. */
export type UsageInsights = Schemas["UsageInsights"];
export type UsageDay = Schemas["UsageDay"];
export type ClinicUsage = Schemas["ClinicUsage"];
export type RoleUsage = Schemas["RoleUsage"];
export type OnboardingClinic = Schemas["OnboardingClinic"];

/** `GET /api/v1/console/insights/cost`: this month's estimated Cloud Run cost and free plans. */
export type CostItem = Omit<Schemas["CostItem"], "provider"> & { provider: "cloud_run" | "supabase" | "cloudflare" };
export type CostInsights = Omit<Schemas["CostInsights"], "source" | "items"> & {
  source: "cloud_monitoring" | "unavailable";
  items: CostItem[];
};
export type JourneyTimings = Schemas["JourneyTimings"];

// Not in the spec -----------------------------------------------------------------------------

/** Every error response: `{"error":{"code","message"}}` plus an `x-request-id` header. Input errors start the message with the field: `phone: invalid phone number`. */
export interface ErrorBody {
  error: {
    code: string;
    message: string;
    field?: string | null;
  };
}

export type Sex = "female" | "male" | "other" | "unknown";

// Rooms, practitioners, hours and leave (M3) ---------------------------------------------------

export type Room = Schemas["Room"];
export type RoomFields = Schemas["RoomFields"];
export type RoomList = Schemas["RoomList"];
export type RoomKind = "chair" | "room" | "lab";

export type Practitioner = Schemas["Practitioner"];
export type PractitionerFields = Schemas["PractitionerFields"];
export type PractitionerList = Schemas["PractitionerList"];
export type PractitionerBrief = Schemas["PractitionerBrief"];

export type WorkingHours = Schemas["WorkingHours"];
export type WorkingShift = Schemas["WorkingShift"];

export type Leave = Schemas["Leave"];
export type LeaveList = Schemas["LeaveList"];
export type NewLeave = Schemas["NewLeave"];

// Time off and the staff-operations settings ---------------------------------------------------

export type TimeOff = Schemas["TimeOff"];
export type TimeOffList = Schemas["TimeOffList"];
export type NewTimeOff = Schemas["NewTimeOff"];
export type TimeOffDecision = Schemas["TimeOffDecision"];
export type AffectedAppointment = Schemas["AffectedAppointment"];
export type AffectedAppointments = Schemas["AffectedAppointments"];
export type FreeDoctorSuggestion = Schemas["FreeDoctorSuggestion"];
export type StaffSupportGrant = Schemas["StaffSupportGrant"];
export type StaffSupportGrants = Schemas["StaffSupportGrants"];
export type StaffOpsSettingsBody = Schemas["StaffOpsSettingsBody"];
export type StaffOpsSettingsChanges = Schemas["StaffOpsSettingsChanges"];

export type TimeOffKind = "vacation" | "sick" | "personal" | "other";
export type TimeOffStatus = "pending" | "approved" | "declined" | "cancelled";

// Appointments (M3) -----------------------------------------------------------------------------

export type PatientBrief = Schemas["PatientBrief"];
export type Appointment = Schemas["Appointment"];
export type AppointmentChanges = Schemas["AppointmentChanges"];
export type AppointmentList = Schemas["AppointmentList"];
export type CalendarWalkIn = Schemas["CalendarWalkIn"];
export type CalendarWalkInList = Schemas["CalendarWalkInList"];
export type NewAppointmentBody = Schemas["NewAppointmentBody"];
export type BookingWarning = Schemas["BookingWarning"];
export type PatientOverlap = Schemas["PatientOverlap"];
export type SavedAppointment = Schemas["SavedAppointment"];
export type StatusChange = Schemas["StatusChange"];
export type MoveRequest = Schemas["MoveRequest"];
export type ConflictPolicy = Schemas["ConflictPolicy"];
export type ConflictPolicyChange = Schemas["ConflictPolicyChange"];
export type StatusChanged = Schemas["StatusChanged"];

/** These replace the web draft's `scheduled`/`in_progress`/`teleconsult` (`docs/decisions.md`, 4 Oct). */
export type AppointmentStatus = "requested" | "booked" | "confirmed" | "arrived" | "in_chair" | "completed" | "cancelled" | "no_show";
export type AppointmentKind = "new" | "follow_up" | "procedure" | "emergency" | "admin";
export type AppointmentSource = "front_desk" | "phone" | "website" | "app" | "whatsapp";
export type BookingWarningCode = "practitioner_busy" | "practitioner_on_leave" | "outside_working_hours";

// Queue (M3) --------------------------------------------------------------------------------------

export type QueueDay = Schemas["QueueDay"];
export type MissedList = Schemas["MissedList"];
export type MissedAppointment = Schemas["MissedAppointment"];
export type ToCollectList = Schemas["ToCollectList"];
export type ToCollectItem = Schemas["ToCollectItem"];
export type QueueToken = Schemas["QueueToken"];
export type WalkInBody = Schemas["WalkInBody"];
export type TokenStatusChange = Schemas["TokenStatusChange"];
export type QueueTokenStatus = "waiting" | "called" | "in_chair" | "ready_to_bill" | "done" | "left";

// Today (M3) --------------------------------------------------------------------------------------

export type TodayResponse = Schemas["TodayResponse"];
export type TodayCounts = Schemas["TodayCounts"];
export type ChairStatus = Schemas["ChairStatus"];
export type ChairAppointment = Schemas["ChairAppointment"];
export type AttentionItem = Schemas["AttentionItem"];
export type AttentionPatient = Schemas["AttentionPatient"];
export type HourBar = Schemas["HourBar"];
export type TeamMemberToday = Schemas["TeamMemberToday"];
export type TodayShift = Schemas["TodayShift"];
export type CompletedVisit = Schemas["CompletedVisit"];
export type DayMoneyFigures = Schemas["DayMoneyFigures"];
export type MonthSummary = Schemas["MonthSummary"];
export type DaySummary = Schemas["DaySummary"];
export type LabOrder = Schemas["LabOrder"];
export type LabPipelineStage = Schemas["LabPipelineStage"];
export type LabOrderList = Schemas["LabOrderList"];
export type LabOrderState = Schemas["LabOrderState"];
export type LabOrderItem = Schemas["LabOrderItem"];
export type LabOrderEvent = Schemas["LabOrderEvent"];
export type NewLabOrder = Schemas["NewLabOrder"];
export type NewLabOrderItem = Schemas["NewLabOrderItem"];
export type LabOrderStatusChange = Schemas["LabOrderStatusChange"];
export type LabOrderChanges = Schemas["LabOrderChanges"];
export type LabOrderItemChanges = Schemas["LabOrderItemChanges"];
export type LabContactLogEntry = Schemas["LabContactLogEntry"];
export type LabReminderQueued = Schemas["LabReminderQueued"];
export type LabReminders = Schemas["LabReminders"];
export type LabRemindersRequest = Schemas["LabRemindersRequest"];
export type LabVendor = Schemas["LabVendor"];
export type LabVendorKind = Schemas["LabVendorKind"];
export type LabVendorList = Schemas["LabVendorList"];
export type LabVendorValues = Schemas["LabVendorValues"];
export type LabContact = Schemas["LabContact"];
export type LabContactChannel = Schemas["LabContactChannel"];
export type LabContactValues = Schemas["LabContactValues"];
export type LabBalance = Schemas["LabBalance"];
export type LabPayment = Schemas["LabPayment"];
export type LabPaymentList = Schemas["LabPaymentList"];
export type LabPaymentProof = Schemas["LabPaymentProof"];
export type NewLabPayment = Schemas["NewLabPayment"];
export type AttentionKind = "late_arrival" | "long_wait";
export type ChairOccupancy = "in_use" | "free";

// Patient import (M3) --------------------------------------------------------------------------

export type PatientImport = Schemas["PatientImport"];
export type ImportResult = Schemas["ImportResult"];
export type ImportRow = Schemas["ImportRow"];
export type ImportMode = "preview" | "commit";
export type ImportSession = Schemas["ImportSession"];
export type ImportFile = Schemas["ImportFile"];
export type ColumnSuggestion = Schemas["ColumnSuggestion"];
export type ImportChoices = Schemas["ImportChoices"];
export type RowDecision = Schemas["RowDecision"];
export type SmartImportResult = Schemas["SmartImportResult"];
export type SmartImportRow = Schemas["SmartImportRow"];
export type DuplicateRef = Schemas["DuplicateRef"];
export type IncompleteList = Schemas["IncompleteList"];
export type CheckInRequest = Schemas["CheckInRequest"];
export type CheckedIn = Schemas["CheckedIn"];
export type DuplicateList = Schemas["DuplicateList"];
export type DuplicateSide = Schemas["DuplicateSide"];
export type PossibleDuplicate = Schemas["PossibleDuplicate"];
export type MergeRequest = Schemas["MergeRequest"];
export type Merged = Schemas["Merged"];
export type LegalHold = Schemas["LegalHold"];
export type SetLegalHold = Schemas["SetLegalHold"];
export type SetPatientTags = Schemas["SetPatientTags"];
export type PatientTags = Schemas["PatientTags"];
export type TagCounts = Schemas["TagCounts"];
export type TagCount = Schemas["TagCount"];
export type IncompletePatient = Schemas["IncompletePatient"];

// Clinical flags: allergies and conditions (M4) --------------------------------------------------

export type Code = Schemas["Code"];
export type CodeSystem = "icd10" | "icd11" | "snomed" | "loinc" | "custom";
export type ClinicalSource = "clinician" | "assistant" | "patient" | "import";
export type ClinicalStatus = "active" | "resolved" | "entered_in_error";
export type Severity = "mild" | "moderate" | "severe";

export type Allergy = Schemas["Allergy"];
export type AllergyFields = Schemas["AllergyFields"];
export type AllergyList = Schemas["AllergyList"];

export type Condition = Schemas["Condition"];
export type ConditionFields = Schemas["ConditionFields"];
export type ConditionList = Schemas["ConditionList"];

export type ClinicalFlags = Schemas["ClinicalFlags"];

// Visits, notes, vitals and procedures (M4) ------------------------------------------------------

export type MemberRef = Schemas["MemberRef"];
export type Visit = Schemas["Visit"];
export type VisitDetail = Schemas["VisitDetail"];
export type VisitList = Schemas["VisitList"];
export type NewVisit = Schemas["NewVisit"];
export type VisitStatus = "open" | "closed";

export type Timeline = Schemas["Timeline"];
export type PatientHistory = Schemas["PatientHistory"];
export type HistoryVisit = Schemas["HistoryVisit"];
export type HistoryTooth = Schemas["HistoryTooth"];
export type HistoryFile = Schemas["HistoryFile"];
export type HistoryBill = Schemas["HistoryBill"];
export type HistoryPlan = Schemas["HistoryPlan"];
export type HistoryCounts = Schemas["HistoryCounts"];
export type TimelineEvent = Schemas["TimelineEvent"];
export type TimelineEventKind = "visit" | "note" | "procedure" | "attachment";

export type SummaryNote = Schemas["SummaryNote"];
export type SummaryContent = Schemas["SummaryContent"];
export type VisitNote = Schemas["VisitNote"];
export type PatientNotes = Schemas["PatientNotes"];

// Notice and consent records (DPDP) ---------------------------------------------------------------

export type Consent = Schemas["Consent"];
export type ConsentList = Schemas["ConsentList"];
export type RecordConsent = Schemas["RecordConsent"];
export type WithdrawConsent = Schemas["WithdrawConsent"];
export type SetConsentSignature = Schemas["SetConsentSignature"];
export type ConsentPurpose = "care" | "reminders" | "promotional" | "sharing" | "research";
export type ConsentMethod = "paper" | "verbal" | "app";
export type ConsentStatus = "given" | "withdrawn";

export type Note = Schemas["Note"];
export type NoteContent = Schemas["NoteContent"];
export type NoteSections = Schemas["NoteSections"];
export type NoteKind = "soap" | "progress" | "procedure" | "intake" | "front_desk";
export type NoteStatus = "draft" | "signed" | "conflict" | "entered_in_error";
export type NoteSource = "typed" | "voice" | "ai_draft";
export type Addendum = Schemas["Addendum"];
export type NewAddendum = Schemas["NewAddendum"];
export type NoteCorrection = Schemas["NoteCorrection"];
export type NoteVersions = Schemas["NoteVersions"];
export type EnteredInError = Schemas["EnteredInError"];

export type ObservationKind = "bp_systolic" | "bp_diastolic" | "pulse" | "temperature" | "spo2" | "weight" | "height" | "blood_sugar";
export type ObservationStatus = "final" | "corrected" | "entered_in_error";
export type Observation = Schemas["Observation"];
export type ObservationList = Schemas["ObservationList"];
export type NewReading = Schemas["NewReading"];
export type NewReadings = Schemas["NewReadings"];

export type WorkFields = Schemas["WorkFields"];
export type ProcedureStatus = "planned" | "done" | "entered_in_error";
export type Procedure = Schemas["Procedure"];
export type ProcedureList = Schemas["ProcedureList"];
export type NewProcedure = Schemas["NewProcedure"];

export type PlanStatus = "proposed" | "accepted" | "in_progress" | "completed" | "declined";
export type PlanItemStatus = "proposed" | "accepted" | "done" | "cancelled";
export type ToothSurface = "M" | "O" | "D" | "B" | "L";
export type Plan = Schemas["Plan"];
export type PlanItem = Schemas["PlanItem"];
export type PlanList = Schemas["PlanList"];
export type NewPlan = Schemas["NewPlan"];
export type NewPlanItem = Schemas["NewPlanItem"];
export type Acceptance = Schemas["Acceptance"];

// Dental chart (M4) -------------------------------------------------------------------------------

export type ChartFinding =
  | "sound"
  | "caries"
  | "filled"
  | "crown"
  | "missing"
  | "implant"
  | "root_canal"
  | "bridge"
  | "fractured"
  | "watch";
export type ChartEntryStatus = "current" | "superseded" | "entered_in_error";
export type ChartEntry = Schemas["ChartEntry"];
export type DentalChart = Schemas["DentalChart"];
export type NewChartEntry = Schemas["NewChartEntry"];
export type NewChartEntries = Schemas["NewChartEntries"];
export type ToothHealth = Schemas["ToothHealth"];
export type ToothStatus = Schemas["ToothStatus"];
export type NewToothStatus = Schemas["NewToothStatus"];
export type ToothNote = Schemas["ToothNote"];
export type ToothNoteList = Schemas["ToothNoteList"];
export type ToothNoteMark = Schemas["ToothNoteMark"];
export type NewToothNote = Schemas["NewToothNote"];
export type ToothCondition = Schemas["ToothCondition"];
export type NewToothCondition = Schemas["NewToothCondition"];
export type ToothEruption = Schemas["ToothEruption"];
export type NewToothEruption = Schemas["NewToothEruption"];
export type DetailInError = Schemas["DetailInError"];
export type MouthSnapshot = Schemas["MouthSnapshot"];
export type PresentStudio = Schemas["PresentStudio"];
export type PresentSituation = Schemas["PresentSituation"];
export type PresentOption = Schemas["PresentOption"];
export type PresentRange = Schemas["PresentRange"];
export type PresentPrice = Schemas["PresentPrice"];
export type PresentMaterialPrice = Schemas["PresentMaterialPrice"];
export type DiscussedOptionBody = Schemas["DiscussedOptionBody"];
export type Discussion = Schemas["Discussion"];
export type DiscussionList = Schemas["DiscussionList"];
export type ImagePin = Schemas["ImagePin"];
export type ImagePins = Schemas["ImagePins"];
export type SmileShade = Schemas["SmileShade"];
export type DiscussionInError = Schemas["DiscussionInError"];
export type SaveDiscussionBody = Schemas["SaveDiscussionBody"];
export type PresentSettingsBody = Schemas["PresentSettingsBody"];
export type PresentFinish = Schemas["PresentFinish"];
export type PresentLifespan = Schemas["PresentLifespan"];
export type PresentWaitStage = Schemas["PresentWaitStage"];
export type MouthPosition = Schemas["MouthPosition"];
export type MouthTooth = Schemas["MouthTooth"];
export type VisitStory = Schemas["VisitStory"];
export type MouthWork = Schemas["MouthWork"];
export type MouthDetails = Schemas["MouthDetails"];
export type MouthTreatment = Schemas["MouthTreatment"];
export type MouthStep = Schemas["MouthStep"];
export type DentalTermKind = "procedure" | "material";
export type DentalTerm = Omit<Schemas["DentalTerm"], "kind"> & { kind: DentalTermKind };
export type NewDentalTerm = Omit<Schemas["NewDentalTerm"], "kind"> & { kind: DentalTermKind };
export type OwnDentalTerm = Omit<Schemas["OwnDentalTerm"], "kind"> & { kind: DentalTermKind };
export type OwnDentalTermList = { items: OwnDentalTerm[] };
export type RenameDentalTerm = Schemas["RenameDentalTerm"];
export type SupportGrantStatus = "active" | "ended" | "revoked";
export type SupportGrantView = Omit<Schemas["SupportGrantView"], "status"> & { status: SupportGrantStatus };
export type SupportGrantList = { items: SupportGrantView[] };
export type NewSupportGrant = Schemas["NewSupportGrant"];
export type SupportAction = Schemas["SupportAction"];
export type SupportActionList = Schemas["SupportActionList"];

// Patient files (M4) ------------------------------------------------------------------------------

export type AttachmentKind = "photo" | "xray" | "report" | "document" | "audio" | "consent" | "payment_proof";
export type Attachment = Schemas["Attachment"];
export type AttachmentList = Schemas["AttachmentList"];
export type DownloadLink = Schemas["DownloadLink"];
export type FileSharing = Schemas["FileSharing"];

// Patient app, clinic side ------------------------------------------------------------------------

export type PatientAppLink = Schemas["PatientAppLink"];
export type PatientAppAccess = Schemas["PatientAppAccess"];
export type PatientAppInvitation = Schemas["PatientAppInvitation"];
export type PatientLinkDecided = Schemas["PatientLinkDecided"];

// Onboarding: registration, applications, clinic detail (M2.5) ------------------------------------

export type NewRegistration = Schemas["NewRegistration"];
export type RegistrationReceived = Schemas["RegistrationReceived"];
export type ApplicationStatus = "pending" | "approved" | "rejected";
export type Application = Schemas["Application"];
export type Applications = Schemas["Applications"];
export type ApproveApplication = Schemas["ApproveApplication"];
export type ApprovedApplication = Schemas["ApprovedApplication"];
export type RejectApplication = Schemas["RejectApplication"];

export type ClinicMemberStatus = "invited" | "active" | "suspended" | "left";
export type ClinicMember = Schemas["ClinicMember"];
export type ClinicInvitation = Schemas["ClinicInvitation"];
export type ClinicDetail = Schemas["ClinicDetail"];
export type NewClinicInvitation = Schemas["NewClinicInvitation"];
export type ClinicInvited = Schemas["ClinicInvited"];
export type ClinicWhatsappNumber = Schemas["ClinicWhatsappNumber"];
export type ResentOwnerInvitation = Schemas["ResentOwnerInvitation"];
export type OwnerInvitationDelivery = Schemas["OwnerInvitationDelivery"];

// Billing (M5) --------------------------------------------------------------------------------

export type Drug = Schemas["Drug"];
export type DrugList = Schemas["DrugList"];
export type DrugSearch = Schemas["DrugSearch"];

export type PriceItem = Schemas["PriceItem"];
export type PriceItemValues = Schemas["PriceItemValues"];
export type PriceItemList = Schemas["PriceItemList"];

export type PatientRef = Schemas["PatientRef"];
export type Reason = Schemas["Reason"];

// Stock ---------------------------------------------------------------------------------------

export type Supplier = Schemas["Supplier"];
export type SupplierList = Schemas["SupplierList"];
export type SupplierValues = Schemas["SupplierValues"];
export type InventoryItem = Schemas["InventoryItem"];
export type InventoryItemValues = Schemas["ItemValues"];
export type InventoryItemList = Schemas["ItemList"];
export type InventoryItemDetail = Schemas["ItemDetailResponse"];
export type StockLevel = Schemas["StockLevel"];
export type StockCounts = Schemas["StockCountsResponse"];
export type StockSummary = Schemas["StockSummary"];
export type StockBatch = Schemas["StockBatch"];
export type StockMovement = Schemas["StockMovement"];
export type StockChange = Schemas["StockChangeResponse"];
export type ExpiringBatch = Schemas["ExpiringBatch"];
export type ExpiringList = Schemas["ExpiringList"];
export type LowStockAlert = Schemas["LowStockAlert"];
export type ReceiveStock = Schemas["ReceiveBody"];
export type UseStock = Schemas["UseBody"];
export type AdjustStock = Schemas["AdjustBody"];
export type ExpireBatch = Schemas["ExpireBody"];
export type PurchaseOrder = Schemas["PurchaseOrder"];
export type PurchaseOrderList = Schemas["PurchaseOrderList"];
export type PurchaseOrderLine = Schemas["PurchaseOrderLine"];
export type PurchaseOrderReceipt = Schemas["PurchaseOrderReceipt"];
export type NewPurchaseOrder = Schemas["NewPurchaseOrderBody"];
export type PurchaseOrderChanges = Schemas["PurchaseOrderChanges"];
export type PurchaseOrderLineInput = Schemas["OrderLineBody"];
export type ReceivePurchaseOrder = Schemas["ReceiveOrderBody"];
export type ReceivePurchaseOrderLine = Schemas["ReceiveLineBody"];
export type StockImportPreview = Schemas["StockImportPreview"];
export type StockImportRow = Schemas["StockImportRow"];
export type StockImportError = Schemas["StockImportError"];
export type StockImportResult = Schemas["StockImportResult"];
export type CommitStockImport = Schemas["CommitStockImportBody"];
export type StockInsight = Schemas["StockInsight"];
export type StockAnalytics = Schemas["StockAnalytics"];
export type StockDailyUse = Schemas["DailyUse"];
export type InventoryItemAlertChanges = Schemas["AlertChanges"];
export type InventoryItemAlerts = Schemas["AlertSettingsBody"];

export type InvoiceStatus = "draft" | "issued" | "void";
export type PaymentState = "unpaid" | "partial" | "paid";
export type PaymentMethod = "cash" | "upi" | "card" | "bank";

export type InvoiceLine = Schemas["InvoiceLine"];
export type InvoiceLineInput = Schemas["InvoiceLineInput"];
export type Invoice = Schemas["Invoice"];
export type InvoicePromo = Schemas["InvoicePromo"];
export type IssuedCode = Schemas["IssuedCode"];
export type OfferPresets = Schemas["OfferPresets"];
export type VisitOffers = Schemas["VisitOffers"];
export type NewVisitOffers = Schemas["NewVisitOffers"];
export type NewPatientOffer = Schemas["NewPatientOffer"];
export type PatientCode = Schemas["PatientCode"];
export type PatientOffers = Schemas["PatientOffers"];
export type OfferReport = Schemas["OfferReport"];
export type OfferPurposeReport = Schemas["OfferPurposeReport"];
export type OfferIssuerReport = Schemas["OfferIssuerReport"];
export type ApplyPromoCode = Schemas["ApplyPromoCode"];
export type RevokePromoCode = Schemas["RevokePromoCode"];
export type OfferSettings = Schemas["OfferSettings"];
export type InvoiceList = Schemas["InvoiceList"];
export type NewInvoice = Schemas["NewInvoice"];
export type UpiLink = Schemas["UpiLink"];
/** `GET /api/v1/invoices/{id}/collect-summary`: what a collector needs, without the bill's lines or the patient's record. */
export type CollectSummary = Schemas["CollectSummary"];
export type CollectUpi = Schemas["CollectUpi"];
/** `GET /api/v1/visits/{id}/bill-suggestion`: the lines a visit's bill starts from. */
export type BillSuggestion = Schemas["BillSuggestion"];
export type SuggestedLine = Schemas["SuggestedLine"];
export type InvoiceEdit = Schemas["InvoiceEdit"];

export type Allocation = Schemas["Allocation"];
export type Payment = Schemas["Payment"];
export type PaymentList = Schemas["PaymentList"];
export type NewPayment = Schemas["NewPayment"];

export type DayTotal = Schemas["DayTotal"];
export type MethodTotal = Schemas["MethodTotal"];
export type ProcedureCategory = Schemas["ProcedureCategory"];
export type ChairHour = Schemas["ChairHour"];
export type WeekdayHour = Schemas["WeekdayHour"];
export type Occupancy = Schemas["Occupancy"];
export type MethodAmountItem = Schemas["MethodAmountItem"];
export type PeriodTotals = Schemas["PeriodTotals"];
export type MixItem = Schemas["MixItem"];
export type Collections = Schemas["Collections"];
export type AgingBuckets = Schemas["AgingBuckets"];
export type PendingItem = Schemas["PendingItem"];
export type PendingReport = Schemas["PendingReport"];
export type TodayMoney = Schemas["TodayMoney"];

// Expenses and Analytics -------------------------------------------------------------------------

export type ExpenseCategory = Schemas["ExpenseCategory"];
export type Expense = Schemas["Expense"];
export type ExpenseBill = Schemas["ExpenseBill"];
export type ExpenseList = Schemas["ExpenseList"];
export type NewExpense = Schemas["NewExpense"];
export type SterilisationCycle = Schemas["SterilisationCycle"];
export type SterilisationCycleList = Schemas["SterilisationCycleList"];
export type NewSterilisationCycle = Schemas["NewSterilisationCycle"];
export type RecurringCadence = Schemas["RecurringCadence"];
export type RecurringExpenseStatus = Schemas["RecurringExpenseStatus"];
export type RecurringExpense = Schemas["RecurringExpense"];
export type RecurringExpenseList = Schemas["RecurringExpenseList"];
export type NewRecurringExpense = Schemas["NewRecurringExpense"];
export type RecurringExpenseChange = Schemas["RecurringExpenseChange"];
export type AnalyticsBucket = Schemas["AnalyticsBucket"];
export type Analytics = Schemas["Analytics"];
export type AnalyticsBucketRow = Schemas["AnalyticsBucketRow"];
export type AnalyticsChair = Schemas["AnalyticsChair"];
export type ChairUtilization = Schemas["ChairUtilization"];
export type CategorySpend = Schemas["CategorySpend"];
export type BusyHour = Schemas["BusyHour"];
export type LabTurnaround = Schemas["LabTurnaround"];
export type DoctorPerformance = Schemas["DoctorPerformance"];
export type KeyCount = Schemas["KeyCount"];
export type PatientMix = Schemas["PatientMix"];
export type PatientBreakdown = Schemas["PatientBreakdown"];
export type ChairTimeSplit = Schemas["ChairTimeSplit"];
export type VisitSources = Schemas["VisitSources"];

// Prescriptions (M5) ----------------------------------------------------------------------------

export type PrescriptionStatus = "draft" | "issued" | "cancelled";
export type AlertSeverity = "info" | "caution" | "serious";

export type RxItem = Schemas["RxItem"];
export type RxValues = Schemas["RxValues"];
export type PrintData = Schemas["PrintData"];
export type Alert = Schemas["Alert"];
export type Prescription = Schemas["Prescription"];
export type PrescriptionList = Schemas["PrescriptionList"];
export type IssueRequest = Schemas["IssueRequest"];
export type IssueBlocked = Schemas["IssueBlocked"];
export type AllergyCheckRequest = Schemas["AllergyCheckRequest"];
export type AllergyCheck = Schemas["AllergyCheck"];
export type IssuedPrescription = Schemas["IssuedPrescription"];
export type PatientMessage = Schemas["PatientMessage"];
export type CancelRequest = Schemas["CancelRequest"];
export type Cancelled = Schemas["Cancelled"];
export type ShareLink = Schemas["ShareLink"];
export type NewRecordShare = Schemas["NewRecordShare"];
export type RecordShare = Schemas["RecordShare"];
export type RecordShareItem = Schemas["RecordShareItem"];
export type RecordShares = Schemas["RecordShares"];
export type ClosedVisit = Schemas["ClosedVisit"];
export type FinishedVisit = Schemas["FinishedVisit"];
export type FinishRequest = Schemas["FinishRequest"];
export type CloseRequest = Schemas["CloseRequest"];
export type ShareRequest = Schemas["ShareRequest"];
export type ShareMessage = Schemas["ShareMessage"];
export type VisitLink = Schemas["VisitLink"];
export type VisitPatientMessage = Schemas["VisitPatientMessage"];
export type NewPatientMessage = Schemas["NewPatientMessage"];
export type MessagePreview = Schemas["MessagePreview"];
export type HandOff = Schemas["HandOff"];
export type MessagePrefs = Schemas["MessagePrefs"];
export type NewMessagePrefs = Schemas["NewMessagePrefs"];
export type NewUiPrefs = Schemas["NewUiPrefs"];
export type UiPrefs = Schemas["UiPrefs"];
export type VisitSummary = Schemas["VisitSummary"];
export type Recall = Schemas["Recall"];
export type RecallList = Schemas["RecallList"];
export type RootCanal = Schemas["RootCanal"];
export type MedicineSet = Schemas["MedicineSet"];
export type MedicineSetList = Schemas["MedicineSetList"];
export type MedicineSetValues = Schemas["MedicineSetValues"];
export type QuickSetMedicine = Schemas["QuickSetMedicine"];
export type SharedPreview = Schemas["SharedPreview"];
export type SharedRecords = Schemas["SharedRecords"];
export type SharedBill = Schemas["SharedBill"];
export type SharedChartEntry = Schemas["SharedChartEntry"];
export type SharedXray = Schemas["SharedXray"];
export type Verification = Schemas["Verification"];
export type Unsubscribed = Schemas["Unsubscribed"];

// Patient self-booking (public, on the clinic host) -----------------------------------------------

export type BookableDoctor = Schemas["BookableDoctor"];
export type BookingOptions = Schemas["BookingOptions"];
export type Availability = Schemas["Availability"];
export type NewBooking = Schemas["NewBooking"];
export type Booked = Schemas["Booked"];

// Clinic website ----------------------------------------------------------------------------------

export type SitePage = Schemas["SitePage"];
export type SiteDesign = Schemas["SiteDesign"];
export type SiteClinic = Schemas["SiteClinic"];
export type SiteAddress = Schemas["SiteAddress"];
export type SiteDay = Schemas["SiteDay"];
export type SiteDoctor = Schemas["SiteDoctor"];
export type SiteService = Schemas["SiteService"];
export type SitePhoto = Schemas["SitePhoto"];
export type SitePhotos = Schemas["SitePhotos"];
export type SiteHero = Schemas["SiteHero"];
export type SiteAbout = Schemas["SiteAbout"];
export type SiteReview = Schemas["SiteReview"];
export type SiteContact = Schemas["SiteContact"];
export type SiteSocial = Schemas["SiteSocial"];
export type SiteSeo = Schemas["SiteSeo"];
export type SiteChoice = Schemas["SiteChoice"];
export type SiteTemplate = Schemas["SiteTemplate"];
export type SiteDomain = Schemas["SiteDomain"];
export type SiteDoctorProfile = Schemas["SiteDoctorProfile"];
export type SiteServiceNote = Schemas["SiteServiceNote"];
export type SiteServices = Schemas["SiteServices"];
export type WebsiteContent = Schemas["WebsiteContent"];
export type WebsiteSettings = Schemas["WebsiteSettings"];
export type WebsiteChanges = Schemas["WebsiteChanges"];
export type PhotoChanges = Schemas["PhotoChanges"];

// Staff notifications and the bell ---------------------------------------------------------------
/** A notice as the caller sees it. The patient's name is never sent: look it up from the queue or the collect summary. */
export type Notification = Schemas["Notification"];
export type NotificationList = Schemas["NotificationList"];
export type UnreadCount = Schemas["UnreadCount"];
export type MarkedRead = Schemas["MarkedRead"];
export type InboxMessage = Schemas["InboxMessage"];
export type InboxList = Schemas["InboxList"];
export type Badges = Schemas["Badges"];

// Patient messages, campaigns and staff chat -------------------------------------------------------
export type SendMessages = Schemas["SendMessages"];
export type MessagesQueued = Schemas["MessagesQueued"];
export type MessageSummary = Schemas["MessageSummary"];
export type MessageList = Schemas["MessageList"];
export type MessageTemplate = Schemas["MessageTemplate"];
export type MessageTemplates = Schemas["MessageTemplates"];
export type AudienceFilter = Schemas["AudienceFilterBody"];
export type AudiencePreview = Schemas["AudiencePreview"];
export type NewAudience = Schemas["SaveAudience"];
export type Audience = Schemas["Audience"];
export type Campaign = Schemas["Campaign"];
export type Campaigns = Schemas["Campaigns"];
export type NewCampaign = Schemas["CreateCampaign"];
export type ScheduleCampaign = Schemas["ScheduleCampaign"];
export type ConversationItem = Schemas["ConversationItem"];
export type ConversationList = Schemas["ConversationList"];
export type NewConversation = Schemas["NewConversationBody"];
export type ConversationStarted = Schemas["ConversationStarted"];
export type EditConversation = Schemas["EditGroup"];
export type ChatMessage = Schemas["ChatMessage"];
export type ChatReplyPreview = Schemas["ChatReplyPreview"];
export type ChatAttachment = Schemas["ChatAttachment"];
export type EditChatMessage = Schemas["EditChatMessageBody"];
export type Conversation = Schemas["Conversation"];
export type MessageStats = Schemas["MessageStats"];
export type ChannelMessageStats = Schemas["ChannelMessageStats"];
export type PatientThread = Schemas["PatientThread"];
export type PatientThreadList = Schemas["PatientThreadList"];
export type PatientThreadMessage = Schemas["PatientThreadMessage"];
export type PatientThreadDetail = Schemas["PatientThreadDetail"];
export type LinkPatientThread = Schemas["LinkPatientThread"];
export type NewPatientThreadReply = Schemas["NewPatientThreadReply"];
export type ChatMessageList = Schemas["ChatMessageList"];
export type NewChatMessage = Schemas["NewChatMessageBody"];

// First-run setup ---------------------------------------------------------------------------------
export type Setup = Schemas["Setup"];
export type SetupStep = Schemas["SetupStep"];
export type SetupUpdate = Schemas["SetupUpdate"];

// Quality dashboard -----------------------------------------------------------------------------

/** `unit`, `db`, `web` or `e2e`. Kept open (not a literal union) since the recorder names its own
 * suites; the console shows whatever `kind` it recorded. */
export type SuiteKind = string;

export type QualityFailure = Schemas["QualityFailure"];
export type QualitySuite = Schemas["QualitySuite"];
export type QualityRun = Schemas["QualityRun"];
export type QualityTrendPoint = Schemas["QualityTrendPoint"];
export type QualityTrend = Schemas["QualityTrend"];
export type QualityFailingTest = Schemas["QualityFailingTest"];
export type QualityReport = Schemas["QualityReport"];
// Walk-in fast path.
export type WalkInRequest = Schemas["WalkInRequest"];
export type PatientAddress = Schemas["PatientAddress"];
export type SelfCheckInSettings = Schemas["SelfCheckInSettings"];
export type SelfCheckInSwitch = Schemas["SelfCheckInSwitch"];
export type CheckInChoice = Schemas["CheckInChoice"];
export type ArrivePage = Schemas["ArrivePage"];
export type NewArrivalBody = Schemas["NewArrivalBody"];
export type Received = Schemas["Received"];
export type Pincode = Schemas["Pincode"];
export type Arrival = Schemas["Arrival"];
export type ArrivalList = Schemas["ArrivalList"];
export type AcceptBody = Schemas["AcceptBody"];
export type PatientIntake = Schemas["PatientIntake"];
export type IntakeOptions = Schemas["IntakeOptions"];
export type WalkIn = Schemas["WalkIn"];
export type PhoneLookup = Schemas["PhoneLookup"];
export type PhoneMatch = Schemas["PhoneMatch"];
export type FamilyMember = Schemas["FamilyMember"];
export type FamilyLink = Schemas["FamilyLink"];
export type FamilyList = Schemas["FamilyList"];
export type PatientsSummary = Schemas["PatientsSummary"];
export type ConsentRequested = Schemas["ConsentRequested"];
export type ConsentLink = Schemas["ConsentLink"];
export type Signed = Schemas["Signed"];
export type PhoneMatches = Schemas["PhoneMatches"];
export type StartedVisit = Schemas["StartedVisit"];
export type QuickPicks = Schemas["QuickPicks"];
export type QuickPick = Schemas["QuickPick"];
export type QuickTextPick = Schemas["QuickTextPick"];
export type QuickMedicineSet = Schemas["QuickMedicineSet"];

// Staff tasks ---------------------------------------------------------------------------------

export type TaskOccurrence = Schemas["TaskOccurrence"];
export type ProofUploaded = Schemas["ProofUploaded"];
export type MyTasks = Schemas["MyTasks"];
export type Task = Schemas["Task"];
export type TaskList = Schemas["TaskList"];
export type TaskSchedule = Schemas["TaskSchedule"];
export type NewTask = Schemas["NewTaskBody"];
export type TaskChange = Schemas["TaskChangeBody"];
export type CompleteTask = Schemas["CompleteBody"];
export type TaskUsageLine = Schemas["UsageBody"];
export type TaskPreview = Schemas["TaskPreview"];
export type DueTime = Schemas["DueTime"];
export type TaskHistory = Schemas["TaskHistory"];
