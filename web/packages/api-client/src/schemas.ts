/**
 * Runtime decoders for every response, so data entering the apps is validated once at the
 * boundary and carries typed identifiers from then on.
 *
 * Each schema `satisfies` its contract type, which comes from the generated OpenAPI types:
 * when the spec changes, `pnpm --filter @aarogyam/api-client generate` and the type check list
 * every decoder that no longer agrees.
 */

import { z } from "zod";

import type * as C from "./contract.js";

// Identifiers and values ---------------------------------------------------------------------

export const userId = z.string().min(1).brand<"UserId">();
export type UserId = z.output<typeof userId>;

export const clinicId = z.string().min(1).brand<"ClinicId">();
export type ClinicId = z.output<typeof clinicId>;

export const membershipId = z.string().min(1).brand<"MembershipId">();
export type MembershipId = z.output<typeof membershipId>;

/** A patient's ID: what Patient 360 URLs carry. */
export const patientId = z.uuid().brand<"PatientId">();
export type PatientId = z.output<typeof patientId>;

/** The clinic's readable patient number, such as `SD-9`: said aloud by staff. */
export const patientNumber = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{0,7}-\d{1,9}$/)
  .brand<"PatientNumber">();
export type PatientNumber = z.output<typeof patientNumber>;

export const appointmentId = z.string().min(1).brand<"AppointmentId">();
export type AppointmentId = z.output<typeof appointmentId>;

export const practitionerId = z.string().min(1).brand<"PractitionerId">();
export type PractitionerId = z.output<typeof practitionerId>;

export const roomId = z.string().min(1).brand<"RoomId">();
export type RoomId = z.output<typeof roomId>;

export const leaveId = z.string().min(1).brand<"LeaveId">();
export type LeaveId = z.output<typeof leaveId>;

export const timeOffId = z.string().min(1).brand<"TimeOffId">();
export type TimeOffId = z.output<typeof timeOffId>;

export const queueTokenId = z.string().min(1).brand<"QueueTokenId">();
export type QueueTokenId = z.output<typeof queueTokenId>;

export const visitId = z.string().min(1).brand<"VisitId">();
export type VisitId = z.output<typeof visitId>;

export const noteId = z.string().min(1).brand<"NoteId">();
export type NoteId = z.output<typeof noteId>;

export const observationId = z.string().min(1).brand<"ObservationId">();
export type ObservationId = z.output<typeof observationId>;

export const procedureId = z.string().min(1).brand<"ProcedureId">();
export type ProcedureId = z.output<typeof procedureId>;

export const planId = z.string().min(1).brand<"PlanId">();
export type PlanId = z.output<typeof planId>;

export const chartEntryId = z.string().min(1).brand<"ChartEntryId">();
export type ChartEntryId = z.output<typeof chartEntryId>;

export const attachmentId = z.string().min(1).brand<"AttachmentId">();
export type AttachmentId = z.output<typeof attachmentId>;

export const allergyId = z.string().min(1).brand<"AllergyId">();
export type AllergyId = z.output<typeof allergyId>;

export const conditionId = z.string().min(1).brand<"ConditionId">();
export type ConditionId = z.output<typeof conditionId>;

export const qualityRunId = z.string().min(1).brand<"QualityRunId">();
export type QualityRunId = z.output<typeof qualityRunId>;

export const invitationId = z.string().min(1).brand<"InvitationId">();
export type InvitationId = z.output<typeof invitationId>;

export const sessionId = z.string().min(1).brand<"SessionId">();
export type SessionId = z.output<typeof sessionId>;

/** An amount of money in paise (1 rupee = 100 paise). */
export const paise = z.number().int().brand<"Paise">();
export type Paise = z.output<typeof paise>;

/** A server request ID from the `x-request-id` header. */
export const requestId = z.string().min(1).brand<"RequestId">();
export type RequestId = z.output<typeof requestId>;

const timestamp = z.iso.datetime({ offset: true });
const date = z.iso.date();
const optionalText = z.string().nullable().exactOptional();
const optionalTimestamp = timestamp.nullable().exactOptional();
const count = z.number().int().nonnegative();
const ratio = z.number().min(0).max(1);
const millis = z.number().nonnegative();

export const sex = z.enum(["female", "male", "other", "unknown"]) satisfies z.ZodType<C.Sex>;
export type Sex = z.output<typeof sex>;

/** A `204 No Content` response, such as revoking a session. */
export const voidResponse = z.undefined();

export const themeMode = z.enum(["light", "dark"]);
export type ThemeMode = z.output<typeof themeMode>;

/** What the clinic stores: a fixed mode, or `auto` to follow the device. */
export const themeModePreference = z.enum(["light", "dark", "auto"]);
export type ThemeModePreference = z.output<typeof themeModePreference>;

// Errors -------------------------------------------------------------------------------------

export const errorBody = z.object({
  error: z.object({ code: z.string().min(1), message: z.string(), field: optionalText }),
}) satisfies z.ZodType<C.ErrorBody>;

// Neutral host -------------------------------------------------------------------------------

const myClinic = z.object({
  org_id: clinicId,
  slug: z.string().min(1),
  name: z.string(),
  role_key: z.string(),
  role_name: z.string(),
  host: optionalText,
}) satisfies z.ZodType<C.MyClinic>;
export type ClinicAccess = z.output<typeof myClinic>;

/** `console_access`: active Sakalya staff, whom central sign-in sends to the console (first, beside any clinics). */
export const meResponse = z.object({
  clinics: z.array(myClinic),
  console_access: z.boolean(),
  staff_mfa_required: z.boolean(),
  display_name: z.string().nullable().exactOptional(),
  phone: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.Me>;
export type Me = z.output<typeof meResponse>;

// Clinic host --------------------------------------------------------------------------------

const brandingFields = z.object({
  brand: z.string().optional().catch(undefined),
  mode: themeMode.optional().catch(undefined),
});

/** The parts of a clinic's free-form `branding` the portal understands; anything else is ignored. */
export function readBranding(value: Record<string, unknown>): { brand?: string | undefined; mode?: ThemeMode | undefined } {
  const parsed = brandingFields.safeParse(value);
  return parsed.success ? parsed.data : {};
}

/** A member's avatar: a preset the apps draw, or a signed path to a photo. */
export const avatar = z.object({
  preset: optionalText,
  photo_url: optionalText,
  photo_expires_at: optionalText,
}) satisfies z.ZodType<C.Avatar>;
export type Avatar = z.output<typeof avatar>;

export const sessionResponse = z.object({
  clinic: z.object({ id: clinicId, slug: z.string().min(1), name: z.string(), timezone: z.string().min(1), branding: z.record(z.string(), z.unknown()) }),
  membership: z.object({ id: membershipId, role_key: z.string(), permissions: z.array(z.string()) }),
  user: z.object({ id: userId, display_name: z.string(), avatar: avatar.nullable().exactOptional() }),
  /** Whether another non-clinical member (assistant, front desk) collects; only sent to callers who collect, absent from older servers. */
  others_collect: z.boolean().exactOptional(),
}) satisfies z.ZodType<C.Session>;
export type Session = z.output<typeof sessionResponse>;

export const patient = z.object({
  /** Bumped on every edit; sent back in `If-Match`. */
  row_version: z.number().int(),
  id: patientId,
  number: patientNumber,
  full_name: z.string(),
  sex,
  date_of_birth: date.nullable().exactOptional(),
  birth_date_estimated: z.boolean(),
  age_years: count.nullable().exactOptional(),
  /** Masked by the API unless the member has `patients.contact`. */
  phone: optionalText,
  email: optionalText,
  preferred_language: z.string(),
  /** Postal address; absent when none was given. */
  address: z.lazy(() => patientAddress).nullable().exactOptional(),
  /** On legal hold since; `reason` only with `settings.manage`. Null when not held. */
  legal_hold: z.object({ since: timestamp, reason: z.string().exactOptional() }).nullable().exactOptional(),
  /** Lowercase tags (patient data), on the record; absent elsewhere. */
  tags: z.array(z.string()).exactOptional(),
  status: z.enum(["active", "inactive", "deceased", "merged"]),
  created_at: timestamp,
  last_visit_at: optionalTimestamp,
  /** The next booked or confirmed appointment; absent on a freshly registered patient. */
  next_appointment: z.object({ starts_at: timestamp, practitioner: z.string() }).nullable().exactOptional(),
  /** Owed on issued bills; absent without `billing.read`. */
  balance_paise: paise.nullable(),
  /** Received in total; absent without `billing.read`. */
  lifetime_paid_paise: paise.nullable(),
  recall_due: z.boolean(),
  /** A recorded allergy or a flagged condition. */
  allergy_alert: z.boolean(),
  /** A consent request was sent and not yet signed. */
  consent_pending: z.boolean(),
  /** The patient has a photo (`getPatientPhoto`). */
  has_photo: z.boolean(),
}) satisfies z.ZodType<C.Patient>;
export type Patient = z.output<typeof patient>;

export const patientList = z.object({ items: z.array(patient), total: z.number().nullable().exactOptional(), has_more: z.boolean().nullable().exactOptional() }) satisfies z.ZodType<C.PatientList>;
export type PatientPage = z.output<typeof patientList>;

// Staff ----------------------------------------------------------------------------------------

const memberStatus = z.enum(["invited", "active", "suspended", "left"]);
export type MemberStatus = z.output<typeof memberStatus>;

const memberBranch = z.object({ id: z.string().min(1), name: z.string() }) satisfies z.ZodType<C.MemberBranch>;

export const member = z.object({
  id: membershipId,
  user_id: userId,
  display_name: z.string(),
  role_key: z.string(),
  role_name: z.string(),
  status: memberStatus,
  branches: z.array(memberBranch),
  joined_at: optionalTimestamp,
}) satisfies z.ZodType<C.Member>;
export type Member = z.output<typeof member>;

export const pendingInvitation = z.object({
  id: invitationId,
  email: optionalText,
  display_name: optionalText,
  role_key: z.string(),
  created_at: timestamp,
  expires_at: timestamp,
}) satisfies z.ZodType<C.PendingInvitation>;
export type PendingInvitation = z.output<typeof pendingInvitation>;

export const staffResponse = z.object({
  members: z.array(member),
  invitations: z.array(pendingInvitation),
}) satisfies z.ZodType<C.Staff>;
export type Staff = z.output<typeof staffResponse>;

/** What `POST /api/v1/staff/invitations` returns; `invite_token` is shown once. */
export const createdInvitation = z.object({
  id: invitationId,
  email: z.string(),
  role_key: z.string(),
  expires_at: timestamp,
  invite_token: z.string().min(1),
}) satisfies z.ZodType<C.CreatedInvitation>;
export type CreatedInvitation = z.output<typeof createdInvitation>;

const rolePermission = z.object({ key: z.string(), scope: z.enum(["all", "own", "assigned"]) }) satisfies z.ZodType<C.RolePermission>;
export type RolePermission = z.output<typeof rolePermission>;

export const role = z.object({
  id: z.string().min(1),
  key: z.string(),
  name: z.string(),
  description: optionalText,
  is_template: z.boolean(),
  permissions: z.array(rolePermission),
  member_count: z.number().int(),
}) satisfies z.ZodType<C.Role>;
export type Role = z.output<typeof role>;

export const rolesResponse = z.object({ items: z.array(role) }) satisfies z.ZodType<C.Roles>;
export type Roles = z.output<typeof rolesResponse>;

const scope = z.enum(["all", "own", "assigned"]);
export type PermissionScope = z.output<typeof scope>;

export const accessCatalogue = z.object({
  permissions: z.array(z.object({ key: z.string(), module: z.string(), description: z.string(), scopes: z.array(scope) })),
  templates: z.array(z.object({ key: z.string(), name: z.string(), description: z.string(), permissions: z.array(rolePermission) })),
}) satisfies z.ZodType<C.AccessCatalogue>;
export type AccessCatalogue = z.output<typeof accessCatalogue>;
export type CataloguePermission = AccessCatalogue["permissions"][number];
export type RoleTemplate = AccessCatalogue["templates"][number];

const roleChange = z.object({
  id: z.string().min(1),
  action: z.enum(["created", "permissions_changed", "deleted"]),
  at: timestamp,
  changed_by: z.string().min(1),
  changed_by_name: optionalText,
  before: z.array(rolePermission),
  after: z.array(rolePermission),
}) satisfies z.ZodType<C.RoleChange>;
export type RoleChange = z.output<typeof roleChange>;

export const roleDetail = z.object({
  id: z.string().min(1),
  key: z.string(),
  name: z.string(),
  description: optionalText,
  is_template: z.boolean(),
  template_key: optionalText,
  editable: z.boolean(),
  permissions: z.array(rolePermission),
  default_permissions: z.array(rolePermission),
  member_count: z.number().int(),
  history: z.array(roleChange),
}) satisfies z.ZodType<C.RoleDetail>;
export type RoleDetail = z.output<typeof roleDetail>;

export const savedRole = z.object({
  id: z.string().min(1),
  key: z.string(),
  name: z.string(),
  description: optionalText,
  is_template: z.boolean(),
  permissions: z.array(rolePermission),
  changed: z.boolean(),
}) satisfies z.ZodType<C.SavedRole>;
export type SavedRole = z.output<typeof savedRole>;

/** Body of `PUT /api/v1/roles/{key}/permissions`: the complete new list. */
export type RolePermissionsUpdate = C.RolePermissionsUpdate;
/** Body of `POST /api/v1/roles`. */
export type NewRole = C.NewRole;

/** Body of `POST /api/v1/staff/invitations`. */
export type NewInvitation = C.NewInvitation;
/** Body of `PATCH /api/v1/staff/{membership_id}`. Fields left out stay as they are. */
export type MemberChanges = C.MemberChanges;

// Settings ---------------------------------------------------------------------------------------

export const address = z.object({
  line1: optionalText,
  line2: optionalText,
  city: optionalText,
  state: optionalText,
  pincode: optionalText,
}) satisfies z.ZodType<C.Address>;
export type Address = z.output<typeof address>;

const clinicBranding = z.object({
  brand: optionalText,
  mode: themeModePreference.nullable().exactOptional(),
}) satisfies z.ZodType<C.Branding>;

export const onlineBooking = z.object({
  enabled: z.boolean(),
  slot_minutes: z.number().int(),
  buffer_minutes: z.number().int(),
  auto_confirm: z.boolean(),
  horizon_days: z.number().int(),
  min_notice_minutes: z.number().int(),
  reminder_minutes: z.number().int(),
  default_visit_minutes: z.number().int(),
  no_show_auto: z.boolean(),
  no_show_grace_minutes: z.number().int(),
  conflict_policy: z.string(),
}) satisfies z.ZodType<C.OnlineBooking>;
export type OnlineBooking = z.output<typeof onlineBooking>;

export const letterheadTemplate = z.enum(["logo_left", "classic", "modern_band", "minimal_line", "two_doctor", "bilingual", "heritage_serif", "modern_split", "monogram", "clinical_clean", "bilingual_elegant", "signature"]);
export type LetterheadTemplate = z.output<typeof letterheadTemplate>;

export const letterheadShown = z.object({
  logo: z.boolean(),
  doctors: z.boolean(),
  registration: z.boolean(),
  address: z.boolean(),
  phone: z.boolean(),
  email: z.boolean(),
  timings: z.boolean(),
  gstin: z.boolean(),
}) satisfies z.ZodType<C.LetterheadShown>;
export type LetterheadShown = z.output<typeof letterheadShown>;

export const letterhead = z.object({
  mode: z.enum(["upload", "template"]),
  template: letterheadTemplate,
  accent: optionalText,
  show: letterheadShown,
  local_name: optionalText,
  footer: optionalText,
  email: optionalText,
  timings: optionalText,
  doctor_ids: z.array(practitionerId),
  has_image: z.boolean(),
  has_logo: z.boolean(),
}) satisfies z.ZodType<C.Letterhead>;
export type Letterhead = z.output<typeof letterhead>;

/** Body's `letterhead` part of `PATCH /api/v1/settings/clinic`. */
export type LetterheadChanges = C.LetterheadChanges;

/** Which picture of the letterhead: the full header image, or the logo a design uses. */
export type LetterheadSlot = "letterhead" | "logo";

export const letterheadDocument = z.object({
  clinic: z.object({ name: z.string(), legal_name: optionalText, gstin: optionalText, address, phone: optionalText }),
  brand: optionalText,
  letterhead,
  doctors: z.array(z.object({ name: z.string(), qualifications: optionalText, registration_number: optionalText, specialty: optionalText })),
  image_url: optionalText,
  logo_url: optionalText,
  expires_at: timestamp,
}) satisfies z.ZodType<C.LetterheadDocument>;
export type LetterheadDocument = z.output<typeof letterheadDocument>;

export const clinicSettings = z.object({
  name: z.string(),
  specialty: z.string(),
  legal_name: optionalText,
  gstin: optionalText,
  timezone: z.string(),
  phone: optionalText,
  upi_id: optionalText,
  prescription_footer: optionalText,
  address,
  branding: clinicBranding,
  online_booking: onlineBooking,
  letterhead,
  month_revenue_target_paise: paise.nullable().exactOptional(),
}) satisfies z.ZodType<C.ClinicSettings>;
export type ClinicSettings = z.output<typeof clinicSettings>;

export const quietHours = z.object({ enabled: z.boolean(), start: z.string(), end: z.string() }) satisfies z.ZodType<C.QuietHoursView>;
export type QuietHours = z.output<typeof quietHours>;

export const clinicHours = z.object({
  shifts: z.array(z.object({ branch_id: z.string(), weekday: z.number().int().min(1).max(7), starts: z.string(), ends: z.string() })),
}) satisfies z.ZodType<C.ClinicHours>;
export type ClinicHours = z.output<typeof clinicHours>;
export type ClinicHoursChange = C.ClinicHoursChange;
export type PublishNotice = C.PublishNotice;

export const consentNotice = z.object({
  id: z.string(),
  version: z.number().int(),
  label: z.string(),
  body: z.string(),
  published_at: timestamp,
  published_by: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.ConsentNotice>;
export type ConsentNotice = z.output<typeof consentNotice>;
export const consentNoticeList = z.object({ items: z.array(consentNotice) }) satisfies z.ZodType<C.ConsentNoticeList>;
export type ConsentNoticeList = z.output<typeof consentNoticeList>;

export const notificationSettings = z.object({
  reminder_24h: z.boolean(),
  reminder_2h: z.boolean(),
  receipts: z.boolean(),
  recall: z.boolean(),
  low_stock: z.boolean(),
  lab_due: z.boolean(),
  welcome: z.boolean(),
  visit_summary: z.boolean(),
  follow_up_booking: z.boolean(),
  thanks: z.boolean(),
  // Older servers leave it out: off.
  lab_updates: z.boolean().default(false),
  quiet_hours: quietHours,
  // Older servers leave the offer caps out: the defaults.
  promo_per_patient_per_week: z.number().int().default(2),
  promo_daily_cap: z.number().int().default(200),
}) satisfies z.ZodType<C.NotificationSettings>;
export type NotificationSettings = z.output<typeof notificationSettings>;

/** Body of `PATCH /api/v1/settings/notifications`. Switches left out stay as they are. */
export type NotificationSettingsChanges = C.NotificationSettingsChanges;

/** The `online_booking` part of `PATCH /api/v1/settings/clinic`. */
export type OnlineBookingChanges = C.OnlineBookingChanges;

/** Body of `PATCH /api/v1/settings/clinic`. Settings left out stay as they are. */
export type ClinicSettingsChanges = C.ClinicSettingsChanges;

// Dashboard layout ---------------------------------------------------------------------------

const dashboardLayoutItem = z.object({
  key: z.string(),
  zone: z.string(),
  size: z.string(),
  opts: z.record(z.string(), z.unknown()).exactOptional(),
}) satisfies z.ZodType<C.DashboardLayoutItem>;

export const dashboardLayout = z.object({
  v: z.number().exactOptional(),
  tpl: z.string(),
  density: z.string(),
  card: z.string(),
  rail: z.object({ side: z.string(), width: z.string() }),
  items: z.array(dashboardLayoutItem),
}) satisfies z.ZodType<C.DashboardLayout>;
export type DashboardLayout = z.output<typeof dashboardLayout>;

const dashboardWidgetOption = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.string(),
  default: z.unknown(),
  choices: z.array(z.unknown()).nullable().exactOptional(),
  min: z.number().nullable().exactOptional(),
  max: z.number().nullable().exactOptional(),
}) satisfies z.ZodType<C.DashboardWidgetOption>;

export const dashboardCatalogue = z.object({
  version: z.number(),
  templates: z.array(z.object({ key: z.string(), label: z.string(), description: z.string(), layout: dashboardLayout })),
  widgets: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      description: z.string(),
      zones: z.array(z.string()),
      sizes: z.array(z.string()),
      default_zone: z.string(),
      default_size: z.string(),
      requires: optionalText,
      options: z.array(dashboardWidgetOption),
    }),
  ),
  metrics: z.array(z.object({ key: z.string(), label: z.string(), requires: optionalText })),
  densities: z.array(z.string()),
  cards: z.array(z.string()),
  rail_sides: z.array(z.string()),
  rail_widths: z.array(z.string()),
  zones: z.array(z.string()),
  sizes: z.array(z.string()),
}) satisfies z.ZodType<C.DashboardCatalogue>;
export type DashboardCatalogue = z.output<typeof dashboardCatalogue>;

/** A layout, where it came from (`member`, `clinic` or `template`) and the catalogue to render and edit it. */
export const dashboardLayoutView = z.object({
  layout: dashboardLayout,
  source: z.string(),
  catalogue: dashboardCatalogue,
}) satisfies z.ZodType<C.DashboardLayoutView>;
export type DashboardLayoutView = z.output<typeof dashboardLayoutView>;

// Sessions -----------------------------------------------------------------------------------

export const mySession = z.object({
  id: sessionId,
  audience: z.enum(["clinic", "patient", "platform"]),
  created_at: timestamp,
  last_active_at: timestamp,
  expires_at: timestamp,
  current: z.boolean(),
}) satisfies z.ZodType<C.MySession>;
export type MySession = z.output<typeof mySession>;

export const mySessionsResponse = z.object({ items: z.array(mySession) }) satisfies z.ZodType<C.MySessions>;
export type MySessions = z.output<typeof mySessionsResponse>;

export const profile = z.object({ display_name: z.string(), phone: optionalText }) satisfies z.ZodType<C.Profile>;
export type Profile = z.output<typeof profile>;

/** Body of `PATCH /api/v1/me`: the person's own name and phone. An empty `phone` clears it. */
export type ProfileUpdate = C.ProfileUpdate;

export const revokedSessions = z.object({ revoked: z.number().int() }) satisfies z.ZodType<C.RevokedSessions>;
export type RevokedSessions = z.output<typeof revokedSessions>;

export const ownedClinic = z.object({ id: z.string(), name: z.string() }) satisfies z.ZodType<C.OwnedClinic>;
export type OwnedClinic = z.output<typeof ownedClinic>;

/** The `409 last_owner` answer to deleting an account: the usual error and the clinics to hand over first. */
export const lastOwnerRefused = z.object({
  error: z.object({ code: z.literal("last_owner"), message: z.string() }),
  clinics: z.array(ownedClinic),
});

/** Body of `PATCH /api/v1/patients/{id}`. Fields left out stay as they are. */
export type PatientChanges = C.PatientChanges;

export const appointmentStatus = z.enum([
  "requested",
  "booked",
  "confirmed",
  "arrived",
  "in_chair",
  "completed",
  "cancelled",
  "no_show",
]) satisfies z.ZodType<C.AppointmentStatus>;
export type AppointmentStatus = z.output<typeof appointmentStatus>;

export const appointmentKind = z.enum(["new", "follow_up", "procedure", "emergency", "admin"]) satisfies z.ZodType<C.AppointmentKind>;
export type AppointmentKind = z.output<typeof appointmentKind>;

export const appointmentSource = z.enum(["front_desk", "phone", "website", "app", "whatsapp"]) satisfies z.ZodType<C.AppointmentSource>;
export type AppointmentSource = z.output<typeof appointmentSource>;

export const bookingWarningCode = z.enum([
  "practitioner_busy",
  "practitioner_on_leave",
  "outside_working_hours",
]) satisfies z.ZodType<C.BookingWarningCode>;
export type BookingWarningCode = z.output<typeof bookingWarningCode>;

export const patientBrief = z.object({
  id: patientId,
  number: patientNumber,
  full_name: z.string(),
  sex,
  age_years: count.nullable().exactOptional(),
  registration_incomplete: z.boolean().default(false),
}) satisfies z.ZodType<C.PatientBrief>;
export type PatientBrief = z.output<typeof patientBrief>;

export const practitionerBrief = z.object({
  id: practitionerId,
  display_name: z.string(),
  calendar_color: optionalText,
}) satisfies z.ZodType<C.PractitionerBrief>;
export type PractitionerBrief = z.output<typeof practitionerBrief>;

export const appointment = z.object({
  /** Bumped on every edit; sent back in `If-Match`. */
  row_version: z.number().int(),
  id: appointmentId,
  branch_id: z.string().min(1),
  starts_at: timestamp,
  ends_at: timestamp,
  status: appointmentStatus,
  kind: appointmentKind,
  source: appointmentSource,
  reason: optionalText,
  notes: optionalText,
  has_notes: z.boolean(),
  room: optionalText,
  room_id: roomId.nullable().exactOptional(),
  patient: patientBrief,
  practitioner: practitionerBrief,
  arrived_at: optionalTimestamp,
  seated_at: optionalTimestamp,
  completed_at: optionalTimestamp,
  cancel_reason: optionalText,
  token_number: count.nullable().exactOptional(),
  /** `new` without an earlier completed visit or appointment at this clinic, else `follow_up`. */
  patient_type: z.enum(["new", "follow_up"]).default("new"),
}) satisfies z.ZodType<C.Appointment>;
export type Appointment = z.output<typeof appointment>;

export const appointmentList = z.object({ items: z.array(appointment) }) satisfies z.ZodType<C.AppointmentList>;
export type AppointmentPage = z.output<typeof appointmentList>;

