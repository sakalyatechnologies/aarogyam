import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  appointmentStatus,
  readBranding,
  unwrap,
  type AllergyFields,
  type AppointmentChanges,
  type CheckInRequest,
  type ConflictPolicyChange,
  type MoveAppointment,
  type AppointmentFilter,
  type AppointmentId,
  type AppointmentStatus,
  type AttachmentId,
  type ImagePins,
  type ClinicSettingsChanges,
  type ConditionFields,
  type DateRange,
  type DentalChart,
  type LeaveId,
  type LetterheadSlot,
  type MemberChanges,
  type MembershipId,
  type NewAppointmentBody,
  type NewChartEntries,
  type NewToothCondition,
  type NewToothEruption,
  type NewToothStatus,
  type ToothStatus,
  type NewDentalTerm,
  type InvitationId,
  type NewInvitation,
  type NewLeave,
  type NewPatient,
  type NewProcedure,
  type NewReadings,
  type NotificationSettingsChanges,
  type ClinicHoursChange,
  type PublishNotice,
  type NewRole,
  type RolePermissionsUpdate,
  type NewVisit,
  type NoteContent,
  type NoteId,
  type PatientChanges,
  type PatientId,
  type PatientImport,
  type ImportChoices,
  type ImportSessionId,
  type PatientGapId,
  type PractitionerFields,
  type PractitionerId,
  type Session,
  type ProcedureId,
  type QueueTokenId,
  type RoomFields,
  type RoomId,
  type SessionId,
  type StatusChange,
  type Today,
  type NewUiPrefs,
  type UiPrefs,
  type TokenStatusChange,
  type VisitId,
  type WalkInBody,
  type WorkingHours,
} from "@aarogyam/api-client";
import { type ClinicContextValue, useClinic } from "./clinic.js";
import { LETTERHEAD, REFERENCE, ROLES, SCHEDULE } from "./lib/cache-policy.js";
import { splitRange } from "./lib/date-range.js";

/**
 * Recent patients while the box is empty, otherwise a search. The term travels in a POST body,
 * never a URL. Results live only in memory, keyed by clinic host so clinics never mix.
 */
export function usePatients(q: string, enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["patients", access.org_id, q],
    queryFn: ({ signal }) => unwrap(q === "" ? api.listPatients({ signal }) : api.searchPatients({ q, limit: 50 }, { signal })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function usePatient(id: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["patient", access.org_id, id],
    queryFn: ({ signal }) => (id === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.getPatient(id, { signal }))),
    enabled: id !== undefined,
  });
}

export function useCreatePatient() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewPatient) => unwrap(api.createPatient(input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["patients", access.org_id] }),
  });
}

export function useToday(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["today", access.org_id],
    queryFn: ({ signal }) => unwrap(api.getToday({ signal })),
    enabled,
    ...SCHEDULE,
    refetchInterval: 60_000,
  });
}

export function useUpdatePatient(id: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: PatientChanges) => unwrap(api.updatePatient(id, changes)),
    onSuccess: (patient) => {
      queryClient.setQueryData(["patient", access.org_id, id], patient);
      void queryClient.invalidateQueries({ queryKey: ["patients", access.org_id] });
    },
  });
}

export function useClinicSettings(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["clinic-settings", access.org_id],
    queryFn: ({ signal }) => unwrap(api.getClinicSettings({ signal })),
    enabled,
    ...REFERENCE,
  });
}

export function useClinicHours(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["clinic-hours", access.org_id],
    queryFn: ({ signal }) => unwrap(api.getClinicHours({ signal })),
    enabled,
    ...REFERENCE,
  });
}

export function useSetClinicHours() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: ClinicHoursChange) => unwrap(api.setClinicHours(change)),
    onSuccess: (hours) => {
      queryClient.setQueryData(["clinic-hours", access.org_id], hours);
    },
  });
}

export function useConsentNotices(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["consent-notices", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listConsentNotices({ signal })),
    enabled,
    ...REFERENCE,
  });
}

export function usePublishConsentNotice() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notice: PublishNotice) => unwrap(api.publishConsentNotice(notice)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["consent-notices", access.org_id] }),
  });
}

export function useNotificationSettings(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["notification-settings", access.org_id],
    queryFn: ({ signal }) => unwrap(api.getNotificationSettings({ signal })),
    enabled,
    ...REFERENCE,
  });
}

export function useUpdateNotificationSettings() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: NotificationSettingsChanges) => unwrap(api.updateNotificationSettings(changes)),
    onSuccess: (settings) => {
      queryClient.setQueryData(["notification-settings", access.org_id], settings);
    },
  });
}

