/** The real client: `fetch` against one API host, decoding every response at the boundary. */

import { z } from "zod";

import type { ApiClient, DateRange } from "./client.js";
import { failure, parseApiError, success, type ApiResult } from "./result.js";
import { arrivalList, arrivePage, intakeOptions, patientIntake, pincodeInfo, received, selfCheckInSettings } from "./schemas.js";
import {
  allergy,
  allergyList,
  plan,
  planList,
  applications,
  staffSupportGrants,
  appointmentList,
  calendarWalkInList,
  approvedApplication,
  attachment,
  availability,
  booked,
  sitePage,
  sitePhoto,
  setup,
  websiteSettings,
  bookingOptions,
  attachmentList,
  cancelled,
  clinicDetail,
  clinicInvited,
  ownerInvitationDelivery,
  resentOwnerInvitation,
  clinicWhatsappNumber,
  clinicSettings,
  letterhead,
  letterheadDocument,
  clinicalFlags,
  collections,
  analytics,
  expense,
  expenseList,
  recurringExpense,
  recurringExpenseList,
  condition,
  conditionList,
  consoleClinics,
  createdClinic,
  createdInvitation,
  dentalChart,
  toothNote,
  toothNoteList,
  toothStatus,
  toothCondition,
  toothEruption,
  mouthSnapshot,
  presentSettings,
  presentStudio,
  presentDiscussion,
  presentDiscussionList,
  imagePins,
  smileShade,
  visitStory,
  dashboardLayoutView,
  dentalTerm,
  devTokenResponse,
  downloadLink,
  fileSharing,
  patientAppAccess,
  patientAppInvitation,
  patientLinkDecided,
  drugList,
  importResult,
  importSession,
  incompleteList,
  smartImportResult,
  invoice,
  upiLink,
  collectSummary,
  billSuggestion,
  invoiceList,
  handoff,
  handoffSession,
  joined,
  leave,
  leaveList,
  affectedAppointmentList,
  staffOpsSettings,
  timeOff,
  timeOffList,
  avatar,
  meResponse,
  member,
  metricsResponse,
  dbInsights,
  usageInsights,
  routeInsights,
  frontEndInsights,
  pageInsights,
  costInsights,
  mySessionsResponse,
  note,
  noteVersions,
  observationList,
  patient,
  patientList,
  payment,
  paymentList,
  pendingReport,
  practitioner,
  practitionerList,
  issuedPrescription,
  allergyCheck,
  prescription,
  prescriptionList,
  priceItem,
  priceItemList,
  expiringList,
  inventoryItemAlerts,
  stockAnalytics,
  inventoryItem,
  inventoryItemDetail,
  inventoryItemList,
  purchaseOrder,
  purchaseOrderList,
  stockChange,
  stockImportPreview,
  stockImportResult,
  stockSummary,
  supplier,
  supplierList,
  procedure,
  procedureList,
  qualityReport,
  missedList,
  recall,
  recallList,
  queueDay,
  toCollectList,
  queueToken,
  monthSummary,
  labBalance,
  labContact,
  labOrder,
  labOrderList,
  labPayment,
  labPaymentList,
  labReminderQueued,
  labVendor,
  labVendorList,
  openLabOrderPage,
  registrationReceived,
  requestId,
  room,
  roomList,
  rolesResponse,
  accessCatalogue,
  roleDetail,
  savedRole,
  savedAppointment,
  sessionResponse,
  slugCheck,
  shareLink,
  recordShare,
  recordShares,
  closedVisit,
  finishedVisit,
  visitLink,
  visitPatientMessage,
  visitOffers,
  patientOffers,
  offerReport,
  offerSettings,
  messagePreview,
  messagePrefs,
  uiPrefs,
  visitSummary,
  savedMedicineSet,
  savedMedicineSetList,
  sharedPreview,
  sharedRecords,
  staffResponse,
  statusChanged,
  conflictPolicy,
  patientNotes,
  consent,
  consentList,
  summaryNote,
  timeline,
  patientHistory,
  todayMoney,
  todayResponse,
  unsubscribed,
  verification,
  visit,
  visitDetail,
  visitList,
  voidResponse,
  workingHours,
  type RequestId,
} from "./schemas.js";
import { ownDentalTerm, ownDentalTermList, supportActionList, supportGrantList, supportGrantView } from "./schemas.js";
import { sterilisationCycle, sterilisationCycleList } from "./schemas.js";
import { patientThreadDetail, patientThreadList } from "./schemas.js";
import { myTasks, task, taskHistory, taskList, taskOccurrence, taskPreview, taskProofUploaded } from "./schemas.js";
import { checkedIn, duplicateList, legalHold, merged, patientTags, tagCounts, consentLink, consentRequested, consentSigned, familyLink, familyList, patientsSummary, phoneMatches, quickPicks, startedVisit, walkIn } from "./schemas.js";
import { conversation, labReminders, messageStats } from "./schemas.js";
import {
  audience,
  audiencePreview,
  badges,
  campaign,
  campaigns,
  chatMessage,
  chatMessageList,
  conversationList,
  conversationStarted,
  messageList,
  messageTemplates,
  messagesQueued,
} from "./schemas.js";
import { clinicHours, consentNotice, consentNoticeList, inboxList, markedRead, notificationList, notificationSettings, profile, revokedSessions, unreadCount } from "./schemas.js";

/** Returns the current access token, or `null` when signed out. */
export type TokenSource = () => Promise<string | null> | string | null;

export interface HttpClientOptions {
  /** Defaults to the global `fetch`; tests pass their own. */
  fetch?: typeof fetch;
}

type Query = Readonly<Record<string, string | number | undefined>>;

interface Call<T> {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  schema: z.ZodType<T>;
  query?: Query;
  body?: unknown;
  /** Extra request headers, such as `Idempotency-Key`. */
  headers?: Readonly<Record<string, string>>;
  /** The success body is a file, returned as a `Blob` (the `schema` is not used). */
  binary?: boolean;
  /** Skip reading or attaching the bearer token (unauthenticated public routes). */
  anonymous?: true;
  signal?: AbortSignal | undefined;
}

/**
 * Creates a client for the API at `baseUrl`: an origin such as
 * `http://sunrise.localtest.me:5173`, or `""` for the page's own origin (the usual case).
 */