/** A visit with no appointment, as the calendar draws it. */
export const calendarWalkIn = z.object({
  visit_id: visitId,
  patient: patientBrief,
  practitioner: practitionerBrief.nullable().exactOptional(),
  room: optionalText,
  room_id: roomId.nullable().exactOptional(),
  token_number: count.nullable().exactOptional(),
  starts_at: timestamp,
  ends_at: optionalTimestamp,
  /** `open` or `closed`; an open string, so anything else reads as `open`. */
  status: z.string(),
}) satisfies z.ZodType<C.CalendarWalkIn>;
export type CalendarWalkIn = z.output<typeof calendarWalkIn>;

export const calendarWalkInList = z.object({ items: z.array(calendarWalkIn) }) satisfies z.ZodType<C.CalendarWalkInList>;
export type CalendarWalkInPage = z.output<typeof calendarWalkInList>;

/** Body of `POST /api/v1/appointments`. */
export type NewAppointmentBody = C.NewAppointmentBody;
/** Body of `PATCH /api/v1/appointments/{id}`. Fields left out stay as they are. */
export type AppointmentChanges = C.AppointmentChanges;
/** Body of `POST /api/v1/appointments/{id}/status` and `POST /api/v1/queue/{id}/status`. */
export type StatusChange = C.StatusChange;
export type TokenStatusChange = C.TokenStatusChange;

/** Body of `POST /api/v1/appointments/{id}/check-in`. Every field is optional. */
export type CheckInRequest = C.CheckInRequest;

/** A code this build doesn't know (a newer server) still parses: the booking was saved, so the answer must not be refused. */
export const bookingWarning = z.object({ code: z.union([bookingWarningCode, z.string()]), message: z.string() }) satisfies z.ZodType<C.BookingWarning>;
export type BookingWarning = z.output<typeof bookingWarning>;

/** The patient's other active appointment overlapping a booked or moved time, with any doctor or chair. */
export const patientOverlap = z.object({
  appointment_id: appointmentId,
  starts_at: timestamp,
  ends_at: timestamp,
  practitioner_name: z.string(),
  room_name: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.PatientOverlap>;
export type PatientOverlap = z.output<typeof patientOverlap>;

export const savedAppointment = z.object({
  appointment,
  warnings: z.array(bookingWarning),
  patient_overlaps: z.array(patientOverlap).exactOptional(),
}) satisfies z.ZodType<C.SavedAppointment>;
export type SavedAppointment = z.output<typeof savedAppointment>;

export const statusChanged = z.object({
  appointment,
  queue_token_id: queueTokenId.nullable().exactOptional(),
  patient_overlaps: z.array(patientOverlap).exactOptional(),
}) satisfies z.ZodType<C.StatusChanged>;
export type StatusChanged = z.output<typeof statusChanged>;

/** Body of `POST /api/v1/appointments/{id}/move`: a new time (and maybe doctor); the appointment is confirmed there. */
export type MoveAppointment = C.MoveRequest;

/** A doctor's own answer to a taken time: `policy` is theirs (`null` follows the clinic), `effective` what applies. */
export const conflictPolicyValue = z.enum(["request", "strict"]);
export type ConflictPolicyValue = z.output<typeof conflictPolicyValue>;
export const conflictPolicy = z.object({
  effective: conflictPolicyValue,
  policy: conflictPolicyValue.nullable(),
}) satisfies z.ZodType<C.ConflictPolicy>;
export type ConflictPolicy = z.output<typeof conflictPolicy>;
/** Body of `PUT /api/v1/practitioners/{id}/conflict-policy`. */
export type ConflictPolicyChange = C.ConflictPolicyChange;

// Rooms, practitioners, hours and leave (M3) -----------------------------------------------------

export const roomKind = z.enum(["chair", "room", "lab"]) satisfies z.ZodType<C.RoomKind>;
export type RoomKind = z.output<typeof roomKind>;

export const room = z.object({
  id: roomId,
  branch_id: z.string().min(1),
  name: z.string(),
  kind: roomKind,
  active: z.boolean(),
  sort_order: count,
}) satisfies z.ZodType<C.Room>;
export type Room = z.output<typeof room>;

export const roomList = z.object({ items: z.array(room) }) satisfies z.ZodType<C.RoomList>;
export type RoomPage = z.output<typeof roomList>;

/** Body of `POST /api/v1/rooms` and `PATCH /api/v1/rooms/{id}`. */
export type RoomFields = C.RoomFields;

export const practitioner = z.object({
  id: practitionerId,
  display_name: z.string(),
  calendar_color: z.string(),
  active: z.boolean(),
  membership_id: membershipId.nullable().exactOptional(),
  registration_number: optionalText,
  qualifications: optionalText,
  specialty: optionalText,
}) satisfies z.ZodType<C.Practitioner>;
export type Practitioner = z.output<typeof practitioner>;

export const practitionerList = z.object({ items: z.array(practitioner) }) satisfies z.ZodType<C.PractitionerList>;
export type PractitionerPage = z.output<typeof practitionerList>;

/** Body of `POST /api/v1/practitioners` and `PATCH /api/v1/practitioners/{id}`. */
export type PractitionerFields = C.PractitionerFields;

const workingShift = z.object({
  weekday: z.number().int().min(1).max(7),
  starts: z.string(),
  ends: z.string(),
  branch_id: z.string().min(1).nullable().exactOptional(),
}) satisfies z.ZodType<C.WorkingShift>;
export type WorkingShift = z.output<typeof workingShift>;

export const workingHours = z.object({ shifts: z.array(workingShift) }) satisfies z.ZodType<C.WorkingHours>;
export type WorkingHours = z.output<typeof workingHours>;

export const leave = z.object({
  id: leaveId,
  practitioner_id: practitionerId,
  starts_at: timestamp,
  ends_at: timestamp,
  reason: optionalText,
}) satisfies z.ZodType<C.Leave>;
export type Leave = z.output<typeof leave>;

export const leaveList = z.object({ items: z.array(leave) }) satisfies z.ZodType<C.LeaveList>;
export type LeavePage = z.output<typeof leaveList>;

/** Body of `POST /api/v1/leave-blocks`. */
export type NewLeave = C.NewLeave;

// Time off and the staff-operations settings ---------------------------------------------------------

export const timeOffKind = z.enum(["vacation", "sick", "personal", "other"]) satisfies z.ZodType<C.TimeOffKind>;
export type TimeOffKind = z.output<typeof timeOffKind>;

export const timeOffStatus = z.enum(["pending", "approved", "declined", "cancelled"]) satisfies z.ZodType<C.TimeOffStatus>;
export type TimeOffStatus = z.output<typeof timeOffStatus>;

/**
 * A period of time off. Staff other than the person away (and `time_off.manage`) get approved time off
 * only, and never the kind, reason or decision.
 */
export const timeOff = z.object({
  id: timeOffId,
  membership_id: membershipId,
  member_name: optionalText,
  starts_at: timestamp,
  ends_at: timestamp,
  all_day: z.boolean(),
  status: timeOffStatus,
  kind: timeOffKind.nullable().exactOptional(),
  reason: optionalText,
  decided_by: membershipId.nullable().exactOptional(),
  decided_at: timestamp.nullable().exactOptional(),
  decision_note: optionalText,
}) satisfies z.ZodType<C.TimeOff>;
export type TimeOff = z.output<typeof timeOff>;

export const timeOffList = z.object({ items: z.array(timeOff) }) satisfies z.ZodType<C.TimeOffList>;
export type TimeOffPage = z.output<typeof timeOffList>;

/** Body of `POST /api/v1/time-off`: `starts_at` and `ends_at`, or `first_day` and `last_day`. */
export type NewTimeOff = C.NewTimeOff;

/** Body of `POST /api/v1/time-off/{id}/approve` and `/decline`. */
export type TimeOffDecision = C.TimeOffDecision;

const freeDoctorSuggestion = z.object({
  practitioner_id: practitionerId,
  display_name: z.string(),
  calendar_color: z.string(),
  in_hours: z.boolean(),
}) satisfies z.ZodType<C.FreeDoctorSuggestion>;
export type FreeDoctorSuggestion = z.output<typeof freeDoctorSuggestion>;

export const affectedAppointment = z.object({
  id: appointmentId,
  practitioner_id: practitionerId,
  starts_at: timestamp,
  ends_at: timestamp,
  status: appointmentStatus,
  patient_name: z.string(),
  row_version: z.number().int(),
  suggestions: z.array(freeDoctorSuggestion),
}) satisfies z.ZodType<C.AffectedAppointment>;
export type AffectedAppointment = z.output<typeof affectedAppointment>;

export const affectedAppointmentList = z.object({ items: z.array(affectedAppointment) }) satisfies z.ZodType<C.AffectedAppointments>;
export type AffectedAppointmentPage = z.output<typeof affectedAppointmentList>;

export const staffOpsSettings = z.object({
  time_off: z.object({ requires_approval: z.boolean() }),
  tasks: z.object({ remind_every_minutes: z.number().int() }),
}) satisfies z.ZodType<C.StaffOpsSettingsBody>;
export type StaffOpsSettings = z.output<typeof staffOpsSettings>;

/** Body of `PATCH /api/v1/settings/staff-ops`; what is left out stays. */
export type StaffOpsSettingsChanges = C.StaffOpsSettingsChanges;

// Queue (M3) --------------------------------------------------------------------------------------

export const queueTokenStatus = z.enum(["waiting", "called", "in_chair", "ready_to_bill", "done", "left"]) satisfies z.ZodType<C.QueueTokenStatus>;
export type QueueTokenStatus = z.output<typeof queueTokenStatus>;

/** What became of an automatic message to the patient, as the queue shows it. */
const autoMessageStatus = z.enum(["queued", "sent", "failed", "skipped"]);

export const queueToken = z.object({
  id: queueTokenId,
  branch_id: z.string().min(1),
  day: date,
  token_number: count,
  patient: patientBrief,
  practitioner: practitionerBrief.nullable().exactOptional(),
  appointment_id: appointmentId.nullable().exactOptional(),
  status: queueTokenStatus,
  issued_at: timestamp,
  called_at: optionalTimestamp,
  done_at: optionalTimestamp,
  room_id: roomId.nullable().exactOptional(),
  reason: optionalText,
  welcome_status: autoMessageStatus.nullable().exactOptional(),
  welcome_skip_reason: optionalText,
  thanks_status: autoMessageStatus.nullable().exactOptional(),
  thanks_skip_reason: optionalText,
  /** The visit started from this token; null until the doctor starts one. */
  visit_id: visitId.nullable().exactOptional(),
  wait_minutes: z.number().int().nonnegative(),
}) satisfies z.ZodType<C.QueueToken>;
export type QueueToken = z.output<typeof queueToken>;

export const queueDay = z.object({ date, items: z.array(queueToken) }) satisfies z.ZodType<C.QueueDay>;
export type QueueDayPage = z.output<typeof queueDay>;

export const missedAppointment = z.object({
  appointment_id: appointmentId,
  patient_id: patientId,
  patient_number: z.string(),
  practitioner_id: practitionerId,
  starts_at: timestamp,
  recall_id: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.MissedAppointment>;
export const missedList = z.object({ date, items: z.array(missedAppointment) }) satisfies z.ZodType<C.MissedList>;
export type MissedListPage = z.output<typeof missedList>;

export const toCollectItem = z.object({
  token_id: queueTokenId,
  day: date,
  token_number: z.number().int(),
  patient_id: patientId,
  patient_number: z.string(),
  invoice_id: z.string().min(1),
  balance_paise: z.number().int(),
}) satisfies z.ZodType<C.ToCollectItem>;
export const toCollectList = z.object({ items: z.array(toCollectItem) }) satisfies z.ZodType<C.ToCollectList>;
export type ToCollectPage = z.output<typeof toCollectList>;

/** Body of `POST /api/v1/queue`. */
export type WalkInBody = C.WalkInBody;

// Today (M3) --------------------------------------------------------------------------------------

export const attentionKind = z.enum(["late_arrival", "long_wait"]) satisfies z.ZodType<C.AttentionKind>;
export type AttentionKind = z.output<typeof attentionKind>;

const attentionPatient = z.object({ id: patientId, number: patientNumber, full_name: z.string() }) satisfies z.ZodType<C.AttentionPatient>;

export const attentionItem = z.object({
  kind: attentionKind,
  message: z.string(),
  minutes: z.number().int().nonnegative(),
  patient: attentionPatient,
  appointment_id: appointmentId.nullable().exactOptional(),
  queue_token_id: queueTokenId.nullable().exactOptional(),
}) satisfies z.ZodType<C.AttentionItem>;
export type AttentionItem = z.output<typeof attentionItem>;

const chairAppointment = z.object({
  appointment_id: appointmentId,
  starts_at: timestamp,
  ends_at: timestamp,
  status: appointmentStatus,
  patient: patientBrief,
  practitioner: practitionerBrief,
}) satisfies z.ZodType<C.ChairAppointment>;

export const chairOccupancy = z.enum(["in_use", "free"]) satisfies z.ZodType<C.ChairOccupancy>;
export type ChairOccupancy = z.output<typeof chairOccupancy>;

export const chairStatus = z.object({
  room_id: roomId,
  name: z.string(),
  kind: roomKind,
  status: chairOccupancy,
  current: chairAppointment.nullable().exactOptional(),
  next: chairAppointment.nullable().exactOptional(),
}) satisfies z.ZodType<C.ChairStatus>;
export type ChairStatus = z.output<typeof chairStatus>;

const hourBar = z.object({ hour: z.number().int().min(0).max(23), booked: count, completed: count }) satisfies z.ZodType<C.HourBar>;
export type HourBar = z.output<typeof hourBar>;

const todayShift = z.object({ starts: z.string(), ends: z.string() }) satisfies z.ZodType<C.TodayShift>;
export type TodayShift = z.output<typeof todayShift>;

const teamMemberToday = z.object({
  practitioner: practitionerBrief,
  /** The staff membership behind this doctor, when linked: one row per person beside a staff list. */
  member_id: membershipId.nullable().exactOptional(),
  specialty: optionalText,
  on_leave: z.boolean(),
  appointments: count,
  shifts: z.array(todayShift),
  day_ends_at: timestamp.nullable().exactOptional(),
}) satisfies z.ZodType<C.TeamMemberToday>;
export type TeamMemberToday = z.output<typeof teamMemberToday>;

export const todayCounts = z.object({
  total: count,
  booked: count,
  arrived: count,
  in_chair: count,
  done: count,
  cancelled: count,
  no_shows: count,
  waiting: count,
  /** Sent in by the doctor and not seated yet. */
  called: count,
  /** Treatment done, payment not yet collected. */
  ready_to_bill: count,
  /** Patients seen or being seen today, walk-ins and appointments alike, each once. */
  patients: count.exactOptional(),
  /** Of those, the patients whose visit is done today. */
  patients_done: count.exactOptional(),
}) satisfies z.ZodType<C.TodayCounts>;
export type TodayCounts = z.output<typeof todayCounts>;

export const inventoryItemId = z.string().min(1).brand<"InventoryItemId">();
export type InventoryItemId = z.output<typeof inventoryItemId>;

export const supplierId = z.string().min(1).brand<"SupplierId">();
export type SupplierId = z.output<typeof supplierId>;

export const stockBatchId = z.string().min(1).brand<"StockBatchId">();
export type StockBatchId = z.output<typeof stockBatchId>;

/** Where an item's stock stands: out or nearly out, at the reorder level, a batch expiring, or fine. */
export const stockStatus = z.enum(["ok", "low", "critical", "expiring"]);
export type StockStatus = z.output<typeof stockStatus>;

export const stockUnit = z.enum(["piece", "ml", "g", "box", "pack"]);
export type StockUnit = z.output<typeof stockUnit>;

export const lowStockAlert = z.object({
  item_id: inventoryItemId,
  name: z.string(),
  unit: z.string(),
  on_hand: count,
  reorder_level: count,
  status: stockStatus,
}) satisfies z.ZodType<C.LowStockAlert>;
export type LowStockAlert = z.output<typeof lowStockAlert>;

/** A visit closed on the day. Bill figures are present only with `finance.view`. */
export const completedVisit = z.object({
  visit_id: z.string().min(1),
  number: z.string(),
  appointment_id: appointmentId.nullable().exactOptional(),
  patient: attentionPatient,
  clinician_id: z.string().min(1),
  clinician_name: optionalText,
  started_at: timestamp,
  ended_at: timestamp,
  billed_paise: paise.nullable().exactOptional(),
  paid_paise: paise.nullable().exactOptional(),
}) satisfies z.ZodType<C.CompletedVisit>;
export type CompletedVisit = z.output<typeof completedVisit>;

/** The day's money. Present only with `finance.view`. */
export const dayMoneyFigures = z.object({
  collected_paise: paise,
  payments: count,
  invoiced_paise: paise,
  invoices: count,
}) satisfies z.ZodType<C.DayMoneyFigures>;
export type DayMoneyFigures = z.output<typeof dayMoneyFigures>;

export const todayResponse = z.object({
  date,
  as_of: timestamp,
  counts: todayCounts,
  appointments: z.array(appointment),
  by_hour: z.array(hourBar),
  chairs: z.array(chairStatus),
  attention: z.array(attentionItem),
  recent_patients: z.array(queueToken),
  team: z.array(teamMemberToday),
  low_stock: z.array(lowStockAlert).nullable().exactOptional(),
  completed_visits: z.array(completedVisit),
  money: dayMoneyFigures.nullable().exactOptional(),
  sterilisation_cycles_today: count,
}) satisfies z.ZodType<C.TodayResponse>;
export type Today = z.output<typeof todayResponse>;

/** One day of the month calendar. */
export const daySummary = z.object({
  date,
  booked: count,
  completed: count,
  cancelled: count,
  no_shows: count,
  /** Everything but cancelled ones: the day's load, for busy-day shading. */
  total: count,
}) satisfies z.ZodType<C.DaySummary>;
export type DaySummary = z.output<typeof daySummary>;

export const monthSummary = z.object({
  /** `YYYY-MM`. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  days: z.array(daySummary),
}) satisfies z.ZodType<C.MonthSummary>;
export type MonthSummary = z.output<typeof monthSummary>;

// Open lab work for Today ----------------------------------------------------------------------

export const labPipelineStage = z.enum(["to_send", "sent", "in_progress", "ready_to_fit", "fitted", "rework", "cancelled"]) satisfies z.ZodType<C.LabPipelineStage>;
export type LabPipelineStage = z.output<typeof labPipelineStage>;

/** The part of a lab order Today's lab slice shows; the full order is the labs client's. */
export const openLabOrder = z.object({
  id: z.string().min(1),
  number: z.string(),
  vendor_name: optionalText,
  patient_number: patientNumber,
  patient_name: z.string(),
  status: z.enum(["draft", "sent", "in_progress", "received", "fitted", "returned_for_rework", "cancelled"]),
  pipeline_stage: labPipelineStage,
  late: z.boolean(),
  days_late: z.number().int().nonnegative().nullable().exactOptional(),
  stage: optionalText,
  due_on: date.nullable().exactOptional(),
  sent_at: optionalTimestamp,
}) satisfies z.ZodType<Pick<C.LabOrder, "id" | "number" | "vendor_name" | "patient_number" | "patient_name" | "status" | "pipeline_stage" | "late" | "days_late" | "stage" | "due_on" | "sent_at">>;
export type OpenLabOrder = z.output<typeof openLabOrder>;

export const openLabOrderPage = z.object({ items: z.array(openLabOrder) });
export type OpenLabOrderPage = z.output<typeof openLabOrderPage>;

// Patient import (M3) ------------------------------------------------------------------------

export const importMode = z.enum(["preview", "commit"]) satisfies z.ZodType<C.ImportMode>;
export type ImportMode = z.output<typeof importMode>;

const importRow = z.object({
  line: z.number().int().positive(),
  valid: z.boolean(),
  errors: z.array(z.string()),
  patient_id: patientId.nullable().exactOptional(),
  number: patientNumber.nullable().exactOptional(),
}) satisfies z.ZodType<C.ImportRow>;
export type ImportRow = z.output<typeof importRow>;

export const importResult = z.object({
  mode: importMode,
  total: count,
  valid: count,
  invalid: count,
  import_id: z.string().min(1).nullable().exactOptional(),
  rows: z.array(importRow),
}) satisfies z.ZodType<C.ImportResult>;
export type ImportResult = z.output<typeof importResult>;

/** Body of `POST /api/v1/imports/patients`. */
export type PatientImport = C.PatientImport;

// Smart import: a clinic's own CSV or Excel file ---------------------------------------------

/** Our fields a column can map to, in the order the mapping step shows them. */
export const importFieldKey = z.enum([
  "full_name",
  "phone",
  "sex",
  "date_of_birth",
  "age_years",
  "email",
  "address",
  "last_visit",
  "file_number",
  "legacy_id",
  "preferred_language",
  "balance",
]);
export type ImportFieldKey = z.output<typeof importFieldKey>;

export const suggestionBasis = z.enum(["saved", "header_and_values", "header", "values", "none"]);
export type SuggestionBasis = z.output<typeof suggestionBasis>;

const columnSuggestion = z.object({
  column: count,
  header: z.string(),
  field: importFieldKey.nullable().exactOptional(),
  confidence: z.number().int().min(0).max(100),
  basis: suggestionBasis,
}) satisfies z.ZodType<C.ColumnSuggestion>;
export type ColumnSuggestion = z.output<typeof columnSuggestion>;

export const importSessionId = z.uuid().brand<"ImportSessionId">();
export type ImportSessionId = z.output<typeof importSessionId>;

/** The clinic's original file of an import, kept until it deletes it. */
const importFile = z.object({
  file_name: z.string(),
  size_bytes: count,
  mime_type: z.string(),
  stored_at: timestamp,
}) satisfies z.ZodType<C.ImportFile>;
export type ImportFile = z.output<typeof importFile>;

export const importSession = z.object({
  id: importSessionId,
  file_name: z.string(),
  kind: z.enum(["csv", "xlsx"]),
  sheets: z.array(z.string()),
  sheet: z.string().nullable().exactOptional(),
  header_row: z.number().int().positive(),
  headers: z.array(z.string()),
  row_count: count,
  sample: z.array(z.array(z.string())),
  suggestions: z.array(columnSuggestion),
  expires_at: timestamp,
  /** Absent or null once the clinic has deleted the file. */
  file: importFile.nullable().exactOptional(),
}) satisfies z.ZodType<C.ImportSession>;
export type ImportSession = z.output<typeof importSession>;

export const rowChoice = z.enum(["skip", "merge", "import"]);
export type RowChoice = z.output<typeof rowChoice>;

/** Body of the preview and commit of an import session. */
export type ImportChoices = C.ImportChoices;

export const smartImportAction = z.enum(["import", "merge", "skip", "fail", "imported", "merged", "skipped", "failed"]);
export type SmartImportAction = z.output<typeof smartImportAction>;

export const missingDetail = z.enum(["phone", "sex", "date_of_birth"]);
export type MissingDetail = z.output<typeof missingDetail>;

const duplicateRef = z.object({
  patient_id: patientId.nullable().exactOptional(),
  number: patientNumber.nullable().exactOptional(),
  row: z.number().int().positive().nullable().exactOptional(),
}) satisfies z.ZodType<C.DuplicateRef>;

const smartImportRow = z.object({
  row: z.number().int().positive(),
  action: smartImportAction,
  missing: z.array(missingDetail),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
  duplicate_of: duplicateRef.nullable().exactOptional(),
  values: z.record(z.string(), z.string()),
  patient_id: patientId.nullable().exactOptional(),
  number: patientNumber.nullable().exactOptional(),
  /** Paise as billed; only with billing.read. */
  opening_balance_paise: count.nullable().exactOptional(),
}) satisfies z.ZodType<C.SmartImportRow>;
export type SmartImportRow = z.output<typeof smartImportRow>;

export const smartImportResult = z.object({
  import_id: z.string().min(1).nullable().exactOptional(),
  total: count,
  imported: count,
  incomplete: count,
  merged: count,
  skipped: count,
  failed: count,
  /** Opening-balance bills to be made (preview) or made (commit). */
  opening_bills: count,
  /** Their total in paise; only with billing.read. */
  opening_total_paise: count.nullable().exactOptional(),
  notes: z.array(z.string()),
  rows: z.array(smartImportRow),
}) satisfies z.ZodType<C.SmartImportResult>;
export type SmartImportResult = z.output<typeof smartImportResult>;

export const patientGapId = z.uuid().brand<"PatientGapId">();
export type PatientGapId = z.output<typeof patientGapId>;

const incompletePatient = z.object({
  /** Null for a patient registered here (not imported): nothing to dismiss. */
  id: patientGapId.nullable().exactOptional(),
  patient_id: patientId,
  number: patientNumber,
  full_name: z.string(),
  missing: z.array(missingDetail),
  file_name: z.string().nullable().exactOptional(),
  sheet: z.string().nullable().exactOptional(),
  row: z.number().int().positive().nullable().exactOptional(),
  imported_at: timestamp.nullable().exactOptional(),
}) satisfies z.ZodType<C.IncompletePatient>;
export type IncompletePatient = z.output<typeof incompletePatient>;

export const incompleteList = z.object({ items: z.array(incompletePatient) }) satisfies z.ZodType<C.IncompleteList>;
export type IncompleteList = z.output<typeof incompleteList>;

/** One of the two records of a possible duplicate. */
export const duplicateSide = z.object({
  id: patientId,
  number: patientNumber,
  full_name: z.string(),
  sex,
  age_years: count.nullable().exactOptional(),
}) satisfies z.ZodType<C.DuplicateSide>;
export type DuplicateSide = z.output<typeof duplicateSide>;

/** An online sign-up whose phone matches an existing patient. */
export const possibleDuplicate = z.object({
  id: z.string().min(1),
  reason: z.string(),
  flagged_at: timestamp,
  patient: duplicateSide,
  candidate: duplicateSide,
}) satisfies z.ZodType<C.PossibleDuplicate>;
export type PossibleDuplicate = z.output<typeof possibleDuplicate>;

export const duplicateList = z.object({ items: z.array(possibleDuplicate) }) satisfies z.ZodType<C.DuplicateList>;
export type DuplicateList = z.output<typeof duplicateList>;

/** Body of `POST /api/v1/patients/{id}/merge`: the existing patient that keeps its record. */
export type MergeRequest = C.MergeRequest;

export const merged = z.object({ patient_id: patientId, appointments_moved: count }) satisfies z.ZodType<C.Merged>;
export type Merged = z.output<typeof merged>;

/** Body of `PUT /api/v1/patients/{id}/legal-hold`: on or off, with a reason (3 to 300 characters) when on. */
export type SetLegalHold = C.SetLegalHold;

export const legalHold = z.object({
  held: z.boolean(),
  reason: optionalText,
  since: optionalTimestamp,
}) satisfies z.ZodType<C.LegalHold>;
export type LegalHold = z.output<typeof legalHold>;

/** Body of `PUT /api/v1/patients/{id}/tags`: the whole set, at most 10 tags of 1 to 40 characters. */
export type SetPatientTags = C.SetPatientTags;

export const patientTags = z.object({ tags: z.array(z.string()) }) satisfies z.ZodType<C.PatientTags>;
export type PatientTags = z.output<typeof patientTags>;

export const tagCounts = z.object({
  items: z.array(z.object({ tag: z.string(), patients: z.number().int() })),
}) satisfies z.ZodType<C.TagCounts>;
export type TagCounts = z.output<typeof tagCounts>;

// Console host -------------------------------------------------------------------------------

export const clinicStatus = z.enum(["trial", "active", "suspended", "churned"]);
export type ClinicStatus = z.output<typeof clinicStatus>;

/** Whether the edge serves a clinic's portal host yet; the outbox job makes it ready. */
export const addressStatus = z.enum(["pending", "ready", "failed"]);
export type AddressStatus = z.output<typeof addressStatus>;

const consoleClinic = z.object({
  id: clinicId,
  slug: z.string().min(1),
  name: z.string(),
  specialty: z.string(),
  status: clinicStatus,
  created_at: timestamp,
  portal_host: optionalText,
  address_status: addressStatus.nullable().exactOptional(),
  active_members: count,
  patients: count,
}) satisfies z.ZodType<C.ConsoleClinic>;
export type ConsoleClinic = z.output<typeof consoleClinic>;

export const consoleClinics = z.object({ items: z.array(consoleClinic) }) satisfies z.ZodType<C.ConsoleClinics>;
export type ConsoleClinicPage = z.output<typeof consoleClinics>;

/** Whether a clinic address is free, with free alternatives (`<name>-<city>`, short suffixes) when it isn't. */
export const slugCheck = z.object({
  slug: z.string(),
  portal_host: z.string(),
  available: z.boolean(),
  problem: optionalText,
  suggestions: z.array(z.string()),
}) satisfies z.ZodType<C.SlugCheck>;
export type SlugCheck = z.output<typeof slugCheck>;

/** What to check: the clinic's name, and the typed address and city when known. */
export interface SlugQuery {
  name: string;
  slug?: string | undefined;
  city?: string | undefined;
}

/** What creating a clinic returns: its portal host and the owner's one-time invitation. */
export const createdClinic = z.object({
  id: clinicId,
  slug: z.string().min(1),
  portal_host: z.string().min(1),
  invitation_id: z.string().min(1),
  invite_token: z.string().min(1),
  invite_expires_at: timestamp,
}) satisfies z.ZodType<C.CreatedClinic>;
export type CreatedClinic = z.output<typeof createdClinic>;

export const metricsRange = z.enum(["1h", "6h", "24h", "7d", "30d"]) satisfies z.ZodType<C.MetricsRange>;
export type MetricsRange = z.output<typeof metricsRange>;

const cloudPoint = z.object({ at: timestamp, value: z.number() }) satisfies z.ZodType<C.CloudPoint>;
export type CloudPoint = z.output<typeof cloudPoint>;
const cloudPoints = z.array(cloudPoint).default([]);
const cloudLabelled = z.array(z.object({ label: z.string(), points: z.array(cloudPoint) })).default([]);

const databaseNow = z.object({
  connections_used: count,
  connections_max: count,
  cache_hit_ratio: ratio,
  size_bytes: count,
  slow_queries: z.array(
    z.object({ query_id: z.string(), calls: count, mean_ms: millis, total_ms: millis, query: z.string().optional() }),
  ),
  tables: z.array(z.object({ name: z.string(), live_rows: count, dead_rows: count, size_bytes: count })),
});

export const cloudMetrics = z.object({
  interval_seconds: count,
  service: z.object({
    requests: cloudLabelled,
    latency_p50_ms: cloudPoints,
    latency_p95_ms: cloudPoints,
    latency_p99_ms: cloudPoints,
    instances: cloudPoints,
    cold_starts: cloudPoints,
    cpu_p95: cloudPoints,
    memory_p95: cloudPoints,
  }),
  job: z.object({
    executions: cloudLabelled,
    billable_seconds: cloudPoints,
    cpu_seconds: cloudPoints,
    memory_gib_seconds: cloudPoints,
  }),
}) satisfies z.ZodType<C.CloudMetrics>;
export type CloudMetrics = z.output<typeof cloudMetrics>;

export const metricsResponse = z.object({
  generated_at: timestamp,
  range: metricsRange,
  api: z.object({
    requests: count,
    success_rate: ratio,
    rate_4xx: ratio,
    rate_5xx: ratio,
    p50_ms: millis,
    p95_ms: millis,
    p99_ms: millis,
    series: z.array(z.object({ at: timestamp, requests: count, errors: count, p95_ms: millis })),
    timeline_interval_seconds: count.default(60),
    timeline: z
      .array(
        z.object({
          at: timestamp,
          requests: count,
          errors_4xx: count,
          errors_429: count,
          errors_5xx: count,
          p50_ms: millis,
          p95_ms: millis,
          p99_ms: millis,
        }),
      )
      .default([]),
    routes: z.array(
      z.object({ method: z.string(), route: z.string(), requests: count, error_rate: ratio, p95_ms: millis, p99_ms: millis }),
    ),
  }),
  db: databaseNow,
  source: z.enum(["cloud_monitoring", "instance"]).default("instance"),
  cloud: cloudMetrics.nullable().default(null),
  cloud_error: z.string().nullable().default(null),
  edge: z
    .object({
      requests: count,
      rate_4xx: ratio,
      rate_5xx: ratio,
      cpu_p95_ms: millis,
      page_views: count,
      lcp_p75_ms: millis,
      inp_p75_ms: millis,
      cls_p75: z.number().nonnegative(),
    })
    .nullable(),
}) satisfies z.ZodType<C.ServiceMetrics>;
export type Metrics = z.output<typeof metricsResponse>;
export type ApiMetrics = Metrics["api"];
export type RouteMetrics = ApiMetrics["routes"][number];
export type TimelinePoint = ApiMetrics["timeline"][number];
export type DatabaseMetrics = Metrics["db"];
export type EdgeMetrics = NonNullable<Metrics["edge"]>;

const nullableNumber = z.number().nullable();

export const routeInsights = z.object({
  generated_at: timestamp,
  range: metricsRange,
  since: timestamp,
  routes: z.array(
    z.object({
      method: z.string(),
      route: z.string(),
      requests: count,
      errors_4xx: count,
      errors_5xx: count,
      errors_429: count,
      error_rate: ratio,
      p50_ms: millis,
      p95_ms: millis,
    }),
  ),
}) satisfies z.ZodType<C.ApiRouteInsights>;
export type RouteInsights = z.output<typeof routeInsights>;
export type DurableRoute = RouteInsights["routes"][number];

export const frontEndInsights = z.object({
  generated_at: timestamp,
  range: metricsRange,
  from: date,
  to: date,
  thresholds: z.array(z.object({ vital: z.string(), good: z.number().nonnegative(), poor: z.number().nonnegative(), unit: z.string() })),
  vitals: z.array(
    z.object({
      app: z.string(),
      route: z.string(),
      vital: z.string(),
      samples: count,
      p75: z.number().nonnegative().nullable(),
      rating: z.enum(["good", "needs_work", "poor"]).nullable(),
      good: count,
      needs_work: count,
      poor: count,
    }),
  ),
  errors: z.array(z.object({ app: z.string(), route: z.string(), class: z.string(), count })),
}) satisfies z.ZodType<C.FrontEndInsights>;
export type FrontEndInsights = z.output<typeof frontEndInsights>;
export type VitalStat = FrontEndInsights["vitals"][number];
export type ErrorStat = FrontEndInsights["errors"][number];

export const pageInsights = z.object({
  generated_at: timestamp,
  range: metricsRange,
  from: date,
  to: date,
  pages: z.array(z.object({ app: z.string(), route: z.string(), views: count, visible_ms: count.nullable(), avg_visible_ms: millis.nullable() })),
  roles: z.array(z.object({ app: z.string(), role_key: z.string(), views: count, visible_ms: count.nullable() })),
  clinics: z.array(z.object({ org_id: z.string(), slug: z.string(), name: z.string(), views: count, visible_ms: count.nullable() })),
}) satisfies z.ZodType<C.PageInsights>;
export type PageInsights = z.output<typeof pageInsights>;
export type PageStat = PageInsights["pages"][number];
export type RolePages = PageInsights["roles"][number];
export type ClinicPages = PageInsights["clinics"][number];

export const dbInsights = z.object({
  generated_at: timestamp,
  range: metricsRange,
  interval_seconds: count,
  size_limit_bytes: count,
  current: databaseNow,
  samples: z.array(
    z.object({
      at: timestamp,
      connections: count,
      max_connections: count,
      cache_hit_ratio: ratio.nullable(),
      db_bytes: count,
      commits_per_min: nullableNumber,
      rollbacks_per_min: nullableNumber,
      rows_read_per_min: nullableNumber,
      rows_written_per_min: nullableNumber,
      deadlocks: count,
      temp_bytes: count,
    }),
  ),
}) satisfies z.ZodType<C.DbInsights>;
export type DbInsights = z.output<typeof dbInsights>;
export type DbSample = DbInsights["samples"][number];

const journeyTimings = z.object({
  arrive_to_seat_minutes: nullableNumber,
  seat_to_start_minutes: nullableNumber,
  visit_minutes: nullableNumber,
  end_to_paid_minutes: nullableNumber,
  booking_lead_days: nullableNumber,
}) satisfies z.ZodType<C.JourneyTimings>;

export const usageInsights = z.object({
  generated_at: timestamp,
  range: metricsRange,
  from: date,
  to: date,
  days: z.array(
    z.object({
      day: date,
      clinics: count,
      visits: count,
      booked: count,
      no_shows: count,
      active_staff: count,
      timings: journeyTimings,
    }),
  ),
  clinics: z.array(
    z.object({
      org_id: z.string(),
      slug: z.string(),
      name: z.string(),
      days: count,
      visits: count,
      booked: count,
      no_shows: count,
      active_staff: count,
      timings: journeyTimings,
      roles: z.array(z.object({ role_key: z.string(), members: count })),
    }),
  ),
  roles: z.array(z.object({ day: date, role_key: z.string(), members: count, clinics: count })),
  onboarding: z.array(
    z.object({
      org_id: z.string(),
      slug: z.string(),
      name: z.string(),
      status: z.string(),
      created_at: timestamp,
      owner_joined_at: optionalTimestamp,
      setup_steps_done: count,
      setup_completed_at: optionalTimestamp,
      first_patient_at: optionalTimestamp,
      first_visit_at: optionalTimestamp,
      first_bill_at: optionalTimestamp,
      first_busy_week: date.nullable(),
    }),
  ),
}) satisfies z.ZodType<C.UsageInsights>;
export type UsageInsights = z.output<typeof usageInsights>;
export type ClinicUsage = UsageInsights["clinics"][number];
export type OnboardingClinic = UsageInsights["onboarding"][number];

const amount = z.number().nonnegative();

export const costInsights = z.object({
  generated_at: timestamp,
  period_start: timestamp,
  period_end: timestamp,
  elapsed_fraction: ratio,
  source: z.enum(["cloud_monitoring", "unavailable"]),
  error: z.string().nullable(),
  items: z.array(
    z.object({
      key: z.string(),
      provider: z.enum(["cloud_run", "supabase", "cloudflare"]),
      resource: z.string(),
      label: z.string(),
      unit: z.string(),
      used: amount.nullable(),
      forecast_used: amount.nullable(),
      free: amount.nullable(),
      free_left: amount.nullable(),
      unit_price_usd: amount.nullable(),
      cost_usd: amount,
      forecast_usd: amount,
      note: z.string().nullable(),
    }),
  ),
  total_usd: amount.nullable(),
  forecast_usd: amount.nullable(),
  inr_per_usd: amount,
  gst_percent: amount,
  total_inr: amount.nullable(),
  total_gst_inr: amount.nullable(),
  forecast_inr: amount.nullable(),
  forecast_gst_inr: amount.nullable(),
  label: z.string(),
  billing_url: z.url(),
}) satisfies z.ZodType<C.CostInsights>;
export type CostInsights = z.output<typeof costInsights>;
export type CostItem = CostInsights["items"][number];

const qualityFailure = z.object({ test: z.string(), message: z.string() }) satisfies z.ZodType<C.QualityFailure>;

const qualitySuite = z.object({
  name: z.string(),
  kind: z.string(),
  passed: count,
  failed: count,
  skipped: count,
  duration_ms: count,
  failures: z.array(qualityFailure),
}) satisfies z.ZodType<C.QualitySuite>;

const qualityRun = z.object({
  run_id: qualityRunId,
  started_at: timestamp,
  finished_at: timestamp,
  environment: z.string(),
  commit: z.string(),
  suites: z.array(qualitySuite),
}) satisfies z.ZodType<C.QualityRun>;

const qualityTrendPoint = z.object({
  run_id: qualityRunId,
  started_at: timestamp,
  pass_rate: z.number().min(0).max(1),
}) satisfies z.ZodType<C.QualityTrendPoint>;

const qualityTrend = z.object({
  name: z.string(),
  kind: z.string(),
  points: z.array(qualityTrendPoint),
}) satisfies z.ZodType<C.QualityTrend>;

const qualityFailingTest = z.object({
  suite: z.string(),
  test: z.string(),
  message: z.string(),
  run_id: qualityRunId,
}) satisfies z.ZodType<C.QualityFailingTest>;

export const qualityReport = z.object({
  runs: z.array(qualityRun),
  trend: z.array(qualityTrend),
  failing: z.array(qualityFailingTest),
}) satisfies z.ZodType<C.QualityReport>;
export type QualityReport = z.output<typeof qualityReport>;
export type QualityFailure = C.QualityFailure;
export type QualitySuite = C.QualitySuite;
export type QualityRun = C.QualityRun;
export type QualityTrendPoint = C.QualityTrendPoint;
export type QualityTrend = C.QualityTrend;
export type QualityFailingTest = C.QualityFailingTest;

/** `POST /api/v1/dev/token` (development builds of the API only). */
export const devTokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
}) satisfies z.ZodType<C.DevTokenResponse>;

/** `POST /api/v1/invitations/accept`: the clinic joined and the new membership. */
export const joined = z.object({ org_id: clinicId, membership_id: membershipId }) satisfies z.ZodType<C.Joined>;
export type Joined = z.output<typeof joined>;

// Central sign-in: the session handoff to a clinic or console host ------------------------------

/** Body of `POST /api/v1/auth/handoff`: the host the signed-in person is going to. */
export type NewHandoff = C.NewHandoff;

/** A one-time code for one host, valid for a minute; send the browser to `redirect_url`. */
export const handoff = z.object({
  code: z.string().min(1),
  host: z.string().min(1),
  expires_at: timestamp,
  redirect_url: z.string().min(1),
}) satisfies z.ZodType<C.Handoff>;
export type Handoff = z.output<typeof handoff>;

/** Body of `POST /api/v1/auth/handoff/redeem`. */
export type RedeemHandoff = C.RedeemHandoff;

/** What signs the person in on this host: a Supabase magic-link token hash, or (locally) a dev token. */
export const handoffSession = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("supabase"), email: z.string().min(1), token_hash: z.string().min(1), access_token: z.null().exactOptional() }),
  z.object({ kind: z.literal("dev"), access_token: z.string().min(1), email: z.null().exactOptional(), token_hash: z.null().exactOptional() }),
]) satisfies z.ZodType<C.HandoffSession>;
export type HandoffSession = z.output<typeof handoffSession>;