export function useUpdateClinicSettings() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: ClinicSettingsChanges) => unwrap(api.updateClinicSettings(changes)),
    onSuccess: (settings) => {
      queryClient.setQueryData(["clinic-settings", access.org_id], settings);
      void queryClient.invalidateQueries({ queryKey: ["letterhead", access.org_id] });
      void queryClient.invalidateQueries({ queryKey: ["session"] });
    },
  });
}

/**
 * Applies a brand colour and mode to the portal at once, before the save returns: the layout reads
 * its theme from the session's branding. The returned function puts the old look back.
 */
export function useApplyBranding() {
  const { access } = useClinic();
  const queryClient = useQueryClient();
  const patch = (branding: { brand: string; mode: string } | undefined) => {
    queryClient.setQueriesData<Session>({ queryKey: ["session"] }, (session) =>
      session === undefined || branding === undefined || session.clinic.id !== access.org_id
        ? session
        : { ...session, clinic: { ...session.clinic, branding: { ...session.clinic.branding, ...branding } } },
    );
  };
  return {
    apply: (branding: { brand: string; mode: string }) => {
      const previous = queryClient.getQueriesData<Session>({ queryKey: ["session"] }).find(([, session]) => session?.clinic.id === access.org_id)?.[1]?.clinic
        .branding;
      patch(branding);
      return () => {
        const old = previous === undefined ? {} : readBranding(previous);
        patch(old.brand === undefined ? undefined : { brand: old.brand, mode: old.mode ?? "light" });
      };
    },
  };
}

/** What a clinic document prints: letterhead, details, doctors and signed image links. Links last an hour. */
export function useLetterhead(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["letterhead", access.org_id],
    queryFn: ({ signal }) => unwrap(api.getLetterhead({ signal })),
    enabled,
    ...LETTERHEAD,
  });
}

export function useUploadLetterheadImage() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slot, file }: { slot: LetterheadSlot; file: File }) => {
      const form = new FormData();
      form.set("file", file);
      return unwrap(api.uploadLetterheadImage(slot, form));
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["letterhead", access.org_id] }),
        queryClient.invalidateQueries({ queryKey: ["clinic-settings", access.org_id] }),
      ]),
  });
}

export function useRemoveLetterheadImage() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (slot: LetterheadSlot) => unwrap(api.removeLetterheadImage(slot)),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["letterhead", access.org_id] }),
        queryClient.invalidateQueries({ queryKey: ["clinic-settings", access.org_id] }),
      ]),
  });
}

export function useStaff(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["staff", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listStaff({ signal })),
    enabled,
    ...REFERENCE,
  });
}

export function useRoles() {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["roles", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listRoles({ signal })),
    ...ROLES,
  });
}

/** The permission catalogue and the standard roles' defaults, for Settings → Roles & access. */
export function useAccessCatalogue(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["access-catalogue", access.org_id],
    queryFn: ({ signal }) => unwrap(api.getAccessCatalogue({ signal })),
    enabled,
    ...ROLES,
  });
}

export function useRole(key: string | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["role", access.org_id, key],
    queryFn: ({ signal }) => unwrap(api.getRole(key ?? "", { signal })),
    enabled: key !== undefined,
  });
}

function useRoleInvalidation() {
  const { access } = useClinic();
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["roles", access.org_id] }),
      queryClient.invalidateQueries({ queryKey: ["role", access.org_id] }),
      queryClient.invalidateQueries({ queryKey: ["staff", access.org_id] }),
    ]);
}

export function useSetRolePermissions() {
  const { api } = useClinic();
  const invalidate = useRoleInvalidation();
  return useMutation({
    mutationFn: ({ key, update }: { key: string; update: RolePermissionsUpdate }) => unwrap(api.setRolePermissions(key, update)),
    onSuccess: invalidate,
  });
}

export function useCreateRole() {
  const { api } = useClinic();
  const invalidate = useRoleInvalidation();
  return useMutation({
    mutationFn: (input: NewRole) => unwrap(api.createRole(input)),
    onSuccess: invalidate,
  });
}

export function useDeleteRole() {
  const { api } = useClinic();
  const invalidate = useRoleInvalidation();
  return useMutation({
    mutationFn: (key: string) => unwrap(api.deleteRole(key)),
    onSuccess: invalidate,
  });
}

export function useInviteStaff() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewInvitation) => unwrap(api.inviteStaff(input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", access.org_id] }),
  });
}