export function createHttpClient(baseUrl: string, getToken: TokenSource, options: HttpClientOptions = {}): ApiClient {
  const send = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const root = baseUrl.replace(/\/+$/, "");

  async function call<T>({ method, path, schema, query, body, headers: extraHeaders, binary, anonymous, signal }: Call<T>): Promise<ApiResult<T>> {
    const headers = new Headers({ accept: binary === true ? "*/*" : "application/json" });
    if (anonymous !== true) {
      let token: string | null;
      try {
        token = await getToken();
      } catch {
        token = null;
      }
      if (token !== null && token !== "") {
        headers.set("authorization", `Bearer ${token}`);
      }
    }
    if (extraHeaders !== undefined) {
      for (const [key, value] of Object.entries(extraHeaders)) {
        headers.set(key, value);
      }
    }
    // Patient data must never sit in the browser's HTTP cache.
    const init: RequestInit = { method, headers, cache: "no-store" };
    if (body instanceof FormData) {
      // The browser sets `content-type` itself, with the multipart boundary.
      init.body = body;
    } else if (body !== undefined) {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(body);
    }
    if (signal !== undefined) {
      init.signal = signal;
    }

    let response: Response;
    try {
      response = await send(`${root}${path}${toSearch(query)}`, init);
    } catch (thrown) {
      return failure(
        signal?.aborted === true || isAbortError(thrown)
          ? { status: 0, code: "aborted", message: "The request was cancelled." }
          : { status: 0, code: "network_error", message: "Can't reach Aarogyam. Check your connection and try again." },
      );
    }

    const id = readRequestId(response);
    if (binary === true && response.ok) {
      try {
        // The `schema` of a binary call checks for a `Blob`.
        const file = schema.safeParse(await response.blob());
        if (file.success) {
          return success(file.data);
        }
      } catch {
        // Falls through to the failure below.
      }
      return failure({ status: response.status, code: "network_error", message: "Can't reach Aarogyam. Check your connection and try again." });
    }
    const payload = await readJson(response);
    if (!response.ok) {
      return failure(parseApiError(response.status, payload, id));
    }
    const decoded = schema.safeParse(payload);
    if (!decoded.success) {
      // The issues may quote values from the body, so they are never surfaced.
      return failure({
        status: response.status,
        code: "invalid_response",
        message: "The server sent a response this app doesn't understand. Please reload.",
        ...(id === undefined ? {} : { requestId: id }),
      });
    }
    return success(decoded.data);
  }

  return {
    getMe: (opts) => call({ method: "GET", path: "/api/v1/me", schema: meResponse, signal: opts?.signal }),
    acceptInvitation: (input, opts) =>
      call({ method: "POST", path: "/api/v1/invitations/accept", schema: joined, body: input, signal: opts?.signal }),
    createHandoff: (input, opts) => call({ method: "POST", path: "/api/v1/auth/handoff", schema: handoff, body: input, signal: opts?.signal }),
    redeemHandoff: (input, opts) =>
      call({ method: "POST", path: "/api/v1/auth/handoff/redeem", schema: handoffSession, body: input, signal: opts?.signal }),
    getSession: (opts) => call({ method: "GET", path: "/api/v1/session", schema: sessionResponse, signal: opts?.signal }),
    listPatients: (opts) =>
      call({
        method: "GET",
        path: "/api/v1/patients",
        schema: patientList,
        query: {
          sort: opts?.sort,
          dir: opts?.dir,
          offset: opts?.offset === undefined ? undefined : String(opts.offset),
          limit: opts?.limit === undefined ? undefined : String(opts.limit),
          with_balance: opts?.withBalance === true ? "true" : undefined,
          recalls_due: opts?.recallsDue === true ? "true" : undefined,
          new_this_month: opts?.newThisMonth === true ? "true" : undefined,
        },
        signal: opts?.signal,
      }),
    searchPatients: (search, opts) =>
      call({
        method: "POST",
        path: "/api/v1/patients/search",
        schema: patientList,
        body: {
          q: search.q.trim(),
          ...(search.limit === undefined ? {} : { limit: search.limit }),
          ...(search.withBalance === true ? { with_balance: true } : {}),
          ...(search.recallsDue === true ? { recalls_due: true } : {}),
          ...(search.newThisMonth === true ? { new_this_month: true } : {}),
        },
        signal: opts?.signal,
      }),
    getPatient: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}`, schema: patient, signal: opts?.signal }),
    createPatient: (input, opts) =>
      call({ method: "POST", path: "/api/v1/patients", schema: patient, body: input, signal: opts?.signal }),
    getToday: (opts) => call({ method: "GET", path: "/api/v1/today", schema: todayResponse, query: { date: opts?.date }, signal: opts?.signal }),
    getMonthSummary: (month, opts) =>
      call({ method: "GET", path: "/api/v1/appointments/month-summary", schema: monthSummary, query: { month }, signal: opts?.signal }),
    listOpenLabOrders: (opts) =>
      call({ method: "GET", path: "/api/v1/lab-orders", schema: openLabOrderPage, query: { open: "1" }, signal: opts?.signal }),
    listLabOrders: (filter, opts) =>
      call({
        method: "GET",
        path: "/api/v1/lab-orders",
        schema: labOrderList,
        query: {
          status: filter?.status,
          vendor_id: filter?.vendorId,
          patient_id: filter?.patientId,
          overdue: filter?.overdue === true ? "true" : undefined,
          open: filter?.open === true ? "1" : undefined,
        },
        signal: opts?.signal,
      }),
    getLabOrder: (id, opts) => call({ method: "GET", path: `/api/v1/lab-orders/${encodeURIComponent(id)}`, schema: labOrder, signal: opts?.signal }),
    createLabOrder: (input, opts) => call({ method: "POST", path: "/api/v1/lab-orders", schema: labOrder, body: input, signal: opts?.signal }),
    updateLabOrder: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/lab-orders/${encodeURIComponent(id)}`, schema: labOrder, body: changes, signal: opts?.signal }),
    addLabOrderItem: (orderId, item, opts) =>
      call({ method: "POST", path: `/api/v1/lab-orders/${encodeURIComponent(orderId)}/items`, schema: labOrder, body: item, signal: opts?.signal }),
    updateLabOrderItem: (itemId, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/lab-order-items/${encodeURIComponent(itemId)}`, schema: labOrder, body: changes, signal: opts?.signal }),
    removeLabOrderItem: (itemId, opts) =>
      call({ method: "DELETE", path: `/api/v1/lab-order-items/${encodeURIComponent(itemId)}`, schema: labOrder, signal: opts?.signal }),
    setLabOrderStatus: (id, change, opts) =>
      call({ method: "POST", path: `/api/v1/lab-orders/${encodeURIComponent(id)}/status`, schema: labOrder, body: change, signal: opts?.signal }),
    remindLab: (id, opts) =>
      call({ method: "POST", path: `/api/v1/lab-orders/${encodeURIComponent(id)}/remind`, schema: labReminderQueued, signal: opts?.signal }),
    remindLabs: (input, opts) =>
      call({ method: "POST", path: "/api/v1/lab-orders/reminders", schema: labReminders, body: input, signal: opts?.signal }),
    logLabContact: (id, entry, opts) =>
      call({ method: "POST", path: `/api/v1/lab-orders/${encodeURIComponent(id)}/contacts-log`, schema: labOrder, body: entry, signal: opts?.signal }),
    listLabVendors: (opts) => call({ method: "GET", path: "/api/v1/lab-vendors", schema: labVendorList, signal: opts?.signal }),
    createLabVendor: (input, opts) => call({ method: "POST", path: "/api/v1/lab-vendors", schema: labVendor, body: input, signal: opts?.signal }),
    updateLabVendor: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/lab-vendors/${encodeURIComponent(id)}`, schema: labVendor, body: changes, signal: opts?.signal }),
    createLabContact: (vendorId, input, opts) =>
      call({ method: "POST", path: `/api/v1/lab-vendors/${encodeURIComponent(vendorId)}/contacts`, schema: labContact, body: input, signal: opts?.signal }),
    updateLabContact: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/lab-contacts/${encodeURIComponent(id)}`, schema: labContact, body: changes, signal: opts?.signal }),
    getLabBalance: (vendorId, opts) =>
      call({ method: "GET", path: `/api/v1/lab-vendors/${encodeURIComponent(vendorId)}/balance`, schema: labBalance, signal: opts?.signal }),
    listLabPayments: (vendorId, opts) =>
      call({ method: "GET", path: "/api/v1/lab-payments", schema: labPaymentList, query: { vendor_id: vendorId }, signal: opts?.signal }),
    recordLabPayment: (input, opts) => call({ method: "POST", path: "/api/v1/lab-payments", schema: labPayment, body: input, signal: opts?.signal }),
    uploadLabPaymentProof: (id, form, opts) =>
      call({ method: "POST", path: `/api/v1/lab-payments/${encodeURIComponent(id)}/proof`, schema: labPayment, body: form, signal: opts?.signal }),
    removeLabPaymentProof: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/lab-payments/${encodeURIComponent(id)}/proof`, schema: labPayment, signal: opts?.signal }),
    getLabPaymentProofDownloadLink: (id, opts) =>
      call({ method: "GET", path: `/api/v1/lab-payments/${encodeURIComponent(id)}/proof/download`, schema: downloadLink, signal: opts?.signal }),
    voidLabPayment: (id, reason, opts) =>
      call({ method: "POST", path: `/api/v1/lab-payments/${encodeURIComponent(id)}/void`, schema: labPayment, body: reason, signal: opts?.signal }),
    updatePatient: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/patients/${encodeURIComponent(id)}`, schema: patient, body: changes, signal: opts?.signal }),

    listRooms: (opts) => call({ method: "GET", path: "/api/v1/rooms", schema: roomList, signal: opts?.signal }),
    addRoom: (input, opts) => call({ method: "POST", path: "/api/v1/rooms", schema: room, body: input, signal: opts?.signal }),
    changeRoom: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/rooms/${encodeURIComponent(id)}`, schema: room, body: changes, signal: opts?.signal }),
    removeRoom: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/rooms/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),

    listPractitioners: (opts) => call({ method: "GET", path: "/api/v1/practitioners", schema: practitionerList, signal: opts?.signal }),
    addPractitioner: (input, opts) =>
      call({ method: "POST", path: "/api/v1/practitioners", schema: practitioner, body: input, signal: opts?.signal }),
    changePractitioner: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/practitioners/${encodeURIComponent(id)}`, schema: practitioner, body: changes, signal: opts?.signal }),
    removePractitioner: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/practitioners/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    getWorkingHours: (id, opts) =>
      call({ method: "GET", path: `/api/v1/practitioners/${encodeURIComponent(id)}/working-hours`, schema: workingHours, signal: opts?.signal }),
    setWorkingHours: (id, hours, opts) =>
      call({
        method: "PUT",
        path: `/api/v1/practitioners/${encodeURIComponent(id)}/working-hours`,
        schema: workingHours,
        body: hours,
        signal: opts?.signal,
      }),

    listLeave: (range, opts) =>
      call({ method: "GET", path: "/api/v1/leave-blocks", schema: leaveList, query: dateQuery(range), signal: opts?.signal }),
    addLeave: (input, opts) => call({ method: "POST", path: "/api/v1/leave-blocks", schema: leave, body: input, signal: opts?.signal }),
    removeLeave: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/leave-blocks/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),

    listTimeOff: (range, opts) => call({ method: "GET", path: "/api/v1/time-off", schema: timeOffList, query: dateQuery(range), signal: opts?.signal }),
    requestTimeOff: (input, opts) => call({ method: "POST", path: "/api/v1/time-off", schema: timeOff, body: input, signal: opts?.signal }),
    approveTimeOff: (id, decision, opts) =>
      call({ method: "POST", path: `/api/v1/time-off/${encodeURIComponent(id)}/approve`, schema: timeOff, body: decision ?? {}, signal: opts?.signal }),
    declineTimeOff: (id, decision, opts) =>
      call({ method: "POST", path: `/api/v1/time-off/${encodeURIComponent(id)}/decline`, schema: timeOff, body: decision ?? {}, signal: opts?.signal }),
    cancelTimeOff: (id, opts) => call({ method: "POST", path: `/api/v1/time-off/${encodeURIComponent(id)}/cancel`, schema: timeOff, signal: opts?.signal }),
    listAffectedAppointments: (id, opts) =>
      call({ method: "GET", path: `/api/v1/time-off/${encodeURIComponent(id)}/affected-appointments`, schema: affectedAppointmentList, signal: opts?.signal }),
    getStaffOpsSettings: (opts) => call({ method: "GET", path: "/api/v1/settings/staff-ops", schema: staffOpsSettings, signal: opts?.signal }),
    updateStaffOpsSettings: (changes, opts) =>
      call({ method: "PATCH", path: "/api/v1/settings/staff-ops", schema: staffOpsSettings, body: changes, signal: opts?.signal }),

    listAppointments: (filter, opts) =>
      call({
        method: "GET",
        path: "/api/v1/appointments",
        schema: appointmentList,
        query: { ...dateQuery(filter), room_id: filter.roomId, practitioner_id: filter.practitionerId },
        signal: opts?.signal,
      }),
    listWalkIns: (filter, opts) =>
      call({
        method: "GET",
        path: "/api/v1/calendar/walk-ins",
        schema: calendarWalkInList,
        query: { ...dateQuery(filter), room_id: filter.roomId, practitioner_id: filter.practitionerId },
        signal: opts?.signal,
      }),
    bookAppointment: (input, opts) =>
      call({ method: "POST", path: "/api/v1/appointments", schema: savedAppointment, body: input, signal: opts?.signal }),
    changeAppointment: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/appointments/${encodeURIComponent(id)}`, schema: savedAppointment, body: changes, signal: opts?.signal }),
    checkInAppointment: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/appointments/${encodeURIComponent(id)}/check-in`, schema: checkedIn, body: input, signal: opts?.signal }),
    setAppointmentStatus: (id, change, opts) =>
      call({ method: "POST", path: `/api/v1/appointments/${encodeURIComponent(id)}/status`, schema: statusChanged, body: change, signal: opts?.signal }),
    moveAppointment: (id, to, opts) =>
      call({ method: "POST", path: `/api/v1/appointments/${encodeURIComponent(id)}/move`, schema: statusChanged, body: to, signal: opts?.signal }),
    getConflictPolicy: (id, opts) =>
      call({ method: "GET", path: `/api/v1/practitioners/${encodeURIComponent(id)}/conflict-policy`, schema: conflictPolicy, signal: opts?.signal }),
    setConflictPolicy: (id, policy, opts) =>
      call({ method: "PUT", path: `/api/v1/practitioners/${encodeURIComponent(id)}/conflict-policy`, schema: conflictPolicy, body: policy, signal: opts?.signal }),

    listQueue: (dateValue, opts) =>
      call({
        method: "GET",
        path: "/api/v1/queue",
        schema: queueDay,
        query: { date: dateValue, practitioner_id: opts?.practitionerId },
        signal: opts?.signal,
      }),
    listMissedAppointments: (dateValue, opts) =>
      call({ method: "GET", path: "/api/v1/appointments/missed", schema: missedList, query: { date: dateValue }, signal: opts?.signal }),
    listQueueToCollect: (opts) => call({ method: "GET", path: "/api/v1/queue/to-collect", schema: toCollectList, signal: opts?.signal }),
    listRecallsDue: (opts) => call({ method: "GET", path: "/api/v1/recalls", schema: recallList, signal: opts?.signal }),
    markRecallDone: (id, opts) => call({ method: "POST", path: `/api/v1/recalls/${encodeURIComponent(id)}/done`, schema: recall, signal: opts?.signal }),
    dismissRecall: (id, input, opts) => call({ method: "POST", path: `/api/v1/recalls/${encodeURIComponent(id)}/dismiss`, body: input, schema: recall, signal: opts?.signal }),
    addWalkIn: (input, opts) => call({ method: "POST", path: "/api/v1/queue", schema: queueToken, body: input, signal: opts?.signal }),
    callQueueToken: (id, opts) =>
      call({ method: "POST", path: `/api/v1/queue/${encodeURIComponent(id)}/call`, schema: queueToken, signal: opts?.signal }),
    setQueueStatus: (id, change, opts) =>
      call({ method: "POST", path: `/api/v1/queue/${encodeURIComponent(id)}/status`, schema: queueToken, body: change, signal: opts?.signal }),

    importPatients: (input, opts) =>
      call({ method: "POST", path: "/api/v1/imports/patients", schema: importResult, body: input, signal: opts?.signal }),
    uploadImportFile: (form, opts) =>
      call({ method: "POST", path: "/api/v1/imports/sessions", schema: importSession, body: form, signal: opts?.signal }),
    previewImport: (id, choices, opts) =>
      call({
        method: "POST",
        path: `/api/v1/imports/sessions/${encodeURIComponent(id)}/preview`,
        schema: smartImportResult,
        body: choices,
        signal: opts?.signal,
      }),
    commitImport: (id, choices, opts) =>
      call({
        method: "POST",
        path: `/api/v1/imports/sessions/${encodeURIComponent(id)}/commit`,
        schema: smartImportResult,
        body: choices,
        signal: opts?.signal,
      }),
    discardImport: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/imports/sessions/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    getImportFileDownloadLink: (id, opts) =>
      call({ method: "GET", path: `/api/v1/imports/sessions/${encodeURIComponent(id)}/file/download`, schema: downloadLink, signal: opts?.signal }),
    deleteImportFile: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/imports/sessions/${encodeURIComponent(id)}/file`, schema: voidResponse, signal: opts?.signal }),
    listIncompletePatients: (opts) => call({ method: "GET", path: "/api/v1/imports/incomplete", schema: incompleteList, signal: opts?.signal }),
    listPatientDuplicates: (opts) => call({ method: "GET", path: "/api/v1/patient-duplicates", schema: duplicateList, signal: opts?.signal }),
    dismissPatientDuplicate: (id, opts) =>
      call({ method: "POST", path: `/api/v1/patient-duplicates/${encodeURIComponent(id)}/dismiss`, schema: voidResponse, signal: opts?.signal }),
    mergePatient: (id, into, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/merge`, schema: merged, body: into, signal: opts?.signal }),
    setPatientTags: (id, tags, opts) =>
      call({ method: "PUT", path: `/api/v1/patients/${encodeURIComponent(id)}/tags`, schema: patientTags, body: { tags: [...tags] }, signal: opts?.signal }),
    listPatientTags: (opts) => call({ method: "GET", path: "/api/v1/patient-tags", schema: tagCounts, signal: opts?.signal }),
    setPatientLegalHold: (id, hold, opts) =>
      call({ method: "PUT", path: `/api/v1/patients/${encodeURIComponent(id)}/legal-hold`, schema: legalHold, body: hold, signal: opts?.signal }),
    dismissIncompletePatient: (id, opts) =>
      call({
        method: "POST",
        path: `/api/v1/imports/incomplete/${encodeURIComponent(id)}/dismiss`,
        schema: voidResponse,
        signal: opts?.signal,
      }),

    getClinicalFlags: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/clinical-flags`, schema: clinicalFlags, signal: opts?.signal }),
    listAllergies: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/allergies`, schema: allergyList, signal: opts?.signal }),
    addAllergy: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/allergies`, schema: allergy, body: input, signal: opts?.signal }),
    editAllergy: (id, allergyId, input, opts) =>
      call({
        method: "PATCH",
        path: `/api/v1/patients/${encodeURIComponent(id)}/allergies/${encodeURIComponent(allergyId)}`,
        schema: allergy,
        body: input,
        signal: opts?.signal,
      }),
    listConditions: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/conditions`, schema: conditionList, signal: opts?.signal }),
    addCondition: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/conditions`, schema: condition, body: input, signal: opts?.signal }),

    getTimeline: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/timeline`, schema: timeline, signal: opts?.signal }),
    getPatientHistory: (id, before, opts) =>
      call({
        method: "GET",
        path: `/api/v1/patients/${encodeURIComponent(id)}/history${before === undefined ? "" : `?before=${encodeURIComponent(before)}`}`,
        schema: patientHistory,
        signal: opts?.signal,
      }),
    listConsents: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/consents`, schema: consentList, signal: opts?.signal }),
    recordConsent: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/consents`, schema: consent, body: input, signal: opts?.signal }),
    setConsentSignature: (patient, consent_id, input, opts) =>
      call({
        method: "PUT",
        path: `/api/v1/patients/${encodeURIComponent(patient)}/consents/${encodeURIComponent(consent_id)}/signature`,
        schema: consent,
        body: input,
        signal: opts?.signal,
      }),
    withdrawConsent: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/consents/${encodeURIComponent(id)}/withdraw`, schema: consent, body: input, signal: opts?.signal }),
    getPatientNotes: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/notes`, schema: patientNotes, signal: opts?.signal }),
    savePatientSummaryNote: (id, content, expectedVersion, opts) =>
      call({
        method: "PUT",
        path: `/api/v1/patients/${encodeURIComponent(id)}/summary-note`,
        schema: summaryNote,
        body: content,
        ...(expectedVersion === undefined ? {} : { headers: { "If-Match": `"${String(expectedVersion)}"` } }),
        signal: opts?.signal,
      }),
    listVisits: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/visits`, schema: visitList, signal: opts?.signal }),
    getVisit: (id, opts) => call({ method: "GET", path: `/api/v1/visits/${encodeURIComponent(id)}`, schema: visitDetail, signal: opts?.signal }),
    startVisit: (patientId, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(patientId)}/visits`, schema: visit, body: input, signal: opts?.signal }),
    closeVisit: (id, opts) => call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/close`, schema: visit, signal: opts?.signal }),
    closeVisitWith: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/close`, schema: closedVisit, body: input, signal: opts?.signal }),
    finishVisit: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/finish`, schema: finishedVisit, body: input ?? {}, signal: opts?.signal }),
    shareVisit: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/share`, schema: visitLink, body: input ?? {}, signal: opts?.signal }),
    getVisitOffers: (id, opts) => call({ method: "GET", path: `/api/v1/visits/${encodeURIComponent(id)}/offers`, schema: visitOffers, signal: opts?.signal }),
    issueVisitOffers: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/offers`, schema: visitOffers, body: input, signal: opts?.signal }),
    revokePromoCode: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/promo-codes/${encodeURIComponent(id)}/revoke`, schema: voidResponse, body: input, signal: opts?.signal }),
    getOfferReport: (query, opts) =>
      call({ method: "GET", path: "/api/v1/reports/offers", schema: offerReport, query: { from: query.from, to: query.to }, signal: opts?.signal }),
    getPatientOffers: (id, invoiceId, opts) =>
      call({
        method: "GET",
        path: `/api/v1/patients/${encodeURIComponent(id)}/offers${invoiceId === undefined ? "" : `?invoice_id=${encodeURIComponent(invoiceId)}`}`,
        schema: patientOffers,
        signal: opts?.signal,
      }),
    applyInvoicePromo: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/invoices/${encodeURIComponent(id)}/promo`, schema: invoice, body: input, signal: opts?.signal }),
    removeInvoicePromo: (id, opts) => call({ method: "DELETE", path: `/api/v1/invoices/${encodeURIComponent(id)}/promo`, schema: invoice, signal: opts?.signal }),
    getOfferSettings: (opts) => call({ method: "GET", path: "/api/v1/settings/offers", schema: offerSettings, signal: opts?.signal }),
    saveOfferSettings: (input, opts) => call({ method: "PUT", path: "/api/v1/settings/offers", schema: offerSettings, body: input, signal: opts?.signal }),
    prepareVisitPatientMessage: (id, opts, input) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/patient-message`, schema: visitPatientMessage, body: input ?? {}, signal: opts?.signal }),
    previewVisitPatientMessage: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/patient-message/preview`, schema: messagePreview, body: input, signal: opts?.signal }),
    handOffVisitPatientMessage: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/patient-message/handed-off`, schema: voidResponse, body: input, signal: opts?.signal }),
    getMessagePrefs: (opts) => call({ method: "GET", path: "/api/v1/me/message-prefs", schema: messagePrefs, signal: opts?.signal }),
    saveMessagePrefs: (input, opts) =>
      call({ method: "PUT", path: "/api/v1/me/message-prefs", schema: messagePrefs, body: input, signal: opts?.signal }),
    getUiPrefs: (opts) => call({ method: "GET", path: "/api/v1/me/ui-prefs", schema: uiPrefs, signal: opts?.signal }),
    saveUiPrefs: (input, opts) =>
      call({ method: "PUT", path: "/api/v1/me/ui-prefs", schema: uiPrefs, body: input, signal: opts?.signal }),
    openSharedVisit: (token, opts) =>
      call({ method: "POST", path: `/api/v1/shared/${encodeURIComponent(token)}/visit`, schema: visitSummary, signal: opts?.signal }),
    openSharedRecords: (token, opts) =>
      call({ method: "POST", path: `/api/v1/shared/${encodeURIComponent(token)}/records`, schema: sharedRecords, signal: opts?.signal }),
    listMedicineSets: (opts) => call({ method: "GET", path: "/api/v1/medicine-sets", schema: savedMedicineSetList, signal: opts?.signal }),
    createMedicineSet: (input, opts) =>
      call({ method: "POST", path: "/api/v1/medicine-sets", schema: savedMedicineSet, body: input, signal: opts?.signal }),
    updateMedicineSet: (id, input, opts) =>
      call({ method: "PUT", path: `/api/v1/medicine-sets/${encodeURIComponent(id)}`, schema: savedMedicineSet, body: input, signal: opts?.signal }),
    deleteMedicineSet: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/medicine-sets/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),

    createNote: (visitId, content, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(visitId)}/notes`, schema: note, body: content, signal: opts?.signal }),
    editNote: (id, content, opts) =>
      call({ method: "PATCH", path: `/api/v1/notes/${encodeURIComponent(id)}`, schema: note, body: content, signal: opts?.signal }),
    signNote: (id, opts) => call({ method: "POST", path: `/api/v1/notes/${encodeURIComponent(id)}/sign`, schema: note, signal: opts?.signal }),

    addAddendum: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/notes/${encodeURIComponent(id)}/addenda`, schema: note, body: input, signal: opts?.signal }),

    amendNote: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/notes/${encodeURIComponent(id)}/amend`, schema: note, body: input, signal: opts?.signal }),

    listNoteVersions: (id, opts) =>
      call({ method: "GET", path: `/api/v1/notes/${encodeURIComponent(id)}/versions`, schema: noteVersions, signal: opts?.signal }),

    recordObservations: (visitId, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/visits/${encodeURIComponent(visitId)}/observations`,
        schema: observationList,
        body: input,
        signal: opts?.signal,
      }),

    listPlans: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/treatment-plans`, schema: planList, signal: opts?.signal }),
    createPlan: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/treatment-plans`, schema: plan, body: input, signal: opts?.signal }),
    acceptPlan: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/treatment-plans/${encodeURIComponent(id)}/accept`, schema: plan, body: input, signal: opts?.signal }),
    setPlanItemStatus: (itemId, status, opts) =>
      call({ method: "PATCH", path: `/api/v1/treatment-plan-items/${encodeURIComponent(itemId)}`, schema: plan, body: { status }, signal: opts?.signal }),

    listProcedures: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/procedures`, schema: procedureList, signal: opts?.signal }),
    recordProcedure: (visitId, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/visits/${encodeURIComponent(visitId)}/procedures`,
        schema: procedure,
        body: input,
        signal: opts?.signal,
      }),
    completeProcedure: (id, opts) =>
      call({ method: "POST", path: `/api/v1/procedures/${encodeURIComponent(id)}/complete`, schema: procedure, signal: opts?.signal }),

    getDentalChart: (id, tooth, opts) =>
      call({
        method: "GET",
        path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart`,
        schema: dentalChart,
        query: { tooth },
        signal: opts?.signal,
      }),
    recordChartEntries: (id, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart`,
        schema: dentalChart,
        body: input,
        signal: opts?.signal,
      }),
    setToothStatus: (id, tooth, input, opts) =>
      call({
        method: "PUT",
        path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/status`,
        schema: toothStatus,
        body: input,
        signal: opts?.signal,
      }),
    addToothNote: (id, tooth, body, opts) =>
      call({
        method: "POST",
        path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/notes`,
        schema: toothNote,
        body: { body, ...(opts?.clientId === undefined ? {} : { client_id: opts.clientId }) },
        signal: opts?.signal,
      }),
    toothNotes: (id, tooth, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/notes`, schema: toothNoteList, signal: opts?.signal }),
    clearToothStatus: (id, tooth, opts) =>
      call({ method: "DELETE", path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/status`, schema: voidResponse, signal: opts?.signal }),
    setToothCondition: (id, tooth, input, opts) =>
      call({ method: "PUT", path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/condition`, schema: toothCondition, body: input, signal: opts?.signal }),
    markToothConditionInError: (id, tooth, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/condition/entered-in-error`, schema: voidResponse, body: input, signal: opts?.signal }),
    setToothEruption: (id, tooth, input, opts) =>
      call({ method: "PUT", path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/eruption`, schema: toothEruption, body: input, signal: opts?.signal }),
    markToothEruptionInError: (id, tooth, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/dental-chart/teeth/${String(tooth)}/eruption/entered-in-error`, schema: voidResponse, body: input, signal: opts?.signal }),
    getVisitMouth: (id, opts) => call({ method: "GET", path: `/api/v1/visits/${encodeURIComponent(id)}/mouth`, schema: mouthSnapshot, signal: opts?.signal }),
    listImagePins: (id, opts) => call({ method: "GET", path: `/api/v1/attachments/${encodeURIComponent(id)}/pins`, schema: imagePins, signal: opts?.signal }),
    saveImagePins: (id, input, opts) => call({ method: "PUT", path: `/api/v1/attachments/${encodeURIComponent(id)}/pins`, schema: imagePins, body: input, signal: opts?.signal }),
    getSmileShade: (id, opts) => call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/smile-shade`, schema: smileShade, signal: opts?.signal }),
    saveSmileShade: (id, input, opts) => call({ method: "PUT", path: `/api/v1/patients/${encodeURIComponent(id)}/smile-shade`, schema: smileShade, body: input, signal: opts?.signal }),
    listPresentDiscussions: (id, opts) => call({ method: "GET", path: `/api/v1/visits/${encodeURIComponent(id)}/present-discussions`, schema: presentDiscussionList, signal: opts?.signal }),
    savePresentDiscussion: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/present-discussions`, schema: presentDiscussion, body: input, signal: opts?.signal }),
    markPresentDiscussionInError: (id, discussionId, input, opts) =>
      call({ method: "POST", path: `/api/v1/visits/${encodeURIComponent(id)}/present-discussions/${encodeURIComponent(discussionId)}/entered-in-error`, schema: voidResponse, body: input, signal: opts?.signal }),
    getPresentSettings: (opts) => call({ method: "GET", path: "/api/v1/settings/present", schema: presentSettings, signal: opts?.signal }),
    updatePresentSettings: (settings, opts) => call({ method: "PUT", path: "/api/v1/settings/present", schema: presentSettings, body: settings, signal: opts?.signal }),
    getVisitPresent: (id, opts) => call({ method: "GET", path: `/api/v1/visits/${encodeURIComponent(id)}/present`, schema: presentStudio, signal: opts?.signal }),
    getVisitStory: (id, opts) => call({ method: "GET", path: `/api/v1/visits/${encodeURIComponent(id)}/story`, schema: visitStory, signal: opts?.signal }),
    addDentalTerm: (input, opts) => call({ method: "POST", path: "/api/v1/dental-terms", schema: dentalTerm, body: input, signal: opts?.signal }),
    listOwnDentalTerms: (opts) => call({ method: "GET", path: "/api/v1/dental-terms", schema: ownDentalTermList, signal: opts?.signal }),
    renameDentalTerm: (id, input, opts) =>
      call({ method: "PATCH", path: `/api/v1/dental-terms/${encodeURIComponent(id)}`, schema: ownDentalTerm, body: input, signal: opts?.signal }),
    retireDentalTerm: (id, opts) => call({ method: "POST", path: `/api/v1/dental-terms/${encodeURIComponent(id)}/retire`, schema: ownDentalTerm, signal: opts?.signal }),
    restoreDentalTerm: (id, opts) => call({ method: "POST", path: `/api/v1/dental-terms/${encodeURIComponent(id)}/restore`, schema: ownDentalTerm, signal: opts?.signal }),

    listSupportGrants: (opts) => call({ method: "GET", path: "/api/v1/support-grants", schema: supportGrantList, signal: opts?.signal }),
    createSupportGrant: (input, opts) => call({ method: "POST", path: "/api/v1/support-grants", schema: supportGrantView, body: input, signal: opts?.signal }),
    revokeSupportGrant: (id, opts) => call({ method: "POST", path: `/api/v1/support-grants/${encodeURIComponent(id)}/revoke`, schema: supportGrantView, signal: opts?.signal }),
    listSupportGrantActions: (id, opts) =>
      call({ method: "GET", path: `/api/v1/support-grants/${encodeURIComponent(id)}/actions`, schema: supportActionList, signal: opts?.signal }),

    listAttachments: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/attachments`, schema: attachmentList, signal: opts?.signal }),
    uploadAttachment: (id, form, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/attachments`, schema: attachment, body: form, signal: opts?.signal }),
    getDownloadLink: (id, opts) =>
      call({ method: "GET", path: `/api/v1/attachments/${encodeURIComponent(id)}/download`, schema: downloadLink, signal: opts?.signal }),
    setAttachmentSharing: (id, sharing, opts) =>
      call({ method: "PUT", path: `/api/v1/attachments/${encodeURIComponent(id)}/sharing`, schema: fileSharing, body: sharing, signal: opts?.signal }),
    getPatientAppAccess: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/app-access`, schema: patientAppAccess, signal: opts?.signal }),
    invitePatientToApp: (id, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/app-invitations`, schema: patientAppInvitation, signal: opts?.signal }),
    decidePatientLink: (id, decision, opts) =>
      call({ method: "POST", path: `/api/v1/patient-links/${encodeURIComponent(id)}/${decision}`, schema: patientLinkDecided, signal: opts?.signal }),

    getBadges: (opts) => call({ method: "GET", path: "/api/v1/me/badges", schema: badges, signal: opts?.signal }),
    sendMessages: (input, opts) => call({ method: "POST", path: "/api/v1/messages", schema: messagesQueued, body: input, signal: opts?.signal }),
    listPatientMessages: (patientId, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(patientId)}/messages`, schema: messageList, signal: opts?.signal }),
    listMessageTemplates: (opts) => call({ method: "GET", path: "/api/v1/templates", schema: messageTemplates, signal: opts?.signal }),
    createAudience: (input, opts) => call({ method: "POST", path: "/api/v1/audiences", schema: audience, body: input, signal: opts?.signal }),
    previewAudience: (filter, opts) =>
      call({ method: "POST", path: "/api/v1/audiences/preview", schema: audiencePreview, body: { filter }, signal: opts?.signal }),
    listCampaigns: (opts) => call({ method: "GET", path: "/api/v1/campaigns", schema: campaigns, signal: opts?.signal }),
    getCampaign: (id, opts) => call({ method: "GET", path: `/api/v1/campaigns/${encodeURIComponent(id)}`, schema: campaign, signal: opts?.signal }),
    createCampaign: (input, opts) => call({ method: "POST", path: "/api/v1/campaigns", schema: campaign, body: input, signal: opts?.signal }),
    scheduleCampaign: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/campaigns/${encodeURIComponent(id)}/schedule`, schema: campaign, body: input, signal: opts?.signal }),
    testSendCampaign: (id, opts) =>
      call({ method: "POST", path: `/api/v1/campaigns/${encodeURIComponent(id)}/test-send`, schema: voidResponse, signal: opts?.signal }),
    cancelCampaign: (id, opts) =>
      call({ method: "POST", path: `/api/v1/campaigns/${encodeURIComponent(id)}/cancel`, schema: campaign, signal: opts?.signal }),
    listConversations: (limit, opts, query) =>
      call({ method: "GET", path: "/api/v1/conversations", schema: conversationList, query: { limit, ...(query?.include_archived === true ? { include_archived: "true" } : {}) }, signal: opts?.signal }),
    editConversation: (id, input, opts) =>
      call({ method: "PATCH", path: `/api/v1/conversations/${encodeURIComponent(id)}`, schema: voidResponse, body: input, signal: opts?.signal }),
    getConversation: (id, opts) => call({ method: "GET", path: `/api/v1/conversations/${encodeURIComponent(id)}`, schema: conversation, signal: opts?.signal }),
    postChatAttachment: (id, form, opts) =>
      call({ method: "POST", path: `/api/v1/conversations/${encodeURIComponent(id)}/attachments`, schema: chatMessage, body: form, signal: opts?.signal }),
    getChatAttachmentDownloadLink: (id, opts) =>
      call({ method: "GET", path: `/api/v1/chat-attachments/${encodeURIComponent(id)}/download`, schema: downloadLink, signal: opts?.signal }),
    getMessageStats: (opts) => call({ method: "GET", path: "/api/v1/messages/stats", schema: messageStats, signal: opts?.signal }),
    listPatientThreads: (opts) => call({ method: "GET", path: "/api/v1/patient-threads", schema: patientThreadList, signal: opts?.signal }),
    getPatientThread: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patient-threads/${encodeURIComponent(id)}`, schema: patientThreadDetail, signal: opts?.signal }),
    replyPatientThread: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patient-threads/${encodeURIComponent(id)}/replies`, schema: patientThreadDetail, body: input, signal: opts?.signal }),
    linkPatientThread: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patient-threads/${encodeURIComponent(id)}/patient`, schema: patientThreadDetail, body: input, signal: opts?.signal }),
    readPatientThread: (id, opts) =>
      call({ method: "POST", path: `/api/v1/patient-threads/${encodeURIComponent(id)}/read`, schema: voidResponse, signal: opts?.signal }),
    startConversation: (input, opts) =>
      call({ method: "POST", path: "/api/v1/conversations", schema: conversationStarted, body: input, signal: opts?.signal }),
    listChatMessages: (id, query, opts) =>
      call({
        method: "GET",
        path: `/api/v1/conversations/${encodeURIComponent(id)}/messages`,
        schema: chatMessageList,
        query: { after: query?.after, before: query?.before, limit: query?.limit },
        signal: opts?.signal,
      }),
    postChatMessage: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/conversations/${encodeURIComponent(id)}/messages`, schema: chatMessage, body: input, signal: opts?.signal }),
    editChatMessage: (id, messageId, input, opts) =>
      call({
        method: "PATCH",
        path: `/api/v1/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}`,
        schema: chatMessage,
        body: input,
        signal: opts?.signal,
      }),
    deleteChatMessage: (id, messageId, opts) =>
      call({
        method: "DELETE",
        path: `/api/v1/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}`,
        schema: voidResponse,
        signal: opts?.signal,
      }),
    markConversationRead: (id, messageId, opts) =>
      call({
        method: "POST",
        path: `/api/v1/conversations/${encodeURIComponent(id)}/read`,
        schema: voidResponse,
        body: { message_id: messageId },
        signal: opts?.signal,
      }),
    muteConversation: (id, muted, opts) =>
      call({ method: "PUT", path: `/api/v1/conversations/${encodeURIComponent(id)}/mute`, schema: voidResponse, body: { muted }, signal: opts?.signal }),
    leaveConversation: (id, opts) =>
      call({ method: "POST", path: `/api/v1/conversations/${encodeURIComponent(id)}/leave`, schema: voidResponse, signal: opts?.signal }),

    listStaff: (opts) => call({ method: "GET", path: "/api/v1/staff", schema: staffResponse, signal: opts?.signal }),
    inviteStaff: (input, opts) =>
      call({ method: "POST", path: "/api/v1/staff/invitations", schema: createdInvitation, body: input, signal: opts?.signal }),
    resendStaffInvitation: (id, opts) =>
      call({ method: "POST", path: `/api/v1/staff/invitations/${encodeURIComponent(id)}/resend`, schema: createdInvitation, signal: opts?.signal }),
    cancelStaffInvitation: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/staff/invitations/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    changeStaffMember: (membershipId, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/staff/${encodeURIComponent(membershipId)}`, schema: member, body: changes, signal: opts?.signal }),
    listRoles: (opts) => call({ method: "GET", path: "/api/v1/roles", schema: rolesResponse, signal: opts?.signal }),
    getAccessCatalogue: (opts) => call({ method: "GET", path: "/api/v1/permissions", schema: accessCatalogue, signal: opts?.signal }),
    getRole: (key, opts) => call({ method: "GET", path: `/api/v1/roles/${encodeURIComponent(key)}`, schema: roleDetail, signal: opts?.signal }),
    setRolePermissions: (key, update, opts) =>
      call({ method: "PUT", path: `/api/v1/roles/${encodeURIComponent(key)}/permissions`, schema: savedRole, body: update, signal: opts?.signal }),
    createRole: (input, opts) => call({ method: "POST", path: "/api/v1/roles", schema: roleDetail, body: input, signal: opts?.signal }),
    deleteRole: (key, opts) => call({ method: "DELETE", path: `/api/v1/roles/${encodeURIComponent(key)}`, schema: voidResponse, signal: opts?.signal }),

    getMyDashboardLayout: (opts) => call({ method: "GET", path: "/api/v1/me/dashboard-layout", schema: dashboardLayoutView, signal: opts?.signal }),
    saveMyDashboardLayout: (layout, opts) =>
      call({ method: "PUT", path: "/api/v1/me/dashboard-layout", schema: dashboardLayoutView, body: layout, signal: opts?.signal }),
    resetMyDashboardLayout: (opts) => call({ method: "DELETE", path: "/api/v1/me/dashboard-layout", schema: dashboardLayoutView, signal: opts?.signal }),
    getDashboardLayout: (opts) => call({ method: "GET", path: "/api/v1/settings/dashboard-layout", schema: dashboardLayoutView, signal: opts?.signal }),
    saveDashboardLayout: (layout, opts) =>
      call({ method: "PUT", path: "/api/v1/settings/dashboard-layout", schema: dashboardLayoutView, body: layout, signal: opts?.signal }),
    resetDashboardLayout: (opts) => call({ method: "DELETE", path: "/api/v1/settings/dashboard-layout", schema: dashboardLayoutView, signal: opts?.signal }),
    getClinicSettings: (opts) => call({ method: "GET", path: "/api/v1/settings/clinic", schema: clinicSettings, signal: opts?.signal }),
    updateClinicSettings: (changes, opts) =>
      call({ method: "PATCH", path: "/api/v1/settings/clinic", schema: clinicSettings, body: changes, signal: opts?.signal }),

    getLetterhead: (opts) => call({ method: "GET", path: "/api/v1/letterhead", schema: letterheadDocument, signal: opts?.signal }),
    uploadLetterheadImage: (slot, form, opts) =>
      call({ method: "PUT", path: `/api/v1/settings/letterhead/images/${slot}`, schema: letterhead, body: form, signal: opts?.signal }),
    removeLetterheadImage: (slot, opts) =>
      call({ method: "DELETE", path: `/api/v1/settings/letterhead/images/${slot}`, schema: letterhead, signal: opts?.signal }),

    getClinicHours: (opts) => call({ method: "GET", path: "/api/v1/clinic-hours", schema: clinicHours, signal: opts?.signal }),
    setClinicHours: (change, opts) => call({ method: "PUT", path: "/api/v1/clinic-hours", schema: clinicHours, body: change, signal: opts?.signal }),
    listConsentNotices: (opts) => call({ method: "GET", path: "/api/v1/consent-notices", schema: consentNoticeList, signal: opts?.signal }),
    publishConsentNotice: (notice, opts) => call({ method: "POST", path: "/api/v1/consent-notices", schema: consentNotice, body: notice, signal: opts?.signal }),

    getNotificationSettings: (opts) =>
      call({ method: "GET", path: "/api/v1/settings/notifications", schema: notificationSettings, signal: opts?.signal }),
    updateNotificationSettings: (changes, opts) =>
      call({ method: "PATCH", path: "/api/v1/settings/notifications", schema: notificationSettings, body: changes, signal: opts?.signal }),
    uploadClinicLogo: (form, opts) =>
      call({ method: "POST", path: "/api/v1/settings/clinic/logo", schema: clinicSettings, body: form, signal: opts?.signal }),

    listNotifications: (params, opts) =>
      call({
        method: "GET",
        path: "/api/v1/notifications",
        schema: notificationList,
        query: { unread_only: params?.unreadOnly === true ? "true" : undefined, limit: params?.limit, before: params?.before },
        signal: opts?.signal,
      }),
    listInbox: (params, opts) =>
      call({
        method: "GET",
        path: "/api/v1/inbox",
        schema: inboxList,
        query: { open_only: params?.openOnly === true ? "true" : undefined, limit: params?.limit, before: params?.before },
        signal: opts?.signal,
      }),
    countUnreadNotifications: (opts) =>
      call({ method: "GET", path: "/api/v1/notifications/count", schema: unreadCount, signal: opts?.signal }),
    markNotificationRead: (id, opts) =>
      call({ method: "POST", path: `/api/v1/notifications/${encodeURIComponent(id)}/read`, schema: voidResponse, signal: opts?.signal }),
    markAllNotificationsRead: (opts) =>
      call({ method: "POST", path: "/api/v1/notifications/read-all", schema: markedRead, signal: opts?.signal }),

    listMySessions: (opts) => call({ method: "GET", path: "/api/v1/me/sessions", schema: mySessionsResponse, signal: opts?.signal }),
    revokeMySession: (id, opts) =>
      call({ method: "POST", path: `/api/v1/me/sessions/${encodeURIComponent(id)}/revoke`, schema: voidResponse, signal: opts?.signal }),
    revokeCurrentSession: (opts) =>
      call({ method: "POST", path: "/api/v1/me/sessions/revoke-current", schema: voidResponse, signal: opts?.signal }),
    revokeOtherSessions: (opts) =>
      call({ method: "POST", path: "/api/v1/me/sessions/revoke-others", schema: revokedSessions, signal: opts?.signal }),
    deleteMyAccount: (opts) =>
      call({ method: "DELETE", path: "/api/v1/me/account", schema: voidResponse, body: { confirm: "delete" }, signal: opts?.signal }),
    updateMe: (changes, opts) => call({ method: "PATCH", path: "/api/v1/me", schema: profile, body: changes, signal: opts?.signal }),
    putMyAvatar: (form, opts) => call({ method: "PUT", path: "/api/v1/me/avatar", schema: avatar, body: form, signal: opts?.signal }),
    deleteMyAvatar: (opts) => call({ method: "DELETE", path: "/api/v1/me/avatar", schema: voidResponse, signal: opts?.signal }),

    listClinics: (opts) =>
      call({ method: "GET", path: "/api/v1/console/clinics", schema: consoleClinics, signal: opts?.signal }),
    createClinic: (input, opts) =>
      call({ method: "POST", path: "/api/v1/console/clinics", schema: createdClinic, body: input, signal: opts?.signal }),
    getMetrics: (range, opts) =>
      call({ method: "GET", path: "/api/v1/console/metrics", schema: metricsResponse, query: { range }, signal: opts?.signal }),
    getRouteInsights: (range, opts) =>
      call({ method: "GET", path: "/api/v1/console/insights/routes", schema: routeInsights, query: { range }, signal: opts?.signal }),
    getFrontEndInsights: (range, opts) =>
      call({ method: "GET", path: "/api/v1/console/insights/frontend", schema: frontEndInsights, query: { range }, signal: opts?.signal }),
    getPageInsights: (range, opts) =>
      call({ method: "GET", path: "/api/v1/console/insights/pages", schema: pageInsights, query: { range }, signal: opts?.signal }),
    getDbInsights: (range, opts) =>
      call({ method: "GET", path: "/api/v1/console/insights/db", schema: dbInsights, query: { range }, signal: opts?.signal }),
    getUsageInsights: (range, opts) =>
      call({ method: "GET", path: "/api/v1/console/insights/usage", schema: usageInsights, query: { range }, signal: opts?.signal }),
    getCostInsights: (opts) => call({ method: "GET", path: "/api/v1/console/insights/cost", schema: costInsights, signal: opts?.signal }),
    getQuality: (limit, opts) =>
      call({
        method: "GET",
        path: "/api/v1/console/quality",
        schema: qualityReport,
        query: { limit },
        signal: opts?.signal,
      }),

    submitRegistration: (input, opts) =>
      call({ method: "POST", path: "/api/v1/registrations", schema: registrationReceived, body: input, anonymous: true, signal: opts?.signal }),

    listApplications: (status, opts) =>
      call({ method: "GET", path: "/api/v1/console/applications", schema: applications, query: { status }, signal: opts?.signal }),
    listMySupportGrants: (opts) =>
      call({ method: "GET", path: "/api/v1/console/support-grants", schema: staffSupportGrants, signal: opts?.signal }),
    checkSlug: (query, opts) =>
      call({
        method: "GET",
        path: "/api/v1/console/slugs",
        schema: slugCheck,
        query: { name: query.name, slug: query.slug, city: query.city },
        signal: opts?.signal,
      }),
    approveApplication: (id, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/console/applications/${encodeURIComponent(id)}/approve`,
        schema: approvedApplication,
        body: input,
        signal: opts?.signal,
      }),
    rejectApplication: (id, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/console/applications/${encodeURIComponent(id)}/reject`,
        schema: voidResponse,
        body: input,
        signal: opts?.signal,
      }),
    getClinicDetail: (id, opts) =>
      call({ method: "GET", path: `/api/v1/console/clinics/${encodeURIComponent(id)}`, schema: clinicDetail, signal: opts?.signal }),
    inviteToClinic: (id, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/console/clinics/${encodeURIComponent(id)}/invitations`,
        schema: clinicInvited,
        body: input,
        signal: opts?.signal,
      }),
    resendOwnerInvitation: (id, opts) =>
      call({
        method: "POST",
        path: `/api/v1/console/clinics/${encodeURIComponent(id)}/owner-invitation/resend`,
        schema: resentOwnerInvitation,
        signal: opts?.signal,
      }),
    setClinicWhatsappNumber: (id, input, opts) =>
      call({
        method: "PUT",
        path: `/api/v1/console/clinics/${encodeURIComponent(id)}/whatsapp-number`,
        body: input,
        schema: clinicWhatsappNumber,
        signal: opts?.signal,
      }),
    getOwnerInvitationDelivery: (id, opts) =>
      call({
        method: "GET",
        path: `/api/v1/console/clinics/${encodeURIComponent(id)}/owner-invitation/delivery`,
        schema: ownerInvitationDelivery,
        signal: opts?.signal,
      }),

    searchDrugs: (input, opts) =>
      call({ method: "POST", path: "/api/v1/drugs/search", schema: drugList, body: input, signal: opts?.signal }),

    listPriceItems: (opts) => call({ method: "GET", path: "/api/v1/price-items", schema: priceItemList, signal: opts?.signal }),
    addPriceItem: (input, opts) =>
      call({ method: "POST", path: "/api/v1/price-items", schema: priceItem, body: input, signal: opts?.signal }),
    changePriceItem: (id, input, opts) =>
      call({ method: "PATCH", path: `/api/v1/price-items/${encodeURIComponent(id)}`, schema: priceItem, body: input, signal: opts?.signal }),

    getStock: (opts) => call({ method: "GET", path: "/api/v1/stock", schema: stockSummary, signal: opts?.signal }),
    listLowStock: (opts) => call({ method: "GET", path: "/api/v1/stock/low", schema: inventoryItemList, signal: opts?.signal }),
    getStockAnalytics: (params, opts) =>
      call({ method: "GET", path: "/api/v1/stock/analytics", schema: stockAnalytics, query: { item_id: params?.itemId }, signal: opts?.signal }),
    changeInventoryItemAlerts: (id, input, opts) =>
      call({
        method: "PATCH",
        path: `/api/v1/inventory-items/${encodeURIComponent(id)}/alerts`,
        schema: inventoryItemAlerts,
        body: input,
        signal: opts?.signal,
      }),
    listExpiring: (days, opts) =>
      call({ method: "GET", path: "/api/v1/stock/expiring", schema: expiringList, query: { days }, signal: opts?.signal }),
    listInventoryItems: (opts) => call({ method: "GET", path: "/api/v1/inventory-items", schema: inventoryItemList, signal: opts?.signal }),
    getInventoryItem: (id, opts) =>
      call({ method: "GET", path: `/api/v1/inventory-items/${encodeURIComponent(id)}`, schema: inventoryItemDetail, signal: opts?.signal }),
    addInventoryItem: (input, opts) =>
      call({ method: "POST", path: "/api/v1/inventory-items", schema: inventoryItem, body: input, signal: opts?.signal }),
    changeInventoryItem: (id, input, opts) =>
      call({
        method: "PATCH",
        path: `/api/v1/inventory-items/${encodeURIComponent(id)}`,
        schema: inventoryItem,
        body: input,
        signal: opts?.signal,
      }),
    removeInventoryItem: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/inventory-items/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    listMyTasks: (date, opts) =>
      call({ method: "GET", path: "/api/v1/tasks/mine", schema: myTasks, query: { date }, signal: opts?.signal }),
    completeTask: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/tasks/occurrences/${encodeURIComponent(id)}/complete`, schema: taskOccurrence, body: input, signal: opts?.signal }),
    uploadTaskProof: (id, form, opts) =>
      call({ method: "POST", path: `/api/v1/tasks/occurrences/${encodeURIComponent(id)}/proof`, schema: taskProofUploaded, body: form, signal: opts?.signal }),
    getTaskProof: (id, opts) =>
      call({
        method: "GET",
        path: `/api/v1/tasks/occurrences/${encodeURIComponent(id)}/proof`,
        schema: z.instanceof(Blob),
        binary: true,
        signal: opts?.signal,
      }),
    reopenTask: (id, opts) =>
      call({ method: "POST", path: `/api/v1/tasks/occurrences/${encodeURIComponent(id)}/reopen`, schema: taskOccurrence, signal: opts?.signal }),
    listTasks: (opts) => call({ method: "GET", path: "/api/v1/tasks", schema: taskList, signal: opts?.signal }),
    createTask: (input, opts) => call({ method: "POST", path: "/api/v1/tasks", schema: task, body: input, signal: opts?.signal }),
    getTask: (id, opts) => call({ method: "GET", path: `/api/v1/tasks/${encodeURIComponent(id)}`, schema: task, signal: opts?.signal }),
    updateTask: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/tasks/${encodeURIComponent(id)}`, schema: task, body: changes, signal: opts?.signal }),
    deleteTask: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/tasks/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    previewTask: (id, opts) =>
      call({ method: "GET", path: `/api/v1/tasks/${encodeURIComponent(id)}/preview`, schema: taskPreview, signal: opts?.signal }),
    listTaskHistory: (filter, opts) =>
      call({
        method: "GET",
        path: "/api/v1/tasks/history",
        schema: taskHistory,
        query: { from: filter?.from, to: filter?.to, assignee: filter?.assignee, status: filter?.status, template_id: filter?.templateId },
        signal: opts?.signal,
      }),
    listSuppliers: (opts) => call({ method: "GET", path: "/api/v1/suppliers", schema: supplierList, signal: opts?.signal }),
    addSupplier: (input, opts) => call({ method: "POST", path: "/api/v1/suppliers", schema: supplier, body: input, signal: opts?.signal }),
    changeSupplier: (id, input, opts) =>
      call({ method: "PATCH", path: `/api/v1/suppliers/${encodeURIComponent(id)}`, schema: supplier, body: input, signal: opts?.signal }),
    removeSupplier: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/suppliers/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    receiveStock: (input, opts) =>
      call({ method: "POST", path: "/api/v1/stock/receive", schema: stockChange, body: input, signal: opts?.signal }),
    useStock: (input, opts) => call({ method: "POST", path: "/api/v1/stock/use", schema: stockChange, body: input, signal: opts?.signal }),
    adjustStock: (input, opts) =>
      call({ method: "POST", path: "/api/v1/stock/adjust", schema: stockChange, body: input, signal: opts?.signal }),
    expireBatch: (id, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/stock/batches/${encodeURIComponent(id)}/expire`,
        schema: stockChange,
        body: input,
        signal: opts?.signal,
      }),

    previewStockImport: (form, opts) =>
      call({ method: "POST", path: "/api/v1/stock/import", schema: stockImportPreview, body: form, signal: opts?.signal }),
    commitStockImport: (input, opts) =>
      call({ method: "POST", path: "/api/v1/stock/import/commit", schema: stockImportResult, body: input, signal: opts?.signal }),
    listPurchaseOrders: (filter, opts) =>
      call({
        method: "GET",
        path: "/api/v1/purchase-orders",
        schema: purchaseOrderList,
        query: { status: filter?.status, supplier_id: filter?.supplierId },
        signal: opts?.signal,
      }),
    getPurchaseOrder: (id, opts) =>
      call({ method: "GET", path: `/api/v1/purchase-orders/${encodeURIComponent(id)}`, schema: purchaseOrder, signal: opts?.signal }),
    createPurchaseOrder: (input, opts) =>
      call({ method: "POST", path: "/api/v1/purchase-orders", schema: purchaseOrder, body: input, signal: opts?.signal }),
    updatePurchaseOrder: (id, input, opts) =>
      call({
        method: "PATCH",
        path: `/api/v1/purchase-orders/${encodeURIComponent(id)}`,
        schema: purchaseOrder,
        body: input,
        signal: opts?.signal,
      }),
    deletePurchaseOrder: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/purchase-orders/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    receivePurchaseOrder: (id, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/purchase-orders/${encodeURIComponent(id)}/receive`,
        schema: purchaseOrder,
        body: input,
        signal: opts?.signal,
      }),

    listInvoices: (filter, opts) =>
      call({
        method: "GET",
        path: "/api/v1/invoices",
        schema: invoiceList,
        query: { status: filter.status, from: filter.from, to: filter.to, patient_id: filter.patientId },
        signal: opts?.signal,
      }),
    getInvoice: (id, opts) => call({ method: "GET", path: `/api/v1/invoices/${encodeURIComponent(id)}`, schema: invoice, signal: opts?.signal }),
    suggestVisitBill: (id, opts) =>
      call({ method: "GET", path: `/api/v1/visits/${encodeURIComponent(id)}/bill-suggestion`, schema: billSuggestion, signal: opts?.signal }),
    getInvoiceCollectSummary: (id, opts) =>
      call({ method: "GET", path: `/api/v1/invoices/${encodeURIComponent(id)}/collect-summary`, schema: collectSummary, signal: opts?.signal }),
    getInvoiceUpiLink: (id, opts) =>
      call({ method: "GET", path: `/api/v1/invoices/${encodeURIComponent(id)}/upi-link`, schema: upiLink, query: { amount_paise: opts?.amountPaise }, signal: opts?.signal }),
    createInvoice: (input, opts) => call({ method: "POST", path: "/api/v1/invoices", schema: invoice, body: input, signal: opts?.signal }),
    editInvoice: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/invoices/${encodeURIComponent(id)}`, schema: invoice, body: changes, signal: opts?.signal }),
    issueInvoice: (id, opts) =>
      call({ method: "POST", path: `/api/v1/invoices/${encodeURIComponent(id)}/issue`, schema: invoice, signal: opts?.signal }),
    voidInvoice: (id, reason, opts) =>
      call({ method: "POST", path: `/api/v1/invoices/${encodeURIComponent(id)}/void`, schema: invoice, body: reason, signal: opts?.signal }),

    listPayments: (range, opts) =>
      call({ method: "GET", path: "/api/v1/payments", schema: paymentList, query: { from: range.from, to: range.to }, signal: opts?.signal }),
    getPayment: (id, opts) => call({ method: "GET", path: `/api/v1/payments/${encodeURIComponent(id)}`, schema: payment, signal: opts?.signal }),
    recordPayment: (input, idempotencyKey, opts) =>
      call({
        method: "POST",
        path: "/api/v1/payments",
        schema: payment,
        body: input,
        headers: { "Idempotency-Key": idempotencyKey },
        signal: opts?.signal,
      }),
    voidPayment: (id, reason, opts) =>
      call({ method: "POST", path: `/api/v1/payments/${encodeURIComponent(id)}/void`, schema: payment, body: reason, signal: opts?.signal }),

    getCollections: (range, opts) =>
      call({ method: "GET", path: "/api/v1/reports/collections", schema: collections, query: { from: range.from, to: range.to, weeks: range.weeks, compare: range.compare }, signal: opts?.signal }),
    getPendingReport: (opts) => call({ method: "GET", path: "/api/v1/reports/pending", schema: pendingReport, signal: opts?.signal }),
    getTodayMoney: (opts) => call({ method: "GET", path: "/api/v1/today/money", schema: todayMoney, signal: opts?.signal }),
    listSterilisationCycles: (date, opts) =>
      call({ method: "GET", path: "/api/v1/sterilisation-cycles", schema: sterilisationCycleList, query: { date }, signal: opts?.signal }),
    recordSterilisationCycle: (input, opts) =>
      call({ method: "POST", path: "/api/v1/sterilisation-cycles", schema: sterilisationCycle, body: input, signal: opts?.signal }),
    listExpenses: (range, opts) =>
      call({ method: "GET", path: "/api/v1/expenses", schema: expenseList, query: { from: range.from, to: range.to }, signal: opts?.signal }),
    recordExpense: (input, opts) => call({ method: "POST", path: "/api/v1/expenses", schema: expense, body: input, signal: opts?.signal }),
    voidExpense: (id, reason, opts) =>
      call({ method: "POST", path: `/api/v1/expenses/${encodeURIComponent(id)}/void`, schema: expense, body: reason, signal: opts?.signal }),
    uploadExpenseBill: (id, form, opts) =>
      call({ method: "POST", path: `/api/v1/expenses/${encodeURIComponent(id)}/bill`, schema: expense, body: form, signal: opts?.signal }),
    removeExpenseBill: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/expenses/${encodeURIComponent(id)}/bill`, schema: expense, signal: opts?.signal }),
    getExpenseBillDownloadLink: (id, opts) =>
      call({ method: "GET", path: `/api/v1/expenses/${encodeURIComponent(id)}/bill/download`, schema: downloadLink, signal: opts?.signal }),
    listRecurringExpenses: (opts) =>
      call({ method: "GET", path: "/api/v1/recurring-expenses", schema: recurringExpenseList, signal: opts?.signal }),
    createRecurringExpense: (input, opts) =>
      call({ method: "POST", path: "/api/v1/recurring-expenses", schema: recurringExpense, body: input, signal: opts?.signal }),
    updateRecurringExpense: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/recurring-expenses/${encodeURIComponent(id)}`, schema: recurringExpense, body: changes, signal: opts?.signal }),
    pauseRecurringExpense: (id, opts) =>
      call({ method: "POST", path: `/api/v1/recurring-expenses/${encodeURIComponent(id)}/pause`, schema: recurringExpense, signal: opts?.signal }),
    resumeRecurringExpense: (id, opts) =>
      call({ method: "POST", path: `/api/v1/recurring-expenses/${encodeURIComponent(id)}/resume`, schema: recurringExpense, signal: opts?.signal }),
    stopRecurringExpense: (id, opts) =>
      call({ method: "POST", path: `/api/v1/recurring-expenses/${encodeURIComponent(id)}/stop`, schema: recurringExpense, signal: opts?.signal }),
    getAnalytics: (query, opts) =>
      call({
        method: "GET",
        path: "/api/v1/reports/analytics",
        schema: analytics,
        query: { from: query.from, to: query.to, bucket: query.bucket },
        signal: opts?.signal,
      }),

    listPrescriptions: (patientId, opts) =>
      call({
        method: "GET",
        path: `/api/v1/patients/${encodeURIComponent(patientId)}/prescriptions`,
        schema: prescriptionList,
        signal: opts?.signal,
      }),
    getLastPrescription: (patientId, opts) =>
      call({
        method: "GET",
        path: `/api/v1/patients/${encodeURIComponent(patientId)}/prescriptions/last`,
        schema: prescription,
        signal: opts?.signal,
      }),
    getPrescription: (id, opts) =>
      call({ method: "GET", path: `/api/v1/prescriptions/${encodeURIComponent(id)}`, schema: prescription, signal: opts?.signal }),
    createPrescription: (patientId, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/patients/${encodeURIComponent(patientId)}/prescriptions`,
        schema: prescription,
        body: input,
        signal: opts?.signal,
      }),
    editPrescription: (id, input, opts) =>
      call({ method: "PATCH", path: `/api/v1/prescriptions/${encodeURIComponent(id)}`, schema: prescription, body: input, signal: opts?.signal }),
    issuePrescription: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/prescriptions/${encodeURIComponent(id)}/issue`, schema: issuedPrescription, body: input, signal: opts?.signal }),
    checkAllergies: (patientId, items, opts) =>
      call({
        method: "POST",
        path: `/api/v1/patients/${encodeURIComponent(patientId)}/allergy-check`,
        schema: allergyCheck,
        body: { items },
        signal: opts?.signal,
      }),
    cancelPrescription: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/prescriptions/${encodeURIComponent(id)}/cancel`, schema: cancelled, body: input, signal: opts?.signal }),
    createShareLink: (id, opts) =>
      call({ method: "POST", path: `/api/v1/prescriptions/${encodeURIComponent(id)}/share`, schema: shareLink, signal: opts?.signal }),
    createShareLinkWith: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/prescriptions/${encodeURIComponent(id)}/share`, schema: shareLink, body: input, signal: opts?.signal }),

    listRecordShares: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/record-shares`, schema: recordShares, signal: opts?.signal }),
    createRecordShare: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/record-shares`, schema: recordShare, body: input, signal: opts?.signal }),

    getSharedPreview: (token, opts) =>
      call({ method: "GET", path: `/api/v1/shared/${encodeURIComponent(token)}`, schema: sharedPreview, anonymous: true, signal: opts?.signal }),
    getSharedLetterhead: (token, opts) =>
      call({ method: "GET", path: `/api/v1/shared/${encodeURIComponent(token)}/letterhead`, schema: letterheadDocument, anonymous: true, signal: opts?.signal }),
    openShared: (token, opts) =>
      call({ method: "POST", path: `/api/v1/shared/${encodeURIComponent(token)}/open`, schema: prescription, anonymous: true, signal: opts?.signal }),
    verifyPrescription: (token, opts) =>
      call({ method: "GET", path: `/api/v1/verify/prescriptions/${encodeURIComponent(token)}`, schema: verification, anonymous: true, signal: opts?.signal }),
    unsubscribe: (token, opts) =>
      call({ method: "POST", path: `/api/v1/public/unsubscribe/${encodeURIComponent(token)}`, schema: unsubscribed, anonymous: true, signal: opts?.signal }),

    getBookingOptions: (opts) => call({ method: "GET", path: "/api/v1/public/booking", schema: bookingOptions, anonymous: true, signal: opts?.signal }),
    getAvailability: (date, practitionerId, opts) =>
      call({
        method: "GET",
        path: "/api/v1/public/availability",
        query: { date, practitioner_id: practitionerId },
        schema: availability,
        signal: opts?.signal,
      }),
    createOnlineBooking: (input, opts) =>
      call({ method: "POST", path: "/api/v1/public/bookings", schema: booked, body: input, signal: opts?.signal }),

    getWebsiteSettings: (opts) => call({ method: "GET", path: "/api/v1/settings/website", schema: websiteSettings, signal: opts?.signal }),
    updateWebsite: (changes, opts) =>
      call({ method: "PATCH", path: "/api/v1/settings/website", schema: websiteSettings, body: changes, signal: opts?.signal }),
    uploadWebsitePhoto: (form, opts) =>
      call({ method: "POST", path: "/api/v1/settings/website/photos", schema: sitePhoto, body: form, signal: opts?.signal }),
    describeWebsitePhoto: (id, changes, opts) =>
      call({ method: "PATCH", path: `/api/v1/settings/website/photos/${encodeURIComponent(id)}`, schema: sitePhoto, body: changes, signal: opts?.signal }),
    deleteWebsitePhoto: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/settings/website/photos/${encodeURIComponent(id)}`, schema: voidResponse, signal: opts?.signal }),
    getSetup: (opts) => call({ method: "GET", path: "/api/v1/settings/onboarding", schema: setup, signal: opts?.signal }),
    updateSetup: (update, opts) =>
      call({ method: "PATCH", path: "/api/v1/settings/onboarding", schema: setup, body: update, signal: opts?.signal }),
    getMySetup: (opts) => call({ method: "GET", path: "/api/v1/me/onboarding", schema: setup, signal: opts?.signal }),
    updateMySetup: (update, opts) =>
      call({ method: "PATCH", path: "/api/v1/me/onboarding", schema: setup, body: update, signal: opts?.signal }),
    getMyPractitioner: (opts) => call({ method: "GET", path: "/api/v1/me/practitioner", schema: practitioner, signal: opts?.signal }),
    changeMyPractitioner: (changes, opts) =>
      call({ method: "PATCH", path: "/api/v1/me/practitioner", schema: practitioner, body: changes, signal: opts?.signal }),
    getMyWorkingHours: (opts) => call({ method: "GET", path: "/api/v1/me/working-hours", schema: workingHours, signal: opts?.signal }),
    setMyWorkingHours: (hours, opts) =>
      call({ method: "PUT", path: "/api/v1/me/working-hours", schema: workingHours, body: hours, signal: opts?.signal }),
    getPublicSite: (opts) => call({ method: "GET", path: "/api/v1/public/site", schema: sitePage, anonymous: true, signal: opts?.signal }),

    // Walk-in fast path.
    registerWalkIn: (input, opts) => call({ method: "POST", path: "/api/v1/walk-ins", schema: walkIn, body: input, signal: opts?.signal }),
    getPatientsSummary: (opts) => call({ method: "GET", path: "/api/v1/patients/summary", schema: patientsSummary, signal: opts?.signal }),
    putPatientPhoto: (id, form, opts) =>
      call({ method: "PUT", path: `/api/v1/patients/${encodeURIComponent(id)}/photo`, schema: voidResponse, body: form, signal: opts?.signal }),
    getPatientPhoto: (id, opts) =>
      call({
        method: "GET",
        path: `/api/v1/patients/${encodeURIComponent(id)}/photo`,
        schema: z.instanceof(Blob),
        binary: true,
        signal: opts?.signal,
      }),
    deletePatientPhoto: (id, opts) =>
      call({ method: "DELETE", path: `/api/v1/patients/${encodeURIComponent(id)}/photo`, schema: voidResponse, signal: opts?.signal }),
    listFamily: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/family`, schema: familyList, signal: opts?.signal }),
    addFamilyLink: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/patients/${encodeURIComponent(id)}/family`, schema: familyLink, body: input, signal: opts?.signal }),
    removeFamilyLink: (id, linkId, opts) =>
      call({
        method: "DELETE",
        path: `/api/v1/patients/${encodeURIComponent(id)}/family/${encodeURIComponent(linkId)}`,
        schema: voidResponse,
        signal: opts?.signal,
      }),
    requestConsent: (id, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/patients/${encodeURIComponent(id)}/consents/request`,
        schema: consentRequested,
        body: input ?? {},
        signal: opts?.signal,
      }),
    getConsentLink: (token, opts) =>
      call({ method: "GET", path: `/api/v1/public/consents/${encodeURIComponent(token)}`, schema: consentLink, signal: opts?.signal }),
    signConsentLink: (token, input, opts) =>
      call({
        method: "POST",
        path: `/api/v1/public/consents/${encodeURIComponent(token)}`,
        schema: consentSigned,
        body: input,
        signal: opts?.signal,
      }),
    patientIntake: (id, opts) =>
      call({ method: "GET", path: `/api/v1/patients/${encodeURIComponent(id)}/intake`, schema: patientIntake, signal: opts?.signal }),
    setPatientIntake: (id, input, opts) =>
      call({ method: "PUT", path: `/api/v1/patients/${encodeURIComponent(id)}/intake`, schema: patientIntake, body: input, signal: opts?.signal }),
    intakeOptions: (opts) => call({ method: "GET", path: "/api/v1/patients/intake-options", schema: intakeOptions, signal: opts?.signal }),
    getSelfCheckInSettings: (opts) =>
      call({ method: "GET", path: "/api/v1/settings/self-check-in", schema: selfCheckInSettings, signal: opts?.signal }),
    setSelfCheckIn: (enabled, opts) =>
      call({ method: "PUT", path: "/api/v1/settings/self-check-in", schema: selfCheckInSettings, body: { enabled }, signal: opts?.signal }),
    newSelfCheckInKey: (opts) =>
      call({ method: "POST", path: "/api/v1/settings/self-check-in/key", schema: selfCheckInSettings, signal: opts?.signal }),
    getArrivePage: (key, opts) =>
      call({ method: "GET", path: `/api/v1/public/arrive?k=${encodeURIComponent(key)}`, schema: arrivePage, anonymous: true, signal: opts?.signal }),
    sendArrival: (input, opts) =>
      call({ method: "POST", path: "/api/v1/public/arrivals", schema: received, body: input, anonymous: true, signal: opts?.signal }),
    lookupPincode: (pin, opts) =>
      call({ method: "GET", path: `/api/v1/public/pincodes/${encodeURIComponent(pin)}`, schema: pincodeInfo, anonymous: true, signal: opts?.signal }),
    listArrivals: (opts) => call({ method: "GET", path: "/api/v1/arrivals", schema: arrivalList, signal: opts?.signal }),
    acceptArrival: (id, input, opts) =>
      call({ method: "POST", path: `/api/v1/arrivals/${encodeURIComponent(id)}/accept`, schema: walkIn, body: input, signal: opts?.signal }),
    dismissArrival: (id, opts) =>
      call({ method: "POST", path: `/api/v1/arrivals/${encodeURIComponent(id)}/dismiss`, schema: voidResponse, signal: opts?.signal }),
    lookupPatientsByPhone: (phone, opts) =>
      call({ method: "POST", path: "/api/v1/patients/lookup", schema: phoneMatches, body: { phone }, signal: opts?.signal }),
    startVisitFromQueue: (id, opts) =>
      call({ method: "POST", path: `/api/v1/queue/${encodeURIComponent(id)}/start-visit`, schema: startedVisit, signal: opts?.signal }),
    confirmAllergy: (id, allergyId, opts) =>
      call({
        method: "POST",
        path: `/api/v1/patients/${encodeURIComponent(id)}/allergies/${encodeURIComponent(allergyId)}/confirm`,
        schema: allergy,
        signal: opts?.signal,
      }),
    getQuickPicks: (opts) => call({ method: "GET", path: "/api/v1/quick-picks", schema: quickPicks, signal: opts?.signal }),
  };
}

function dateQuery(range: DateRange): Query {
  return { from: range.from, to: range.to };
}

function toSearch(query: Query | undefined): string {
  if (query === undefined) {
    return "";
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

function readRequestId(response: Response): RequestId | undefined {
  const parsed = requestId.safeParse(response.headers.get("x-request-id"));
  return parsed.success ? parsed.data : undefined;
}

/** The body as JSON, or `undefined` when it is empty or not JSON (a proxy's HTML error page). */
async function readJson(response: Response): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return undefined;
  }
  if (text === "") {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return undefined;
  }
}

function isAbortError(thrown: unknown): boolean {
  return thrown instanceof Error && thrown.name === "AbortError";
}

/**
 * Development sign-in against a local API: trades a person's `auth_uid` (and, for someone new,
 * their email) for an access token at `POST /api/v1/dev/token`, cached until a minute before
 * it expires.
 */
export function createDevTokenSource(
  baseUrl: string,
  options: HttpClientOptions = {},
): (person: { id: string; email?: string | undefined }) => Promise<string | null> {
  const send = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const cache = new Map<string, { token: string; until: number }>();
  return async ({ id: authUid, email }) => {
    const cached = cache.get(authUid);
    if (cached !== undefined && cached.until > Date.now()) {
      return cached.token;
    }
    try {
      const response = await send(`${baseUrl.replace(/\/+$/, "")}/api/v1/dev/token`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        // A verified email in the token lets a new person accept an invitation.
        body: JSON.stringify(email === undefined ? { auth_uid: authUid } : { auth_uid: authUid, email }),
        cache: "no-store",
      });
      const decoded = devTokenResponse.safeParse(response.ok ? await readJson(response) : undefined);
      if (!decoded.success) {
        return null;
      }
      cache.set(authUid, { token: decoded.data.access_token, until: Date.now() + (decoded.data.expires_in - 60) * 1000 });
      return decoded.data.access_token;
    } catch {
      return null;
    }
  };
}