// Clinical flags: allergies and conditions (M4) --------------------------------------------------

export const codeSystem = z.enum(["icd10", "icd11", "snomed", "loinc", "custom"]) satisfies z.ZodType<C.CodeSystem>;
export const code = z.object({ system: codeSystem, code: z.string() }) satisfies z.ZodType<C.Code>;
export type Code = z.output<typeof code>;

export const clinicalSource = z.enum(["clinician", "assistant", "patient", "import"]) satisfies z.ZodType<C.ClinicalSource>;
export type ClinicalSource = z.output<typeof clinicalSource>;

export const clinicalStatus = z.enum(["active", "resolved", "entered_in_error"]) satisfies z.ZodType<C.ClinicalStatus>;
export type ClinicalStatus = z.output<typeof clinicalStatus>;

export const severity = z.enum(["mild", "moderate", "severe"]) satisfies z.ZodType<C.Severity>;
export type Severity = z.output<typeof severity>;

export const allergy = z.object({
  id: allergyId,
  substance: z.string(),
  reaction: optionalText,
  severity,
  status: clinicalStatus,
  source: clinicalSource,
  code: code.nullable().exactOptional(),
  verified_by: membershipId.nullable().exactOptional(),
  /** False for an allergy the patient reported at the desk until a clinician confirms it. */
  confirmed: z.boolean(),
  created_at: timestamp,
  updated_at: timestamp,
}) satisfies z.ZodType<C.Allergy>;
export type Allergy = z.output<typeof allergy>;

export const allergyList = z.object({ items: z.array(allergy) }) satisfies z.ZodType<C.AllergyList>;
export type AllergyPage = z.output<typeof allergyList>;

/** Body of `POST /api/v1/patients/{id}/allergies` and `PATCH .../allergies/{allergy_id}`. */
export type AllergyFields = C.AllergyFields;

export const condition = z.object({
  id: conditionId,
  display_text: z.string(),
  flagged: z.boolean(),
  status: clinicalStatus,
  source: clinicalSource,
  onset: date.nullable().exactOptional(),
  note: optionalText,
  code: code.nullable().exactOptional(),
  verified_by: membershipId.nullable().exactOptional(),
  visit_id: visitId.nullable().exactOptional(),
  created_at: timestamp,
  updated_at: timestamp,
}) satisfies z.ZodType<C.Condition>;
export type Condition = z.output<typeof condition>;

export const conditionList = z.object({ items: z.array(condition) }) satisfies z.ZodType<C.ConditionList>;
export type ConditionPage = z.output<typeof conditionList>;

/** Body of `POST /api/v1/patients/{id}/conditions` and `PATCH .../conditions/{condition_id}`. */
export type ConditionFields = C.ConditionFields;

export const clinicalFlags = z.object({
  allergies: z.array(allergy),
  allergy_count: count,
  conditions: z.array(condition),
  condition_count: count,
  severe_allergy: z.boolean(),
  details_hidden: z.boolean(),
  /** Whether the patient was asked: `unknown`, `none_known` ("No known allergies") or `has_allergies`. */
  allergies_reviewed: z.enum(["unknown", "none_known", "has_allergies"]),
}) satisfies z.ZodType<C.ClinicalFlags>;
export type ClinicalFlags = z.output<typeof clinicalFlags>;

// Visits, notes, vitals and procedures (M4) ------------------------------------------------------

/** A member named on a clinical record. Not the staff list's `member`. */
export const memberRef = z.object({ id: membershipId, name: z.string() }) satisfies z.ZodType<C.MemberRef>;
export type MemberRef = z.output<typeof memberRef>;

export const visitStatus = z.enum(["open", "closed"]) satisfies z.ZodType<C.VisitStatus>;
export type VisitStatus = z.output<typeof visitStatus>;

export const visit = z.object({
  id: visitId,
  number: z.string(),
  patient_id: patientId,
  clinician: memberRef,
  appointment_id: appointmentId.nullable().exactOptional(),
  chief_complaint: optionalText,
  status: visitStatus,
  started_at: timestamp,
  ended_at: optionalTimestamp,
}) satisfies z.ZodType<C.Visit>;
export type Visit = z.output<typeof visit>;

export const visitList = z.object({ items: z.array(visit) }) satisfies z.ZodType<C.VisitList>;
export type VisitPage = z.output<typeof visitList>;

/** Body of `POST /api/v1/patients/{id}/visits`. */
export type NewVisit = C.NewVisit;

export const timelineEventKind = z.enum(["visit", "note", "procedure", "attachment"]) satisfies z.ZodType<C.TimelineEventKind>;
export type TimelineEventKind = z.output<typeof timelineEventKind>;

export const timelineEvent = z.object({
  id: z.string().min(1),
  kind: timelineEventKind,
  at: timestamp,
  title: z.string(),
  detail: optionalText,
  status: optionalText,
  by: memberRef.nullable().exactOptional(),
  visit_id: visitId.nullable().exactOptional(),
  amount_paise: paise.nullable().exactOptional(),
}) satisfies z.ZodType<C.TimelineEvent>;
export type TimelineEvent = z.output<typeof timelineEvent>;

export const timeline = z.object({ items: z.array(timelineEvent) }) satisfies z.ZodType<C.Timeline>;
export type Timeline = z.output<typeof timeline>;

export const noteKind = z.enum(["soap", "progress", "procedure", "intake", "front_desk"]) satisfies z.ZodType<C.NoteKind>;
export type NoteKind = z.output<typeof noteKind>;

export const noteStatus = z.enum(["draft", "signed", "conflict", "entered_in_error"]) satisfies z.ZodType<C.NoteStatus>;
export type NoteStatus = z.output<typeof noteStatus>;

export const noteSource = z.enum(["typed", "voice", "ai_draft"]) satisfies z.ZodType<C.NoteSource>;
export type NoteSource = z.output<typeof noteSource>;

export const noteSections = z.object({
  subjective: optionalText,
  objective: optionalText,
  assessment: optionalText,
  plan: optionalText,
}) satisfies z.ZodType<C.NoteSections>;
export type NoteSections = z.output<typeof noteSections>;

const addendum = z.object({ id: z.string().min(1), author: memberRef, body: z.string(), created_at: timestamp }) satisfies z.ZodType<C.Addendum>;
export type Addendum = z.output<typeof addendum>;

export const note = z.object({
  /** Bumped on every edit; sent back in `If-Match`. */
  row_version: z.number().int(),
  id: noteId,
  visit_id: visitId,
  author: memberRef,
  kind: noteKind,
  source: noteSource,
  status: noteStatus,
  sections: noteSections,
  addenda: z.array(addendum),
  error_reason: optionalText,
  conflicts_with_id: noteId.nullable().exactOptional(),
  /** For a correction: the note it replaces, which stays in the record unchanged. */
  supersedes_id: noteId.nullable().exactOptional(),
  signed_at: optionalTimestamp,
  created_at: timestamp,
  updated_at: timestamp,
}) satisfies z.ZodType<C.Note>;
export type Note = z.output<typeof note>;

export const noteVersions = z.object({ items: z.array(note) }) satisfies z.ZodType<C.NoteVersions>;
export type NoteVersions = z.output<typeof noteVersions>;

export const summaryNote = z.object({
  /** A strict Markdown subset; render it with `Markdown`, never as HTML. */
  body: z.string(),
  /** Bumped on every change; sent back in `If-Match`. */
  row_version: z.number().int(),
  updated_at: timestamp,
  updated_by: optionalText,
}) satisfies z.ZodType<C.SummaryNote>;
export type SummaryNote = z.output<typeof summaryNote>;

export const visitNote = z.object({
  id: noteId,
  visit_id: visitId,
  visit_number: z.string(),
  kind: noteKind,
  status: noteStatus,
  sections: noteSections,
  author: memberRef,
  signed_at: optionalTimestamp,
  created_at: timestamp,
  updated_at: timestamp,
  row_version: z.number().int(),
  addenda_count: z.number().int(),
}) satisfies z.ZodType<C.VisitNote>;
export type VisitNote = z.output<typeof visitNote>;

export const patientNotes = z.object({
  summary: summaryNote.nullable().exactOptional(),
  visit_notes: z.array(visitNote),
}) satisfies z.ZodType<C.PatientNotes>;
export type PatientNotes = z.output<typeof patientNotes>;

// Notice and consent records (DPDP) ---------------------------------------------------------------

export const consentId = z.uuid().brand<"ConsentId">();
export type ConsentId = z.output<typeof consentId>;
export const consentPurpose = z.enum(["care", "reminders", "promotional", "sharing", "research"]) satisfies z.ZodType<C.ConsentPurpose>;
export type ConsentPurpose = z.output<typeof consentPurpose>;
export const consentMethod = z.enum(["paper", "verbal", "app"]) satisfies z.ZodType<C.ConsentMethod>;
export type ConsentMethod = z.output<typeof consentMethod>;

/** What a check-in did: the appointment, arrived, and its queue token. */
export const checkedIn = z.object({
  appointment,
  allergies_recorded: count,
  consents_recorded: z.array(consentPurpose),
  queue_token_id: queueTokenId.nullable().exactOptional(),
}) satisfies z.ZodType<C.CheckedIn>;
export type CheckedIn = z.output<typeof checkedIn>;
export const consentStatus = z.enum(["given", "withdrawn"]) satisfies z.ZodType<C.ConsentStatus>;
export type ConsentStatus = z.output<typeof consentStatus>;

export const consent = z.object({
  id: consentId,
  purpose: consentPurpose,
  notice_version: z.string(),
  given_at: timestamp,
  method: consentMethod,
  recorded_by: z.string(),
  status: consentStatus,
  withdrawn_at: optionalTimestamp,
  withdrawn_by: optionalText,
  withdrawn_method: consentMethod.nullable().exactOptional(),
  note: optionalText,
  withdrawal_note: optionalText,
  /** The patient's signature, a file of kind `consent`. Absent from older servers. */
  signature_attachment_id: z.string().min(1).nullable().exactOptional(),
}) satisfies z.ZodType<C.Consent>;
export type Consent = z.output<typeof consent>;