export function useResendStaffInvitation() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: InvitationId) => unwrap(api.resendStaffInvitation(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", access.org_id] }),
  });
}

export function useCancelStaffInvitation() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: InvitationId) => unwrap(api.cancelStaffInvitation(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", access.org_id] }),
  });
}

export function useChangeStaffMember() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: MembershipId; changes: MemberChanges }) => unwrap(api.changeStaffMember(id, changes)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", access.org_id] }),
  });
}

export function useMySessions() {
  const { api } = useClinic();
  return useQuery({
    queryKey: ["my-sessions"],
    queryFn: ({ signal }) => unwrap(api.listMySessions({ signal })),
  });
}

export function useRevokeSession() {
  const { api } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: SessionId) => unwrap(api.revokeMySession(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["my-sessions"] }),
  });
}

// Rooms and practitioners (Settings -> Chairs and doctors, and the Calendar's pickers) ---------

export function useRooms() {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["rooms", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listRooms({ signal })),
    ...REFERENCE,
  });
}

export function useAddRoom() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RoomFields) => unwrap(api.addRoom(input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rooms", access.org_id] }),
  });
}

export function useChangeRoom() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: RoomId; changes: RoomFields }) => unwrap(api.changeRoom(id, changes)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rooms", access.org_id] }),
  });
}

export function useRemoveRoom() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: RoomId) => unwrap(api.removeRoom(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rooms", access.org_id] }),
  });
}

export function usePractitioners() {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["practitioners", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listPractitioners({ signal })),
    ...REFERENCE,
  });
}

export function useAddPractitioner() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PractitionerFields) => unwrap(api.addPractitioner(input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["practitioners", access.org_id] }),
  });
}

export function useChangePractitioner() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: PractitionerId; changes: PractitionerFields }) => unwrap(api.changePractitioner(id, changes)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["practitioners", access.org_id] }),
  });
}

export function useRemovePractitioner() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: PractitionerId) => unwrap(api.removePractitioner(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["practitioners", access.org_id] }),
  });
}

/** Shared query options for a practitioner's working hours. Used by useWorkingHours and useWorkingHoursMany. */
export function workingHoursQueryOptions(
  orgId: string,
  practitionerId: PractitionerId,
  api: ClinicContextValue['api'],
) {
  return {
    ...REFERENCE,
    queryKey: ["working-hours", orgId, practitionerId] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => unwrap(api.getWorkingHours(practitionerId, { signal })),
  } as const;
}

export function useWorkingHours(id: PractitionerId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["working-hours", access.org_id, id] as const,
    queryFn: ({ signal }) =>
      id === undefined
        ? Promise.reject(new Error("no practitioner"))
        : workingHoursQueryOptions(access.org_id, id, api).queryFn({ signal }),
    enabled: id !== undefined,
  });
}

/** Fetch working hours for many practitioners at once, sharing the same query-key shape as useWorkingHours. */
export function useWorkingHoursMany(ids: PractitionerId[]) {
  const { api, access } = useClinic();
  return useQueries({
    queries: ids.map((id) => ({ ...workingHoursQueryOptions(access.org_id, id, api), enabled: true })),
  });
}

export function useSetWorkingHours() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hours }: { id: PractitionerId; hours: WorkingHours }) => unwrap(api.setWorkingHours(id, hours)),
    onSuccess: (_hours, { id }) => queryClient.invalidateQueries({ queryKey: ["working-hours", access.org_id, id] as const }),
  });
}

export function useLeave(range: DateRange) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["leave", access.org_id, range.from, range.to],
    // The API takes at most 31 days per request, so a long window is fetched in pieces.
    queryFn: async ({ signal }) => {
      const pages = await Promise.all(splitRange(range).map((piece) => unwrap(api.listLeave(piece, { signal }))));
      return { items: pages.flatMap((page) => page.items) };
    },
  });
}

export function useAddLeave() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewLeave) => unwrap(api.addLeave(input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["leave", access.org_id] }),
  });
}

export function useRemoveLeave() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: LeaveId) => unwrap(api.removeLeave(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["leave", access.org_id] }),
  });
}

// Calendar and appointments ---------------------------------------------------------------------

export function useAppointments(filter: AppointmentFilter) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["appointments", access.org_id, filter.from, filter.to, filter.roomId, filter.practitionerId],
    queryFn: ({ signal }) => unwrap(api.listAppointments(filter, { signal })),
    ...SCHEDULE,
    placeholderData: keepPreviousData,
  });
}

/** Visits with no appointment, for the calendar. Keyed under `appointments`, so whatever refreshes the calendar refreshes these too. */
export function useWalkIns(filter: AppointmentFilter) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["appointments", access.org_id, "walk-ins", filter.from, filter.to, filter.roomId, filter.practitionerId],
    queryFn: ({ signal }) => unwrap(api.listWalkIns(filter, { signal })),
    ...SCHEDULE,
    placeholderData: keepPreviousData,
  });
}

function invalidateSchedule(queryClient: ReturnType<typeof useQueryClient>, orgId: string) {
  void queryClient.invalidateQueries({ queryKey: ["appointments", orgId] });
  void queryClient.invalidateQueries({ queryKey: ["today", orgId] });
  void queryClient.invalidateQueries({ queryKey: ["queue", orgId] });
  invalidateMouth(queryClient, orgId);
}

export function useBookAppointment() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewAppointmentBody) => unwrap(api.bookAppointment(input)),
    onSuccess: () => { invalidateSchedule(queryClient, access.org_id); },
  });
}

export function useChangeAppointment() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: AppointmentId; changes: AppointmentChanges }) => unwrap(api.changeAppointment(id, changes)),
    onSuccess: () => { invalidateSchedule(queryClient, access.org_id); },
  });
}

/** Reschedules a request and confirms it in one step. */
export function useMoveAppointment() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to }: { id: AppointmentId; to: MoveAppointment }) => unwrap(api.moveAppointment(id, to)),
    onSuccess: () => { invalidateSchedule(queryClient, access.org_id); },
  });
}

/** A doctor's own answer to a taken time. */
export function useConflictPolicy(id: PractitionerId) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["conflict-policy", access.org_id, id],
    queryFn: ({ signal }) => unwrap(api.getConflictPolicy(id, { signal })),
    ...REFERENCE,
  });
}

export function useSetConflictPolicy() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, policy }: { id: PractitionerId; policy: ConflictPolicyChange }) => unwrap(api.setConflictPolicy(id, policy)),
    onSuccess: (saved, { id }) => { queryClient.setQueryData(["conflict-policy", access.org_id, id], saved); },
  });
}

/** What the optimistic update changes on a cached Today when an appointment moves to `status`. */
function applyStatus(today: Today, id: AppointmentId, status: AppointmentStatus): Today {
  const found = today.appointments.find((a) => a.id === id);
  if (found === undefined) {
    return today;
  }
  const stamp = new Date().toISOString();
  const wasWaiting = found.status === "arrived";
  const counts = { ...today.counts };
  if (status === "arrived") {
    counts.waiting += 1;
  } else if (wasWaiting && (status === "in_chair" || status === "completed")) {
    counts.waiting = Math.max(0, counts.waiting - 1);
  }
  if (status === "completed") {
    counts.done += 1;
  }
  return {
    ...today,
    counts,
    appointments: today.appointments.map((a) =>
      a.id !== id
        ? a
        : {
            ...a,
            status,
            ...(status === "arrived" ? { arrived_at: stamp } : {}),
            ...(status === "in_chair" ? { seated_at: stamp } : {}),
            ...(status === "completed" ? { completed_at: stamp } : {}),
          },
    ),
    attention: today.attention.filter((item) => item.appointment_id !== id),
  };
}

/** Checks a booked patient in with the details the desk collected; refreshes the same lists a status change does, and the patient. */
export function useCheckInAppointment() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: AppointmentId; input: CheckInRequest }) => unwrap(api.checkInAppointment(id, input)),
    onSettled: () => {
      invalidateSchedule(queryClient, access.org_id);
      void queryClient.invalidateQueries({ queryKey: ["patient", access.org_id] });
      void queryClient.invalidateQueries({ queryKey: ["incomplete-patients", access.org_id] });
    },
  });
}

/** Moves an appointment along. Today updates at once and is put back if the API refuses. */
export function useSetAppointmentStatus() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  const key = ["today", access.org_id];
  return useMutation({
    mutationFn: ({ id, change }: { id: AppointmentId; change: StatusChange }) => unwrap(api.setAppointmentStatus(id, change)),
    onMutate: async ({ id, change }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<Today>(key);
      if (before !== undefined) {
        const parsed = appointmentStatus.safeParse(change.status);
        if (parsed.success) {
          queryClient.setQueryData<Today>(key, applyStatus(before, id, parsed.data));
        }
      }
      return { before };
    },
    onError: (_error, _vars, context) => {
      if (context?.before !== undefined) {
        queryClient.setQueryData<Today>(key, context.before);
      }
    },
    onSettled: () => { invalidateSchedule(queryClient, access.org_id); },
  });
}