export const consentList = z.object({ items: z.array(consent) }) satisfies z.ZodType<C.ConsentList>;
export type ConsentPage = z.output<typeof consentList>;

/** Body of `POST /api/v1/patients/{id}/consents`. */
export type RecordConsent = C.RecordConsent;
/** Body of `POST /api/v1/consents/{id}/withdraw`. */
export type WithdrawConsent = C.WithdrawConsent;
/** Body of `PUT /api/v1/patients/{id}/consents/{consent_id}/signature`. */
export type SetConsentSignature = C.SetConsentSignature;

/** Body of `PUT /api/v1/patients/{id}/summary-note`. */
export type SummaryContent = C.SummaryContent;

/** Body of `POST /api/v1/visits/{id}/notes` and `PATCH /api/v1/notes/{id}`. */
export type NoteContent = C.NoteContent;
/** Body of `POST /api/v1/notes/{id}/addenda`. */
export type NewAddendum = C.NewAddendum;
/** Body of `POST /api/v1/notes/{id}/amend`: the whole corrected text. */
export type NoteCorrection = C.NoteCorrection;
/** Body of every `.../entered-in-error` action. */
export type EnteredInError = C.EnteredInError;

export const observationKind = z.enum([
  "bp_systolic",
  "bp_diastolic",
  "pulse",
  "temperature",
  "spo2",
  "weight",
  "height",
  "blood_sugar",
]) satisfies z.ZodType<C.ObservationKind>;
export type ObservationKind = z.output<typeof observationKind>;

export const observationStatus = z.enum(["final", "corrected", "entered_in_error"]) satisfies z.ZodType<C.ObservationStatus>;
export type ObservationStatus = z.output<typeof observationStatus>;

export const observation = z.object({
  id: observationId,
  visit_id: visitId.nullable().exactOptional(),
  kind: observationKind,
  value: z.number(),
  unit: z.string(),
  code: optionalText,
  status: observationStatus,
  source: clinicalSource,
  supersedes_id: observationId.nullable().exactOptional(),
  error_reason: optionalText,
  recorded_at: timestamp,
}) satisfies z.ZodType<C.Observation>;
export type Observation = z.output<typeof observation>;

export const observationList = z.object({ items: z.array(observation) }) satisfies z.ZodType<C.ObservationList>;
export type ObservationPage = z.output<typeof observationList>;

/** Body of `POST /api/v1/visits/{id}/observations`. */
export type NewReadings = C.NewReadings;

export const toothSurface = z.enum(["M", "O", "D", "B", "L"]) satisfies z.ZodType<C.ToothSurface>;
export type ToothSurface = z.output<typeof toothSurface>;

export const procedureStatus = z.enum(["planned", "done", "entered_in_error"]) satisfies z.ZodType<C.ProcedureStatus>;
export type ProcedureStatus = z.output<typeof procedureStatus>;

export const procedure = z.object({
  id: procedureId,
  visit_id: visitId,
  clinician: memberRef,
  name: z.string(),
  code: code.nullable().exactOptional(),
  tooth: count.nullable().exactOptional(),
  surfaces: z.array(toothSurface),
  status: procedureStatus,
  note: optionalText,
  price_paise: paise.nullable().exactOptional(),
  plan_item_id: z.string().min(1).nullable().exactOptional(),
  performed_at: optionalTimestamp,
  error_reason: optionalText,
  created_at: timestamp,
}) satisfies z.ZodType<C.Procedure>;
export type Procedure = z.output<typeof procedure>;

export const procedureList = z.object({ items: z.array(procedure) }) satisfies z.ZodType<C.ProcedureList>;
export type ProcedurePage = z.output<typeof procedureList>;

/** Body of `POST /api/v1/visits/{id}/procedures`. */
export type NewProcedure = C.NewProcedure;

export const planStatus = z.enum(["proposed", "accepted", "in_progress", "completed", "declined"]) satisfies z.ZodType<C.PlanStatus>;
export type PlanStatus = z.output<typeof planStatus>;

export const planItemStatus = z.enum(["proposed", "accepted", "done", "cancelled"]) satisfies z.ZodType<C.PlanItemStatus>;
export type PlanItemStatus = z.output<typeof planItemStatus>;

/** The statuses `PATCH /api/v1/treatment-plan-items/{id}` accepts. */
export type FinishedItemStatus = "done" | "cancelled";

const planItem = z.object({
  id: z.string().min(1),
  name: z.string(),
  code: code.nullable().exactOptional(),
  tooth: count.nullable().exactOptional(),
  surfaces: z.array(toothSurface),
  phase: z.number().int().min(1),
  estimate_paise: paise,
  status: planItemStatus,
  procedure_id: procedureId.nullable().exactOptional(),
}) satisfies z.ZodType<C.PlanItem>;
export type PlanItem = z.output<typeof planItem>;

export const plan = z.object({
  id: planId,
  patient_id: patientId,
  visit_id: visitId.nullable().exactOptional(),
  clinician: memberRef,
  title: z.string(),
  status: planStatus,
  items: z.array(planItem),
  estimate_paise: paise,
  created_at: timestamp,
  accepted_at: optionalTimestamp,
}) satisfies z.ZodType<C.Plan>;
export type Plan = z.output<typeof plan>;

export const planList = z.object({ items: z.array(plan) }) satisfies z.ZodType<C.PlanList>;
export type PlanPage = z.output<typeof planList>;

/** Body of `POST /api/v1/patients/{id}/treatment-plans`. */
export type NewPlan = C.NewPlan;
/** Body of `POST /api/v1/treatment-plans/{id}/accept`. */
export type Acceptance = C.Acceptance;

export const attachmentKind = z.enum(["photo", "xray", "report", "document", "audio", "consent", "payment_proof"]) satisfies z.ZodType<C.AttachmentKind>;
export type AttachmentKind = z.output<typeof attachmentKind>;

export const attachment = z.object({
  id: attachmentId,
  kind: attachmentKind,
  mime_type: z.string(),
  size_bytes: count,
  sha256: z.string(),
  caption: optionalText,
  /** `OPG`, `Intraoral – upper`, `X-ray`, `Consent` or the clinic's own. */
  label: optionalText,
  tooth: count.nullable().exactOptional(),
  taken_at: optionalTimestamp,
  visit_id: visitId.nullable().exactOptional(),
  created_at: timestamp,
  /** A recording's note. */
  note_id: noteId.nullable().exactOptional(),
  /** The addendum a recording belongs to, when its note is signed. */
  addendum_id: z.string().min(1).nullable().exactOptional(),
  /** A recording's length in seconds. */
  duration_seconds: count.nullable().exactOptional(),
  /** `en-IN`, `hi-IN` or `mr-IN`. */
  language: z.string().nullable().exactOptional(),
  /** Shown in the patient's app; older APIs leave it out. */
  shared_with_patient: z.boolean().default(false),
}) satisfies z.ZodType<C.Attachment>;
export type Attachment = z.output<typeof attachment>;

export const fileSharing = z.object({ shared_with_patient: z.boolean() }) satisfies z.ZodType<C.FileSharing>;

export const patientLinkStatus = z.enum(["pending", "active", "declined", "revoked"]);
export type PatientLinkStatus = z.output<typeof patientLinkStatus>;

export const patientAppLink = z.object({
  id: z.string().min(1),
  status: z.string(),
  linked_via: z.string(),
  account_email: z.string(),
  consented_at: timestamp,
  linked_at: optionalTimestamp,
  revoked_at: optionalTimestamp,
}) satisfies z.ZodType<C.PatientAppLink>;
export type PatientAppLink = z.output<typeof patientAppLink>;

export const patientAppAccess = z.object({
  links: z.array(patientAppLink),
  code_expires_at: optionalTimestamp,
  has_email: z.boolean(),
}) satisfies z.ZodType<C.PatientAppAccess>;
export type PatientAppAccess = z.output<typeof patientAppAccess>;

export const patientAppInvitation = z.object({
  code: z.string().min(1),
  expires_at: timestamp,
  emailed: z.boolean(),
}) satisfies z.ZodType<C.PatientAppInvitation>;
export type PatientAppInvitation = z.output<typeof patientAppInvitation>;

export const patientLinkDecided = z.object({ id: z.string().min(1), status: z.string() }) satisfies z.ZodType<C.PatientLinkDecided>;
export type PatientLinkDecided = z.output<typeof patientLinkDecided>;

export const dentalTermKind = z.enum(["procedure", "material"]) satisfies z.ZodType<C.DentalTermKind>;
export type DentalTermKind = z.output<typeof dentalTermKind>;

/** A procedure or material: seeded (`zirconia`) or the clinic's own (a UUID id, `own`). */
export const dentalTerm = z.object({
  id: z.string().min(1),
  kind: dentalTermKind,
  label: z.string().min(1),
  own: z.boolean(),
  /** Retired: shown on old entries, not offered for new ones. Older servers don't send it. */
  retired: z.boolean().default(false),
}) satisfies z.ZodType<C.DentalTerm>;
export type DentalTerm = z.output<typeof dentalTerm>;
const dentalTermRef = dentalTerm.nullable().exactOptional();

/** Body of `POST /api/v1/dental-terms`. */
export type NewDentalTerm = C.NewDentalTerm;