// Queue -------------------------------------------------------------------------------------

/** How often the queue board asks again: patients arrive and move while it is open. */
export const QUEUE_POLL_MS = 20_000;

export function useQueue(date?: string, options: { enabled?: boolean } = {}) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["queue", access.org_id, date],
    queryFn: ({ signal }) => unwrap(api.listQueue(date, { signal })),
    ...SCHEDULE,
    enabled: options.enabled ?? true,
    refetchInterval: QUEUE_POLL_MS,
  });
}

export function useAddWalkIn() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: WalkInBody) => unwrap(api.addWalkIn(input)),
    onSuccess: () => { invalidateSchedule(queryClient, access.org_id); },
  });
}

export function useSetQueueStatus() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, change }: { id: QueueTokenId; change: TokenStatusChange }) => unwrap(api.setQueueStatus(id, change)),
    onSuccess: () => { invalidateSchedule(queryClient, access.org_id); },
  });
}

// Patient import ------------------------------------------------------------------------------

export function useImportPatients() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PatientImport) => unwrap(api.importPatients(input)),
    onSuccess: (result) => {
      if (result.mode === "commit") {
        void queryClient.invalidateQueries({ queryKey: ["patients", access.org_id] });
      }
    },
  });
}

// Smart import: the clinic's own CSV or Excel file, and the to-do list it leaves ----------------

export function useUploadImportFile() {
  const { api } = useClinic();
  return useMutation({ mutationFn: (form: FormData) => unwrap(api.uploadImportFile(form)) });
}

export function usePreviewImport() {
  const { api } = useClinic();
  return useMutation({
    mutationFn: ({ id, choices }: { id: ImportSessionId; choices: ImportChoices }) => unwrap(api.previewImport(id, choices)),
  });
}

export function useCommitImport() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, choices }: { id: ImportSessionId; choices: ImportChoices }) => unwrap(api.commitImport(id, choices)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["patients", access.org_id] });
      void queryClient.invalidateQueries({ queryKey: ["incomplete-patients", access.org_id] });
    },
  });
}

export function useDiscardImport() {
  const { api } = useClinic();
  return useMutation({ mutationFn: (id: ImportSessionId) => unwrap(api.discardImport(id)) });
}

/** A short-lived link to the clinic's original file of an import. */
export function useImportFileLink() {
  const { api } = useClinic();
  return useMutation({ mutationFn: (id: ImportSessionId) => unwrap(api.getImportFileDownloadLink(id)) });
}

/** Deletes the original file of an import; the session and its patients stay. */
export function useDeleteImportFile() {
  const { api } = useClinic();
  return useMutation({ mutationFn: (id: ImportSessionId) => unwrap(api.deleteImportFile(id)) });
}

/** Imported patients still missing details; kept fresh because the front desk works through it. */
export function useIncompletePatients() {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["incomplete-patients", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listIncompletePatients({ signal })),
  });
}

export function useDismissIncomplete() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: PatientGapId) => unwrap(api.dismissIncompletePatient(id)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["incomplete-patients", access.org_id] });
    },
  });
}

// Clinical: flags, timeline, visits, notes, vitals, procedures, dental chart, files (M4) ---------

export function useClinicalFlags(patientId: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["clinical-flags", access.org_id, patientId],
    queryFn: ({ signal }) => (patientId === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.getClinicalFlags(patientId, { signal }))),
    enabled: patientId !== undefined,
  });
}

export function useAddAllergy(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AllergyFields) => unwrap(api.addAllergy(patientId, input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clinical-flags", access.org_id, patientId] }),
  });
}

export function useAddCondition(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ConditionFields) => unwrap(api.addCondition(patientId, input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clinical-flags", access.org_id, patientId] }),
  });
}

export function useTimeline(patientId: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["timeline", access.org_id, patientId],
    queryFn: ({ signal }) => (patientId === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.getTimeline(patientId, { signal }))),
    enabled: patientId !== undefined,
  });
}

export function useVisits(patientId: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["visits", access.org_id, patientId],
    queryFn: ({ signal }) => (patientId === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.listVisits(patientId, { signal }))),
    enabled: patientId !== undefined,
  });
}

export function useVisit(visitId: VisitId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["visit", access.org_id, visitId],
    queryFn: ({ signal }) => (visitId === undefined ? Promise.reject(new Error("no visit")) : unwrap(api.getVisit(visitId, { signal }))),
    enabled: visitId !== undefined,
  });
}

function invalidatePatientRecord(queryClient: ReturnType<typeof useQueryClient>, orgId: string, patientId: PatientId) {
  void queryClient.invalidateQueries({ queryKey: ["timeline", orgId, patientId] });
  void queryClient.invalidateQueries({ queryKey: ["visits", orgId, patientId] });
  void queryClient.invalidateQueries({ queryKey: ["procedures", orgId, patientId] });
  void queryClient.invalidateQueries({ queryKey: ["dental-chart", orgId, patientId] });
}

export function useStartVisit(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewVisit) => unwrap(api.startVisit(patientId, input)),
    onSuccess: () => {
      invalidatePatientRecord(queryClient, access.org_id, patientId);
    },
  });
}

export function useCloseVisit(patientId: PatientId, visitId: VisitId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.closeVisit(visitId)),
    onSuccess: () => {
      invalidatePatientRecord(queryClient, access.org_id, patientId);
      void queryClient.invalidateQueries({ queryKey: ["visit", access.org_id, visitId] });
    },
  });
}

export function useCreateNote(visitId: VisitId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (content: NoteContent) => unwrap(api.createNote(visitId, content)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["visit", access.org_id, visitId] }),
  });
}

export function useSignNote(visitId: VisitId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: NoteId) => unwrap(api.signNote(id)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["visit", access.org_id, visitId] });
      void queryClient.invalidateQueries({ queryKey: ["timeline", access.org_id] });
    },
  });
}

export function useRecordObservations(visitId: VisitId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewReadings) => unwrap(api.recordObservations(visitId, input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["visit", access.org_id, visitId] }),
  });
}

export function useProcedures(patientId: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["procedures", access.org_id, patientId],
    queryFn: ({ signal }) => (patientId === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.listProcedures(patientId, { signal }))),
    enabled: patientId !== undefined,
  });
}

export function useRecordProcedure(visitId: VisitId, patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewProcedure) => unwrap(api.recordProcedure(visitId, input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["visit", access.org_id, visitId] });
      void queryClient.invalidateQueries({ queryKey: ["procedures", access.org_id, patientId] });
      void queryClient.invalidateQueries({ queryKey: ["timeline", access.org_id, patientId] });
      invalidateMouth(queryClient, access.org_id);
    },
  });
}

export function useCompleteProcedure(visitId: VisitId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: ProcedureId) => unwrap(api.completeProcedure(id)),
    onSuccess: () => {
      invalidateMouth(queryClient, access.org_id);
      return queryClient.invalidateQueries({ queryKey: ["visit", access.org_id, visitId] });
    },
  });
}

/** Show patient's studio layer (slice 2a): the usual options for the recorded situations. Refetched with the mouth. */
export function useVisitPresent(visitId: VisitId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["visit-mouth", access.org_id, visitId, "present"],
    queryFn: ({ signal }) => (visitId === undefined ? Promise.reject(new Error("no visit")) : unwrap(api.getVisitPresent(visitId, { signal }))),
    enabled: visitId !== undefined,
  });
}

/** "What we discussed" for a visit (slice 2e): the current rows. */
export function useVisitPresentDiscussions(visitId: VisitId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["present-discussions", access.org_id, visitId],
    queryFn: ({ signal }) => (visitId === undefined ? Promise.reject(new Error("no visit")) : unwrap(api.listPresentDiscussions(visitId, { signal }))),
    enabled: visitId !== undefined,
  });
}

/** Saves what was discussed, one row per tooth and situation; each supersedes the one before. */
export function useSavePresentDiscussions(visitId: VisitId | undefined) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (drafts: readonly { tooth: number; situation: string; options: { key: string; preferred: boolean }[]; send?: boolean }[]) => {
      if (visitId === undefined) throw new Error("no visit");
      for (const d of drafts) {
        await unwrap(api.savePresentDiscussion(visitId, { tooth: d.tooth, situation: d.situation, options: d.options, send_to_patient: d.send === true }));
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["present-discussions", access.org_id, visitId] }),
  });
}

/** Present mode's mouth snapshot (design §1.12): the same JSON the patient's page shows. */
export function useVisitMouth(visitId: VisitId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["visit-mouth", access.org_id, visitId],
    queryFn: ({ signal }) => (visitId === undefined ? Promise.reject(new Error("no visit")) : unwrap(api.getVisitMouth(visitId, { signal }))),
    enabled: visitId !== undefined,
  });
}