/** One of the clinic's own terms in Settings, retired ones included (`GET /api/v1/dental-terms`). */
export const ownDentalTerm = z.object({
  id: z.string().min(1),
  kind: dentalTermKind,
  label: z.string().min(1),
  retired: z.boolean(),
  added_at: z.string(),
  added_by: z.string().nullable().exactOptional(),
  retired_at: z.string().nullable().exactOptional(),
  retired_by: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.OwnDentalTerm>;
export type OwnDentalTerm = z.output<typeof ownDentalTerm>;
export const ownDentalTermList = z.object({ items: z.array(ownDentalTerm) }) satisfies z.ZodType<C.OwnDentalTermList>;
export type OwnDentalTermList = z.output<typeof ownDentalTermList>;
/** Body of `PATCH /api/v1/dental-terms/{id}`. */
export type RenameDentalTerm = C.RenameDentalTerm;

export const supportGrantStatus = z.enum(["active", "ended", "revoked"]) satisfies z.ZodType<C.SupportGrantStatus>;
/** A grant of read access to one Sakalya staff member (`GET /api/v1/support-grants`). */
export const supportGrantView = z.object({
  id: z.string().min(1),
  access: z.string(),
  reason: z.string(),
  starts_at: z.string(),
  ends_at: z.string(),
  status: supportGrantStatus,
  actions: z.number().int(),
  granted_by: z.string().nullable().exactOptional(),
  last_action_at: z.string().nullable().exactOptional(),
  revoked_at: z.string().nullable().exactOptional(),
  revoked_by: z.string().nullable().exactOptional(),
  staff_email: z.string().nullable().exactOptional(),
  staff_name: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.SupportGrantView>;
export type SupportGrantView = z.output<typeof supportGrantView>;
export const supportGrantList = z.object({ items: z.array(supportGrantView) }) satisfies z.ZodType<C.SupportGrantList>;
export type SupportGrantList = z.output<typeof supportGrantList>;
/** Body of `POST /api/v1/support-grants`. */
export type NewSupportGrant = C.NewSupportGrant;
/** One request a staff member made under a grant: the route is a template, never a value from it. */
export const supportAction = z.object({ at: z.string(), method: z.string(), route: z.string() }) satisfies z.ZodType<C.SupportAction>;
export type SupportAction = z.output<typeof supportAction>;
export const supportActionList = z.object({ items: z.array(supportAction) }) satisfies z.ZodType<C.SupportActionList>;
export type SupportActionList = z.output<typeof supportActionList>;

/** One canal of a root canal entry, with its working length in millimetres when measured. */
export const rootCanal = z.object({
  name: z.string().min(1),
  working_length_mm: z.number().nullable().exactOptional(),
}) satisfies z.ZodType<C.RootCanal>;
export type RootCanal = z.output<typeof rootCanal>;

export const visitDetail = z.object({
  visit,
  notes: z.array(note),
  observations: z.array(observation),
  procedures: z.array(procedure),
  chart_entries: z.array(
    z.object({
      id: z.string().min(1),
      tooth: count,
      surface: toothSurface.nullable().exactOptional(),
      finding: z.string(),
      procedure: dentalTermRef,
      material: dentalTermRef,
      status: z.string(),
      note: optionalText,
      effective_at: timestamp,
      recorded_by: membershipId.nullable().exactOptional(),
      supersedes_id: z.string().min(1).nullable().exactOptional(),
      visit_id: visitId.nullable().exactOptional(),
      canals: z.array(rootCanal).default([]),
      sitting: count.nullable().exactOptional(),
      in_progress: z.boolean().default(false),
      elsewhere: z.boolean().exactOptional(),
      source: z.string().nullable().exactOptional(),
    }),
  ),
  attachments: z.array(attachment),
}) satisfies z.ZodType<C.VisitDetail>;
export type VisitDetail = z.output<typeof visitDetail>;

// Dental chart (M4) -------------------------------------------------------------------------------

export const chartFinding = z.enum([
  "sound",
  "caries",
  "filled",
  "crown",
  "missing",
  "implant",
  "root_canal",
  "bridge",
  "fractured",
  "watch",
]) satisfies z.ZodType<C.ChartFinding>;
export type ChartFinding = z.output<typeof chartFinding>;

export const chartEntryStatus = z.enum(["current", "superseded", "entered_in_error"]) satisfies z.ZodType<C.ChartEntryStatus>;
export type ChartEntryStatus = z.output<typeof chartEntryStatus>;

export const chartEntry = z.object({
  id: chartEntryId,
  tooth: count,
  surface: toothSurface.nullable().exactOptional(),
  finding: chartFinding,
  procedure: dentalTermRef,
  material: dentalTermRef,
  note: optionalText,
  status: chartEntryStatus,
  recorded_by: membershipId.nullable().exactOptional(),
  supersedes_id: chartEntryId.nullable().exactOptional(),
  visit_id: visitId.nullable().exactOptional(),
  effective_at: timestamp,
  /** A root canal's canals; empty for any other entry. Older servers don't send it. */
  canals: z.array(rootCanal).default([]),
  /** A root canal's sitting (visit) number. */
  sitting: count.nullable().exactOptional(),
  /** Started but not finished; older servers don't send it. */
  in_progress: z.boolean().default(false),
  /** Work done by another dentist ("done elsewhere"); absent when done here. */
  elsewhere: z.boolean().exactOptional(),
  /** Where the entry came from when not a clinician in the app, such as `import`. */
  source: z.string().nullable().exactOptional(),
  /** How deep the decay reaches on a caries entry (`enamel`, `dentin`, `near_pulp`); a plain string. */
  caries_depth: z.string().exactOptional(),
}) satisfies z.ZodType<C.ChartEntry>;
export type ChartEntry = z.output<typeof chartEntry>;

export const toothHealth = z.enum(["healthy", "watch", "needs_treatment"]) satisfies z.ZodType<C.ToothHealth>;
export type ToothHealth = z.output<typeof toothHealth>;

/** A doctor's judgement of a tooth; it overrides the health its findings suggest. */
export const toothStatus = z.object({
  tooth: count,
  health: toothHealth,
  note: z.string().nullable().exactOptional(),
  treat_within_months: count.nullable().exactOptional(),
  recorded_by: membershipId.nullable().exactOptional(),
  recorded_at: timestamp,
}) satisfies z.ZodType<C.ToothStatus>;
export type ToothStatus = z.output<typeof toothStatus>;

/** A tooth's current condition (section 1.13 of the visit story v2 design); fields only when recorded. */
export const toothCondition = z.object({
  id: z.string(),
  tooth: count,
  infection: z.string().exactOptional(),
  bleeding: z.boolean().exactOptional(),
  pocket_mm: count.exactOptional(),
  mobility: z.number().int().min(0).exactOptional(),
  visit_id: z.string().nullable().exactOptional(),
  recorded_by: z.string().nullable().exactOptional(),
  recorded_at: timestamp,
}) satisfies z.ZodType<C.ToothCondition>;
export type ToothCondition = z.output<typeof toothCondition>;

/** A permanent tooth's current eruption; values are plain strings. */
export const toothEruption = z.object({
  id: z.string(),
  tooth: count,
  eruption: z.string(),
  angulation: z.string().exactOptional(),
  visit_id: z.string().nullable().exactOptional(),
  recorded_by: z.string().nullable().exactOptional(),
  recorded_at: timestamp,
}) satisfies z.ZodType<C.ToothEruption>;
export type ToothEruption = z.output<typeof toothEruption>;

/** A free-text note on a tooth. */
export const toothNote = z.object({
  id: z.string(),
  tooth: count,
  body: z.string(),
  visit_id: z.string().exactOptional(),
  recorded_by: z.string().exactOptional(),
  recorded_by_name: z.string().exactOptional(),
  recorded_at: timestamp,
}) satisfies z.ZodType<C.ToothNote>;
export type ToothNote = z.output<typeof toothNote>;

export const toothNoteList = z.object({ items: z.array(toothNote) }) satisfies z.ZodType<C.ToothNoteList>;
export type ToothNoteList = z.output<typeof toothNoteList>;

/** A tooth that has notes, with the start of its newest one. */
export const toothNoteMark = z.object({ tooth: count, latest_note: z.string() }) satisfies z.ZodType<C.ToothNoteMark>;
export type ToothNoteMark = z.output<typeof toothNoteMark>;

export const dentalChart = z.object({
  current: z.array(chartEntry),
  history: z.array(chartEntry),
  terms: z.array(dentalTerm),
  /** Procedure id to its ordered stage procedure ids (root canal, crown); absent when none (and from older servers). */
  stages: z.record(z.string(), z.array(z.string())).exactOptional(),
  /** Each tooth's current status; absent when none (and from older servers). */
  statuses: z.array(toothStatus).exactOptional(),
  /** Each tooth's current condition; absent when none (and from older servers). */
  conditions: z.array(toothCondition).exactOptional(),
  /** Each permanent tooth's current eruption; absent when none (and from older servers). */
  eruptions: z.array(toothEruption).exactOptional(),
  /** The newest note of each tooth that has notes; absent when none (and from older servers). */
  tooth_notes: z.array(toothNoteMark).exactOptional(),
}) satisfies z.ZodType<C.DentalChart>;
export type DentalChart = z.output<typeof dentalChart>;

/** Body of `POST /api/v1/patients/{id}/dental-chart`. */
export type NewChartEntries = C.NewChartEntries;
export type NewChartEntry = C.NewChartEntry;
/** Body of `PUT /api/v1/patients/{id}/dental-chart/teeth/{tooth}/status`. */
export type NewToothStatus = C.NewToothStatus;
/** Body of `PUT …/teeth/{tooth}/condition`: an omitted field keeps its value, `null` clears it. */
export type NewToothCondition = C.NewToothCondition;
/** Body of `PUT …/teeth/{tooth}/eruption`. */
export type NewToothEruption = C.NewToothEruption;
/** Body of `POST …/condition/entered-in-error` and `…/eruption/entered-in-error`. */
export type DetailInError = C.DetailInError;

// The mouth snapshot (section 1.12): built only on the server; every value is a plain string so
// old clients never fail on a new one. --------------------------------------------------------

const day = z.string();

export const mouthStep = z.object({
  key: z.string(),
  scene: z.string(),
  words: z.string(),
  after_words: z.string(),
  state: z.string(),
  sitting: count.exactOptional(),
  on: day.exactOptional(),
}) satisfies z.ZodType<C.MouthStep>;

export const mouthTreatment = z.object({
  model: z.string(),
  state: z.string(),
  recommended: z.boolean().exactOptional(),
  typical_visits: count,
  steps: z.array(mouthStep),
  recovery: z.array(z.string()),
}) satisfies z.ZodType<C.MouthTreatment>;

export const mouthWork = z.object({
  finding: z.string(),
  material: z.string().exactOptional(),
  origin: z.string(),
  done_on: day.exactOptional(),
  today: z.boolean().exactOptional(),
}) satisfies z.ZodType<C.MouthWork>;

export const mouthDetails = z.object({
  caries_depth: z.string().exactOptional(),
  infection: z.string().exactOptional(),
  bleeding: z.boolean().exactOptional(),
  pocket_mm: count.exactOptional(),
  mobility: z.number().int().min(0).exactOptional(),
  condition_on: day.exactOptional(),
  eruption: z.string().exactOptional(),
  angulation: z.string().exactOptional(),
}) satisfies z.ZodType<C.MouthDetails>;

export const mouthTooth = z.object({
  tooth: count,
  finding: z.string().exactOptional(),
  finding_on: day.exactOptional(),
  surfaces: z.array(z.string()).exactOptional(),
  material: z.string().exactOptional(),
  health: z.string().exactOptional(),
  treat_within_months: count.exactOptional(),
  today: z.string().exactOptional(),
  planned: z.boolean().exactOptional(),
  recommended: z.boolean().exactOptional(),
  recommended_on: day.exactOptional(),
  sitting: count.exactOptional(),
  work: z.array(mouthWork).exactOptional(),
  problems: z.array(z.string()).exactOptional(),
  problems_on: z.array(day).exactOptional(),
  details: mouthDetails.exactOptional(),
  treatments: z.array(mouthTreatment).exactOptional(),
}) satisfies z.ZodType<C.MouthTooth>;

export const mouthPosition = z.object({
  quadrant: count,
  index: count,
  tooth: count,
  shown: z.string(),
  other: z.object({ tooth: count, finding: z.string() }).exactOptional(),
}) satisfies z.ZodType<C.MouthPosition>;

/** `GET /api/v1/visits/{id}/mouth`, and the visit page's `chart`. */
export const mouthSnapshot = z.object({
  story_version: count,
  dentition: z.string(),
  positions: z.array(mouthPosition),
  teeth: z.array(mouthTooth),
  focus: z.array(count),
  next_visit: day.exactOptional(),
}) satisfies z.ZodType<C.MouthSnapshot>;
export type MouthSnapshot = z.output<typeof mouthSnapshot>;

export const presentLifespan = z.object({
  words: z.string(),
  why: z.string().exactOptional(),
  source: z.string().exactOptional(),
  source_quote: z.string().exactOptional(),
}) satisfies z.ZodType<C.PresentLifespan>;

export const presentOption = z.object({
  key: z.string(),
  label: z.string(),
  summary: z.string(),
  looks_like: z.string(),
  visits: z.object({ min: count, max: count }) satisfies z.ZodType<C.PresentRange>,
  finish: (z.object({ min: count, max: count, unit: z.string() }) satisfies z.ZodType<C.PresentFinish>).exactOptional(),
  look: z.string(),
  lifespan: presentLifespan.exactOptional(),
  comfort: z.string(),
  suggested: z.boolean().exactOptional(),
}) satisfies z.ZodType<C.PresentOption>;

export const presentWaitStage = z.object({ stage: z.string(), words: z.string() }) satisfies z.ZodType<C.PresentWaitStage>;

export const presentSituation = z.object({
  key: z.string(),
  tooth: count,
  title: z.string(),
  from_plan: z.boolean().exactOptional(),
  if_wait: z.array(presentWaitStage).exactOptional(),
  options: z.array(presentOption),
}) satisfies z.ZodType<C.PresentSituation>;

/** `GET /api/v1/visits/{id}/present`: the studio layer (usual options for the recorded situations). */
export const presentPrice = z.object({ option_key: z.string(), from_paise: z.number() }) satisfies z.ZodType<C.PresentPrice>;
export const presentMaterialPrice = z.object({
  procedure: z.string(),
  material: z.string(),
  from_paise: z.number(),
}) satisfies z.ZodType<C.PresentMaterialPrice>;
export const presentStudio = z.object({
  situations: z.array(presentSituation),
  prices: z.array(presentPrice).exactOptional(),
  material_prices: z.array(presentMaterialPrice).exactOptional(),
}) satisfies z.ZodType<C.PresentStudio>;
/** `GET/PUT /api/v1/settings/present`: whether prices may show and which price-list code each option part maps to. */
export const presentSettings = z.object({
  show_prices: z.boolean(),
  price_map: z.record(z.string(), z.string()),
}) satisfies z.ZodType<C.PresentSettingsBody>;
export type PresentSettings = z.output<typeof presentSettings>;
/** One option discussed, in `GET/POST /api/v1/visits/{id}/present-discussions`. */
export const discussedOption = z.object({
  key: z.string(),
  material: z.string().nullable().exactOptional(),
  preferred: z.boolean().exactOptional(),
  from_paise: z.number().int().nullable().exactOptional(),
}) satisfies z.ZodType<C.DiscussedOptionBody>;
/** What the doctor and patient discussed for one situation (Show patient, "What we discussed"). */
export const presentDiscussion = z.object({
  id: z.string(),
  tooth: z.number().int().nullable().exactOptional(),
  situation: z.string(),
  options: z.array(discussedOption),
  send_to_patient: z.boolean(),
  supersedes_id: z.string().nullable().exactOptional(),
  created_at: timestamp,
}) satisfies z.ZodType<C.Discussion>;
export const presentDiscussionList = z.object({ discussions: z.array(presentDiscussion) }) satisfies z.ZodType<C.DiscussionList>;
export type PresentDiscussion = z.output<typeof presentDiscussion>;
export type PresentDiscussionList = z.output<typeof presentDiscussionList>;
/** A tooth pinned on an X-ray or photo, as fractions of the image in its own orientation. */
export const imagePin = z.object({ tooth: z.number().int(), x: z.number(), y: z.number(), label: optionalText }) satisfies z.ZodType<C.ImagePin>;
export const imagePins = z.object({ pins: z.array(imagePin) }) satisfies z.ZodType<C.ImagePins>;
export type ImagePin = z.output<typeof imagePin>;
export type ImagePins = z.output<typeof imagePins>;
/** A patient's saved tooth colour in the Painted smile, 0 (lightest) to 100 (deepest); null when never saved. */
export const smileShade = z.object({ shade: z.number().int().nullable() }) satisfies z.ZodType<C.SmileShade>;
export type SmileShade = z.output<typeof smileShade>;
/** Body of `POST /api/v1/visits/{id}/present-discussions`. */
export type NewPresentDiscussion = C.SaveDiscussionBody;
/** Body of `POST .../present-discussions/{did}/entered-in-error`. */
export type DiscussionInError = C.DiscussionInError;
export type PresentPrice = z.output<typeof presentPrice>;
export type PresentStudio = z.output<typeof presentStudio>;
export type PresentSituation = z.output<typeof presentSituation>;
export type PresentOption = z.output<typeof presentOption>;

/** One option of a ticked "Options we discussed" row, in the patient's words; a price only when the clinic shows prices. */
export const storyDiscussedOption = z.object({
  label: z.string(),
  summary: z.string(),
  looks_like: z.string(),
  comfort: z.string(),
  material: z.string().nullable().exactOptional(),
  preferred: z.boolean(),
  from_paise: z.number().int().nullable().exactOptional(),
});
export const storyDiscussed = z.object({
  title: z.string(),
  tooth: z.number().int().nullable().exactOptional(),
  options: z.array(storyDiscussedOption),
});
export type StoryDiscussed = z.output<typeof storyDiscussed>;

/** `GET /api/v1/visits/{id}/story`: the patient's video data (section 1.7). No patient name. */
export const visitStory = z.object({
  story_version: count,
  visit_number: z.string(),
  visited_on: day,
  clinic_name: z.string(),
  next_visit: day.exactOptional(),
  chart: mouthSnapshot,
  /** The ticked "Options we discussed" rows, same as the visit page's; the video draws them when present. */
  discussed: z.array(storyDiscussed).exactOptional(),
}) satisfies z.ZodType<C.VisitStory>;
export type VisitStory = z.output<typeof visitStory>;

// Patient files (M4) ------------------------------------------------------------------------------

export const attachmentList = z.object({ items: z.array(attachment) }) satisfies z.ZodType<C.AttachmentList>;
export type AttachmentPage = z.output<typeof attachmentList>;

export const downloadLink = z.object({ url: z.string().min(1), expires_at: timestamp }) satisfies z.ZodType<C.DownloadLink>;
export type DownloadLink = z.output<typeof downloadLink>;

// Onboarding: registration, applications, clinic detail (M2.5) ------------------------------------

export const applicationId = z.string().min(1).brand<"ApplicationId">();
export type ApplicationId = z.output<typeof applicationId>;

/** Body of `POST /api/v1/registrations`. */
export type NewRegistration = C.NewRegistration;

export const registrationReceived = z.object({ status: z.string(), message: z.string() }) satisfies z.ZodType<C.RegistrationReceived>;
export type RegistrationReceived = z.output<typeof registrationReceived>;

export const applicationStatus = z.enum(["pending", "approved", "rejected"]) satisfies z.ZodType<C.ApplicationStatus>;
export type ApplicationStatus = z.output<typeof applicationStatus>;

export const application = z.object({
  id: applicationId,
  clinic_name: z.string(),
  city: z.string(),
  specialty: z.string(),
  contact_name: z.string(),
  email: z.string(),
  phone: optionalText,
  message: optionalText,
  status: z.string(),
  submissions: z.number().int(),
  clinic_id: clinicId.nullable().exactOptional(),
  decided_at: optionalTimestamp,
  decided_by: optionalText,
  decision_reason: optionalText,
  created_at: timestamp,
  updated_at: timestamp,
}) satisfies z.ZodType<C.Application>;
export type Application = z.output<typeof application>;

export const staffSupportGrant = z.object({
  id: z.string(),
  access: z.string(),
  clinic_id: z.string(),
  clinic_name: z.string(),
  slug: z.string(),
  portal_host: optionalText,
  reason: z.string(),
  starts_at: z.string(),
  ends_at: z.string(),
  status: z.string(),
  granted_by: z.string(),
}) satisfies z.ZodType<C.StaffSupportGrant>;
export type StaffSupportGrant = z.output<typeof staffSupportGrant>;
export const staffSupportGrants = z.object({ items: z.array(staffSupportGrant) }) satisfies z.ZodType<C.StaffSupportGrants>;
export type StaffSupportGrants = z.output<typeof staffSupportGrants>;

export const applications = z.object({ items: z.array(application) }) satisfies z.ZodType<C.Applications>;
export type Applications = z.output<typeof applications>;

/** Body of `POST /api/v1/console/applications/{id}/approve`. */
export type ApproveApplication = C.ApproveApplication;

export const approvedApplication = z.object({
  clinic_id: clinicId,
  slug: z.string().min(1),
  portal_host: z.string().min(1),
  invitation_id: invitationId,
  invite_link: z.string().min(1),
  invite_expires_at: timestamp,
  account_ready: z.boolean(),
}) satisfies z.ZodType<C.ApprovedApplication>;
export type ApprovedApplication = z.output<typeof approvedApplication>;

/** Body of `POST /api/v1/console/applications/{id}/reject`. */
export type RejectApplication = C.RejectApplication;

export const clinicMemberStatus = z.enum(["invited", "active", "suspended", "left"]) satisfies z.ZodType<C.ClinicMemberStatus>;
export type ClinicMemberStatus = z.output<typeof clinicMemberStatus>;

export const clinicMember = z.object({
  membership_id: membershipId,
  display_name: z.string(),
  email: optionalText,
  role_key: z.string(),
  role_name: z.string(),
  status: z.string(),
  joined_at: optionalTimestamp,
}) satisfies z.ZodType<C.ClinicMember>;
export type ClinicMember = z.output<typeof clinicMember>;

export const clinicInvitation = z.object({
  id: invitationId,
  email: optionalText,
  role_key: z.string(),
  role_name: z.string(),
  expires_at: timestamp,
  created_at: timestamp,
}) satisfies z.ZodType<C.ClinicInvitation>;
export type ClinicInvitation = z.output<typeof clinicInvitation>;

export const clinicDetail = z.object({
  id: clinicId,
  slug: z.string().min(1),
  name: z.string(),
  specialty: z.string(),
  status: clinicStatus,
  timezone: z.string().min(1),
  created_at: timestamp,
  hosts: z.array(z.string()),
  address_status: addressStatus.nullable().exactOptional(),
  address_error: optionalText,
  active_members: count,
  patients: count,
  pending_invitations: count,
  whatsapp_phone_number_id: optionalText,
  members: z.array(clinicMember),
  invitations: z.array(clinicInvitation),
}) satisfies z.ZodType<C.ClinicDetail>;
export type ClinicDetail = z.output<typeof clinicDetail>;

/** Body of `POST /api/v1/console/clinics/{id}/invitations`. */
export type NewClinicInvitation = C.NewClinicInvitation;

export const clinicInvited = z.object({
  id: invitationId,
  email: z.string(),
  role_key: z.string(),
  invite_link: z.string().min(1),
  expires_at: timestamp,
  account_ready: z.boolean(),
}) satisfies z.ZodType<C.ClinicInvited>;
export type ClinicInvited = z.output<typeof clinicInvited>;

/** A clinic's own WhatsApp number (Meta's phone number id); null means the shared Sakalya number. */
export const clinicWhatsappNumber = z.object({
  phone_number_id: z.string().nullable(),
}) satisfies z.ZodType<C.ClinicWhatsappNumber>;
export type ClinicWhatsappNumber = z.output<typeof clinicWhatsappNumber>;

export const resentOwnerInvitation = z.object({
  id: invitationId,
  email: z.string(),
  invite_link: z.string().min(1),
  expires_at: timestamp,
}) satisfies z.ZodType<C.ResentOwnerInvitation>;
export type ResentOwnerInvitation = z.output<typeof resentOwnerInvitation>;

/** How the owner's invitation email went: never the address, link or body. */
export const ownerInvitationDelivery = z.object({
  status: z.enum(["not_queued", "pending", "sent", "failed", "not_sent"]),
  provider: optionalText,
  attempts: count,
  last_error: optionalText,
  queued_at: optionalTimestamp,
  sent_at: optionalTimestamp,
}) satisfies z.ZodType<C.OwnerInvitationDelivery>;
export type OwnerInvitationDelivery = z.output<typeof ownerInvitationDelivery>;

// Billing (M5) --------------------------------------------------------------------------------

export const drugId = z.string().min(1).brand<"DrugId">();
export type DrugId = z.output<typeof drugId>;

export const drug = z.object({
  id: drugId,
  generic_name: z.string(),
  brand_name: optionalText,
  form: z.string(),
  strength: z.string(),
  default_dose: z.string(),
  default_frequency: z.string(),
  default_timing: optionalText,
  default_duration_days: count.nullable().exactOptional(),
}) satisfies z.ZodType<C.Drug>;
export type Drug = z.output<typeof drug>;

export const drugList = z.object({ items: z.array(drug) }) satisfies z.ZodType<C.DrugList>;
export type DrugList = z.output<typeof drugList>;

/** Body of `POST /api/v1/drugs/search`. */
export type DrugSearch = C.DrugSearch;

export const priceItemId = z.string().min(1).brand<"PriceItemId">();
export type PriceItemId = z.output<typeof priceItemId>;

export const priceItem = z.object({
  id: priceItemId,
  name: z.string(),
  code: optionalText,
  category: optionalText,
  treatment_code: optionalText,
  price_paise: paise,
  taxable: z.boolean(),
  gst_rate: z.number().int(),
  sac_hsn: optionalText,
  active: z.boolean(),
}) satisfies z.ZodType<C.PriceItem>;
export type PriceItem = z.output<typeof priceItem>;

export const priceItemList = z.object({ items: z.array(priceItem) }) satisfies z.ZodType<C.PriceItemList>;
export type PriceItemPage = z.output<typeof priceItemList>;

/** Body of `POST`/`PATCH /api/v1/price-items`. */
export type PriceItemValues = C.PriceItemValues;

export const patientRef = z.object({ id: patientId, name: z.string(), number: patientNumber }) satisfies z.ZodType<C.PatientRef>;
export type PatientRef = z.output<typeof patientRef>;

/** Body of a void with a reason: `POST /invoices/{id}/void`, `POST /payments/{id}/void`. */
export type Reason = C.Reason;

export const invoiceId = z.string().min(1).brand<"InvoiceId">();
export type InvoiceId = z.output<typeof invoiceId>;

export const invoiceStatus = z.enum(["draft", "issued", "void"]) satisfies z.ZodType<C.InvoiceStatus>;
export type InvoiceStatus = z.output<typeof invoiceStatus>;

export const invoiceLine = z.object({
  line_no: z.number().int(),
  description: z.string(),
  price_item_id: priceItemId.nullable().exactOptional(),
  procedure_id: procedureId.nullable().exactOptional(),
  quantity: z.number().int(),
  unit_price_paise: paise,
  discount_paise: paise,
  /** An offer or referral code's share: on top of `discount_paise` on a draft, already in it once issued. */
  promo_discount_paise: paise,
  gst_rate: z.number().int(),
  sac_hsn: optionalText,
  /** The tooth and treatment it charges for, when given (newer servers). */
  tooth: z.number().int().nullable().exactOptional(),
  treatment_code: optionalText,
  taxable_paise: paise,
  cgst_paise: paise,
  sgst_paise: paise,
  igst_paise: paise,
  total_paise: paise,
}) satisfies z.ZodType<C.InvoiceLine>;
export type InvoiceLine = z.output<typeof invoiceLine>;

export const upiLink = z.object({
  uri: z.string(),
  qr_data: z.string(),
  upi_id: z.string(),
  payee_name: z.string(),
  invoice_number: z.string(),
  amount_paise: paise,
}) satisfies z.ZodType<C.UpiLink>;
export type UpiLink = z.output<typeof upiLink>;

export const collectUpi = z.object({
  uri: z.string(),
  qr_data: z.string(),
  upi_id: z.string(),
  payee_name: z.string(),
}) satisfies z.ZodType<C.CollectUpi>;
export type CollectUpi = z.output<typeof collectUpi>;

/** A line a visit's bill starts from: send `tooth` and `treatment_code` back on the bill's line. */
export const suggestedLine = z.object({
  kind: z.string(),
  description: z.string(),
  tooth: z.number().int().nullable().exactOptional(),
  treatment_code: optionalText,
  quantity: z.number().int(),
  unit_price_paise: paise.nullable().exactOptional(),
  list_price_paise: paise.nullable().exactOptional(),
  price_item_id: priceItemId.nullable().exactOptional(),
  procedure_id: procedureId.nullable().exactOptional(),
  gst_rate: z.number().int(),
  billed_before_paise: paise.nullable().exactOptional(),
}) satisfies z.ZodType<C.SuggestedLine>;
export type SuggestedLine = z.output<typeof suggestedLine>;

export const billSuggestion = z.object({ lines: z.array(suggestedLine) }) satisfies z.ZodType<C.BillSuggestion>;
export type BillSuggestion = z.output<typeof billSuggestion>;

/** What the Collect action shows: who pays, the bill's number (absent for a draft), what it comes to and what is left, and the UPI link when the clinic has a UPI ID. */
export const collectSummary = z.object({
  invoice_id: z.string(),
  number: optionalText,
  patient: patientRef,
  status: z.string(),
  total_paise: paise,
  balance_paise: paise,
  upi: collectUpi.nullable().exactOptional(),
}) satisfies z.ZodType<C.CollectSummary>;
export type CollectSummary = z.output<typeof collectSummary>;

/** The use of an offer or referral code on a bill; never the code itself. `purpose` and `status` are plain strings. */
export const invoicePromo = z.object({
  code_id: z.string(),
  purpose: z.string(),
  status: z.string(),
  discount_paise: paise,
}) satisfies z.ZodType<C.InvoicePromo>;
export type InvoicePromo = z.output<typeof invoicePromo>;

/** A code as staff see it (`K7QM-4XRD`). Never put it in a URL or a log. */
export const issuedCode = z.object({
  id: z.string(),
  code: z.string(),
  purpose: z.string(),
  kind: z.string(),
  value: z.number().int(),
  max_discount_paise: paise.nullable().exactOptional(),
  valid_to: z.string(),
  applies_to: z.record(z.string(), z.unknown()).nullable().exactOptional(),
}) satisfies z.ZodType<C.IssuedCode>;
export type IssuedCode = z.output<typeof issuedCode>;

/** The clinic's offer presets, bounded by the caller's caps. */
export const offerPresets = z.object({
  offer_enabled: z.boolean(),
  offer_kind: z.string(),
  offer_value: z.number().int(),
  offer_valid_days: z.number().int(),
  offer_max_discount_paise: paise.nullable().exactOptional(),
  referral_enabled: z.boolean(),
  referral_kind: z.string(),
  referral_value: z.number().int(),
  referral_max_discount_paise: paise,
  referral_valid_days: z.number().int(),
  max_percent_bps: z.number().int(),
  max_fixed_paise: paise,
  max_valid_days: z.number().int(),
}) satisfies z.ZodType<C.OfferPresets>;
export type OfferPresets = z.output<typeof offerPresets>;

/** `GET`/`POST /api/v1/visits/{id}/offers`. */
export const visitOffers = z.object({
  patient_offer: issuedCode.nullable().exactOptional(),
  referral: issuedCode.nullable().exactOptional(),
  presets: offerPresets,
}) satisfies z.ZodType<C.VisitOffers>;
export type VisitOffers = z.output<typeof visitOffers>;

/** `GET /api/v1/patients/{id}/offers`: live codes, each with the visit check for the bill asked about. */
export const patientOffers = z.object({
  codes: z.array(
    z.object({
      offer: issuedCode,
      eligible: z.boolean(),
      reason: optionalText,
    }) satisfies z.ZodType<C.PatientCode>,
  ),
}) satisfies z.ZodType<C.PatientOffers>;
export type PatientOffers = z.output<typeof patientOffers>;

const offerKind = z.enum(["percent_bps", "fixed"]);
const offerCaps = z.object({ max_percent_bps: z.number().int(), max_fixed_paise: paise, max_valid_days: z.number().int(), max_discount_paise: paise });
const roleCaps = z.object({ role_id: z.string(), max_percent_bps: z.number().int(), max_fixed_paise: paise, max_valid_days: z.number().int(), max_discount_paise: paise });
/** `GET`/`PUT /api/v1/settings/offers`: `org_settings.billing.offers`. The server fills every default on read. */
export const offerSettings = z.object({
  patient_offer: z.object({ enabled: z.boolean(), kind: offerKind, value: z.number().int(), valid_days: z.number().int() }),
  referral: z.object({
    enabled: z.boolean(),
    friend_kind: offerKind,
    friend_value: z.number().int(),
    friend_max_discount_paise: paise,
    valid_days: z.number().int(),
    max_uses: z.number().int(),
    reward: z.object({
      enabled: z.boolean(),
      kind: offerKind,
      value: z.number().int(),
      valid_days: z.number().int(),
      max_per_month: z.number().int(),
      min_bill_paise: paise,
      max_discount_paise: paise,
    }),
  }),
  caps: z.object({ default: offerCaps, owner: offerCaps, by_role: z.array(roleCaps) }),
});
export type OfferSettings = z.output<typeof offerSettings>;

/** Body of `POST /api/v1/visits/{id}/offers`. */
export type NewVisitOffers = C.NewVisitOffers;
/** Body of `POST /api/v1/invoices/{id}/promo`. */
export type ApplyPromoCode = C.ApplyPromoCode;

export const invoice = z.object({
  id: invoiceId,
  status: invoiceStatus,
  number: optionalText,
  patient: patientRef,
  encounter_id: optionalText,
  items: z.array(invoiceLine),
  subtotal_paise: paise,
  discount_paise: paise,
  taxable_paise: paise,
  cgst_paise: paise,
  sgst_paise: paise,
  igst_paise: paise,
  tax_paise: paise,
  round_off_paise: paise,
  total_paise: paise,
  paid_paise: paise,
  balance_paise: paise,
  payment_state: z.string().nullable().exactOptional(),
  methods: z.array(z.string()),
  notes: optionalText,
  place_of_supply: optionalText,
  doc_type: optionalText,
  recipient: z.record(z.string(), z.unknown()).nullable().exactOptional(),
  supplier: z.record(z.string(), z.unknown()).nullable().exactOptional(),
  replaces_invoice_id: invoiceId.nullable().exactOptional(),
  void_reason: optionalText,
  voided_at: optionalTimestamp,
  created_at: timestamp,
  issued_at: optionalTimestamp,
  promo: invoicePromo.exactOptional(),
}) satisfies z.ZodType<C.Invoice>;
export type Invoice = z.output<typeof invoice>;

export const invoiceList = z.object({ items: z.array(invoice) }) satisfies z.ZodType<C.InvoiceList>;
export type InvoicePage = z.output<typeof invoiceList>;

/** A line on `NewInvoice`/`InvoiceEdit`: from a price list entry, or free text. */
export type InvoiceLineInput = C.InvoiceLineInput;
/** Body of `POST /api/v1/invoices`. */
export type NewInvoice = C.NewInvoice;
/** Body of `PATCH /api/v1/invoices/{id}`. */
export type InvoiceEdit = C.InvoiceEdit;

export const paymentId = z.string().min(1).brand<"PaymentId">();
export type PaymentId = z.output<typeof paymentId>;

export const paymentMethod = z.enum(["cash", "upi", "card", "bank"]) satisfies z.ZodType<C.PaymentMethod>;
export type PaymentMethod = z.output<typeof paymentMethod>;

export const allocation = z.object({ invoice_id: invoiceId, amount_paise: paise }) satisfies z.ZodType<C.Allocation>;
export type Allocation = z.output<typeof allocation>;

export const payment = z.object({
  id: paymentId,
  number: z.string(),
  status: z.string(),
  patient: patientRef,
  method: z.string(),
  amount_paise: paise,
  allocated_paise: paise,
  unallocated_paise: paise,
  allocations: z.array(allocation),
  reference: optionalText,
  received_at: timestamp,
  void_reason: optionalText,
  attachment_id: z.string().min(1).nullable().exactOptional(),
}) satisfies z.ZodType<C.Payment>;
export type Payment = z.output<typeof payment>;

export const paymentList = z.object({ items: z.array(payment) }) satisfies z.ZodType<C.PaymentList>;
export type PaymentPage = z.output<typeof paymentList>;

/** Body of `POST /api/v1/payments`; sent with an `Idempotency-Key` header. */
export type NewPayment = C.NewPayment;

export const methodAmountItem = z.object({ method: z.string(), amount_paise: paise, payments: count }) satisfies z.ZodType<C.MethodAmountItem>;
export type MethodAmountItem = z.output<typeof methodAmountItem>;

export const dayTotal = z.object({
  date,
  amount_paise: paise,
  payments: count,
  by_method: z.array(methodAmountItem),
}) satisfies z.ZodType<C.DayTotal>;
export type DayTotal = z.output<typeof dayTotal>;

export const methodTotal = z.object({
  method: z.string(),
  amount_paise: paise,
  payments: count,
  share_bps: z.number().int(),
}) satisfies z.ZodType<C.MethodTotal>;
export type MethodTotal = z.output<typeof methodTotal>;

export const mixItem = z.object({ category: z.string(), amount_paise: paise, share_bps: z.number().int() }) satisfies z.ZodType<C.MixItem>;
export type MixItem = z.output<typeof mixItem>;

export const periodTotals = z.object({
  from: date,
  to: date,
  collected_paise: paise,
  payments: count,
  by_method: z.array(methodTotal),
  invoiced_paise: paise,
  invoices: count,
  discount_paise: paise,
}) satisfies z.ZodType<C.PeriodTotals>;
export type PeriodTotals = z.output<typeof periodTotals>;

export const collections = z.object({
  from: date,
  to: date,
  collected_paise: paise,
  invoiced_paise: paise,
  discount_paise: paise,
  outstanding_paise: paise,
  invoices: count,
  payments: count,
  by_day: z.array(dayTotal),
  by_week: z.array(dayTotal),
  by_method: z.array(methodTotal),
  revenue_mix: z.array(mixItem),
  previous: periodTotals.nullable().exactOptional(),
}) satisfies z.ZodType<C.Collections>;
export type Collections = z.output<typeof collections>;

export const agingBuckets = z.object({
  "0_30": count,
  "31_60": count,
  "61_90": count,
  "90_plus": count,
}) satisfies z.ZodType<C.AgingBuckets>;
export type AgingBuckets = z.output<typeof agingBuckets>;

export const pendingItem = z.object({
  invoice_id: invoiceId,
  number: optionalText,
  patient: patientRef,
  total_paise: paise,
  paid_paise: paise,
  balance_paise: paise,
  issued_at: optionalTimestamp,
  age_days: z.number().int(),
  bucket: z.string(),
}) satisfies z.ZodType<C.PendingItem>;
export type PendingItem = z.output<typeof pendingItem>;

export const pendingReport = z.object({
  outstanding_paise: paise,
  patients: count,
  buckets: agingBuckets,
  items: z.array(pendingItem),
}) satisfies z.ZodType<C.PendingReport>;
export type PendingReport = z.output<typeof pendingReport>;

export const todayMoney = z.object({
  date,
  collected_paise: paise,
  collected_this_month_paise: paise,
  invoiced_paise: paise,
  invoices_today: count,
  payments_today: count,
  pending_dues_paise: paise,
  pending_dues_patients: count,
  pending: z.array(pendingItem),
  revenue_mix: z.array(mixItem),
  upi_share_bps: z.number().int(),
  month_target_paise: paise.nullable().exactOptional(),
  month_collected_paise: paise,
}) satisfies z.ZodType<C.TodayMoney>;
export type TodayMoney = z.output<typeof todayMoney>;

// Expenses and Analytics ---------------------------------------------------------------------

export const expenseId = z.string().min(1).brand<"ExpenseId">();
export type ExpenseId = z.output<typeof expenseId>;

/** The system categories; stock deliveries count as `material` in analytics automatically. */
export const expenseCategory = z.enum(["salary", "material", "electricity", "lab", "rent", "other"]) satisfies z.ZodType<C.ExpenseCategory>;
export type ExpenseCategory = z.output<typeof expenseCategory>;
export const EXPENSE_CATEGORIES = expenseCategory.options;

export const expenseBill = z.object({
  mime_type: z.string(),
  size_bytes: z.number().int(),
  file_name: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.ExpenseBill>;
export type ExpenseBill = z.output<typeof expenseBill>;

export const expense = z.object({
  id: expenseId,
  category: expenseCategory,
  category_name: z.string(),
  spent_on: date,
  amount_paise: paise,
  note: optionalText,
  /** `cash`, `upi`, `card` or `bank`; absent (or null) when not recorded. */
  method: z.string().nullable().exactOptional(),
  /** The bill photo; absent (or null) when none was attached. */
  bill: expenseBill.nullable().exactOptional(),
  status: z.string(),
  recorded_by: membershipId,
  created_at: timestamp,
  void_reason: optionalText,
  voided_at: optionalTimestamp,
  /** The recurring expense that recorded it; absent for one recorded by hand. */
  recurring_expense_id: z.string().min(1).brand<"RecurringExpenseId">().nullable().exactOptional(),
}) satisfies z.ZodType<C.Expense>;
export type Expense = z.output<typeof expense>;

export const expenseList = z.object({ items: z.array(expense) }) satisfies z.ZodType<C.ExpenseList>;
export type ExpenseList = z.output<typeof expenseList>;

/** Body of `POST /api/v1/expenses`. */
export type NewExpense = C.NewExpense;

export const recurringExpenseId = z.string().min(1).brand<"RecurringExpenseId">();
export type RecurringExpenseId = z.output<typeof recurringExpenseId>;

export const recurringCadence = z.enum(["monthly", "weekly"]) satisfies z.ZodType<C.RecurringCadence>;
export type RecurringCadence = z.output<typeof recurringCadence>;

export const recurringExpenseStatus = z.enum(["active", "paused", "stopped", "ended"]) satisfies z.ZodType<C.RecurringExpenseStatus>;
export type RecurringExpenseStatus = z.output<typeof recurringExpenseStatus>;

/** Rent, a salary or another expense recorded every month or week. */
export const recurringExpense = z.object({
  id: recurringExpenseId,
  category: expenseCategory,
  category_name: z.string(),
  amount_paise: paise,
  /** `cash`, `upi`, `card` or `bank`; absent when not recorded. */
  method: z.string().nullable().exactOptional(),
  note: optionalText,
  cadence: recurringCadence,
  /** 1 to 31 for a monthly one (a shorter month uses its last day); absent for weekly. */
  day_of_month: z.number().int().nullable().exactOptional(),
  /** 1 (Monday) to 7 for a weekly one; absent for monthly. */
  weekday: z.number().int().nullable().exactOptional(),
  starts_on: date,
  ends_on: date.nullable(),
  next_due_on: date,
  status: recurringExpenseStatus,
  recorded_by: membershipId,
  created_at: timestamp,
}) satisfies z.ZodType<C.RecurringExpense>;
export type RecurringExpense = z.output<typeof recurringExpense>;

export const recurringExpenseList = z.object({ items: z.array(recurringExpense) }) satisfies z.ZodType<C.RecurringExpenseList>;
export type RecurringExpenseList = z.output<typeof recurringExpenseList>;

/** Body of `POST /api/v1/recurring-expenses`. */
export type NewRecurringExpense = C.NewRecurringExpense;
/** Body of `PATCH /api/v1/recurring-expenses/{id}`: fields left out stay; `null` clears. */
export type RecurringExpenseChange = C.RecurringExpenseChange;

export const analyticsBucket = z.enum(["month", "week", "day"]) satisfies z.ZodType<C.AnalyticsBucket>;
export type AnalyticsBucket = z.output<typeof analyticsBucket>;

const chairUtilization = z.object({
  room_id: roomId,
  booked_minutes: count,
  open_minutes: count,
  appointments: count,
  utilization_bps: count,
}) satisfies z.ZodType<C.ChairUtilization>;
export type ChairUtilization = z.output<typeof chairUtilization>;

const categorySpend = z.object({ category: expenseCategory, amount_paise: paise }) satisfies z.ZodType<C.CategorySpend>;
export type CategorySpend = z.output<typeof categorySpend>;

const keyCount = z.object({ key: z.string(), count }) satisfies z.ZodType<C.KeyCount>;
export type KeyCount = z.output<typeof keyCount>;

const analyticsBucketRow = z.object({
  start: date,
  first_day: date,
  last_day: date,
  chair_utilization: z.array(chairUtilization),
  income_paise: paise.nullable().exactOptional(),
  payments: count.nullable().exactOptional(),
  expenses_paise: paise.nullable().exactOptional(),
  expenses: z.array(categorySpend).nullable().exactOptional(),
  stock_purchases_paise: paise.nullable().exactOptional(),
  patients: z.object({ new: count, returning: count }) satisfies z.ZodType<C.PatientMix>,
}) satisfies z.ZodType<C.AnalyticsBucketRow>;
export type AnalyticsBucketRow = z.output<typeof analyticsBucketRow>;

export const analytics = z.object({
  from: date,
  to: date,
  bucket: analyticsBucket,
  open_minutes_per_day: count,
  money_visible: z.boolean(),
  chairs: z.array(
    z.object({ id: roomId, name: z.string(), uses_clinic_hours: z.boolean().default(false) }) satisfies z.ZodType<C.AnalyticsChair>,
  ),
  buckets: z.array(analyticsBucketRow),
  patients: z.object({
    age_bands: z.array(keyCount),
    sex: z.array(keyCount).default([]),
    visit_kinds: z.array(keyCount),
    referral_sources: z.array(keyCount),
  }) satisfies z.ZodType<C.PatientBreakdown>,
  procedures_by_category: z
    .array(
      z.object({ key: z.string(), count: count, amount_paise: paise.nullable().exactOptional() }) satisfies z.ZodType<C.ProcedureCategory>,
    )
    .default([]),
  occupancy: z
    .object({
      by_chair_hour: z.array(
        z.object({
          room_id: roomId,
          hour: z.number().int().min(0).max(23),
          booked_minutes: count,
          appointments: count,
        }) satisfies z.ZodType<C.ChairHour>,
      ),
      by_weekday_hour: z.array(
        z.object({
          weekday: z.number().int().min(1).max(7),
          hour: z.number().int().min(0).max(23),
          booked_minutes: count,
          appointments: count,
        }) satisfies z.ZodType<C.WeekdayHour>,
      ),
    })
    .default({ by_chair_hour: [], by_weekday_hour: [] }) satisfies z.ZodType<C.Occupancy>,
  chair_time: z
    .object({ treatment: count, consult: count, admin: count })
    .default({ treatment: 0, consult: 0, admin: 0 }) satisfies z.ZodType<C.ChairTimeSplit>,
  visit_sources: z.object({ booked: count, walk_in: count }).default({ booked: 0, walk_in: 0 }) satisfies z.ZodType<C.VisitSources>,
  busy_hours: z.array(
    z.object({ weekday: z.number().int().min(1).max(7), hour: z.number().int().min(0).max(23), visits: count }) satisfies z.ZodType<C.BusyHour>,
  ),
  lab_turnaround: z.object({
    orders_received: count,
    average_days: z.number().min(0).nullable().exactOptional(),
  }) satisfies z.ZodType<C.LabTurnaround>,
  doctors: z
    .array(
      z.object({
        practitioner_id: z.string(),
        name: z.string(),
        patients_seen: count,
        procedures_done: count,
        billed_paise: paise.nullable().exactOptional(),
        collected_paise: paise.nullable().exactOptional(),
      }) satisfies z.ZodType<C.DoctorPerformance>,
    )
    .exactOptional(),
}) satisfies z.ZodType<C.Analytics>;
export type Analytics = z.output<typeof analytics>;

/** Offer analytics: counts and paise only, no codes and no patients. */
export const offerReport = z.object({
  from: date,
  to: date,
  by_purpose: z.array(
    z.object({
      purpose: z.string(),
      issued: count,
      redeemed: count,
      reversed: count,
      discount_paise: paise,
      revenue_paise: paise.nullable().exactOptional(),
    }) satisfies z.ZodType<C.OfferPurposeReport>,
  ),
  new_patients_referred: count,
  by_issuer: z.array(
    z.object({ membership_id: membershipId, issued: count, redeemed: count, overrides: count }) satisfies z.ZodType<C.OfferIssuerReport>,
  ),
}) satisfies z.ZodType<C.OfferReport>;
export type OfferReport = z.output<typeof offerReport>;

// Prescriptions (M5) ----------------------------------------------------------------------------

export const prescriptionId = z.string().min(1).brand<"PrescriptionId">();
export type PrescriptionId = z.output<typeof prescriptionId>;

export const prescriptionStatus = z.enum(["draft", "issued", "cancelled"]) satisfies z.ZodType<C.PrescriptionStatus>;
export type PrescriptionStatus = z.output<typeof prescriptionStatus>;

export const alertSeverity = z.enum(["info", "caution", "serious"]) satisfies z.ZodType<C.AlertSeverity>;
export type AlertSeverity = z.output<typeof alertSeverity>;

export const alert = z.object({
  kind: z.string(),
  severity: z.string(),
  message: z.string(),
  line_no: z.number().int().nullable().exactOptional(),
  action: optionalText,
  override_reason: optionalText,
}) satisfies z.ZodType<C.Alert>;
export type Alert = z.output<typeof alert>;

export const rxItem = z.object({
  drug_id: drugId.nullable().exactOptional(),
  drug_name: optionalText,
  form: optionalText,
  strength: optionalText,
  dose: optionalText,
  frequency: optionalText,
  timing: optionalText,
  duration_days: count.nullable().exactOptional(),
  instructions: optionalText,
}) satisfies z.ZodType<C.RxItem>;
export type RxItem = z.output<typeof rxItem>;

/** Body of `POST`/`PATCH` of a draft prescription. */
export type RxValues = C.RxValues;

export const printData = z.object({
  letterhead: z.record(z.string(), z.unknown()),
  doctor: z.record(z.string(), z.unknown()),
  patient: z.record(z.string(), z.unknown()),
  footer: optionalText,
  verify_path: z.string(),
  brand_line: z.string(),
}) satisfies z.ZodType<C.PrintData>;
export type PrintData = z.output<typeof printData>;

export const prescription = z.object({
  id: prescriptionId,
  status: prescriptionStatus,
  number: optionalText,
  patient: patientRef,
  encounter_id: optionalText,
  diagnosis_text: optionalText,
  items: z.array(rxItem),
  advice: optionalText,
  follow_up_on: optionalText,
  language: z.string(),
  alerts: z.array(alert),
  override_reason: optionalText,
  supersedes_id: prescriptionId.nullable().exactOptional(),
  superseded_by: prescriptionId.nullable().exactOptional(),
  cancel_reason: optionalText,
  cancelled_at: optionalTimestamp,
  created_at: timestamp,
  issued_at: optionalTimestamp,
  print: printData.nullable().exactOptional(),
}) satisfies z.ZodType<C.Prescription>;
export type Prescription = z.output<typeof prescription>;

export const patientMessage = z.object({
  status: z.string(),
  reason: optionalText,
  pin: optionalText,
  expires_at: optionalTimestamp,
}) satisfies z.ZodType<C.PatientMessage>;
export type PatientMessage = z.output<typeof patientMessage>;

/** What issuing returns: the prescription and what happened to the patient's copy. */
export const issuedPrescription = prescription.extend({ patient_message: patientMessage }) satisfies z.ZodType<C.IssuedPrescription>;
export type IssuedPrescription = z.output<typeof issuedPrescription>;

export const prescriptionList = z.object({ items: z.array(prescription) }) satisfies z.ZodType<C.PrescriptionList>;
export type PrescriptionPage = z.output<typeof prescriptionList>;

/** Body of `POST /api/v1/prescriptions/{id}/issue`. */
export type IssueRequest = C.IssueRequest;

export const issueBlocked = z.object({ code: z.string(), alerts: z.array(alert) }) satisfies z.ZodType<C.IssueBlocked>;
export type IssueBlocked = z.output<typeof issueBlocked>;

/** Body of `POST /api/v1/patients/{id}/allergy-check`: medicines as they are added. */
export type AllergyCheckRequest = C.AllergyCheckRequest;

/** What the medicines meet in the patient's recorded allergies; empty when nothing matches. */
export const allergyCheck = z.object({ alerts: z.array(alert) }) satisfies z.ZodType<C.AllergyCheck>;
export type AllergyCheck = z.output<typeof allergyCheck>;

/** Body of `POST /api/v1/prescriptions/{id}/cancel`. */
export type CancelRequest = C.CancelRequest;

export const cancelled = z.object({
  cancelled: prescription,
  draft: prescription.nullable().exactOptional(),
}) satisfies z.ZodType<C.Cancelled>;
export type Cancelled = z.output<typeof cancelled>;

export const shareMessage = z.object({
  status: z.string(),
  reason: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.ShareMessage>;
export type ShareMessage = z.output<typeof shareMessage>;

export const shareLink = z.object({
  id: z.string().min(1),
  token: z.string().min(1),
  pin: z.string().min(1),
  expires_at: timestamp,
  /** `whatsapp`, `sms`, `qr` or `link`. Older servers don't send it. */
  channel: z.string().default("link"),
  /** The care message queued for `whatsapp` and `sms`; absent for `qr` and `link`. */
  message: shareMessage.nullable().exactOptional(),
}) satisfies z.ZodType<C.ShareLink>;
export type ShareLink = z.output<typeof shareLink>;

export const recordShare = z.object({
  id: z.string().min(1),
  token: z.string().min(1),
  pin: z.string().min(1),
  expires_at: timestamp,
  record_types: z.array(z.string()),
}) satisfies z.ZodType<C.RecordShare>;
export type RecordShare = z.output<typeof recordShare>;
export type NewRecordShare = C.NewRecordShare;

export const recordShareItem = z.object({
  id: z.string().min(1),
  created_at: timestamp,
  expires_at: timestamp,
  opened_at: optionalTimestamp,
  open_count: z.number().int(),
  record_types: z.array(z.string()),
  /** `usable`, `expired` or `locked`. */
  state: z.string(),
}) satisfies z.ZodType<C.RecordShareItem>;
export type RecordShareItem = z.output<typeof recordShareItem>;

export const recordShares = z.object({ items: z.array(recordShareItem) }) satisfies z.ZodType<C.RecordShares>;
export type RecordShares = z.output<typeof recordShares>;

/** Body of `POST /api/v1/prescriptions/{id}/share` and `POST /api/v1/visits/{id}/share`: both fields optional. */
export type ShareInput = C.ShareRequest;

/** A link to a visit summary: the patient opens it with the PIN at `/shared/{token}/visit`. */
export const visitLink = z.object({
  id: z.string().min(1),
  token: z.string().min(1),
  pin: z.string().min(1),
  expires_at: timestamp,
  channel: z.string(),
}) satisfies z.ZodType<C.VisitLink>;
export type VisitLink = z.output<typeof visitLink>;

/** The doctor's WhatsApp hand-off: the server-built text, a short text with no clinical words (for a web URL), the link and its PIN. Kept in memory only. */
export const visitPatientMessage = z.object({
  phone_e164: z.string(),
  text: z.string(),
  short_text: z.string(),
  /** The text for `whatsapp://` links (no emoji, fits once URL-encoded); null when it can't fit, absent from older servers. */
  desktop_text: z.string().nullable().exactOptional(),
  url: z.string(),
  pin: z.string(),
  expires_at: timestamp,
  auto_sent_at: optionalTimestamp,
  /** `patient` or `guardian`; a plain string, so a later value doesn't break old pages. */
  recipient: z.string(),
}) satisfies z.ZodType<C.VisitPatientMessage>;
export type VisitPatientMessage = z.output<typeof visitPatientMessage>;

/**
 * The Done screen's tick boxes, in order (spec 1.6). Sections stay plain strings on the wire, so a
 * section added later never breaks an old page. `video` is saved but not shown until the video lands.
 */
export const MESSAGE_SECTIONS = ["done", "detail", "found", "plan", "medicines", "care", "offer", "video"] as const;
export type MessageSectionName = (typeof MESSAGE_SECTIONS)[number];

/** The summary as Send would build it, with a stand-in link (`/shared/` + 43 × `x`) and PIN `XXXXXX`. */
export const messagePreview = z.object({ text: z.string() }) satisfies z.ZodType<C.MessagePreview>;
export type MessagePreview = z.output<typeof messagePreview>;

/** The caller's default ticks in this clinic and their hand-off count ("handed to WhatsApp", never "sent"). */
export const messagePrefs = z.object({
  sections: z.array(z.string()),
  handoffs: z.number().int(),
  handoff_days: z.number().int(),
  last_handoff_on: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.MessagePrefs>;
export type MessagePrefs = z.output<typeof messagePrefs>;

/** The caller's saved screen choices; values stay plain strings so an unknown one never breaks the client. */
export const uiPrefs = z.object({
  present_style: z.string(),
  history_view: z.string(),
}) satisfies z.ZodType<C.UiPrefs>;
export type UiPrefs = z.output<typeof uiPrefs>;

export const visitSummary = z.object({
  clinic_name: z.string(),
  patient_name: z.string(),
  visit_number: z.string(),
  visited_on: z.string(),
  doctor_name: z.string().nullable().exactOptional(),
  treatments: z.array(z.object({ name: z.string(), tooth: count.nullable().exactOptional() })),
  follow_up_on: z.string().nullable().exactOptional(),
  booking_path: z.string().nullable().exactOptional(),
  booking_host: z.string().nullable().exactOptional(),
  expires_at: timestamp,
  chief_complaint: z.string().nullable().exactOptional(),
  plan: z
    .array(
      z.object({
        id: z.string().min(1),
        source: z.string(),
        name: z.string(),
        tooth: count.nullable().exactOptional(),
        estimate_paise: paise.nullable().exactOptional(),
      }),
    )
    .nullable()
    .exactOptional(),
  medicines: z
    .array(
      z.object({
        generic: z.string(),
        strength: z.string().nullable().exactOptional(),
        frequency: z.string(),
        timing: z.string().nullable().exactOptional(),
        duration_days: count.nullable().exactOptional(),
      }),
    )
    .nullable()
    .exactOptional(),
  aftercare: z
    .array(z.object({ key: z.string(), title: z.string(), steps: z.array(z.string()), call_if: z.string() }))
    .nullable()
    .exactOptional(),
  clinic_phone: z.string().nullable().exactOptional(),
  practitioner_id: z.string().nullable().exactOptional(),
  /** The mouth snapshot; older servers leave it out. */
  chart: mouthSnapshot.exactOptional(),
}) satisfies z.ZodType<C.VisitSummary>;
export type VisitSummary = z.output<typeof visitSummary>;

export const recall = z.object({
  id: z.string().min(1),
  patient: patientRef,
  kind: z.string(),
  reason: z.string(),
  due_on: z.string(),
  status: z.string(),
  done_at: optionalTimestamp,
}) satisfies z.ZodType<C.Recall>;
export type Recall = z.output<typeof recall>;
export const recallList = z.object({ items: z.array(recall) }) satisfies z.ZodType<C.RecallList>;
export type RecallListPage = z.output<typeof recallList>;

/** Body of `POST /api/v1/visits/{id}/close`: the whole body and each field are optional. */
export type CloseVisitInput = C.CloseRequest;
/** Body of `POST /api/v1/visits/{id}/finish`: the whole body and each field are optional. */
export type FinishVisitInput = C.FinishRequest;

/** A closed visit, with the follow-up and the draft bill closing made (when asked for). */
export const closedVisit = visit.extend({
  follow_up: recall.nullable().exactOptional(),
  invoice: invoice.nullable().exactOptional(),
}) satisfies z.ZodType<C.ClosedVisit>;
export type ClosedVisit = z.output<typeof closedVisit>;

export const finishedVisit = z.object({
  visit,
  signed_note_ids: z.array(z.string()),
  unsigned_note_ids: z.array(z.string()),
  prescription: issuedPrescription.nullable().exactOptional(),
  share: shareLink.nullable().exactOptional(),
  follow_up: recall.nullable().exactOptional(),
  invoice: invoice.nullable().exactOptional(),
}) satisfies z.ZodType<C.FinishedVisit>;
export type FinishedVisit = z.output<typeof finishedVisit>;

export const sharedPreview = z.object({
  resource: z.string(),
  state: z.string(),
  clinic_name: z.string(),
  expires_at: timestamp,
  record_types: z.array(z.string()).nullable().exactOptional(),
}) satisfies z.ZodType<C.SharedPreview>;
export type SharedPreview = z.output<typeof sharedPreview>;

export const sharedRecords = z.object({
  patient_name: z.string(),
  expires_at: timestamp,
  record_types: z.array(z.string()),
  chart: z
    .array(
      z.object({
        effective_at: timestamp,
        elsewhere: z.boolean().exactOptional(),
        finding: z.string().nullable().exactOptional(),
        note: z.string().nullable().exactOptional(),
        surface: z.string().nullable().exactOptional(),
        tooth: z.number().int().nullable().exactOptional(),
      }),
    )
    .nullable()
    .exactOptional(),
  xrays: z
    .array(
      z.object({
        id: z.string(),
        caption: z.string().nullable().exactOptional(),
        label: z.string().nullable().exactOptional(),
        mime_type: z.string(),
        taken_at: timestamp,
        tooth: z.number().int().nullable().exactOptional(),
        url: z.string(),
      }),
    )
    .nullable()
    .exactOptional(),
  bills: z
    .array(
      z.object({
        id: z.string(),
        issued_at: timestamp.nullable().exactOptional(),
        number: z.string().nullable().exactOptional(),
        paid_paise: z.number().int(),
        total_paise: z.number().int(),
      }),
    )
    .nullable()
    .exactOptional(),
}) satisfies z.ZodType<C.SharedRecords>;
export type SharedRecords = z.output<typeof sharedRecords>;

/** Body of `POST /api/v1/shared/{token}/open`. */

export const verification = z.object({
  status: z.string(),
  number: optionalText,
  clinic_name: z.string(),
  issued_on: optionalText,
}) satisfies z.ZodType<C.Verification>;
export type Verification = z.output<typeof verification>;

export const unsubscribed = z.object({ unsubscribed: z.boolean() }) satisfies z.ZodType<C.Unsubscribed>;
export type Unsubscribed = z.output<typeof unsubscribed>;

// Requests -----------------------------------------------------------------------------------

/** Body of `POST /api/v1/patients`. */
export type NewPatient = C.NewPatient;

/** Body of `POST /api/v1/console/clinics`. */
export type NewClinic = C.NewClinic;

/** Body of `POST /api/v1/invitations/accept`. */
export type AcceptInvitation = C.AcceptInvitation;

// Stock --------------------------------------------------------------------------------------

export const supplier = z.object({
  id: supplierId,
  name: z.string(),
  phone: optionalText,
  gstin: optionalText,
  active: z.boolean(),
}) satisfies z.ZodType<C.Supplier>;
export type Supplier = z.output<typeof supplier>;

export const supplierList = z.object({ items: z.array(supplier) }) satisfies z.ZodType<C.SupplierList>;
export type SupplierPage = z.output<typeof supplierList>;

/** Body of `POST`/`PATCH /api/v1/suppliers`. */
export type SupplierValues = C.SupplierValues;

export const inventoryItem = z.object({
  id: inventoryItemId,
  name: z.string(),
  category: optionalText,
  unit: stockUnit,
  reorder_level: count,
  max_level: count.nullable().exactOptional(),
  active: z.boolean(),
}) satisfies z.ZodType<C.InventoryItem>;
export type InventoryItem = z.output<typeof inventoryItem>;

/** Body of `POST`/`PATCH /api/v1/inventory-items`. */
export type InventoryItemValues = C.InventoryItemValues;

export const stockLevel = z.object({
  item: inventoryItem,
  on_hand: count,
  next_expiry: date.nullable().exactOptional(),
  status: stockStatus,
  suggested_order: count.nullable().exactOptional(),
  days_cover: count.nullable().exactOptional(),
  runs_out_on: date.nullable().exactOptional(),
}) satisfies z.ZodType<C.StockLevel>;
export type StockLevel = z.output<typeof stockLevel>;

export const stockInsight = z.object({
  item_id: inventoryItemId,
  name: z.string(),
  unit: stockUnit,
  on_hand: count,
  daily_usage: z.number().nonnegative().nullable().exactOptional(),
  usage_7d: count,
  usage_28d: count,
  series: z.array(z.object({ day: date, quantity: count })),
  days_cover: count.nullable().exactOptional(),
  runs_out_on: date.nullable().exactOptional(),
  reorder_level: count,
  lead_time_days: count,
  alerts_enabled: z.boolean(),
  suggested_reorder_qty: count.nullable().exactOptional(),
  needs_reorder: z.boolean(),
  reorder_reason: optionalText,
}) satisfies z.ZodType<C.StockInsight>;
export type StockInsight = z.output<typeof stockInsight>;

export const stockAnalytics = z.object({
  items: z.array(stockInsight),
  reorder_list: z.array(stockInsight),
}) satisfies z.ZodType<C.StockAnalytics>;
export type StockAnalytics = z.output<typeof stockAnalytics>;

export const inventoryItemAlerts = z.object({
  item_id: inventoryItemId,
  lead_time_days: count,
  alerts_enabled: z.boolean(),
}) satisfies z.ZodType<C.InventoryItemAlerts>;
export type InventoryItemAlerts = z.output<typeof inventoryItemAlerts>;

/** Body of `PATCH /api/v1/inventory-items/{id}/alerts`. */
export type InventoryItemAlertChanges = C.InventoryItemAlertChanges;

export const inventoryItemList = z.object({ items: z.array(stockLevel) }) satisfies z.ZodType<C.InventoryItemList>;
export type InventoryItemPage = z.output<typeof inventoryItemList>;

export const stockSummary = z.object({
  counts: z.object({ critical: count, low: count, expiring: count, ok: count }),
  items: z.array(stockLevel),
}) satisfies z.ZodType<C.StockSummary>;
export type StockSummary = z.output<typeof stockSummary>;

export const stockBatch = z.object({
  id: stockBatchId,
  supplier_id: supplierId.nullable().exactOptional(),
  batch_no: optionalText,
  expiry: date.nullable().exactOptional(),
  received_quantity: count,
  quantity: count,
  unit_cost_paise: paise,
  received_on: date,
}) satisfies z.ZodType<C.StockBatch>;
export type StockBatch = z.output<typeof stockBatch>;

export const stockMovementKind = z.enum(["receive", "use", "adjust", "expire"]);

export const stockMovement = z.object({
  id: z.string().min(1),
  batch_id: stockBatchId,
  kind: stockMovementKind,
  quantity: z.number().int(),
  reason: optionalText,
  at: timestamp,
  by: userId.nullable().exactOptional(),
}) satisfies z.ZodType<C.StockMovement>;
export type StockMovement = z.output<typeof stockMovement>;

export const inventoryItemDetail = z.object({
  stock: stockLevel,
  batches: z.array(stockBatch),
  movements: z.array(stockMovement),
}) satisfies z.ZodType<C.InventoryItemDetail>;
export type InventoryItemDetail = z.output<typeof inventoryItemDetail>;

export const stockChange = z.object({
  stock: stockLevel,
  movements: z.array(stockMovement),
}) satisfies z.ZodType<C.StockChange>;
export type StockChange = z.output<typeof stockChange>;

export const expiringBatch = z.object({
  batch_id: stockBatchId,
  item_id: inventoryItemId,
  item_name: z.string(),
  unit: z.string(),
  batch_no: optionalText,
  expiry: date,
  quantity: count,
  days_left: z.number().int(),
}) satisfies z.ZodType<C.ExpiringBatch>;
export type ExpiringBatch = z.output<typeof expiringBatch>;

export const expiringList = z.object({ items: z.array(expiringBatch) }) satisfies z.ZodType<C.ExpiringList>;
export type ExpiringPage = z.output<typeof expiringList>;

export const purchaseOrderId = z.string().min(1).brand<"PurchaseOrderId">();
export type PurchaseOrderId = z.output<typeof purchaseOrderId>;

export const purchaseOrderLineId = z.string().min(1).brand<"PurchaseOrderLineId">();
export type PurchaseOrderLineId = z.output<typeof purchaseOrderLineId>;

export const purchaseOrderStatus = z.enum(["draft", "ordered", "received", "cancelled"]);
export type PurchaseOrderStatus = z.output<typeof purchaseOrderStatus>;

export const purchaseOrderLine = z.object({
  id: purchaseOrderLineId,
  line_no: z.number().int(),
  item_id: inventoryItemId,
  item_name: z.string(),
  unit: z.string(),
  quantity: count,
  received_quantity: count,
  unit_cost_paise: paise.nullable().exactOptional(),
}) satisfies z.ZodType<C.PurchaseOrderLine>;
export type PurchaseOrderLine = z.output<typeof purchaseOrderLine>;

export const purchaseOrderReceipt = z.object({
  line_id: purchaseOrderLineId,
  batch_id: stockBatchId,
  quantity: count,
  at: timestamp,
}) satisfies z.ZodType<C.PurchaseOrderReceipt>;
export type PurchaseOrderReceipt = z.output<typeof purchaseOrderReceipt>;

export const purchaseOrder = z.object({
  id: purchaseOrderId,
  number: z.string(),
  supplier_id: supplierId,
  supplier_name: z.string(),
  status: purchaseOrderStatus,
  expected_on: date.nullable().exactOptional(),
  notes: optionalText,
  ordered_at: timestamp.nullable().exactOptional(),
  received_at: timestamp.nullable().exactOptional(),
  cancelled_at: timestamp.nullable().exactOptional(),
  created_at: timestamp,
  total_paise: paise.nullable().exactOptional(),
  lines: z.array(purchaseOrderLine),
  receipts: z.array(purchaseOrderReceipt),
}) satisfies z.ZodType<C.PurchaseOrder>;
export type PurchaseOrder = z.output<typeof purchaseOrder>;

export const purchaseOrderList = z.object({ items: z.array(purchaseOrder) }) satisfies z.ZodType<C.PurchaseOrderList>;
export type PurchaseOrderPage = z.output<typeof purchaseOrderList>;

/** Body of `POST /api/v1/purchase-orders`. */
export type NewPurchaseOrder = C.NewPurchaseOrder;
/** Body of `PATCH /api/v1/purchase-orders/{id}`. */
export type PurchaseOrderChanges = C.PurchaseOrderChanges;
/** Body of `POST /api/v1/purchase-orders/{id}/receive`. */
export type ReceivePurchaseOrder = C.ReceivePurchaseOrder;

export const stockImportError = z.object({
  row: z.number().int(),
  field: z.string(),
  message: z.string(),
}) satisfies z.ZodType<C.StockImportError>;
export type StockImportError = z.output<typeof stockImportError>;

export const stockImportRow = z.object({
  row: z.number().int(),
  name: z.string(),
  quantity: count,
  new_item: z.boolean(),
}) satisfies z.ZodType<C.StockImportRow>;
export type StockImportRow = z.output<typeof stockImportRow>;

export const stockImportPreview = z.object({
  token: z.string().min(1),
  file_name: z.string(),
  row_count: count,
  valid_rows: count,
  error_rows: count,
  errors: z.array(stockImportError),
  rows: z.array(stockImportRow),
  new_items: count,
  warnings: z.array(z.string()),
  expires_at: timestamp,
}) satisfies z.ZodType<C.StockImportPreview>;
export type StockImportPreview = z.output<typeof stockImportPreview>;

export const stockImportResult = z.object({
  items_created: count,
  items_updated: count,
  batches_received: count,
  units_received: count,
  skipped: z.array(stockImportError),
  replayed: z.boolean(),
}) satisfies z.ZodType<C.StockImportResult>;
export type StockImportResult = z.output<typeof stockImportResult>;

/** Body of `POST /api/v1/stock/import/commit`. */
export type CommitStockImport = C.CommitStockImport;

/** Bodies of `POST /api/v1/stock/receive`, `/use`, `/adjust` and `/batches/{id}/expire`. */
export type ReceiveStock = C.ReceiveStock;
export type UseStock = C.UseStock;
export type AdjustStock = C.AdjustStock;
export type ExpireBatch = C.ExpireBatch;

// Patient self-booking -------------------------------------------------------------------------------

export const bookableDoctor = z.object({
  id: z.string().min(1),
  name: z.string(),
  specialty: optionalText,
}) satisfies z.ZodType<C.BookableDoctor>;
export type BookableDoctor = z.output<typeof bookableDoctor>;

export const bookingOptions = z.object({
  clinic_name: z.string(),
  timezone: z.string(),
  today: z.string(),
  enabled: z.boolean(),
  slot_minutes: z.number().int(),
  auto_confirm: z.boolean(),
  horizon_days: z.number().int(),
  doctors: z.array(bookableDoctor),
}) satisfies z.ZodType<C.BookingOptions>;
export type BookingOptions = z.output<typeof bookingOptions>;

export const availability = z.object({
  date: z.string(),
  practitioner_id: z.string().min(1),
  slot_minutes: z.number().int(),
  slots: z.array(timestamp),
  requestable_slots: z.array(timestamp),
}) satisfies z.ZodType<C.Availability>;
export type Availability = z.output<typeof availability>;

/** Body of `POST /api/v1/public/bookings`. */
export type NewBooking = C.NewBooking;

export const booked = z.object({
  id: z.string().min(1),
  status: z.enum(["requested", "confirmed"]),
  starts_at: timestamp,
  ends_at: timestamp,
  doctor_name: z.string(),
  clinic_name: z.string(),
}) satisfies z.ZodType<C.Booked>;
export type Booked = z.output<typeof booked>;

// Clinic website ----------------------------------------------------------------------------------

export const siteHero = z.object({ headline: z.string(), subheadline: z.string(), cta_label: z.string() }) satisfies z.ZodType<C.SiteHero>;
export type SiteHero = z.output<typeof siteHero>;

export const siteAbout = z.object({ title: z.string(), body: z.string(), highlights: z.array(z.string()) }) satisfies z.ZodType<C.SiteAbout>;
export type SiteAbout = z.output<typeof siteAbout>;

export const siteReview = z.object({ name: z.string(), rating: z.number().int(), text: z.string() }) satisfies z.ZodType<C.SiteReview>;
export type SiteReview = z.output<typeof siteReview>;

export const siteSocial = z.object({ instagram: z.string(), facebook: z.string(), youtube: z.string() }) satisfies z.ZodType<C.SiteSocial>;
export type SiteSocial = z.output<typeof siteSocial>;

export const siteSeo = z.object({ title: z.string(), description: z.string() }) satisfies z.ZodType<C.SiteSeo>;
export type SiteSeo = z.output<typeof siteSeo>;

export const siteContact = z.object({
  whatsapp: z.string(),
  email: z.string(),
  map_url: z.string(),
  hours_note: z.string(),
}) satisfies z.ZodType<C.SiteContact>;
export type SiteContact = z.output<typeof siteContact>;

export const sitePhoto = z.object({
  id: z.string().min(1),
  kind: z.enum(["logo", "hero", "about", "doctor", "gallery"]),
  url: z.string(),
  alt: optionalText,
}) satisfies z.ZodType<C.SitePhoto>;
export type SitePhoto = z.output<typeof sitePhoto>;

export const siteDoctorProfile = z.object({
  practitioner_id: z.string().min(1),
  qualifications: z.string(),
  bio: z.string(),
  photo_id: z.string().nullable(),
  hidden: z.boolean(),
}) satisfies z.ZodType<C.SiteDoctorProfile>;
export type SiteDoctorProfile = z.output<typeof siteDoctorProfile>;

export const siteServiceNote = z.object({ price_item_id: z.string().min(1), description: z.string() }) satisfies z.ZodType<C.SiteServiceNote>;
export type SiteServiceNote = z.output<typeof siteServiceNote>;

export const siteServices = z.object({
  intro: z.string(),
  show_fees: z.boolean(),
  hidden: z.array(z.string()),
  notes: z.array(siteServiceNote),
}) satisfies z.ZodType<C.SiteServices>;
export type SiteServices = z.output<typeof siteServices>;

export const websiteContent = z.object({
  hero: siteHero,
  about: siteAbout,
  doctors: z.array(siteDoctorProfile),
  services: siteServices,
  reviews: z.array(siteReview),
  contact: siteContact,
  social: siteSocial,
  seo: siteSeo,
}) satisfies z.ZodType<C.WebsiteContent>;
export type WebsiteContent = z.output<typeof websiteContent>;

export const siteDesign = z.object({
  layout: z.enum(["one", "multi"]),
  template: z.string(),
  palette: z.string(),
  fonts: z.string(),
}) satisfies z.ZodType<C.SiteDesign>;
export type SiteDesign = z.output<typeof siteDesign>;

export const siteDay = z.object({ weekday: z.number().int(), spans: z.array(z.array(z.string())) }) satisfies z.ZodType<C.SiteDay>;
export type SiteDay = z.output<typeof siteDay>;

export const siteDoctor = z.object({
  id: z.string().min(1),
  name: z.string(),
  specialty: optionalText,
  qualifications: optionalText,
  bio: optionalText,
  photo: sitePhoto.nullable().exactOptional(),
}) satisfies z.ZodType<C.SiteDoctor>;
export type SiteDoctor = z.output<typeof siteDoctor>;

export const siteService = z.object({
  id: z.string().min(1),
  name: z.string(),
  category: optionalText,
  fee_paise: z.number().int().nullable().exactOptional(),
  description: optionalText,
}) satisfies z.ZodType<C.SiteService>;
export type SiteService = z.output<typeof siteService>;

export const siteAddress = z.object({
  line1: optionalText,
  line2: optionalText,
  city: optionalText,
  state: optionalText,
  pincode: optionalText,
}) satisfies z.ZodType<C.SiteAddress>;
export type SiteAddress = z.output<typeof siteAddress>;

export const siteClinic = z.object({
  name: z.string(),
  brand: optionalText,
  address: siteAddress,
  phone: optionalText,
  whatsapp: optionalText,
  email: optionalText,
  map_url: optionalText,
}) satisfies z.ZodType<C.SiteClinic>;
export type SiteClinic = z.output<typeof siteClinic>;

export const sitePhotos = z.object({
  logo: sitePhoto.nullable().exactOptional(),
  hero: sitePhoto.nullable().exactOptional(),
  about: sitePhoto.nullable().exactOptional(),
  gallery: z.array(sitePhoto),
}) satisfies z.ZodType<C.SitePhotos>;
export type SitePhotos = z.output<typeof sitePhotos>;

/** A clinic's website as the public sees it: the public page data and nothing else. */
export const sitePage = z.object({
  design: siteDesign,
  clinic: siteClinic,
  hours: z.array(siteDay),
  hours_note: optionalText,
  hero: siteHero,
  about: siteAbout,
  doctors: z.array(siteDoctor),
  services_intro: optionalText,
  services: z.array(siteService),
  reviews: z.array(siteReview),
  photos: sitePhotos,
  social: siteSocial,
  seo: siteSeo,
  booking_enabled: z.boolean(),
}) satisfies z.ZodType<C.SitePage>;
export type SitePage = z.output<typeof sitePage>;

export const siteChoice = z.object({
  id: z.string().min(1),
  name: z.string(),
  detail: optionalText,
  fee_paise: z.number().int().nullable().exactOptional(),
}) satisfies z.ZodType<C.SiteChoice>;
export type SiteChoice = z.output<typeof siteChoice>;

export const siteTemplate = z.object({ id: z.string(), palettes: z.array(z.string()) }) satisfies z.ZodType<C.SiteTemplate>;
export type SiteTemplate = z.output<typeof siteTemplate>;

export const siteDomain = z.object({
  custom_domain: optionalText,
  status: z.enum(["none", "pending", "verified", "failed"]),
  verification_token: optionalText,
  checked_at: optionalTimestamp,
  sites_target: z.string(),
  default_address: z.string(),
  address_status: z.enum(["none", "pending", "ready", "failed"]),
  address_error: optionalText,
}) satisfies z.ZodType<C.SiteDomain>;
export type SiteDomain = z.output<typeof siteDomain>;

export const websiteSettings = z.object({
  layout: z.enum(["one", "multi"]),
  template: z.string(),
  palette: z.string(),
  fonts: z.string(),
  content: websiteContent,
  published: z.boolean(),
  published_at: optionalTimestamp,
  domain: siteDomain,
  photos: z.array(sitePhoto),
  preview: sitePage,
  doctors: z.array(siteChoice),
  services: z.array(siteChoice),
  templates: z.array(siteTemplate),
  fonts_available: z.array(z.string()),
}) satisfies z.ZodType<C.WebsiteSettings>;
export type WebsiteSettings = z.output<typeof websiteSettings>;

/** Body of `PATCH /api/v1/settings/website`. Settings left out stay as they are. */
export type WebsiteChanges = C.WebsiteChanges;

/** Body of `PATCH /api/v1/settings/website/photos/{id}`. */
export type PhotoChanges = C.PhotoChanges;

// First-run setup ---------------------------------------------------------------------------------

export const setupStep = z.object({
  key: z.string(),
  status: z.enum(["todo", "done", "skipped"]),
}) satisfies z.ZodType<C.SetupStep>;
export type SetupStep = z.output<typeof setupStep>;

export const setup = z.object({
  standing: z.enum(["new", "in_progress", "complete", "dismissed"]),
  practice: optionalText,
  steps: z.array(setupStep),
}) satisfies z.ZodType<C.Setup>;
export type Setup = z.output<typeof setup>;

/** Body of `PATCH /api/v1/settings/onboarding` and `/api/v1/me/onboarding`. */
export type SetupUpdate = C.SetupUpdate;

// Walk-in fast path ---------------------------------------------------------------------------

/** What a relative is to a patient. */
export const familyRelation = z.enum(["guardian", "child", "spouse", "parent", "sibling", "other"]);
export type FamilyRelation = z.output<typeof familyRelation>;

/** A relative of a matched patient, offered by the phone lookup: `relation` is what they are to `of_patient_id`. */
export const familyMember = z.object({
  of_patient_id: patientId,
  id: patientId,
  number: z.string(),
  full_name: z.string(),
  relation: familyRelation,
}) satisfies z.ZodType<Omit<C.FamilyMember, "relation"> & { relation: string }>;
export type FamilyMember = z.output<typeof familyMember>;

/** A relative of a patient (`GET /patients/{id}/family`). */
export const familyLink = z.object({
  id: z.uuid(),
  patient_id: patientId,
  number: z.string(),
  full_name: z.string(),
  relation: familyRelation,
  is_primary_contact: z.boolean(),
}) satisfies z.ZodType<Omit<C.FamilyLink, "relation"> & { relation: string }>;
export type FamilyLink = z.output<typeof familyLink>;

export const familyList = z.object({ items: z.array(familyLink) }) satisfies z.ZodType<Omit<C.FamilyList, "items"> & { items: unknown[] }>;
export type FamilyList = z.output<typeof familyList>;

/** Body of `POST /api/v1/patients/{id}/family`. */
export type NewFamilyLink = { related_patient_id: string; relation: FamilyRelation; is_primary_contact?: boolean };

/** A registered patient with the phone the desk typed: just enough to say "this is them". */
export const phoneMatch = z.object({
  id: patientId,
  number: z.string(),
  full_name: z.string(),
  age_years: z.number().int().nonnegative().nullable().exactOptional(),
  sex,
}) satisfies z.ZodType<C.PhoneMatch>;
export type PhoneMatch = z.output<typeof phoneMatch>;

export const phoneMatches = z.object({ items: z.array(phoneMatch), family_group: z.array(familyMember) }) satisfies z.ZodType<C.PhoneMatches>;
export type PhoneMatchPage = z.output<typeof phoneMatches>;

/** A postal address in India; every part optional. */
export const patientAddress = z.object({
  line1: z.string().nullable().exactOptional(),
  locality: z.string().nullable().exactOptional(),
  city: z.string().nullable().exactOptional(),
  district: z.string().nullable().exactOptional(),
  state: z.string().nullable().exactOptional(),
  pincode: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.PatientAddress>;
export type PatientAddress = z.output<typeof patientAddress>;

/** QR check-in settings; `url` is the address the QR code opens (with its key). */
export const selfCheckInSettings = z.object({
  enabled: z.boolean(),
  url: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.SelfCheckInSettings>;
export type SelfCheckInSettings = z.output<typeof selfCheckInSettings>;

const checkInChoice = z.object({ code: z.string(), label: z.string() }) satisfies z.ZodType<C.CheckInChoice>;

/** The case-paper fields clinics collect at registration; every one optional. */
export const patientIntake = z.object({
  blood_group: z.string().nullable().exactOptional(),
  alt_phone: z.string().nullable().exactOptional(),
  emergency_contact_name: z.string().nullable().exactOptional(),
  emergency_contact_phone: z.string().nullable().exactOptional(),
  referred_by: z.string().nullable().exactOptional(),
  call_time: z.string().nullable().exactOptional(),
  occupation: z.string().nullable().exactOptional(),
  heard_via: z.string().nullable().exactOptional(),
  heard_via_text: z.string().nullable().exactOptional(),
  family_doctor_name: z.string().nullable().exactOptional(),
  family_doctor_phone: z.string().nullable().exactOptional(),
  family_doctor_address: z.string().nullable().exactOptional(),
  health_other: z.string().nullable().exactOptional(),
  pregnant: z.boolean().nullable().exactOptional(),
  due_date: z.string().nullable().exactOptional(),
  nursing: z.boolean().nullable().exactOptional(),
}) satisfies z.ZodType<C.PatientIntake>;
export type PatientIntake = z.output<typeof patientIntake>;

/** The lists the registration forms offer (codes and labels). */
export const intakeOptions = z.object({
  health_flags: z.array(checkInChoice),
  blood_groups: z.array(checkInChoice),
  call_times: z.array(checkInChoice),
  heard_via: z.array(checkInChoice),
}) satisfies z.ZodType<C.IntakeOptions>;
export type IntakeOptions = z.output<typeof intakeOptions>;

/** What the public check-in page starts from. */
export const arrivePage = z.object({
  clinic_name: z.string(),
  reasons: z.array(checkInChoice),
  health_flags: z.array(checkInChoice),
  relations: z.array(checkInChoice),
  blood_groups: z.array(checkInChoice),
  call_times: z.array(checkInChoice),
  heard_via: z.array(checkInChoice),
  notice_version: z.string(),
  notice_text: z.string().nullable().exactOptional(),
  notice_url: z.string(),
}) satisfies z.ZodType<C.ArrivePage>;
export type ArrivePage = z.output<typeof arrivePage>;

/** The empty answer to a sent arrival. */
export const received = z.object({}) satisfies z.ZodType<C.Received>;

export const pincodeInfo = z.object({ pin: z.string(), district: z.string(), state: z.string() }) satisfies z.ZodType<C.Pincode>;
export type PincodeInfo = z.output<typeof pincodeInfo>;

/** One QR arrival request waiting for the desk. */
export const arrival = z.object({
  id: z.string().min(1),
  created_at: timestamp,
  first_name: z.string(),
  last_name: z.string().nullable().exactOptional(),
  phone: z.string(),
  for_self: z.boolean(),
  contact_name: z.string().nullable().exactOptional(),
  relation: z.string().nullable().exactOptional(),
  reasons: z.array(z.string()),
  reason_labels: z.array(z.string()),
  reason_text: z.string().nullable().exactOptional(),
  health: z.array(z.string()),
  health_labels: z.array(z.string()),
  allergies_text: z.string().nullable().exactOptional(),
  email: z.string().nullable().exactOptional(),
  sex: z.string().nullable().exactOptional(),
  age_years: z.number().int().nonnegative().nullable().exactOptional(),
  date_of_birth: z.string().nullable().exactOptional(),
  address: patientAddress.nullable().exactOptional(),
  reminders: z.boolean(),
  intake: patientIntake.nullable().exactOptional(),
  matches: phoneMatches,
}) satisfies z.ZodType<C.Arrival>;
export type Arrival = z.output<typeof arrival>;

export const arrivalList = z.object({ items: z.array(arrival) }) satisfies z.ZodType<C.ArrivalList>;
export type ArrivalList = z.output<typeof arrivalList>;

/** What `POST /api/v1/walk-ins` did. */
export const walkIn = z.object({
  patient,
  registered: z.boolean(),
  /** The queue token; absent only when the request had `check_in: false`. */
  token: queueToken.exactOptional(),
  allergies_recorded: z.number().int().nonnegative(),
  conditions_recorded: z.number().int().nonnegative(),
  /** The family link made, when `family_of` was given. */
  family_link_id: z.string().nullable().exactOptional(),
  consents_recorded: z.array(consentPurpose),
  /** The consent rows just recorded (same order); absent from older servers. */
  consents: z.array(z.object({ id: consentId, purpose: consentPurpose })).exactOptional(),
}) satisfies z.ZodType<C.WalkIn>;
export type WalkIn = z.output<typeof walkIn>;

/** Body of `POST /api/v1/walk-ins`: `patient` (new) or `patient_id` (registered). */
export type WalkInRequest = C.WalkInRequest;

/** `GET /api/v1/patients/summary`: the directory's headline counts. */
export const patientsSummary = z.object({
  total: z.number().int().nonnegative(),
  new_this_month: z.number().int().nonnegative(),
  recalls_due: z.number().int().nonnegative(),
  /** Patients who owe money; absent without `billing.read`. */
  with_balance: z.number().int().nonnegative().nullable(),
}) satisfies z.ZodType<C.PatientsSummary>;
export type PatientsSummary = z.output<typeof patientsSummary>;

/** Body of `POST /api/v1/patients/{id}/consents/request`. */
export type ConsentRequestInput = { purposes?: ConsentPurpose[]; notice_id?: string };

/** A consent link sent to the patient. */
export const consentRequested = z.object({
  id: z.uuid(),
  channel: z.string(),
  purposes: z.array(consentPurpose),
  notice_version: z.string(),
  expires_at: timestamp,
}) satisfies z.ZodType<Omit<C.ConsentRequested, "purposes"> & { purposes: string[] }>;
export type ConsentRequested = z.output<typeof consentRequested>;

/** What anyone holding a consent link may read: no patient data. */
export const consentLink = z.object({
  clinic_name: z.string(),
  state: z.enum(["pending", "signed", "expired"]),
  purposes: z.array(consentPurpose),
  notice: z.object({ version: z.string(), body: z.string().nullable() }),
  expires_at: timestamp,
}) satisfies z.ZodType<Omit<C.ConsentLink, "state" | "purposes"> & { state: string; purposes: string[] }>;
export type ConsentLink = z.output<typeof consentLink>;

/** Body of `POST /api/v1/public/consents/{token}`. */
export type SignConsentInput = { agree: boolean; purposes?: ConsentPurpose[] };

export const consentSigned = z.object({ recorded: z.array(consentPurpose) }) satisfies z.ZodType<
  Omit<C.Signed, "recorded"> & { recorded: string[] }
>;
export type ConsentSigned = z.output<typeof consentSigned>;

/** A visit started from a queue token, and the token, now in the chair. */
export const startedVisit = z.object({
  visit,
  token: queueToken,
  created: z.boolean(),
}) satisfies z.ZodType<C.StartedVisit>;
export type StartedVisit = z.output<typeof startedVisit>;

const quickPick = z.object({ id: z.string(), label: z.string() }) satisfies z.ZodType<C.QuickPick>;
const quickTextPick = z.object({ id: z.string(), label: z.string(), text: z.string() }) satisfies z.ZodType<C.QuickTextPick>;

/** The clinic's specialty quick picks: allergies for the desk; complaints, findings, procedures, advice and medicine sets for the doctor. */
export const quickPicks = z.object({
  allergies: z.array(quickPick),
  complaints: z.array(quickTextPick),
  findings: z.array(quickTextPick),
  procedures: z.array(quickPick),
  advice: z.array(quickTextPick),
  medicine_sets: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      /** The clinic's own set (editable under `/medicine-sets`), not the specialty's. Older servers don't send it. */
      own: z.boolean().default(false),
      items: z.array(
        z.object({
          drug_name: z.string(),
          strength: z.string(),
          form: z.string(),
          dose: z.string(),
          frequency: z.string(),
          timing: z.string().nullable().exactOptional(),
          duration_days: z.number().int().positive().nullable().exactOptional(),
          instructions: z.string().nullable().exactOptional(),
        }),
      ),
    }),
  ),
}) satisfies z.ZodType<C.QuickPicks>;
export type QuickPicks = z.output<typeof quickPicks>;
export type MedicineSet = QuickPicks["medicine_sets"][number];

/** A medicine set the clinic saved (`/api/v1/medicine-sets`). Its own sets also appear in the quick picks, flagged `own`. */
export const savedMedicineSet = z.object({
  id: z.string().min(1),
  label: z.string(),
  items: quickPicks.shape.medicine_sets.element.shape.items,
  created_at: timestamp,
  updated_at: timestamp,
}) satisfies z.ZodType<C.MedicineSet>;
export type SavedMedicineSet = z.output<typeof savedMedicineSet>;

export const savedMedicineSetList = z.object({ items: z.array(savedMedicineSet) }) satisfies z.ZodType<C.MedicineSetList>;
export type SavedMedicineSetList = z.output<typeof savedMedicineSetList>;

/** Body of `POST /api/v1/medicine-sets` and `PUT /api/v1/medicine-sets/{id}`. */
export type MedicineSetInput = C.MedicineSetValues;
// Staff notifications ------------------------------------------------------------------------

export const notificationKind = z.enum([
  "booking_requested",
  "booking_confirmed_auto",
  "booking_cancelled_by_patient",
  "lab_overdue",
  "arrival",
  "payment_due",
  "recall_due",
  "patient_waiting",
  "send_in",
  "collect_payment",
  "task_due",
  "task_reminder",
  "task_escalated",
  "time_off_requested",
  "time_off_decided",
  "stock_alert",
  "booking_conflict",
  "plan_response",
  "payment_collected",
  "patient_arrived",
]);
/** The kinds this client knows. `Notification.kind` is any string: the server adds kinds without waiting for old apps. */
export type NotificationKind = z.output<typeof notificationKind>;

/** The known kind of a notification, or `null` for one from a newer server: show it as a generic row. */
export function knownNotificationKind(kind: string): NotificationKind | null {
  const parsed = notificationKind.safeParse(kind);
  return parsed.success ? parsed.data : null;
}

export const notification = z.object({
  id: z.string(),
  kind: z.string(),
  created_at: timestamp,
  read: z.boolean(),
  read_at: optionalText,
  handled: z.object({ at: timestamp, membership_id: optionalText, name: optionalText }).nullable().exactOptional(),
  reminded_at: optionalText,
  escalated_at: optionalText,
  appointment: z
    .object({ id: z.string(), starts_at: timestamp, ends_at: timestamp, status: z.string(), practitioner_id: z.string(), practitioner_name: z.string() })
    .nullable()
    .exactOptional(),
  lab_order: z.object({ id: z.string(), number: z.string(), vendor_name: z.string(), due_on: optionalText }).nullable().exactOptional(),
  /** A path inside the portal that opens what it is about, such as `/queue`. */
  href: optionalText,
  /** Who it is for (`doctor` or `front_desk`). Any string parses: the server may add audiences. */
  audience: optionalText,
  /** The token it is about. There is no patient field: look the name up from the queue. */
  queue_token: z.object({ id: z.string(), number: z.number().int() }).nullable().exactOptional(),
  invoice: z
    .object({ id: z.string(), number: optionalText, total_paise: paise.nullable().exactOptional(), balance_paise: paise.nullable().exactOptional() })
    .nullable()
    .exactOptional(),
  recall: z.object({ id: z.string(), kind: z.string(), due_on: z.string() }).nullable().exactOptional(),
  /** `task_*`: the occurrence, its snapshot title and when it falls due. Only the newest step is listed. */
  task_occurrence_id: optionalText,
  title: optionalText,
  due_at: optionalText,
  /** `stock_alert`: the item, its name and the days of stock left (absent when unknown). */
  item_id: optionalText,
  item_name: optionalText,
  days_cover: z.number().nullable().exactOptional(),
  /** `time_off_*`: the request, by id only. */
  time_off_request_id: optionalText,
  /** `plan_response`: the visit, by id only; `href` opens the patient. */
  encounter_id: optionalText,
  /** `payment_collected`: ids and the amount paid only. */
  payment: z
    .object({ invoice_id: z.string(), visit_id: optionalText, patient_id: z.string(), amount_paise: paise })
    .nullable()
    .exactOptional(),
}) satisfies z.ZodType<C.Notification>;
export type Notification = z.output<typeof notification>;

export const notificationList = z.object({ items: z.array(notification) }) satisfies z.ZodType<C.NotificationList>;
export type NotificationList = z.output<typeof notificationList>;

export const unreadCount = z.object({ unread: z.number().int() }) satisfies z.ZodType<C.UnreadCount>;
export type UnreadCount = z.output<typeof unreadCount>;

export const markedRead = z.object({ marked: z.number().int() }) satisfies z.ZodType<C.MarkedRead>;
export type MarkedRead = z.output<typeof markedRead>;

export const inboxMessage = z.object({
  id: z.string(),
  kind: z.string(),
  audience: z.string(),
  created_at: z.string(),
  notification_id: z.string(),
  open: z.boolean(),
  handled_at: optionalText,
  appointment_id: z.string(),
  starts_at: z.string(),
  practitioner_id: z.string(),
  practitioner_name: z.string(),
}) satisfies z.ZodType<C.InboxMessage>;
export type InboxMessage = z.output<typeof inboxMessage>;

export const inboxList = z.object({ items: z.array(inboxMessage) }) satisfies z.ZodType<C.InboxList>;
export type InboxList = z.output<typeof inboxList>;

/** What the apps poll every minute: unread chat messages and unread notifications. */
export const badges = z.object({
  chat_unread: z.number().int(),
  notifications_unread: z.number().int().nullable().exactOptional(),
  /** Open tasks given to the caller or their role. */
  tasks_open: z.number().int(),
}) satisfies z.ZodType<C.Badges>;
export type Badges = z.output<typeof badges>;

// Patient messages, campaigns and staff chat -------------------------------------------------------

export const messagesQueued = z.object({
  batch_id: z.string(),
  requested: count,
  queued: count,
  already_queued: count,
  no_address: count.exactOptional(),
  no_consent: count.exactOptional(),
}) satisfies z.ZodType<C.MessagesQueued>;
export type MessagesQueued = z.output<typeof messagesQueued>;

const messageSummary = z.object({
  id: z.string(),
  kind: z.string(),
  channel: z.string(),
  purpose: z.string(),
  template_key: z.string(),
  status: z.string(),
  attempts: count,
  created_at: timestamp,
  scheduled_for: timestamp,
  sent_at: optionalTimestamp,
  delivery: optionalText,
  skip_reason: optionalText,
}) satisfies z.ZodType<C.MessageSummary>;
export const messageList = z.object({ items: z.array(messageSummary) }) satisfies z.ZodType<C.MessageList>;
export type MessageList = z.output<typeof messageList>;

const messageTemplate = z.object({
  id: z.string(),
  key: z.string(),
  channel: z.string(),
  language: z.string(),
  category: z.string(),
  status: z.string(),
  body: z.string(),
  updated_at: timestamp,
  dlt_template_id: optionalText,
  provider_template_ref: optionalText,
  reviewed_at: optionalTimestamp,
  sender_header: optionalText,
  submitted_at: optionalTimestamp,
}) satisfies z.ZodType<C.MessageTemplate>;
export const messageTemplates = z.object({ items: z.array(messageTemplate) }) satisfies z.ZodType<C.MessageTemplates>;
export type MessageTemplates = z.output<typeof messageTemplates>;
export type MessageTemplate = z.output<typeof messageTemplate>;

export const audienceFilter = z.object({
  kind: z.string(),
  after: optionalText,
  before: optionalText,
  max: z.number().int().nullable().exactOptional(),
  min: z.number().int().nullable().exactOptional(),
  month: z.number().int().nullable().exactOptional(),
  sex: optionalText,
  tag: optionalText,
}) satisfies z.ZodType<C.AudienceFilter>;
export type AudienceFilter = z.output<typeof audienceFilter>;

export const audiencePreview = z.object({
  count: count,
  count_token: z.string(),
  expires_at: timestamp,
}) satisfies z.ZodType<C.AudiencePreview>;
export type AudiencePreview = z.output<typeof audiencePreview>;

export const audience = z.object({
  id: z.string(),
  name: z.string(),
  filter: audienceFilter,
  created_at: timestamp,
  updated_at: timestamp,
}) satisfies z.ZodType<C.Audience>;
export type Audience = z.output<typeof audience>;

export const campaign = z.object({
  id: z.string(),
  name: z.string(),
  audience_id: z.string(),
  template_id: z.string(),
  channel: z.string(),
  offer_text: z.string(),
  status: z.string(),
  counts: z.array(z.object({ status: z.string(), count: z.number().int(), skip_reason: optionalText })),
  created_at: timestamp,
  updated_at: timestamp,
  created_by: optionalText,
  scheduled_at: optionalTimestamp,
  scheduled_count: z.number().int().nullable().exactOptional(),
  cancelled_at: optionalTimestamp,
  fan_out_started_at: optionalTimestamp,
  fan_out_done_at: optionalTimestamp,
}) satisfies z.ZodType<C.Campaign>;
export type Campaign = z.output<typeof campaign>;
export const campaigns = z.object({ items: z.array(campaign) }) satisfies z.ZodType<C.Campaigns>;
export type Campaigns = z.output<typeof campaigns>;

const conversationItem = z.object({
  id: z.string(),
  kind: z.string(),
  role: z.string(),
  muted: z.boolean(),
  unread: z.number().int(),
  created_at: timestamp,
  title: optionalText,
  archived_at: optionalTimestamp,
  last_message_at: optionalTimestamp,
  last_message_id: optionalText,
  last_read_message_id: optionalText,
  with: z.object({ membership_id: z.string(), name: z.string() }).nullable().exactOptional(),
}) satisfies z.ZodType<C.ConversationItem>;
export type ConversationItem = z.output<typeof conversationItem>;
export const conversationList = z.object({ items: z.array(conversationItem) }) satisfies z.ZodType<C.ConversationList>;
export type ConversationList = z.output<typeof conversationList>;
export const conversationStarted = z.object({ id: z.string(), created: z.boolean() }) satisfies z.ZodType<C.ConversationStarted>;
export type ConversationStarted = z.output<typeof conversationStarted>;

export const chatAttachment = z.object({
  id: z.string(),
  mime_type: z.enum(["image/jpeg", "image/png", "application/pdf"]),
  size_bytes: z.number().int().nonnegative(),
  file_name: optionalText,
}) satisfies z.ZodType<C.ChatAttachment>;
export type ChatAttachment = z.output<typeof chatAttachment>;

export const chatReplyPreview = z.object({
  id: z.string(),
  author_name: optionalText,
  snippet: optionalText,
  deleted: z.boolean(),
}) satisfies z.ZodType<C.ChatReplyPreview>;
export type ChatReplyPreview = z.output<typeof chatReplyPreview>;

export const chatMessage = z.object({
  id: z.string(),
  conversation_id: z.string(),
  author_membership_id: z.string(),
  client_id: z.string(),
  created_at: timestamp,
  edited_at: optionalTimestamp,
  deleted: z.boolean(),
  author_name: optionalText,
  body: optionalText,
  patient_id: optionalText,
  is_notice: z.boolean().exactOptional(),
  reply_to_id: optionalText,
  reply_to: chatReplyPreview.nullable().exactOptional(),
  attachment: chatAttachment.nullable().exactOptional(),
}) satisfies z.ZodType<C.ChatMessage>;
export type ChatMessage = z.output<typeof chatMessage>;

export const conversation = z.object({
  id: z.string(),
  kind: z.string(),
  created_at: timestamp,
  title: optionalText,
  archived_at: optionalTimestamp,
  members: z.array(z.object({ membership_id: z.string(), role: z.string(), joined_at: timestamp, name: z.string() })),
  pinned_notice: chatMessage.nullable().exactOptional(),
}) satisfies z.ZodType<C.Conversation>;
export type Conversation = z.output<typeof conversation>;
export const chatMessageList = z.object({ items: z.array(chatMessage) }) satisfies z.ZodType<C.ChatMessageList>;
export type ChatMessageList = z.output<typeof chatMessageList>;

// Lab work: vendors, contacts, orders and payments --------------------------------------------------

export const labOrderState = z.enum(["draft", "sent", "in_progress", "received", "fitted", "returned_for_rework", "cancelled"]) satisfies z.ZodType<C.LabOrderState>;
export type LabOrderState = z.output<typeof labOrderState>;

export const labContact = z.object({
  id: z.string().min(1),
  vendor_id: z.string().min(1),
  name: z.string(),
  role: optionalText,
  phone: optionalText,
  email: optionalText,
  whatsapp: z.boolean(),
  preferred_channel: z.enum(["email", "whatsapp", "phone"]),
}) satisfies z.ZodType<C.LabContact>;
export type LabContact = z.output<typeof labContact>;

export const labVendor = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(["dental_lab", "pathology", "radiology", "other"]),
  phone: optionalText,
  email: optionalText,
  address: optionalText,
  note: optionalText,
  city: optionalText,
  work_types: z.array(z.string()).exactOptional(),
  turnaround_days: z.number().int().nullable().exactOptional(),
  contacts: z.array(labContact),
  created_at: timestamp,
}) satisfies z.ZodType<C.LabVendor>;
export type LabVendor = z.output<typeof labVendor>;

export const labVendorList = z.object({ items: z.array(labVendor) }) satisfies z.ZodType<C.LabVendorList>;
export type LabVendorList = z.output<typeof labVendorList>;

export const labBalance = z.object({
  vendor_id: z.string().min(1),
  name: z.string(),
  orders: count,
  billed_paise: z.number().int(),
  paid_paise: z.number().int(),
  due_paise: z.number().int(),
}) satisfies z.ZodType<C.LabBalance>;
export type LabBalance = z.output<typeof labBalance>;

export const labOrderItem = z.object({
  id: z.string().min(1),
  line_no: z.number().int(),
  work_type: z.string(),
  teeth: z.array(z.number().int()),
  shade: optionalText,
  material: optionalText,
  qty: z.number().int(),
  unit_cost_paise: z.number().int().nullable().exactOptional(),
}) satisfies z.ZodType<C.LabOrderItem>;
export type LabOrderItem = z.output<typeof labOrderItem>;

export const labOrderEvent = z.object({
  kind: z.string(),
  from_status: labOrderState.nullable().exactOptional(),
  to_status: labOrderState.nullable().exactOptional(),
  stage: optionalText,
  due_on: optionalText,
  reminder: optionalText,
  note: optionalText,
  channel: optionalText,
  outcome: optionalText,
  contact_id: optionalText,
  line_no: z.number().int().nullable().exactOptional(),
  actor_id: optionalText,
  at: timestamp,
}) satisfies z.ZodType<C.LabOrderEvent>;
export type LabOrderEvent = z.output<typeof labOrderEvent>;

/** A whole lab order: the work, who has it, where it stands and what happened. Costs come only with `finance.view`. */
export const labOrder = z.object({
  id: z.string().min(1),
  number: z.string(),
  vendor_id: z.string().min(1),
  vendor_name: optionalText,
  vendor_phone: optionalText,
  contact_id: optionalText,
  contact_name: optionalText,
  contact_phone: optionalText,
  contact_email: optionalText,
  contact_whatsapp: z.boolean(),
  last_contacted_at: optionalTimestamp,
  last_contacted_by: optionalText,
  last_contacted_by_name: optionalText,
  patient_id: z.string().min(1),
  patient_number: z.string(),
  patient_name: z.string(),
  doctor_id: z.string().min(1),
  doctor_name: optionalText,
  procedure_id: optionalText,
  encounter_id: optionalText,
  status: labOrderState,
  pipeline_stage: labPipelineStage,
  tracker_stage: z.enum(["impression", "production", "trial", "final", "delivered"]).nullable().exactOptional(),
  late: z.boolean(),
  days_late: z.number().int().nonnegative().nullable().exactOptional(),
  stage: optionalText,
  instructions: optionalText,
  sent_at: optionalTimestamp,
  due_on: date.nullable().exactOptional(),
  received_at: optionalTimestamp,
  rework_of_id: optionalText,
  created_at: timestamp,
  costs_visible: z.boolean(),
  items: z.array(labOrderItem),
  events: z.array(labOrderEvent),
}) satisfies z.ZodType<C.LabOrder>;
export type LabOrder = z.output<typeof labOrder>;

export const labOrderList = z.object({ items: z.array(labOrder) }) satisfies z.ZodType<C.LabOrderList>;
export type LabOrderList = z.output<typeof labOrderList>;

export const labReminderQueued = z.object({ message_id: z.string().min(1), wa_link: optionalText }) satisfies z.ZodType<C.LabReminderQueued>;
export type LabReminderQueued = z.output<typeof labReminderQueued>;

export const labReminders = z.object({
  channel: z.enum(["email", "whatsapp"]),
  vendors: z.array(
    z.object({
      vendor_id: z.string().min(1),
      vendor_name: z.string(),
      order_ids: z.array(z.string()),
      order_numbers: z.array(z.string()),
      contact_id: optionalText,
      contact_name: optionalText,
      message_id: optionalText,
      wa_link: optionalText,
    }),
  ),
  skipped: z.array(z.object({ order_id: z.string(), number: z.string(), reason: z.string() })),
}) satisfies z.ZodType<C.LabReminders>;
export type LabReminders = z.output<typeof labReminders>;

export const channelMessageStats = z.object({
  channel: z.string(),
  sent: z.number().int(),
  delivered: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
  opt_outs: z.number().int(),
  delivered_pct: z.number().nullable().exactOptional(),
}) satisfies z.ZodType<C.ChannelMessageStats>;
export const messageStats = z.object({
  since: timestamp,
  sent: z.number().int(),
  delivered: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
  opt_outs: z.number().int(),
  delivered_pct: z.number().nullable().exactOptional(),
  by_channel: z.array(channelMessageStats),
}) satisfies z.ZodType<C.MessageStats>;
export type MessageStats = z.output<typeof messageStats>;

/** A WhatsApp conversation with one phone: names the patient when exactly one has the number, else unmatched. */
export const patientThread = z.object({
  id: z.string().min(1),
  phone: z.string().min(1),
  patient_id: z.string().nullable().exactOptional(),
  patient_name: z.string().nullable().exactOptional(),
  patient_number: z.string().nullable().exactOptional(),
  contact_name: z.string().nullable().exactOptional(),
  unread_count: count,
  last_message_at: timestamp,
  last_inbound_at: timestamp.nullable().exactOptional(),
  reply_open_until: timestamp.nullable().exactOptional(),
  can_reply: z.boolean(),
  last_body: z.string().nullable().exactOptional(),
  last_direction: z.string().nullable().exactOptional(),
  last_content_kind: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.PatientThread>;
export type PatientThread = z.output<typeof patientThread>;

export const patientThreadList = z.object({
  items: z.array(patientThread),
  unread_threads: count,
}) satisfies z.ZodType<C.PatientThreadList>;
export type PatientThreadList = z.output<typeof patientThreadList>;

export const patientThreadMessage = z.object({
  id: z.string().min(1),
  direction: z.string(),
  content_kind: z.string(),
  body: z.string().nullable().exactOptional(),
  sent_at: timestamp,
  sent_by_name: z.string().nullable().exactOptional(),
  status: z.string().nullable().exactOptional(),
  skip_reason: z.string().nullable().exactOptional(),
  delivery: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.PatientThreadMessage>;
export type PatientThreadMessage = z.output<typeof patientThreadMessage>;

export const patientThreadDetail = z.object({
  thread: patientThread,
  messages: z.array(patientThreadMessage),
}) satisfies z.ZodType<C.PatientThreadDetail>;
export type PatientThreadDetail = z.output<typeof patientThreadDetail>;

export type NewPatientThreadReply = C.NewPatientThreadReply;
export type LinkPatientThread = C.LinkPatientThread;

export const labPaymentProof = z.object({
  mime_type: z.string(),
  size_bytes: z.number().int(),
  file_name: z.string().nullable().exactOptional(),
}) satisfies z.ZodType<C.LabPaymentProof>;
export type LabPaymentProof = z.output<typeof labPaymentProof>;

export const labPayment = z.object({
  id: z.string().min(1),
  vendor_id: z.string().min(1),
  lab_order_id: optionalText,
  paid_on: date,
  amount_paise: z.number().int(),
  lab_invoice_ref: optionalText,
  note: optionalText,
  /** `cash`, `upi`, `card` or `bank`; absent (or null) when not recorded. */
  method: z.string().nullable().exactOptional(),
  /** The proof of payment; absent (or null) when none was attached. */
  proof: labPaymentProof.nullable().exactOptional(),
  expense_id: z.string().min(1),
  status: z.string(),
  void_reason: optionalText,
  voided_at: optionalTimestamp,
  recorded_by: z.string().min(1),
  created_at: timestamp,
}) satisfies z.ZodType<C.LabPayment>;
export type LabPayment = z.output<typeof labPayment>;

export const labPaymentList = z.object({ items: z.array(labPayment) }) satisfies z.ZodType<C.LabPaymentList>;
export type LabPaymentList = z.output<typeof labPaymentList>;

/** Request bodies. */
export type NewLabOrder = C.NewLabOrder;
export type NewLabOrderItem = C.NewLabOrderItem;
export type LabOrderItemChanges = C.LabOrderItemChanges;
export type LabOrderStatusChange = C.LabOrderStatusChange;
export type LabOrderChanges = C.LabOrderChanges;
export type LabContactLogEntry = C.LabContactLogEntry;
export type LabVendorValues = C.LabVendorValues;
export type LabRemindersRequest = C.LabRemindersRequest;
export type LabContactValues = C.LabContactValues;
export type NewLabPayment = C.NewLabPayment;
export type LabVendorKind = C.LabVendorKind;
export type LabContactChannel = C.LabContactChannel;

// Staff tasks --------------------------------------------------------------------------------

export const taskId = z.string().min(1).brand<"TaskId">();
export type TaskId = z.output<typeof taskId>;

export const taskOccurrenceId = z.string().min(1).brand<"TaskOccurrenceId">();
export type TaskOccurrenceId = z.output<typeof taskOccurrenceId>;

export const taskAction = z.enum(["none", "record_usage", "confirm_photos"]);
export const taskStatus = z.enum(["open", "done", "skipped", "missed"]);

/** One day's run of a task. */
export const taskOccurrence = z.object({
  id: taskOccurrenceId,
  template_id: taskId,
  title: z.string(),
  action: taskAction,
  assignee_membership_id: membershipId.nullable().exactOptional(),
  assignee_role_id: z.string().min(1).nullable().exactOptional(),
  local_date: date,
  due_at: timestamp,
  status: taskStatus,
  completed_at: optionalTimestamp,
  completed_by: membershipId.nullable().exactOptional(),
  completed_by_name: optionalText,
  note: optionalText,
  /** Only on a confirm_photos task. */
  patients_without_photos_today: z.number().int().exactOptional(),
  /** Whether a proof photo is attached; read it with `getTaskProof`. Absent from older servers. */
  has_proof: z.boolean().exactOptional(),
}) satisfies z.ZodType<C.TaskOccurrence>;
/** The answer to a proof upload: send `proof_file_id` when completing the task. */
export const taskProofUploaded = z.object({ proof_file_id: z.string().min(1) }) satisfies z.ZodType<C.ProofUploaded>;
export type TaskProofUploaded = z.output<typeof taskProofUploaded>;
export type TaskOccurrence = z.output<typeof taskOccurrence>;

export const myTasks = z.object({
  date,
  items: z.array(taskOccurrence),
}) satisfies z.ZodType<C.MyTasks>;
export type MyTasks = z.output<typeof myTasks>;

/** One autoclave run. */
export const sterilisationCycle = z.object({
  id: z.string().min(1),
  load_note: z.string().nullable().exactOptional(),
  recorded_by_name: z.string().nullable().exactOptional(),
  run_at: timestamp,
}) satisfies z.ZodType<C.SterilisationCycle>;
export type SterilisationCycle = z.output<typeof sterilisationCycle>;

export const sterilisationCycleList = z.object({
  date,
  items: z.array(sterilisationCycle),
}) satisfies z.ZodType<C.SterilisationCycleList>;
export type SterilisationCycleList = z.output<typeof sterilisationCycleList>;

export type NewSterilisationCycle = C.NewSterilisationCycle;

export const taskSchedule = z.object({
  kind: z.enum(["once", "daily", "every_n_days", "weekdays"]).nullable().exactOptional(),
  once_at: optionalTimestamp,
  interval_days: z.number().int().nullable().exactOptional(),
  /** 1 (Monday) to 7 (Sunday). */
  weekdays: z.array(z.number().int()).nullable().exactOptional(),
  due_time: optionalText,
  starts_on: date.nullable().exactOptional(),
  ends_on: date.nullable().exactOptional(),
}) satisfies z.ZodType<C.TaskSchedule>;
export type TaskSchedule = z.output<typeof taskSchedule>;

export const task = z.object({
  id: taskId,
  title: z.string(),
  description: optionalText,
  assignee_membership_id: membershipId.nullable().exactOptional(),
  assignee_name: optionalText,
  assignee_role_id: z.string().min(1).nullable().exactOptional(),
  assignee_role_name: optionalText,
  schedule: taskSchedule,
  remind_every_minutes: z.number().int().nullable().exactOptional(),
  escalate_after: z.number().int(),
  action: taskAction,
  active: z.boolean(),
  is_default: z.boolean(),
  default_key: optionalText,
  created_at: timestamp,
  updated_at: timestamp,
}) satisfies z.ZodType<C.Task>;
export type Task = z.output<typeof task>;

export const taskList = z.object({ items: z.array(task) }) satisfies z.ZodType<C.TaskList>;
export type TaskList = z.output<typeof taskList>;

export const taskPreview = z.object({
  items: z.array(z.object({ local_date: date, due_at: timestamp })),
}) satisfies z.ZodType<C.TaskPreview>;
export type TaskPreview = z.output<typeof taskPreview>;

export const taskHistory = z.object({ items: z.array(taskOccurrence) }) satisfies z.ZodType<C.TaskHistory>;
export type TaskHistory = z.output<typeof taskHistory>;

// ── Patient history (full page) ─────────────────────────────────────────────

/** A tooth touched in a visit. `work` is parsed as text so a value added later doesn't break old clients. */
export const historyTooth = z.object({
  tooth: z.number().int(),
  finding: optionalText,
  procedure_key: optionalText,
  label: optionalText,
  work: z.string(),
}) satisfies z.ZodType<C.HistoryTooth>;
export type HistoryTooth = z.output<typeof historyTooth>;

export const historyFile = z.object({
  id: attachmentId,
  kind: z.string(),
  mime_type: z.string(),
  label: optionalText,
  created_at: timestamp,
}) satisfies z.ZodType<C.HistoryFile>;
export type HistoryFile = z.output<typeof historyFile>;

export const historyBill = z.object({
  id: invoiceId,
  number: optionalText,
  status: z.string(),
  total_paise: paise,
  paid_paise: paise,
}) satisfies z.ZodType<C.HistoryBill>;
export type HistoryBill = z.output<typeof historyBill>;

export const historyPlan = z.object({ id: planId, title: z.string(), status: z.string() }) satisfies z.ZodType<C.HistoryPlan>;
export type HistoryPlan = z.output<typeof historyPlan>;

export const historyCounts = z.object({
  notes: z.number().int(),
  recordings: z.number().int(),
  files: z.number().int(),
  procedures: z.number().int(),
}) satisfies z.ZodType<C.HistoryCounts>;

export const historyVisit = z.object({
  id: visitId,
  number: z.string(),
  status: z.string(),
  started_at: timestamp,
  ended_at: timestamp.nullable().exactOptional(),
  clinician: memberRef,
  chief_complaint: optionalText,
  teeth: z.array(historyTooth),
  images: z.array(historyFile),
  image_count: z.number().int(),
  note_first_line: optionalText,
  medicines: z.array(z.string()),
  bills: z.array(historyBill).exactOptional(),
  plans: z.array(historyPlan),
  counts: historyCounts,
}) satisfies z.ZodType<C.HistoryVisit>;
export type HistoryVisit = z.output<typeof historyVisit>;

export const patientHistory = z.object({
  visits: z.array(historyVisit),
  loose_files: z.array(historyFile),
  next_cursor: z.string().exactOptional(),
}) satisfies z.ZodType<C.PatientHistory>;
export type PatientHistory = z.output<typeof patientHistory>;