/**
 * Refetches every open mouth view (DF6): after chart entries, tooth details, tooth-status saves, procedures, plan changes and
 * bookings, which can each change a tooth or `next_visit`.
 */
export function invalidateMouth(queryClient: ReturnType<typeof useQueryClient>, orgId: string) {
  void queryClient.invalidateQueries({ queryKey: ["visit-mouth", orgId] });
}

/** Merges a change into a tooth's condition (§1.13): omitted fields stay, `null` clears. */
export function useSetToothCondition(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ tooth, input }: { tooth: number; input: NewToothCondition }) => unwrap(api.setToothCondition(patientId, tooth, input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["dental-chart", access.org_id, patientId] });
      invalidateMouth(queryClient, access.org_id);
    },
  });
}

/** Sets a permanent tooth's eruption and angle (§1.13, VS1 B5). */
export function useSetToothEruption(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ tooth, input }: { tooth: number; input: NewToothEruption }) => unwrap(api.setToothEruption(patientId, tooth, input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["dental-chart", access.org_id, patientId] });
      invalidateMouth(queryClient, access.org_id);
    },
  });
}

export function useDentalChart(patientId: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["dental-chart", access.org_id, patientId],
    queryFn: ({ signal }) => (patientId === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.getDentalChart(patientId, undefined, { signal }))),
    enabled: patientId !== undefined,
  });
}

/** Adds a procedure or material for the clinic and puts it in every cached chart's list, so the dropdowns offer it at once without a reload. */
export function useAddDentalTerm() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewDentalTerm) => unwrap(api.addDentalTerm(input)),
    onSuccess: (term) => {
      void queryClient.invalidateQueries({ queryKey: ["dental-terms", access.org_id] });
      queryClient.setQueriesData<DentalChart>({ queryKey: ["dental-chart", access.org_id] }, (chart) =>
        chart === undefined || chart.terms.some((t) => t.id === term.id) ? chart : { ...chart, terms: [...chart.terms, term] },
      );
    },
  });
}

export function useRecordChartEntries(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewChartEntries) => unwrap(api.recordChartEntries(patientId, input)),
    onSuccess: () => {
      invalidateMouth(queryClient, access.org_id);
      return queryClient.invalidateQueries({ queryKey: ["dental-chart", access.org_id, patientId] });
    },
  });
}

/** Puts a tooth's status into every cached chart of the patient (or takes it out), so the chip and the Health view change at once. */
function withStatus(chart: DentalChart | undefined, tooth: number, status: ToothStatus | undefined): DentalChart | undefined {
  if (chart === undefined) return chart;
  const others = (chart.statuses ?? []).filter((s) => s.tooth !== tooth);
  const statuses = status === undefined ? others : [...others, status].sort((a, b) => a.tooth - b.tooth);
  const { current, history, terms } = chart;
  return statuses.length === 0 ? { current, history, terms } : { current, history, terms, statuses };
}

/**
 * Sets a tooth's health status, optimistically: the cached chart shows it before the server answers and goes back if it
 * refuses. `status` is how the chart should show it meanwhile.
 */
export function useSetToothStatus(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  const key = ["dental-chart", access.org_id, patientId];
  return useMutation({
    mutationFn: ({ tooth, input }: { tooth: number; input: NewToothStatus; status: ToothStatus }) => unwrap(api.setToothStatus(patientId, tooth, input)),
    onMutate: async ({ tooth, status }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueriesData<DentalChart>({ queryKey: key });
      queryClient.setQueriesData<DentalChart>({ queryKey: key }, (chart) => withStatus(chart, tooth, status));
      return { before };
    },
    onError: (_error, _input, context) => {
      for (const [queryKey, chart] of context?.before ?? []) queryClient.setQueryData(queryKey, chart);
    },
    onSuccess: (saved, { tooth }) => {
      queryClient.setQueriesData<DentalChart>({ queryKey: key }, (chart) => withStatus(chart, tooth, saved));
      invalidateMouth(queryClient, access.org_id);
    },
  });
}

/** Clears a tooth's health status (superseded on the server), optimistically. */
export function useClearToothStatus(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  const key = ["dental-chart", access.org_id, patientId];
  return useMutation({
    mutationFn: (tooth: number) => unwrap(api.clearToothStatus(patientId, tooth)),
    onMutate: async (tooth) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueriesData<DentalChart>({ queryKey: key });
      queryClient.setQueriesData<DentalChart>({ queryKey: key }, (chart) => withStatus(chart, tooth, undefined));
      return { before };
    },
    onError: (_error, _tooth, context) => {
      for (const [queryKey, chart] of context?.before ?? []) queryClient.setQueryData(queryKey, chart);
    },
    onSuccess: () => {
      invalidateMouth(queryClient, access.org_id);
    },
  });
}

export function useAttachments(patientId: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["attachments", access.org_id, patientId],
    queryFn: ({ signal }) => (patientId === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.listAttachments(patientId, { signal }))),
    enabled: patientId !== undefined,
  });
}

/** The tooth pins placed on an X-ray or photo, kept for the next visit (slice 2g). */
export function useImagePins(imageId: AttachmentId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["image-pins", access.org_id, imageId],
    queryFn: ({ signal }) => (imageId === undefined ? Promise.reject(new Error("no image")) : unwrap(api.listImagePins(imageId, { signal }))),
    enabled: imageId !== undefined,
  });
}

/** Saves the whole pin set of one image. */
export function useSaveImagePins() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ imageId, pins }: { imageId: AttachmentId; pins: ImagePins }) => unwrap(api.saveImagePins(imageId, pins)),
    onSuccess: (saved, { imageId }) => {
      queryClient.setQueryData(["image-pins", access.org_id, imageId], saved);
    },
  });
}

/** The tooth colour saved for the patient's Painted smile (`shade` null when never saved). */
export function useSmileShade(patientId: PatientId | undefined) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["smile-shade", access.org_id, patientId],
    queryFn: ({ signal }) => (patientId === undefined ? Promise.reject(new Error("no patient")) : unwrap(api.getSmileShade(patientId, { signal }))),
    enabled: patientId !== undefined,
  });
}

/** Saves the patient's tooth colour. */
export function useSaveSmileShade() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ patientId, shade }: { patientId: PatientId; shade: number }) => unwrap(api.saveSmileShade(patientId, { shade })),
    onSuccess: (saved, { patientId }) => {
      queryClient.setQueryData(["smile-shade", access.org_id, patientId], saved);
    },
  });
}

export function useUploadAttachment(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (form: FormData) => unwrap(api.uploadAttachment(patientId, form)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["attachments", access.org_id, patientId] });
      void queryClient.invalidateQueries({ queryKey: ["timeline", access.org_id, patientId] });
    },
  });
}

export function useDownloadLink() {
  const { api } = useClinic();
  return useMutation({ mutationFn: (id: AttachmentId) => unwrap(api.getDownloadLink(id)) });
}

/** Online sign-ups that may be an existing patient (same phone), for the desk to merge or dismiss. */
export function usePatientDuplicates(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["patient-duplicates", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listPatientDuplicates({ signal })),
    enabled,
  });
}

function useRefreshDuplicates() {
  const { access } = useClinic();
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["patient-duplicates", access.org_id] });
  };
}

export function useDismissDuplicate() {
  const { api } = useClinic();
  const refresh = useRefreshDuplicates();
  return useMutation({ mutationFn: (id: string) => unwrap(api.dismissPatientDuplicate(id)), onSuccess: refresh });
}

/** Merges an online sign-up into the existing patient; the schedule and directory change with it. */
export function useMergePatient() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  const refresh = useRefreshDuplicates();
  return useMutation({
    mutationFn: ({ id, into }: { id: PatientId; into: PatientId }) => unwrap(api.mergePatient(id, { into_patient_id: into })),
    onSuccess: () => {
      refresh();
      invalidateSchedule(queryClient, access.org_id);
      void queryClient.invalidateQueries({ queryKey: ["patients", access.org_id] });
    },
  });
}

/** The caller's saved screen choices (Show patient style, history view); defaults until saved. */
export function useUiPrefs() {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["ui-prefs", access.org_id],
    queryFn: ({ signal }) => unwrap(api.getUiPrefs({ signal })),
    staleTime: 5 * 60_000,
  });
}

/** Saves screen choices; optimistic, and rolled back when the save fails. */
export function useSaveUiPrefs() {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  const key = ["ui-prefs", access.org_id];
  return useMutation({
    mutationFn: (input: NewUiPrefs) => unwrap(api.saveUiPrefs(input)),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<UiPrefs>(key);
      queryClient.setQueryData<UiPrefs>(key, {
        present_style: input.present_style ?? before?.present_style ?? "story",
        history_view: input.history_view ?? before?.history_view ?? "page",
      });
      return { before };
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData(key, context?.before);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(key, saved);
    },
  });
}
