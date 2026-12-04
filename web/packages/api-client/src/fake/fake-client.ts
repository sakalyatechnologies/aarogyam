/**
 * An in-memory stand-in for the API that behaves like it: it checks the token, resolves the
 * clinic from the host, checks membership and permissions, masks contact details without
 * `patients.contact`, answers input errors as `field: message`, and serves responses through
 * the same decoders as the real client.
 */

import type { z } from "zod";

import type { ApiClient, PatientFilter } from "../client.js";
import type * as C from "../contract.js";
import type { TokenSource } from "../http-client.js";
import { hasPermission, type Permission } from "../permissions.js";
import { failure, parseApiError, success, type ApiResult } from "../result.js";
import * as S from "../schemas.js";
import {
  PERMISSION_CATALOGUE,
  ROLES,
  type FakeAllergy,
  type FakeConsent,
  type FakeConsentRequest,
  type FakePlan,
  type FakePlanItem,
  type FakeAlert,
  type FakeApplication,
  type FakeAppointment,
  type FakeAttachment,
  type FakeChartEntry,
  type FakeToothNote,
  type FakeToothStatus,
  type FakeClinic,
  type FakeCondition,
  type FakeDrug,
  type FakeInvoice,
  type FakeOfferCode,
  type FakeInvoiceLine,
  type FakeLeave,
  type FakeMembership,
  type FakeNotification,
  type FakeNote,
  type FakeSummaryNote,
  type FakeObservation,
  type FakePatient,
  type FakePatientRelation,
  type FakePayment,
  type FakePlatformUser,
  type FakePractitioner,
  type FakePrescription,
  type FakeInventoryItem,
  type FakePriceItem,
  type FakeStockBatch,
  type FakeStockMovement,
  type FakeSupplier,
  type FakeProcedure,
  type FakeQueueToken,
  type FakeRole,
  type FakeRoom,
  type FakeRxItem,
  type FakeShareLink,
  type FakeMedicineSet,
  type FakeUser,
  type FakeVisit,
  type Fixtures,
} from "./fixtures.js";
import { EXPENSE_NAMES, buildAnalytics, daysInclusive, wireExpense, type FakeExpense } from "./analytics.js";
import { changeRecurring, isRefusal, newRecurring, recordDue, resumeRecurring, wireRecurring, type FakeRecurring } from "./recurring-expenses.js";
import { DASHBOARD_CATALOGUE, builtInLayout, validateLayout } from "./dashboard-layout.js";
import { clinicTerms, type FakeDentalTerm } from "./dental-terms.js";
import { discussionProblem, type FakeDiscussion } from "./present-discussions.js";
import { fakePresentStudio, presentSettingsProblem, withPrices } from "./present.js";
import { ANGULATIONS, ERUPTIONS, FIXTURE_MOUTH, mergeCondition, wireCondition as wireToothCondition, wireDetails, wireEruption } from "./tooth-details.js";
import { MAX_GRANT_MS, MIN_GRANT_MS, grantStatus, wireGrant, type FakeSupportGrant } from "./support-grants.js";
import {
  atLab,
  byDue,
  canMove,
  checkContact,
  checkItems,
  checkVendor,
  emptyLabs,
  isOpen,
  labBalance,
  nextOrderNumber,
  trimmedOrNull,
  wireLabOrder,
  wireLabPayment,
  isLocked,
  LOCKED_MESSAGE,
  LAB_PAYMENT_METHODS,
  LAB_PROOF_TYPES,
  wireVendor,
  type FakeLabOrder,
  type FakeLabPayment,
  type FakeLabs,
  type FakeLabVendor,
} from "./labs.js";
import { DEFAULT_OFFER_SETTINGS, makeCode, offerSettingsProblem, offerTerms, presetsFor, wireCode } from "./offers.js";
import { createCostInsights } from "./cost.js";
import { createDbInsights, createFrontEndInsights, createMetrics, createPageInsights, createRouteInsights, createUsageInsights } from "./metrics.js";
import { QUICK_PICKS } from "./quick-picks.js";
import { buildPage, checkChanges, cleanContent, isPhotoKind, parseDomain, photosOf, siteOf, wirePhoto, wireSettings, type FakePhoto } from "./website.js";
import { createRandom, fakeUuid } from "./random.js";
import * as M from "./messaging.js";
import * as PT from "./patient-threads.js";
import { CLINIC_STEPS, MEMBER_STEPS, applySetup, setupOf, wireSetup } from "./setup.js";
import { MAX_PO_LINES, parseStockCsv, type FakeImportRow, type FakePoLine, type FakePurchaseOrder } from "./purchasing.js";
import {
  NOTE_MAX as TASK_NOTE_MAX,
  USAGE_REASON,
  dueDates,
  emptyTasks,
  isForMember,
  materialize as materializeTasks,
  seedDefaults as seedDefaultTasks,
  wireOccurrence,
  wireTemplate,
  type FakeTaskAction,
  type FakeTaskSchedule,
  type FakeTaskTemplate,
  type FakeTasks,
} from "./tasks.js";
import { MAX_MOVEMENT, addDays, byUrgency, daysBetween, isExpired, isStockUnit, levelOf, pickFefo, projectStock, wireItem } from "./stock.js";
import { readCsv, readRow, suggestColumns, type CsvTable } from "./smart-import.js";
import * as notices from "./visit-notices.js";
import {
  TIME_OFF_KINDS,
  affectedAppointments,
  approveRow,
  cancelRow,
  cleanText,
  onLeave as onApprovedLeave,
  seesPrivate,
  staffOpsOf,
  timeOffOf,
  visibleTimeOff,
  windowOf,
  wireStaffOps,
  wireTimeOff,
  type FakeTimeOff,
} from "./time-off.js";
import { atLocalTime, localClock } from "./zoned-time.js";

const TOKEN_PREFIX = "fake:";

/** The bearer token the fake accepts for a person; a new person's verified email rides along. */
export function fakeTokenFor(person: { id: string; email?: string | undefined }): string {
  return `${TOKEN_PREFIX}${person.id}${person.email === undefined ? "" : `|${person.email}`}`;
}

export interface FakeClientOptions {
  /** The clinic host this client talks to, such as `sunrise.localtest.me`. */
  host?: string;
  getToken?: TokenSource;
  /** Simulated network delay in milliseconds. Defaults to 0. */
  latencyMs?: number;
  /** The clock. Defaults to the real time. */
  now?: () => Date;
}

export interface FakeBackend {
  /** A client bound to one host; every client of a backend shares its data. */
  client(options?: FakeClientOptions): ApiClient;
  /** Fixture clinic staff, for the portal's dev sign-in screen. */
  users(): readonly FakeUser[];
  /** Fixture Sakalya team members, for the console's dev sign-in screen. */
  platformUsers(): readonly FakePlatformUser[];
  /** The consent links the fake "emailed", for tests and demos (the API never returns the token). */
  sentConsentLinks(): readonly { patient_id: string; token: string }[];
}

type Outcome = { ok: true; body: unknown } | { ok: false; status: number; body: C.ErrorBody | C.IssueBlocked | C.LastOwnerRefused };

/** A success body; call sites add `satisfies` with the contract type. */
const reply = (body: unknown): Outcome => ({ ok: true, body });
const refuse = (status: number, code: string, message: string): Outcome => ({ ok: false, status, body: { error: { code, message } } });
/** Input errors as the API sends them: the field, a colon, then what is wrong. */
const invalid = (field: string, problem: string): Outcome => refuse(400, "invalid_request", `${field}: ${problem}`);
const notFound = refuse(404, "not_found", "Not found.");
/** A doctor with approved leave can't be booked, moved onto or have a request confirmed into it. */
const slotOccupiedRefusal = refuse(409, "slot_occupied", "Another appointment holds that time.");
const onLeaveRefusal = refuse(422, "practitioner_on_leave", "The doctor is on leave at this time. Choose another time or doctor.");
/** A well-formed body the rules refuse: `400`, the field, a colon, then what is wrong. */
const refused = (message: string): Outcome => refuse(400, "invalid_layout", message);
/** A consent record as the API sends it: without the fake's clinic and patient keys. */
const wireConsent = (c: FakeConsent): C.Consent => ({
  id: c.id,
  purpose: c.purpose,
  notice_version: c.notice_version,
  given_at: c.given_at,
  method: c.method,
  recorded_by: c.recorded_by,
  status: c.status,
  ...(c.withdrawn_at === undefined ? {} : { withdrawn_at: c.withdrawn_at }),
  ...(c.withdrawn_by === undefined ? {} : { withdrawn_by: c.withdrawn_by }),
  ...(c.withdrawn_method === undefined ? {} : { withdrawn_method: c.withdrawn_method }),
  ...(c.note === undefined ? {} : { note: c.note }),
  ...(c.withdrawal_note === undefined ? {} : { withdrawal_note: c.withdrawal_note }),
  ...(c.signature_attachment_id === undefined ? {} : { signature_attachment_id: c.signature_attachment_id }),
});
/** `409` when issuing a prescription hits allergy alerts without an override reason. */
const blocked = (alerts: C.Alert[]): Outcome => ({ ok: false, status: 409, body: { code: "allergy_alerts", alerts } });
const OWNER = ROLES.owner;

const RESERVED_SLUGS = new Set(["www", "api", "app", "admin", "console", "status", "mail", "help", "support", "docs", "static", "assets", "test"]);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
const E164 = /^\+[1-9]\d{7,14}$/;
const INDIAN_MOBILE = /^\+91[6-9]\d{9}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Creates a fake API over a private copy of `fixtures`. */
export function createFakeBackend(fixtures: Fixtures): FakeBackend {
  const state = structuredClone(fixtures);
  const random = createRandom(7);
  /** Patient-app links and waiting codes, per patient (the fake keeps them in memory only). */
  /** Patients on legal hold: the first time they were held, and the latest reason. */
  const legalHolds = new Map<string, { reason: string; since: string }>();
  const patientTagSets = new Map<string, string[]>();
  /** Links to records, newest last. */
  const recordShares: (S.RecordShareItem & { patient_id: string; clinic_id: string; token?: string })[] = [];
  const appAccess = new Map<string, { links: C.PatientAppLink[]; code_expires_at: string | null }>();
  const appAccessOf = (patient: string) => {
    let found = appAccess.get(patient);
    if (found === undefined) {
      found = { links: [], code_expires_at: null };
      appAccess.set(patient, found);
    }
    return found;
  };

  interface Invitation {
    id: string;
    clinicId: string;
    email: string;
    /** The name the clinic gave them; their display name when they join without typing one. */
    displayName?: string;
    /** `"owner"` for a clinic-creation invite; a role key for a staff invite. */
    roleKey: string;
    createdAt: string;
    expiresAt: string;
    used: boolean;
  }
  /** Saved dashboard layouts: `clinic:<id>` for a clinic's default, `member:<id>` for a member's own. */
  const dashboardLayouts = new Map<string, C.DashboardLayout>();
  const dashboardView = (layout: C.DashboardLayout, source: "member" | "clinic" | "template"): C.DashboardLayoutView => ({
    layout: structuredClone(layout),
    source,
    catalogue: DASHBOARD_CATALOGUE,
  });

  /** Invitations made by createClinic or inviteStaff, by token. */
  const invitations = new Map<string, Invitation>();
  const whatsappNumbers = new Map<string, string>();
  /** A clinic's invitation neither used nor expired, with its token. */
  const pendingInvitation = (id: string, clinicId: string, now: string): [string, Invitation] | undefined =>
    [...invitations.entries()].find(([, inv]) => inv.id === id && inv.clinicId === clinicId && !inv.used && inv.expiresAt > now);
  /** Session handoffs by code: who, for which host, until when, and whether used. */
  const handoffs = new Map<string, { personId: string; host: string; expiresAt: number; used: boolean }>();
  /** Payment ids already recorded for an `Idempotency-Key`, so a retry returns the first payment. */
  const paymentByIdempotencyKey = new Map<string, string>();
  /** Smart import sessions by id: the file's rows until imported or discarded. */
  const importSessions = new Map<
    string,
    {
      clinicId: string;
      fileName: string;
      table: CsvTable | undefined;
      status: "open" | "committed" | "discarded";
      result?: C.SmartImportResult;
      /** The original file kept for the clinic; undefined once it deletes it. */
      file?: C.ImportFile | undefined;
    }
  >();
  /** Patients imported without some details: the to-do list. */
  const patientGaps: { id: string; clinicId: string; patientId: string; fileName: string; row: number; missing: C.IncompletePatient["missing"]; importedAt: string; dismissed: boolean }[] = [];

  /** A clinic's own copy of a role: editable, with its change record. */
  interface ClinicRole {
    key: string;
    name: string;
    description: string | null;
    isTemplate: boolean;
    templateKey: string | null;
    permissions: C.RolePermission[];
    history: C.RoleChange[];
    /** What memberships with this role point at; replaced on every change. */
    role: FakeRole;
  }
  const clinicRoles = new Map<string, ClinicRole[]>();
  const sortGrants = (grants: readonly C.RolePermission[]) => [...grants].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const asFakeRole = (key: string, name: string, grants: readonly C.RolePermission[]): FakeRole => ({
    key,
    name,
    permissions: grants.map((g) => g.key).filter((k): k is Permission => PERMISSION_CATALOGUE.some((p) => p.key === k)),
  });

  /** The clinic's roles, copied from the templates the first time they are needed. */
  function rolesOf(clinicId: string): ClinicRole[] {
    let roles = clinicRoles.get(clinicId);
    if (roles === undefined) {
      roles = Object.values(ROLES).map((template) => {
        const permissions = sortGrants(template.permissions.map((key) => ({ key, scope: "all" as const })));
        return { key: template.key, name: template.name, description: null, isTemplate: true, templateKey: template.key, permissions, history: [], role: asFakeRole(template.key, template.name, permissions) };
      });
      clinicRoles.set(clinicId, roles);
      for (const m of state.memberships) {
        if (m.clinic_id === clinicId) {
          const own = roles.find((r) => r.key === m.role.key);
          if (own !== undefined) m.role = own.role;
        }
      }
    }
    return roles;
  }

  function roleByKey(key: string, clinicId?: string): FakeRole | undefined {
    if (clinicId !== undefined) {
      return rolesOf(clinicId).find((candidate) => candidate.key === key)?.role;
    }
    return Object.values(ROLES).find((candidate) => candidate.key === key);
  }

  function membersWith(clinicId: string, key: string): number {
    return state.memberships.filter((m) => m.clinic_id === clinicId && m.role.key === key && (m.status ?? "active") !== "left").length;
  }

  function wireRole(clinicId: string, role: ClinicRole): C.Role {
    return { id: role.key, key: role.key, name: role.name, description: role.description, is_template: role.isTemplate, permissions: role.permissions, member_count: membersWith(clinicId, role.key) };
  }

  function roleDetailOf(clinicId: string, role: ClinicRole): C.RoleDetail {
    const template = Object.values(ROLES).find((t) => t.key === role.templateKey);
    return {
      ...wireRole(clinicId, role),
      template_key: role.templateKey,
      editable: role.key !== "owner",
      default_permissions: sortGrants(template?.permissions.map((key) => ({ key, scope: "all" as const })) ?? []),
      history: role.history.slice(0, 10),
    };
  }

  /** Sets a role's permissions; its members' checks follow at once. */
  function setGrants(clinicId: string, role: ClinicRole, grants: C.RolePermission[]) {
    role.permissions = grants;
    role.role = asFakeRole(role.key, role.name, grants);
    for (const m of state.memberships) {
      if (m.clinic_id === clinicId && m.role.key === role.key) m.role = role.role;
    }
  }

  /** Tooth pins by image, shared by every client of this backend so a later visit sees them. */
  const imagePins = new Map<string, S.ImagePins["pins"]>();
  /** Saved tooth colours by patient, shared by every client of this backend. */
  const smileShades = new Map<string, number>();
  const patientIntakes = new Map<string, C.PatientIntake>();
  /** QR check-in settings by clinic id (`self_check_in`). */
  const qrSettings = new Map<string, { enabled: boolean; key: string | null }>();
  /** QR arrival requests still waiting (handled ones are removed: the payload is cleared on the server). */
  const arrivalRows: { id: string; clinic_id: string; created_at: string; body: Omit<C.NewArrivalBody, "k" | "website"> }[] = [];

  function client(options: FakeClientOptions = {}): ApiClient {
    const clock = options.now ?? (() => new Date());
    const latency = options.latencyMs ?? 0;
    const getToken = options.getToken ?? (() => null);

    async function respond<T>(schema: z.ZodType<T>, signal: AbortSignal | undefined, handle: () => Promise<Outcome> | Outcome): Promise<ApiResult<T>> {
      if (!(await pause(latency, signal))) {
        return failure({ status: 0, code: "aborted", message: "The request was cancelled." });
      }
      const outcome = await handle();
      if (!outcome.ok) {
        return failure(parseApiError(outcome.status, outcome.body, S.requestId.parse(fakeUuid(random, clock()))));
      }
      // A JSON round trip, as on the wire, then the real decoder. `undefined` (a 204) has no
      // wire form to round-trip: `JSON.stringify` would produce the un-parseable text "undefined".
      const wire: unknown = outcome.body === undefined ? undefined : JSON.parse(JSON.stringify(outcome.body));
      const decoded = schema.safeParse(wire);
      return decoded.success
        ? success(decoded.data)
        : failure({ status: 200, code: "invalid_response", message: "The fake API served a body its own decoder rejects." });
    }

    async function claims(): Promise<{ id: string; email: string | undefined } | undefined> {
      const token = await getToken();
      if (token?.startsWith(TOKEN_PREFIX) !== true) {
        return undefined;
      }
      const [id = "", email] = token.slice(TOKEN_PREFIX.length).split("|");
      return { id, email };
    }

    async function subject(): Promise<string | undefined> {
      return (await claims())?.id;
    }

    /** Preview or commit of a fake import session. */
    async function smartImport(id: string, choices: C.ImportChoices, commit: boolean): Promise<Outcome> {
      const caller = await inClinic("patients.write");
      if (!isCaller(caller)) {
        return caller;
      }
      const session = importSessions.get(id);
      if (session?.clinicId !== caller.clinic.id) {
        return notFound;
      }
      if (session.result !== undefined) {
        return commit ? reply(session.result) : refuse(409, "conflict", "this file has already been imported");
      }
      if (session.table === undefined) {
        return refuse(409, "conflict", "this import session has ended; upload the file again");
      }
      if (choices.mapping.full_name === undefined) {
        return invalid("mapping", "choose the column with the patient's name");
      }
      const now = clock();
      const decisions = new Map((choices.rows ?? []).map((d) => [d.row, d.choice]));
      const firstOf = new Map<string, number>();
      const rows: C.SmartImportRow[] = [];
      const perms = caller.membership.role.permissions;
      const canBill = hasPermission(perms, "billing.write");
      const canSeeBills = hasPermission(perms, "billing.read");
      /** Rows with an amount owed, to be billed once their patient is known. */
      const owing: { row: C.SmartImportRow; paise: number }[] = [];
      const existingNumbers = state.patients.filter((p) => p.clinic_id === caller.clinic.id).map((p) => Number(p.number.split("-")[1] ?? 0));
      let nextNumber = 1 + Math.max(0, ...existingNumbers);
      for (const { line, cells } of session.table.rows) {
        const read = readRow(line, cells, choices.mapping, now);
        const row: C.SmartImportRow = { row: line, action: "import", missing: [], errors: read.errors, warnings: read.warnings, duplicate_of: null, values: {} };
        rows.push(row);
        if (read.name === undefined) {
          row.action = commit ? "failed" : "fail";
          continue;
        }
        const key = read.phone === null ? undefined : `${read.phone}|${read.name.toLowerCase()}`;
        const existing =
          key === undefined
            ? undefined
            : state.patients.find((p) => p.clinic_id === caller.clinic.id && `${p.phone ?? ""}|${p.full_name.toLowerCase()}` === key);
        const earlier = key === undefined ? undefined : firstOf.get(key);
        const choice = decisions.get(line) ?? (existing !== undefined || earlier !== undefined ? (choices.duplicates ?? "skip") : "import");
        if (existing !== undefined) row.duplicate_of = { patient_id: existing.id, number: existing.number, row: null };
        else if (earlier !== undefined) row.duplicate_of = { patient_id: null, number: null, row: earlier };
        if (choice === "skip") {
          row.action = commit ? "skipped" : "skip";
          row.errors = [row.duplicate_of == null ? "skipped by choice" : "same phone and name as another record"];
          continue;
        }
        if (choice === "merge" && row.duplicate_of != null) {
          row.action = commit ? "merged" : "merge";
          if (read.balancePaise !== undefined) owing.push({ row, paise: read.balancePaise });
          if (commit && existing !== undefined) {
            if (existing.sex === "unknown") existing.sex = read.sex;
            existing.date_of_birth ??= read.dateOfBirth;
            existing.email ??= read.email;
            row.patient_id = existing.id;
            row.number = existing.number;
          }
          continue;
        }
        if (key !== undefined && !firstOf.has(key)) firstOf.set(key, line);
        row.action = commit ? "imported" : "import";
        if (read.balancePaise !== undefined) owing.push({ row, paise: read.balancePaise });
        row.missing = read.missing;
        row.values = commit
          ? {}
          : Object.fromEntries(
              Object.entries({ full_name: read.name, phone: read.phone, sex: read.sex === "unknown" ? null : read.sex, date_of_birth: read.dateOfBirth }).filter(
                (entry): entry is [string, string] => entry[1] !== null,
              ),
            );
        if (commit) {
          const record: FakePatient = {
            clinic_id: caller.clinic.id,
            id: fakeUuid(random, now),
            number: `${caller.clinic.number_prefix}-${String(nextNumber)}`,
            full_name: read.name,
            sex: read.sex,
            date_of_birth: read.dateOfBirth,
            birth_date_estimated: read.estimated,
            phone: read.phone,
            email: read.email,
            preferred_language: "en-IN",
            status: "active",
            created_at: now.toISOString(),
            last_visit_at: null,
          };
          nextNumber += 1;
          state.patients.push(record);
          row.patient_id = record.id;
          row.number = record.number;
          if (read.missing.length > 0) {
            patientGaps.push({
              id: fakeUuid(random, now),
              clinicId: caller.clinic.id,
              patientId: record.id,
              fileName: session.fileName,
              row: line,
              missing: read.missing,
              importedAt: now.toISOString(),
              dismissed: false,
            });
          }
        }
      }
      // One issued bill per row with an amount owed (merged rows bill the patient they merged into).
      let billed = 0;
      let billedPaise = 0;
      for (const { row, paise } of owing) {
        if (canSeeBills && !commit) row.opening_balance_paise = paise;
        if (!canBill) continue;
        if (!commit) {
          billed += 1;
          billedPaise += paise;
          continue;
        }
        const earlier = row.duplicate_of?.row == null ? undefined : rows.find((r) => r.row === row.duplicate_of?.row);
        const patientId = row.patient_id ?? earlier?.patient_id;
        if (patientId == null) continue;
        row.patient_id = patientId;
        const invoice: FakeInvoice = {
          id: fakeUuid(random, now),
          clinic_id: caller.clinic.id,
          patient_id: patientId,
          status: "issued",
          number: nextInvoiceNumber(state, caller.clinic),
          notes: `Imported from ${session.fileName}, row ${String(row.row)}`,
          items: [
            {
              line_no: 1,
              description: "Opening balance (imported)",
              price_item_id: null,
              procedure_id: null,
              quantity: 1,
              unit_price_paise: paise,
              discount_paise: 0,
              gst_rate: 0,
              sac_hsn: null,
              taxable_paise: 0,
              cgst_paise: 0,
              sgst_paise: 0,
              igst_paise: 0,
              total_paise: paise,
            },
          ],
          created_at: now.toISOString(),
          issued_at: now.toISOString(),
        };
        state.invoices.push(invoice);
        if (canSeeBills) row.opening_balance_paise = paise;
        billed += 1;
        billedPaise += paise;
      }
      const owingNote =
        choices.mapping.balance === undefined || owing.length === 0
          ? []
          : canBill
            ? ['balance: each amount owed becomes one issued bill, "Opening balance (imported)", for the patient']
            : ["balance: no opening-balance bills will be made, because issuing bills needs billing.write; the patients are still imported"];
      const count = (...actions: C.SmartImportRow["action"][]) => rows.filter((r) => actions.includes(r.action)).length;
      const result: C.SmartImportResult = {
        import_id: commit ? fakeUuid(random, now) : null,
        total: rows.length,
        imported: count("import", "imported"),
        incomplete: rows.filter((r) => r.missing.length > 0).length,
        merged: count("merge", "merged"),
        skipped: count("skip", "skipped"),
        failed: count("fail", "failed"),
        opening_bills: billed,
        ...(canSeeBills ? { opening_total_paise: billedPaise } : {}),
        notes: owingNote,
        rows,
      };
      if (commit) {
        session.result = result;
        session.status = "committed";
        session.table = undefined;
      }
      return reply(result);
    }

    const signedOut = refuse(401, "unauthenticated", "sign in to continue");

    interface Caller {
      user: FakeUser;
      clinic: FakeClinic;
      membership: FakeMembership;
    }

    async function inClinic(permission?: Permission): Promise<Caller | Outcome> {
      const id = await subject();
      const user = state.users.find((u) => u.id === id);
      if (user === undefined) {
        return signedOut;
      }
      const clinic = state.clinics.find((c) => c.host === options.host);
      const membership = state.memberships.find((m) => m.user_id === user.id && m.clinic_id === clinic?.id);
      // Not a member looks exactly like no such clinic.
      if (clinic === undefined || membership === undefined) {
        return notFound;
      }
      if (permission !== undefined && !hasPermission(membership.role.permissions, permission)) {
        return refuse(403, "forbidden", "You don't have permission to do that.");
      }
      return { user, clinic, membership };
    }

    /** Show patient settings by clinic (slice 2b). */
    const presentByClinic = new Map<string, S.PresentSettings>();
    /** "What we discussed" rows, oldest first (append-only). */
    const discussions: FakeDiscussion[] = [];

    const isCaller = (value: Caller | Outcome): value is Caller => "clinic" in value;

    /** A member who holds any one of `permissions`; others get the 403 for the first. */
    async function inClinicWithAny(first: Permission, ...rest: Permission[]): Promise<Caller | Outcome> {
      const caller = await inClinic();
      if (!isCaller(caller)) return caller;
      const granted = caller.membership.role.permissions;
      return [first, ...rest].some((p) => hasPermission(granted, p)) ? caller : refuse(403, "forbidden", "You don't have permission to do that.");
    }
    /** The doctor a conflict policy call is about: settings.manage reaches any, a doctor only their own. */
    async function policyTarget(id: string): Promise<{ practitioner: FakePractitioner; clinic: FakeClinic } | Outcome> {
      const caller = await inClinic();
      if (!isCaller(caller)) {
        return caller;
      }
      const practitioner = state.practitioners.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
      if (practitioner === undefined) {
        return notFound;
      }
      const perms = caller.membership.role.permissions;
      const own = hasPermission(perms, "clinical.write") && practitioner.membership_id === caller.membership.id;
      if (!hasPermission(perms, "settings.manage") && !own) {
        return refuse(403, "forbidden", "You don't have permission to do that.");
      }
      return { practitioner, clinic: caller.clinic };
    }
    const policyView = (practitioner: FakePractitioner, clinic: FakeClinic): S.ConflictPolicy => {
      const own = policyOf(practitioner);
      return { policy: own, effective: own ?? (bookingSettings(clinic).conflict_policy === "strict" ? "strict" : "request") };
    };
    const policyOf = (practitioner: FakePractitioner): "request" | "strict" | null =>
      practitioner.conflict_policy === "request" || practitioner.conflict_policy === "strict" ? practitioner.conflict_policy : null;

    /** Approves or declines a pending time-off request. */
    function decideTimeOff(id: string, decision: C.TimeOffDecision | undefined, approve: boolean, signal: AbortSignal | undefined): Promise<ApiResult<S.TimeOff>> {
      return respond(S.timeOff, signal, async () => {
        const caller = await inClinic("time_off.manage");
        if (!isCaller(caller)) {
          return caller;
        }
        const row = timeOffOf(state).find((r) => r.id === id && r.clinic_id === caller.clinic.id);
        if (row === undefined) {
          return notFound;
        }
        const note = cleanText(decision?.note);
        if (typeof note === "object" && note !== null) {
          return invalid("note", "must be 1 to 200 characters");
        }
        if (row.status !== "pending") {
          return refuse(409, "conflict", "only a pending request can be decided");
        }
        const now = clock();
        if (approve) {
          approveRow(state, row, caller.membership.id, note, now, () => fakeUuid(random, now));
        } else {
          row.status = "declined";
          row.decided_by = caller.membership.id;
          row.decided_at = now.toISOString();
          row.decision_note = note;
        }
        return reply(wireTimeOff(row, state, { membershipId: caller.membership.id, manages: true }) satisfies C.TimeOff);
      });
    }

    /** The clinic's local date. */
    function clinicToday(clinic: FakeClinic): string {
      return localClock(clock(), clinic.timezone).date;
    }

    /** Records the clinic's recurring expenses that fell due, as the server's job does. */
    function recordRecurring(clinic: FakeClinic): void {
      const rules = (state.recurringExpenses ?? []).filter((r) => r.clinic_id === clinic.id);
      if (rules.length > 0) {
        const now = clock();
        recordDue(rules, (state.expenses ??= []), clinicToday(clinic), () => fakeUuid(random, now), now.toISOString());
      }
    }

    /** Edits, pauses, resumes or stops one of the caller's clinic's recurring expenses. */
    function actOnRecurring(
      id: string,
      opts: { signal?: AbortSignal | undefined } | undefined,
      change: (rule: FakeRecurring, today: string) => Outcome | null,
    ) {
      return respond(S.recurringExpense, opts?.signal, async () => {
        const caller = await inClinic("expenses.write");
        if (!isCaller(caller)) {
          return caller;
        }
        const rule = (state.recurringExpenses ?? []).find((r) => r.id === id && r.clinic_id === caller.clinic.id);
        if (rule === undefined) {
          return notFound;
        }
        if (rule.stopped_at !== null) {
          return refuse(409, "conflict", "this recurring expense is stopped");
        }
        const outcome = change(rule, clinicToday(caller.clinic));
        return outcome ?? reply(wireRecurring(rule) satisfies C.RecurringExpense);
      });
    }

    /** What writing or settling a visit notice needs: the state, the bill amounts, a new id, now and who acted. */
    function noticeContext(caller?: Caller): notices.NoticeContext {
      return {
        state,
        money: (invoice) => invoiceMoney(invoice, state),
        newId: () => fakeUuid(random, clock()),
        now: clock(),
        actor: caller === undefined ? undefined : { membership_id: caller.membership.id, name: caller.user.display_name },
      };
    }

    /** Closes a visit and finishes the queue token it was started from. A ready-to-bill close with no token still asks the desk to collect. */
    function closeFakeVisit(caller: Caller, found: FakeVisit, queueStatus: "ready_to_bill" | "done" = "done"): void {
      found.status = "closed";
      found.ended_at = clock().toISOString();
      const linked = state.queueTokens.find((t) => t.id === found.queue_token_id);
      if (linked !== undefined && (linked.status === "waiting" || linked.status === "called" || linked.status === "in_chair" || linked.status === "ready_to_bill")) {
        const appointment = state.appointments.find((a) => a.id === linked.appointment_id);
        // As the server does, the token moves with its appointment: when the appointment's table refuses the move, the token stays.
        if (appointment !== undefined && queueStatus === "done" && appointment.status !== "arrived" && appointment.status !== "in_chair") {
          return;
        }
        linked.status = queueStatus;
        linked.called_at ??= found.ended_at;
        if (queueStatus === "done") {
          linked.done_at = found.ended_at;
          // A token that is done completes its appointment (ready to bill leaves it in the chair until paid).
          if (appointment !== undefined) {
            appointment.status = "completed";
            appointment.completed_at = found.ended_at;
          }
        }
        notices.tokenMoved(noticeContext(caller), linked);
      } else if (linked === undefined && queueStatus === "ready_to_bill") {
        for (const invoice of state.invoices.filter((i) => i.clinic_id === found.clinic_id && i.encounter_id === found.id)) {
          notices.collectPayment(noticeContext(caller), invoice, null);
        }
      }
    }

    interface WrapUp {
      followUpOn: string | null;
      feePaise: number | null;
      note: string | null;
    }

    /** Checks the follow-up, fee and note a close or finish may carry, as the server does. */
    function checkWrapUp(
      caller: Caller,
      input: { follow_up_on?: string | null | undefined; fee_paise?: number | null | undefined; note?: string | null | undefined },
    ): WrapUp | Outcome {
      const permissions = caller.membership.role.permissions;
      const followUpOn = input.follow_up_on?.trim() === "" ? null : (input.follow_up_on?.trim() ?? null);
      if (followUpOn !== null) {
        if (!hasPermission(permissions, "patients.write")) {
          return refuse(403, "forbidden", "You don't have permission to do that.");
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(followUpOn) || Number.isNaN(Date.parse(followUpOn))) {
          return invalid("follow_up_on", "must be a date like 2026-10-14");
        }
        if (followUpOn < clinicToday(caller.clinic)) {
          return invalid("follow_up_on", "must not be in the past");
        }
      }
      const feePaise = input.fee_paise ?? null;
      if (feePaise !== null) {
        if (!hasPermission(permissions, "billing.write")) {
          return refuse(403, "forbidden", "You don't have permission to do that.");
        }
        if (!Number.isInteger(feePaise) || feePaise <= 0) {
          return invalid("fee_paise", "must be more than 0");
        }
      }
      const note = input.note?.trim() === "" ? null : (input.note?.trim() ?? null);
      if (note !== null && note.length > 300) {
        return invalid("note", "must be at most 300 characters");
      }
      return { followUpOn, feePaise, note };
    }

    /** Plans the follow-up and starts the draft bill a wrap-up asks for. */
    function applyWrapUp(caller: Caller, found: FakeVisit, wrap: WrapUp): { follow_up: C.Recall | null; invoice: C.Invoice | null } {
      let followUp: C.Recall | null = null;
      if (wrap.followUpOn !== null) {
        followUp = {
          id: fakeUuid(random, clock()),
          patient: patientRefFor(state, found.patient_id),
          kind: "follow_up",
          reason: wrap.note ?? `Follow-up after visit ${found.number}`,
          due_on: wrap.followUpOn,
          status: "open",
          done_at: null,
        };
      }
      let bill: C.Invoice | null = null;
      if (wrap.feePaise !== null) {
        const built = buildInvoiceLine(1, { description: "Consultation", quantity: 1, unit_price_paise: wrap.feePaise, gst_rate: 0 }, []);
        if ("line" in built) {
          const record: FakeInvoice = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: found.patient_id,
            status: "draft",
            encounter_id: found.id,
            items: [built.line],
            notes: followUp === null ? wrap.note : null,
            place_of_supply: null,
            replaces_invoice_id: null,
            created_at: clock().toISOString(),
          };
          state.invoices.push(record);
          bill = wireInvoice(record, state, false);
        }
      }
      return { follow_up: followUp, invoice: bill };
    }

    /** Checks a share body: 24 to 720 hours (seven days when left out) and a known channel (`link` when left out). */
    function checkShare(input: C.ShareRequest | undefined): { hours: number; channel: string } | Outcome {
      const hours = input?.expires_in_hours ?? 168;
      if (!Number.isInteger(hours) || hours < 24 || hours > 720) {
        return invalid("expires_in_hours", "must be 24 to 720");
      }
      const channel = input?.channel ?? "link";
      if (!["whatsapp", "sms", "qr", "link"].includes(channel)) {
        return invalid("channel", "must be whatsapp, sms, qr or link");
      }
      return { hours, channel };
    }

    /** Makes a link to an issued prescription, valid for the hours asked (seven days by default). */
    function makePrescriptionLink(id: string, input: C.ShareRequest | undefined, opts: { signal?: AbortSignal | undefined } | undefined): Promise<ApiResult<S.ShareLink>> {
      return respond(S.shareLink, opts?.signal, async () => {
        const caller = await inClinic("prescriptions.issue");
        if (!isCaller(caller)) {
          return caller;
        }
        const share = checkShare(input);
        if ("ok" in share) {
          return share;
        }
        const found = state.prescriptions.find((rx) => rx.id === id && rx.clinic_id === caller.clinic.id);
        if (found === undefined) {
          return notFound;
        }
        if (found.status !== "issued") {
          return refuse(409, "conflict", "not issued");
        }
        const now = clock();
        const link: FakeShareLink = {
          id: fakeUuid(random, now),
          clinic_id: caller.clinic.id,
          prescription_id: found.id,
          channel: share.channel,
          token: random.hex(32),
          pin: String(random.int(100_000, 999_999)),
          created_at: now.toISOString(),
          expires_at: new Date(now.getTime() + share.hours * 3_600_000).toISOString(),
          failed_attempts: 0,
          locked: false,
        };
        state.shareLinks.push(link);
        const message: C.ShareMessage | null = share.channel === "whatsapp" || share.channel === "sms" ? { status: "queued" } : null;
        return reply({ id: link.id, token: link.token, pin: link.pin, expires_at: link.expires_at, channel: share.channel, message } satisfies C.ShareLink);
      });
    }

    function medicineSetsOf(clinicId: string): FakeMedicineSet[] {
      return (state.medicineSets ?? []).filter((m) => m.clinic_id === clinicId);
    }

    function wireMedicineSet(m: FakeMedicineSet): C.MedicineSet {
      return { id: m.id, label: m.label, items: m.items, created_at: m.created_at, updated_at: m.updated_at };
    }

    /** Checks a medicine set's label and medicines. */
    function checkMedicineSet(input: C.MedicineSetValues, clinicId: string, exceptId: string | null): { label: string; items: C.QuickSetMedicine[] } | Outcome {
      const label = input.label.trim();
      if (label === "" || label.length > 80 || label.includes("\n")) {
        return invalid("label", "write a one-line label of 1 to 80 characters");
      }
      if (input.items.length < 1 || input.items.length > 20) {
        return invalid("items", "list 1 to 20 medicines");
      }
      const items: C.QuickSetMedicine[] = [];
      for (const item of input.items) {
        for (const [field, value] of [
          ["items.drug_name", item.drug_name],
          ["items.strength", item.strength],
          ["items.form", item.form],
          ["items.dose", item.dose],
          ["items.frequency", item.frequency],
        ] as const) {
          if (value.trim() === "") {
            return invalid(field, "must not be empty");
          }
        }
        if (item.duration_days != null && (item.duration_days < 1 || item.duration_days > 365)) {
          return invalid("items.duration_days", "must be 1 to 365");
        }
        items.push({ ...item, drug_name: item.drug_name.trim() });
      }
      const taken = medicineSetsOf(clinicId).some((m) => m.id !== exceptId && m.label.toLowerCase() === label.toLowerCase());
      if (taken) {
        return refuse(409, "conflict", "A set with that label exists.");
      }
      return { label, items };
    }

    function clinicLevels(clinic: FakeClinic): C.StockLevel[] {
      const today = clinicToday(clinic);
      return state.inventoryItems.filter((i) => i.clinic_id === clinic.id).map((i) => levelOf(i, state.stockBatches, today));
    }

    /** An item's usage over the last 28 clinic days and its projection, as the API's analytics work them out. */
    function insightOf(clinic: FakeClinic, item: FakeInventoryItem): C.StockInsight {
      const today = clinicToday(clinic);
      const leadTime = item.lead_time_days ?? 7;
      const dailyUse = new Map<string, number>();
      for (const m of state.stockMovements) {
        if (m.item_id !== item.id || m.kind !== "use") continue;
        const day = localClock(new Date(m.at), clinic.timezone).date;
        if (day > addDays(today, -28) && day <= today) dailyUse.set(day, (dailyUse.get(day) ?? 0) - m.quantity);
      }
      const p = projectStock({
        today,
        reorderLevel: item.reorder_level,
        leadTimeDays: leadTime,
        batches: state.stockBatches.filter((b) => b.item_id === item.id).map((b) => ({ expiry: b.expiry ?? null, quantity: b.quantity })),
        dailyUse,
      });
      const series = Array.from({ length: 28 }, (_, i) => {
        const day = addDays(today, i - 27);
        return { day, quantity: dailyUse.get(day) ?? 0 };
      });
      return {
        item_id: item.id,
        name: item.name,
        unit: item.unit,
        on_hand: p.onHand,
        daily_usage: p.dailyUsage,
        usage_7d: series.slice(-7).reduce((sum, d) => sum + d.quantity, 0),
        usage_28d: series.reduce((sum, d) => sum + d.quantity, 0),
        series,
        days_cover: p.daysCover,
        runs_out_on: p.runsOutOn,
        reorder_level: item.reorder_level,
        lead_time_days: leadTime,
        alerts_enabled: item.alerts_enabled ?? true,
        suggested_reorder_qty: p.suggestedReorderQty,
        needs_reorder: p.shouldAlert,
        reorder_reason: p.reason,
      };
    }

    function inventoryItemOf(clinic: FakeClinic, id: string): FakeInventoryItem | undefined {
      return state.inventoryItems.find((i) => i.id === id && i.clinic_id === clinic.id);
    }

    function supplierNamed(clinic: FakeClinic, name: string): FakeSupplier | undefined {
      return state.suppliers.find((s) => s.clinic_id === clinic.id && s.name.toLowerCase() === name.toLowerCase());
    }

    function purchaseOrderOf(clinic: FakeClinic, id: string): FakePurchaseOrder | undefined {
      return (state.purchaseOrders ?? []).find((o) => o.id === id && o.clinic_id === clinic.id);
    }

    /** Checks the lines of an order as the API does; the lines, or the refusal. Costs need `finance.view`. */
    function poLinesOf(clinic: FakeClinic, input: readonly C.PurchaseOrderLineInput[], costs: boolean): FakePoLine[] | Outcome {
      if (input.length < 1 || input.length > MAX_PO_LINES) {
        return invalid("lines", `must have 1 to ${String(MAX_PO_LINES)} lines`);
      }
      const lines: FakePoLine[] = [];
      for (const line of input) {
        if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_MOVEMENT) {
          return invalid("quantity", "must be between 1 and 1000000");
        }
        if (line.unit_cost_paise != null && (!Number.isInteger(line.unit_cost_paise) || line.unit_cost_paise < 0 || line.unit_cost_paise > 100_000_000)) {
          return invalid("unit_cost_paise", "must be between 0 and 100000000");
        }
        if (line.unit_cost_paise != null && !costs) {
          return refuse(403, "forbidden", "setting costs needs finance.view");
        }
        if (inventoryItemOf(clinic, line.item_id) === undefined) {
          return notFound;
        }
        if (lines.some((l) => l.item_id === line.item_id)) {
          return invalid("lines", "an item can be on an order once");
        }
        lines.push({ id: fakeUuid(random, clock()), item_id: line.item_id, quantity: line.quantity, unit_cost_paise: line.unit_cost_paise ?? null, received_quantity: 0 });
      }
      return lines;
    }

    function wirePurchaseOrder(clinic: FakeClinic, order: FakePurchaseOrder, costs: boolean): C.PurchaseOrder {
      const lines = order.lines.map((line): C.PurchaseOrderLine => {
        const item = inventoryItemOf(clinic, line.item_id);
        return {
          id: line.id,
          line_no: order.lines.indexOf(line) + 1,
          item_id: line.item_id,
          item_name: item?.name ?? "",
          unit: item?.unit ?? "piece",
          quantity: line.quantity,
          received_quantity: line.received_quantity,
          unit_cost_paise: costs ? line.unit_cost_paise : null,
        };
      });
      return {
        id: order.id,
        number: order.number,
        supplier_id: order.supplier_id,
        supplier_name: state.suppliers.find((s) => s.id === order.supplier_id)?.name ?? "",
        status: order.status,
        expected_on: order.expected_on,
        notes: order.notes,
        ordered_at: order.ordered_at,
        received_at: order.received_at,
        cancelled_at: order.cancelled_at,
        created_at: order.created_at,
        total_paise: costs && order.lines.every((l) => l.unit_cost_paise !== null) ? order.lines.reduce((sum, l) => sum + l.quantity * (l.unit_cost_paise ?? 0), 0) : null,
        lines,
        receipts: order.receipts.map((r) => ({ ...r })),
      };
    }

    /** One delivery into stock: a batch and a `receive` movement, as the API's one receive path makes. */
    function receiveInto(caller: Caller, item: FakeInventoryItem, supplierId: string | null, batchNo: string | null, expiry: string | null, quantity: number, cost: number, receivedOn: string): FakeStockBatch {
      const batch: FakeStockBatch = {
        id: fakeUuid(random, clock()),
        clinic_id: caller.clinic.id,
        item_id: item.id,
        supplier_id: supplierId,
        batch_no: batchNo,
        expiry,
        received_quantity: quantity,
        quantity,
        unit_cost_paise: cost,
        received_on: receivedOn,
      };
      state.stockBatches.push(batch);
      record(caller, item, batch, "receive", quantity, null);
      return batch;
    }

    function inventoryItemNamed(clinic: FakeClinic, name: string): FakeInventoryItem | undefined {
      return state.inventoryItems.find((i) => i.clinic_id === clinic.id && i.name.toLowerCase() === name.toLowerCase());
    }

    function record(caller: Caller, item: FakeInventoryItem, batch: FakeStockBatch, kind: FakeStockMovement["kind"], quantity: number, reason: string | null): FakeStockMovement {
      const movement: FakeStockMovement = {
        id: fakeUuid(random, clock()),
        clinic_id: caller.clinic.id,
        item_id: item.id,
        batch_id: batch.id,
        kind,
        quantity,
        reason,
        at: clock().toISOString(),
        by: caller.user.id,
      };
      state.stockMovements.push(movement);
      return movement;
    }

    /** The clinic's tasks; the standard ones are added and today's occurrences made when first asked for. */
    function tasksOf(clinic: FakeClinic): FakeTasks {
      const tasks = (state.tasks ??= emptyTasks());
      const newId = () => fakeUuid(random, clock());
      seedDefaultTasks(tasks, clinic.id, clock(), newId);
      materializeTasks(tasks, clinic.id, clinic.timezone, clock(), newId);
      return tasks;
    }

    const taskMemberName = (membershipId: string): string | null => {
      const member = state.memberships.find((m) => m.id === membershipId);
      return state.users.find((u) => u.id === member?.user_id)?.display_name ?? null;
    };

    const ownTermsOf = (clinicId: string) =>
      (state.dentalTerms ?? [])
        .filter((t) => t.clinic_id === clinicId)
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.label.toLowerCase().localeCompare(b.label.toLowerCase()));
    const wireOwnTerm = (t: FakeDentalTerm): C.OwnDentalTerm => ({
      id: t.id,
      kind: t.kind,
      label: t.label,
      retired: t.retired_at !== undefined,
      added_at: t.added_at,
      added_by: null,
      retired_at: t.retired_at ?? null,
      retired_by: null,
    });
    const grantsOf = (clinicId: string) => (state.supportGrants ?? []).filter((g) => g.clinic_id === clinicId);
    const wireSupportGrant = (g: FakeSupportGrant): C.SupportGrantView => {
      const staff = state.platformUsers.find((u) => u.id === g.staff_user_id);
      const who = staff === undefined ? undefined : { email: staff.email, name: staff.display_name };
      return wireGrant(g, clock(), who, state.supportActions ?? [], taskMemberName(g.granted_by), g.revoked_by === undefined ? null : taskMemberName(g.revoked_by));
    };

    const taskRoleName = (clinic: FakeClinic, key: string): string | null => rolesOf(clinic.id).find((r) => r.key === key)?.name ?? null;

    /** Patients seen on the day whose visit has no photo attached. */
    function patientsWithoutPhotos(clinic: FakeClinic, day: string): number {
      const patients = new Set<string>();
      for (const v of state.visits) {
        if (v.clinic_id !== clinic.id || localClock(new Date(v.started_at), clinic.timezone).date !== day) continue;
        if (!state.attachments.some((a) => a.visit_id === v.id && a.kind === "photo")) patients.add(v.patient_id);
      }
      return patients.size;
    }

    function readAssignee(clinic: FakeClinic, member: string | null | undefined, role: string | null | undefined, required: boolean): { membership: string | null; role: string | null } | Outcome {
      const m = member ?? "";
      const r = role ?? "";
      if ((m === "") === (r === "")) {
        return required ? invalid("assignee", "give exactly one of a member or a role") : { membership: null, role: null };
      }
      if (m !== "" && !state.memberships.some((x) => x.id === m && x.clinic_id === clinic.id && (x.status ?? "active") === "active")) {
        return invalid("assignee", "no such active member or role in this clinic");
      }
      if (r !== "" && !rolesOf(clinic.id).some((x) => x.key === r)) {
        return invalid("assignee", "no such active member or role in this clinic");
      }
      return { membership: m === "" ? null : m, role: r === "" ? null : r };
    }

    function readAction(text: string): FakeTaskAction | null {
      return text === "none" || text === "record_usage" || text === "confirm_photos" ? text : null;
    }

    /** A schedule as sent, checked the way the server checks it; a new daily task starts today. */
    function readSchedule(clinic: FakeClinic, input: C.TaskSchedule): FakeTaskSchedule | Outcome {
      const kind = input.kind;
      if (kind !== "once" && kind !== "daily" && kind !== "every_n_days" && kind !== "weekdays") {
        return invalid("schedule", "kind is required");
      }
      if (kind === "once") {
        if (input.once_at == null) return invalid("once_at", "is required");
        if (new Date(input.once_at) <= clock()) return invalid("once_at", "the time has already passed");
        return { kind, once_at: new Date(input.once_at).toISOString(), interval_days: null, weekdays: null, due_time: null, starts_on: null, ends_on: null };
      }
      if (input.due_time == null || !/^\d{2}:\d{2}$/.test(input.due_time)) return invalid("due_time", "must be HH:MM");
      const startsOn = input.starts_on ?? clinicToday(clinic);
      const endsOn = input.ends_on ?? null;
      if (endsOn !== null && endsOn < startsOn) return invalid("ends_on", "the end date is before the start date");
      let interval: number | null = null;
      let weekdays: number[] | null = null;
      if (kind === "every_n_days") {
        interval = input.interval_days ?? null;
        if (interval === null || !Number.isInteger(interval) || interval < 2 || interval > 365) return invalid("interval_days", "interval must be 2 to 365 days");
      }
      if (kind === "weekdays") {
        weekdays = [...new Set(input.weekdays ?? [])].sort();
        if (weekdays.length === 0 || weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return invalid("weekdays", "choose at least one day of the week");
      }
      return { kind, once_at: null, interval_days: interval, weekdays, due_time: input.due_time, starts_on: startsOn, ends_on: endsOn };
    }

    function stockChangeOf(clinic: FakeClinic, item: FakeInventoryItem, movements: readonly FakeStockMovement[]): C.StockChange {
      return {
        stock: levelOf(item, state.stockBatches, clinicToday(clinic)),
        movements: movements.map(wireMovement),
      };
    }


    async function inConsole(handle: () => Outcome): Promise<Outcome> {
      const id = await subject();
      if (state.platformUsers.some((u) => u.id === id)) {
        return handle();
      }
      return state.users.some((u) => u.id === id) ? refuse(403, "forbidden", "Sakalya staff only.") : signedOut;
    }

    const wirePatient = (p: FakePatient, caller: Caller): C.Patient => {
      const contact = hasPermission(caller.membership.role.permissions, "patients.contact");
      return {
        id: p.id,
        row_version: 1,
        number: p.number,
        full_name: p.full_name,
        sex: p.sex,
        date_of_birth: p.date_of_birth ?? null,
        birth_date_estimated: p.birth_date_estimated,
        age_years: ageYears(p.date_of_birth, clock()),
        phone: p.phone == null ? null : contact ? p.phone : maskPhone(p.phone),
        email: p.email == null ? null : contact ? p.email : maskEmail(p.email),
        preferred_language: p.preferred_language,
        ...(p.address == null ? {} : { address: p.address }),
        legal_hold: ((hold) =>
          hold === undefined
            ? null
            : { since: hold.since, ...(hasPermission(caller.membership.role.permissions, "settings.manage") ? { reason: hold.reason } : {}) })(legalHolds.get(p.id)),
        tags: patientTagSets.get(p.id) ?? [],
        status: p.status,
        created_at: p.created_at,
        last_visit_at: p.last_visit_at ?? null,
        ...patientSummary(state, p, clock(), hasPermission(caller.membership.role.permissions, "billing.read")),
        allergy_alert:
          state.allergies.some((a) => a.patient_id === p.id && a.status === "active") ||
          state.conditions.some((c) => c.patient_id === p.id && c.status === "active" && c.flagged),
        consent_pending: (state.consentRequests ?? []).some(
          (r) => r.patient_id === p.id && r.signed_at === null && new Date(r.expires_at) > clock(),
        ),
        has_photo: (state.patientPhotos ?? []).some((x) => x.patient_id === p.id),
      };
    };

    /** The list filters; the fake has no recalls, so none is ever due. */
    const filterPatients = (patients: FakePatient[], filter: PatientFilter, caller: Caller): FakePatient[] | Outcome => {
      if (filter.withBalance === true && !hasPermission(caller.membership.role.permissions, "billing.read")) {
        return refuse(403, "forbidden", "Your role can't do that.");
      }
      const month = localClock(clock(), caller.clinic.timezone).date.slice(0, 7);
      return patients.filter(
        (p) =>
          (filter.withBalance !== true || (patientSummary(state, p, clock(), true).balance_paise ?? 0) > 0) &&
          filter.recallsDue !== true &&
          (filter.newThisMonth !== true || localClock(new Date(p.created_at), caller.clinic.timezone).date.slice(0, 7) === month),
      );
    };

    /** Runs a messaging rule for the signed-in member; a refusal becomes the API's error, `null` a 204. */
    async function withWho(permission: Permission, run: (who: M.Who) => unknown): Promise<Outcome> {
      const caller = await inClinic(permission);
      if (!isCaller(caller)) {
        return caller;
      }
      const result = run({ clinic_id: caller.clinic.id, membership_id: caller.membership.id });
      if (M.isRefusal(result)) {
        return refuse(result.status, result.code, result.message);
      }
      return reply(result === null ? undefined : result);
    }

    /** Demo follow-ups, made on first look per clinic; the fake has no recall engine. */
    const demoRecalls = new Map<string, C.Recall[]>();
    const clinicPatients = (caller: Caller) => state.patients.filter((p) => p.clinic_id === caller.clinic.id && p.status !== "merged");

    /** Marks an appointment arrived and gives it the next queue token of the day; returns the token's id. */
    function issueArrivalToken(found: FakeAppointment, caller: Caller, now: Date): string {
      found.arrived_at = now.toISOString();
      const day = localClock(now, caller.clinic.timezone).date;
      const nextNumber =
        1 +
        Math.max(
          0,
          ...state.queueTokens.filter((t) => t.clinic_id === caller.clinic.id && t.branch_id === found.branch_id && t.day === day).map((t) => t.token_number),
        );
      const token: FakeQueueToken = {
        id: fakeUuid(random, now),
        clinic_id: caller.clinic.id,
        branch_id: found.branch_id,
        day,
        token_number: nextNumber,
        patient_id: found.patient_id,
        practitioner_id: found.practitioner_id,
        appointment_id: found.id,
        status: "waiting",
        issued_at: now.toISOString(),
        called_at: null,
        done_at: null,
      };
      state.queueTokens.push(token);
      notices.patientWaiting(noticeContext(caller), token);
      found.token_number = nextNumber;
      return token.id;
    }

    const labsOf = (): FakeLabs => (state.labs ??= emptyLabs());
    /** What a lab order's names, late flag and costs depend on for this caller. */
    const labContext = (caller: Caller) => ({
      today: clinicToday(caller.clinic),
      costs: hasPermission(caller.membership.role.permissions, "finance.view"),
      vendors: labsOf().vendors.filter((v) => v.clinic_id === caller.clinic.id),
      patients: clinicPatients(caller),
      doctors: state.practitioners.filter((p) => p.clinic_id === caller.clinic.id),
    });

    const api: ApiClient = {
      getMe: (opts) =>
        respond(S.meResponse, opts?.signal, async () => {
          const id = await subject();
          const user = state.users.find((u) => u.id === id) ?? state.platformUsers.find((u) => u.id === id);
          if (user === undefined) {
            return signedOut;
          }
          const clinics = state.memberships
            .filter((m) => m.user_id === user.id)
            .flatMap((m): C.MyClinic[] => {
              const clinic = state.clinics.find((c) => c.id === m.clinic_id);
              return clinic === undefined
                ? []
                : [{ org_id: clinic.id, slug: clinic.slug, name: clinic.name, role_key: m.role.key, role_name: m.role.name, host: clinic.host }];
            });
          return reply({
            clinics,
            console_access: state.platformUsers.some((u) => u.id === user.id),
            staff_mfa_required: true,
            display_name: user.display_name,
            phone: ("phone" in user ? user.phone : undefined) ?? null,
          } satisfies C.Me);
        }),

      createHandoff: (input, opts) =>
        respond(S.handoff, opts?.signal, async () => {
          const id = await subject();
          const host = input.host.trim().toLowerCase();
          const staff = state.platformUsers.some((u) => u.id === id);
          const user = state.users.find((u) => u.id === id);
          if (!staff && user === undefined) {
            return signedOut;
          }
          const clinic = state.clinics.find((c) => c.host === host);
          const member =
            clinic !== undefined && user !== undefined && state.memberships.some((m) => m.user_id === user.id && m.clinic_id === clinic.id);
          // The console for staff, or a clinic the caller belongs to; anything else looks unknown.
          if (!(member || (staff && host.startsWith("console")))) {
            return notFound;
          }
          const code = random.hex(32);
          const now = clock();
          handoffs.set(code, { personId: id ?? "", host, expiresAt: now.getTime() + 60_000, used: false });
          return reply({
            code,
            host,
            expires_at: new Date(now.getTime() + 60_000).toISOString(),
            redirect_url: `https://${host}/auth/handoff#code=${code}`,
          } satisfies C.Handoff);
        }),

      redeemHandoff: (input, opts) =>
        respond(S.handoffSession, opts?.signal, () => {
          const found = handoffs.get(input.code);
          if (found === undefined || found.used) {
            return notFound;
          }
          found.used = true;
          if (found.host !== options.host || found.expiresAt <= clock().getTime()) {
            return notFound;
          }
          return reply({ kind: "dev", access_token: fakeTokenFor({ id: found.personId }) } satisfies C.HandoffSession);
        }),

      acceptInvitation: (input, opts) =>
        respond(S.joined, opts?.signal, async () => {
          const who = await claims();
          if (who === undefined) {
            return signedOut;
          }
          const invitation = invitations.get(input.token);
          if (invitation === undefined || invitation.used) {
            return notFound;
          }
          const known = state.users.find((u) => u.id === who.id);
          const email = who.email ?? known?.email;
          if (email?.toLowerCase() !== invitation.email.toLowerCase()) {
            return refuse(409, "conflict", "this invitation is for a different email");
          }
          if (known === undefined) {
            state.users.push({ id: who.id, display_name: input.display_name ?? invitation.displayName ?? email, email, description: "Joined by invitation." });
          }
          invitation.used = true;
          const membership: FakeMembership = {
            id: fakeUuid(random, clock()),
            user_id: who.id,
            clinic_id: invitation.clinicId,
            role: roleByKey(invitation.roleKey, invitation.clinicId) ?? OWNER,
            status: "active",
            joined_at: clock().toISOString(),
          };
          state.memberships.push(membership);
          return reply({ org_id: invitation.clinicId, membership_id: membership.id } satisfies C.Joined);
        }),

      getSession: (opts) =>
        respond(S.sessionResponse, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const { clinic, membership, user } = caller;
          // As the server: sent only to a collector; true when another active, non-clinical member collects.
          const collects = (role: FakeRole) => role.permissions.includes("billing.write") || role.permissions.includes("payments.collect");
          const othersCollect = state.memberships.some(
            (m) =>
              m.clinic_id === clinic.id &&
              m.id !== membership.id &&
              (m.status ?? "active") === "active" &&
              collects(m.role) &&
              !m.role.permissions.includes("clinical.write"),
          );
          return reply({
            clinic: { id: clinic.id, slug: clinic.slug, name: clinic.name, timezone: clinic.timezone, branding: clinic.branding },
            membership: { id: membership.id, role_key: membership.role.key, permissions: [...membership.role.permissions] },
            user: { id: user.id, display_name: user.display_name, ...(user.avatar === undefined ? {} : { avatar: user.avatar }) },
            ...(collects(membership.role) ? { others_collect: othersCollect } : {}),
          } satisfies C.Session);
        }),

      listPatients: (opts) =>
        respond(S.patientList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const filtered = filterPatients(clinicPatients(caller), opts ?? {}, caller);
          if (!Array.isArray(filtered)) {
            return filtered;
          }
          // The server answers 20 by default; the fake keeps its older 50 so callers that never page see the same fixtures.
          const limit = Math.min(50, Math.max(1, opts?.limit ?? 50));
          const offset = Math.min(10_000, Math.max(0, opts?.offset ?? 0));
          const sorted = sortPatients(searchPatients(filtered, ""), opts?.sort ?? "recent", opts?.dir);
          const items = sorted.slice(offset, offset + limit);
          return reply({
            items: items.map((p) => wirePatient(p, caller)),
            ...(items.length === 0 ? {} : { total: sorted.length }),
            has_more: offset + items.length < sorted.length,
          } satisfies C.PatientList);
        }),

      searchPatients: (search, opts) =>
        respond(S.patientList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const limit = Math.min(100, Math.max(1, search.limit ?? 20));
          const filtered = filterPatients(clinicPatients(caller), search, caller);
          if (!Array.isArray(filtered)) {
            return filtered;
          }
          const items = searchPatients(filtered, search.q).slice(0, limit);
          return reply({ items: items.map((p) => wirePatient(p, caller)) } satisfies C.PatientList);
        }),

      getPatient: (id, opts) =>
        respond(S.patient, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          // Another clinic's patient is "not found", never "forbidden".
          const found = clinicPatients(caller).find((p) => p.id === id);
          return found === undefined ? notFound : reply(wirePatient(found, caller) satisfies C.Patient);
        }),

      createPatient: (input, opts) =>
        respond(S.patient, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const now = clock();
          const problem = validateNewPatient(input, now);
          if (problem !== null) {
            return problem;
          }
          const numbers = state.patients.filter((p) => p.clinic_id === caller.clinic.id).map((p) => Number(p.number.split("-")[1] ?? 0));
          const estimated = input.date_of_birth == null && input.age_years != null;
          const record: FakePatient = {
            clinic_id: caller.clinic.id,
            id: fakeUuid(random, now),
            number: `${caller.clinic.number_prefix}-${String(1 + Math.max(0, ...numbers))}`,
            full_name: input.full_name.trim().replace(/\s+/g, " "),
            sex: S.sex.catch("unknown").parse(input.sex),
            date_of_birth: input.date_of_birth ?? (estimated ? `${String(now.getUTCFullYear() - (input.age_years ?? 0))}-01-01` : null),
            birth_date_estimated: estimated,
            phone: input.phone ?? null,
            email: input.email ?? null,
            preferred_language: input.preferred_language ?? "en-IN",
            ...(input.address == null ? {} : { address: input.address }),
            status: "active",
            created_at: now.toISOString(),
            last_visit_at: null,
          };
          state.patients.push(record);
          if (input.intake != null) {
            const phoneOf = (v: string | null | undefined) => (v == null || v === "" ? v : /^\+/.test(v) ? v : `+91${v.replace(/\D/g, "")}`);
            const given = Object.fromEntries(Object.entries(input.intake).filter(([, v]) => v != null && v !== ""));
            const saved = S.patientIntake.parse(given);
            for (const key of ["alt_phone", "emergency_contact_phone", "family_doctor_phone"] as const) {
              const phone = phoneOf(saved[key]);
              if (phone != null) saved[key] = phone;
            }
            patientIntakes.set(record.id, saved);
          }
          return reply(wirePatient(record, caller) satisfies C.Patient);
        }),

      getToday: (opts) =>
        respond(S.todayResponse, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const asked = opts?.date;
          if (asked !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(asked)) {
            return invalid("date", "must be YYYY-MM-DD");
          }
          const today = buildToday(state, caller.clinic, clock(), asked, hasPermission(caller.membership.role.permissions, "finance.view"));
          if (hasPermission(caller.membership.role.permissions, "inventory.read")) {
            const low = byUrgency(clinicLevels(caller.clinic)).filter((l) => l.item.active && (l.status === "low" || l.status === "critical"));
            today.low_stock = low.map((l) => ({
              item_id: l.item.id,
              name: l.item.name,
              unit: l.item.unit,
              on_hand: l.on_hand,
              reorder_level: l.item.reorder_level,
              status: l.status,
            }));
          }
          return reply(today satisfies C.TodayResponse);
        }),

      getMonthSummary: (month, opts) =>
        respond(S.monthSummary, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
            return invalid("month", "must be YYYY-MM");
          }
          const first = `${month}-01`;
          const length = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
          const days = eachDate(first, `${month}-${String(length).padStart(2, "0")}`).map((date): C.DaySummary => {
            const mine = state.appointments.filter(
              (a) => a.clinic_id === caller.clinic.id && localClock(new Date(a.starts_at), caller.clinic.timezone).date === date,
            );
            const cancelled = mine.filter((a) => a.status === "cancelled").length;
            return {
              date,
              booked: mine.filter((a) => a.status === "booked" || a.status === "confirmed").length,
              completed: mine.filter((a) => a.status === "completed").length,
              cancelled,
              no_shows: mine.filter((a) => a.status === "no_show").length,
              total: mine.length - cancelled,
            };
          });
          return reply({ month, days } satisfies C.MonthSummary);
        }),

      listOpenLabOrders: (opts) =>
        respond(S.openLabOrderPage, opts?.signal, async () => {
          const caller = await inClinic("labs.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const ctx = labContext(caller);
          const items = labsOf()
            .orders.filter((o) => o.clinic_id === caller.clinic.id && isOpen(o.status))
            .sort(byDue)
            .map((o) => wireLabOrder(o, ctx));
          return reply({ items });
        }),

      listLabOrders: (filter, opts) =>
        respond(S.labOrderList, opts?.signal, async () => {
          const caller = await inClinic("labs.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const ctx = labContext(caller);
          const items = labsOf()
            .orders.filter((o) => o.clinic_id === caller.clinic.id)
            .map((o) => wireLabOrder(o, ctx))
            .filter(
              (o) =>
                (filter?.status === undefined || o.status === filter.status) &&
                (filter?.vendorId === undefined || o.vendor_id === filter.vendorId) &&
                (filter?.patientId === undefined || o.patient_id === filter.patientId) &&
                (filter?.overdue !== true || o.late) &&
                (filter?.open !== true || isOpen(o.status)),
            );
          items.sort(filter?.open === true ? (a, b) => byDue(a, b) : (a, b) => b.created_at.localeCompare(a.created_at));
          return reply({ items } satisfies C.LabOrderList);
        }),

      getLabOrder: (id, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          return found === undefined ? notFound : reply(wireLabOrder(found, labContext(caller)));
        }),

      createLabOrder: (input, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const labs = labsOf();
          const vendor = labs.vendors.find((v) => v.id === input.vendor_id && v.clinic_id === caller.clinic.id);
          const patient = clinicPatients(caller).find((p) => p.id === input.patient_id);
          if (vendor === undefined || patient === undefined) {
            return notFound;
          }
          if (input.contact_id != null && !vendor.contacts.some((c) => c.id === input.contact_id)) {
            return invalid("contact_id", "choose someone at this lab");
          }
          const itemsProblem = checkItems(input.items);
          if (itemsProblem !== null) {
            return invalid(itemsProblem.field, itemsProblem.problem);
          }
          if (input.due_on != null && !/^\d{4}-\d{2}-\d{2}$/.test(input.due_on)) {
            return invalid("due_on", "use YYYY-MM-DD");
          }
          const instructions = trimmedOrNull(input.instructions);
          if (instructions !== null && instructions.length > 1000) {
            return invalid("instructions", "at most 1000 characters");
          }
          const doctor =
            state.practitioners.find((p) => p.id === input.doctor_id && p.clinic_id === caller.clinic.id) ??
            state.practitioners.find((p) => p.clinic_id === caller.clinic.id && p.active);
          if (doctor === undefined) {
            return invalid("doctor_id", "no doctor to attach the order to");
          }
          const now = clock().toISOString();
          const status: C.LabOrderState = input.send === true ? "sent" : "draft";
          const row: FakeLabOrder = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            number: nextOrderNumber(labs),
            vendor_id: vendor.id,
            contact_id: input.contact_id ?? null,
            patient_id: patient.id,
            doctor_id: doctor.id,
            status,
            stage: trimmedOrNull(input.stage),
            instructions,
            sent_at: status === "sent" ? now : null,
            due_on: input.due_on ?? null,
            received_at: null,
            rework_of_id: input.rework_of_id ?? null,
            last_contacted_at: null,
            last_contacted_by: null,
            created_at: now,
            items: input.items.map((item, i) => ({
              id: fakeUuid(random, clock()),
              line_no: i + 1,
              work_type: item.work_type.trim(),
              teeth: item.teeth ?? [],
              shade: trimmedOrNull(item.shade),
              material: trimmedOrNull(item.material),
              qty: item.qty ?? 1,
              unit_cost_paise: item.unit_cost_paise ?? null,
            })),
            events: [{ kind: "created", to_status: status, at: now, actor_id: caller.membership.id }],
          };
          labs.orders.push(row);
          return reply(wireLabOrder(row, labContext(caller)));
        }),

      updateLabOrder: (id, changes, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const vendor = labsOf().vendors.find((v) => v.id === found.vendor_id);
          if (changes.contact_id != null && changes.contact_id !== "" && vendor?.contacts.some((c) => c.id === changes.contact_id) !== true) {
            return invalid("contact_id", "choose someone at this lab");
          }
          if (changes.due_on != null && changes.due_on !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(changes.due_on)) {
            return invalid("due_on", "use YYYY-MM-DD");
          }
          if ((changes.stage?.length ?? 0) > 80) {
            return invalid("stage", "at most 80 characters");
          }
          const now = clock().toISOString();
          if (changes.contact_id != null) {
            found.contact_id = changes.contact_id === "" ? null : changes.contact_id;
          }
          if (changes.instructions != null) {
            found.instructions = trimmedOrNull(changes.instructions);
          }
          if (changes.stage != null) {
            found.stage = trimmedOrNull(changes.stage);
            found.events.push({ kind: "stage_changed", stage: found.stage, at: now, actor_id: caller.membership.id });
          }
          if (changes.due_on != null) {
            found.due_on = changes.due_on === "" ? null : changes.due_on;
            found.events.push({ kind: "due_changed", due_on: found.due_on, at: now, actor_id: caller.membership.id });
          }
          return reply(wireLabOrder(found, labContext(caller)));
        }),

      addLabOrderItem: (orderId, item, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.id === orderId && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (item.unit_cost_paise != null && !hasPermission(caller.membership.role.permissions, "finance.view")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const problem = checkItems([item]);
          if (problem !== null) {
            return invalid(problem.field, problem.problem);
          }
          if (isLocked(found.status)) {
            return refuse(409, "conflict", LOCKED_MESSAGE);
          }
          if (found.items.length >= 50) {
            return invalid("items", "an order has at most 50 items");
          }
          const now = clock().toISOString();
          const line_no = found.items.reduce((max, i) => Math.max(max, i.line_no), 0) + 1;
          found.items.push({
            id: fakeUuid(random, clock()),
            line_no,
            work_type: item.work_type.trim(),
            teeth: [...(item.teeth ?? [])].sort((a, b) => a - b),
            shade: trimmedOrNull(item.shade),
            material: trimmedOrNull(item.material),
            qty: item.qty ?? 1,
            unit_cost_paise: item.unit_cost_paise ?? null,
          });
          found.events.push({ kind: "item_added", line_no, at: now, actor_id: caller.membership.id });
          return reply(wireLabOrder(found, labContext(caller)));
        }),

      updateLabOrderItem: (itemId, changes, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.clinic_id === caller.clinic.id && o.items.some((i) => i.id === itemId));
          const item = found?.items.find((i) => i.id === itemId);
          if (found === undefined || item === undefined) {
            return notFound;
          }
          if ("unit_cost_paise" in changes && !hasPermission(caller.membership.role.permissions, "finance.view")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          if (changes.work_type != null) {
            const work = changes.work_type.trim();
            if (work === "" || work.length > 80) {
              return invalid("work_type", "write the kind of work in 1 to 80 characters");
            }
          }
          const merged: C.NewLabOrderItem = {
            work_type: changes.work_type ?? item.work_type,
            teeth: changes.teeth ?? item.teeth,
            qty: changes.qty ?? item.qty,
            unit_cost_paise: "unit_cost_paise" in changes ? (changes.unit_cost_paise ?? null) : (item.unit_cost_paise ?? null),
          };
          const problem = checkItems([merged]);
          if (problem !== null) {
            return invalid(problem.field, problem.problem);
          }
          if (isLocked(found.status)) {
            return refuse(409, "conflict", LOCKED_MESSAGE);
          }
          if (changes.work_type != null) {
            item.work_type = changes.work_type.trim();
          }
          if (changes.teeth != null) {
            item.teeth = [...changes.teeth].sort((a, b) => a - b);
          }
          if (changes.shade !== undefined) {
            item.shade = trimmedOrNull(changes.shade);
          }
          if (changes.material !== undefined) {
            item.material = trimmedOrNull(changes.material);
          }
          if (changes.qty != null) {
            item.qty = changes.qty;
          }
          if ("unit_cost_paise" in changes) {
            item.unit_cost_paise = changes.unit_cost_paise ?? null;
          }
          found.events.push({ kind: "item_changed", line_no: item.line_no, at: clock().toISOString(), actor_id: caller.membership.id });
          return reply(wireLabOrder(found, labContext(caller)));
        }),

      removeLabOrderItem: (itemId, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.clinic_id === caller.clinic.id && o.items.some((i) => i.id === itemId));
          const item = found?.items.find((i) => i.id === itemId);
          if (found === undefined || item === undefined) {
            return notFound;
          }
          if (isLocked(found.status)) {
            return refuse(409, "conflict", LOCKED_MESSAGE);
          }
          if (found.items.length === 1) {
            return refuse(409, "conflict", "An order keeps at least one item.");
          }
          found.items = found.items.filter((i) => i.id !== itemId);
          found.events.push({ kind: "item_removed", line_no: item.line_no, at: clock().toISOString(), actor_id: caller.membership.id });
          return reply(wireLabOrder(found, labContext(caller)));
        }),

      setLabOrderStatus: (id, change, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (!canMove(found.status, change.status)) {
            return refuse(409, "conflict", "The order's status doesn't allow that move.");
          }
          const now = clock().toISOString();
          const from = found.status;
          found.status = change.status;
          if (change.stage != null) {
            found.stage = trimmedOrNull(change.stage);
          }
          if (change.status === "sent") {
            found.sent_at = now;
          }
          if (change.status === "received") {
            found.received_at = now;
          }
          found.events.push({
            kind: "status_changed",
            from_status: from,
            to_status: change.status,
            stage: found.stage,
            note: trimmedOrNull(change.note),
            at: now,
            actor_id: caller.membership.id,
          });
          return reply(wireLabOrder(found, labContext(caller)));
        }),

      remindLab: (id, opts) =>
        respond(S.labReminderQueued, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const vendor = labsOf().vendors.find((v) => v.id === found.vendor_id);
          const email = vendor?.contacts.find((c) => c.id === found.contact_id)?.email ?? vendor?.email ?? null;
          if (!atLab(found.status) || email === null) {
            return refuse(409, "conflict", "The work isn't at the lab, or the lab has no email.");
          }
          found.events.push({ kind: "reminded", reminder: "email", at: clock().toISOString(), actor_id: caller.membership.id });
          return reply({ message_id: fakeUuid(random, clock()), wa_link: null } satisfies C.LabReminderQueued);
        }),

      remindLabs: (input, opts) =>
        respond(S.labReminders, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const ids = [...new Set(input.order_ids)];
          if (ids.length === 0 || ids.length > 50) {
            return invalid("order_ids", "choose 1 to 50 orders");
          }
          const orders = ids.map((id) => labsOf().orders.find((o) => o.id === id && o.clinic_id === caller.clinic.id));
          if (orders.some((o) => o === undefined)) {
            return notFound;
          }
          const vendors: C.LabReminders["vendors"] = [];
          const skipped: C.LabReminders["skipped"] = [];
          for (const order of orders) {
            if (order === undefined) continue;
            const vendor = labsOf().vendors.find((v) => v.id === order.vendor_id);
            const contact = vendor?.contacts.find((c) => c.id === order.contact_id) ?? vendor?.contacts[0];
            const reach = input.channel === "email" ? (contact?.email ?? vendor?.email ?? null) : (contact?.phone ?? vendor?.phone ?? null);
            if (vendor === undefined || !atLab(order.status)) {
              skipped.push({ order_id: order.id, number: order.number, reason: "not_at_the_lab" });
              continue;
            }
            if (reach === null) {
              skipped.push({ order_id: order.id, number: order.number, reason: input.channel === "email" ? "no_email" : "no_phone" });
              continue;
            }
            let row = vendors.find((v) => v.vendor_id === vendor.id);
            if (row === undefined) {
              row = {
                vendor_id: vendor.id,
                vendor_name: vendor.name,
                order_ids: [],
                order_numbers: [],
                contact_id: contact?.id ?? null,
                contact_name: contact?.name ?? null,
                message_id: input.channel === "email" ? fakeUuid(random, clock()) : null,
                wa_link: input.channel === "whatsapp" ? `https://wa.me/${reach.replace(/\D/g, "")}?text=${encodeURIComponent(`Reminder from the clinic about ${vendor.name} orders`)}` : null,
              };
              vendors.push(row);
            }
            row.order_ids.push(order.id);
            row.order_numbers.push(order.number);
            if (input.channel === "email") {
              order.events.push({ kind: "reminded", reminder: "email", at: clock().toISOString(), actor_id: caller.membership.id });
            }
          }
          return reply({ channel: input.channel, vendors, skipped } satisfies C.LabReminders);
        }),

      logLabContact: (id, entry, opts) =>
        respond(S.labOrder, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().orders.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const vendor = labsOf().vendors.find((v) => v.id === found.vendor_id);
          if (entry.contact_id != null && vendor?.contacts.some((c) => c.id === entry.contact_id) !== true) {
            return invalid("contact_id", "choose someone at this lab");
          }
          const note = trimmedOrNull(entry.note);
          if (note !== null && note.length > 500) {
            return invalid("note", "at most 500 characters");
          }
          if (entry.promised_on != null && !/^\d{4}-\d{2}-\d{2}$/.test(entry.promised_on)) {
            return invalid("promised_on", "use YYYY-MM-DD");
          }
          const now = clock().toISOString();
          found.last_contacted_at = now;
          found.last_contacted_by = caller.membership.id;
          found.events.push({
            kind: "contacted",
            channel: entry.channel,
            outcome: entry.outcome ?? null,
            note,
            contact_id: entry.contact_id ?? null,
            at: now,
            actor_id: caller.membership.id,
          });
          if (entry.promised_on != null) {
            found.due_on = entry.promised_on;
            found.events.push({ kind: "due_changed", due_on: entry.promised_on, at: now, actor_id: caller.membership.id });
          }
          return reply(wireLabOrder(found, labContext(caller)));
        }),

      listLabVendors: (opts) =>
        respond(S.labVendorList, opts?.signal, async () => {
          const caller = await inClinic("labs.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = labsOf()
            .vendors.filter((v) => v.clinic_id === caller.clinic.id)
            .map(wireVendor)
            .sort((a, b) => a.name.localeCompare(b.name));
          return reply({ items } satisfies C.LabVendorList);
        }),

      createLabVendor: (input, opts) =>
        respond(S.labVendor, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const problem = checkVendor(input, true);
          if (problem !== null) {
            return invalid(problem.field, problem.problem);
          }
          const row: FakeLabVendor = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            name: (input.name ?? "").trim(),
            kind: input.kind ?? "dental_lab",
            phone: trimmedOrNull(input.phone),
            email: trimmedOrNull(input.email),
            address: trimmedOrNull(input.address),
            note: trimmedOrNull(input.note),
            city: trimmedOrNull(input.city),
            work_types: input.work_types ?? [],
            turnaround_days: input.turnaround_days ?? null,
            contacts: [],
            created_at: clock().toISOString(),
          };
          labsOf().vendors.push(row);
          return reply(wireVendor(row));
        }),

      updateLabVendor: (id, changes, opts) =>
        respond(S.labVendor, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().vendors.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const problem = checkVendor(changes, false);
          if (problem !== null) {
            return invalid(problem.field, problem.problem);
          }
          if (changes.name != null) found.name = changes.name.trim();
          if (changes.kind != null) found.kind = changes.kind;
          if (changes.phone !== undefined) found.phone = trimmedOrNull(changes.phone);
          if (changes.email !== undefined) found.email = trimmedOrNull(changes.email);
          if (changes.address !== undefined) found.address = trimmedOrNull(changes.address);
          if (changes.note !== undefined) found.note = trimmedOrNull(changes.note);
          if (changes.city !== undefined) found.city = trimmedOrNull(changes.city);
          if (changes.work_types != null) found.work_types = changes.work_types;
          if (changes.turnaround_days !== undefined) found.turnaround_days = changes.turnaround_days ?? null;
          return reply(wireVendor(found));
        }),

      createLabContact: (vendorId, input, opts) =>
        respond(S.labContact, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const vendor = labsOf().vendors.find((v) => v.id === vendorId && v.clinic_id === caller.clinic.id);
          if (vendor === undefined) {
            return notFound;
          }
          const problem = checkContact(input, true);
          if (problem !== null) {
            return invalid(problem.field, problem.problem);
          }
          const row: C.LabContact = {
            id: fakeUuid(random, clock()),
            vendor_id: vendor.id,
            name: (input.name ?? "").trim(),
            role: trimmedOrNull(input.role),
            phone: trimmedOrNull(input.phone),
            email: trimmedOrNull(input.email),
            whatsapp: input.whatsapp ?? false,
            preferred_channel: input.preferred_channel ?? "phone",
          };
          vendor.contacts.push(row);
          return reply(row);
        }),

      updateLabContact: (id, changes, opts) =>
        respond(S.labContact, opts?.signal, async () => {
          const caller = await inClinic("labs.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const contact = labsOf()
            .vendors.filter((v) => v.clinic_id === caller.clinic.id)
            .flatMap((v) => v.contacts)
            .find((c) => c.id === id);
          if (contact === undefined) {
            return notFound;
          }
          const problem = checkContact(changes, false);
          if (problem !== null) {
            return invalid(problem.field, problem.problem);
          }
          if (changes.name != null) contact.name = changes.name.trim();
          if (changes.role !== undefined) contact.role = trimmedOrNull(changes.role);
          if (changes.phone !== undefined) contact.phone = trimmedOrNull(changes.phone);
          if (changes.email !== undefined) contact.email = trimmedOrNull(changes.email);
          if (changes.whatsapp != null) contact.whatsapp = changes.whatsapp;
          if (changes.preferred_channel != null) contact.preferred_channel = changes.preferred_channel;
          return reply(contact);
        }),

      getLabBalance: (vendorId, opts) =>
        respond(S.labBalance, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const vendor = labsOf().vendors.find((v) => v.id === vendorId && v.clinic_id === caller.clinic.id);
          return vendor === undefined ? notFound : reply(labBalance(vendor, labsOf()));
        }),

      listLabPayments: (vendorId, opts) =>
        respond(S.labPaymentList, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = labsOf()
            .payments.filter((p) => p.clinic_id === caller.clinic.id && (vendorId === undefined || p.vendor_id === vendorId))
            .sort((a, b) => b.paid_on.localeCompare(a.paid_on) || b.created_at.localeCompare(a.created_at))
            .map(wireLabPayment);
          return reply({ items } satisfies C.LabPaymentList);
        }),

      recordLabPayment: (input, opts) =>
        respond(S.labPayment, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!hasPermission(caller.membership.role.permissions, "finance.view")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const labs = labsOf();
          const vendor = labs.vendors.find((v) => v.id === input.vendor_id && v.clinic_id === caller.clinic.id);
          if (vendor === undefined) {
            return notFound;
          }
          if (!Number.isInteger(input.amount_paise) || input.amount_paise <= 0 || input.amount_paise > 1_000_000_000) {
            return invalid("amount_paise", "must be more than zero and at most 1,00,00,000 rupees");
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paid_on) || input.paid_on > clinicToday(caller.clinic)) {
            return invalid("paid_on", "must be today or earlier");
          }
          if (input.lab_order_id != null && !labs.orders.some((o) => o.id === input.lab_order_id && o.vendor_id === vendor.id)) {
            return invalid("lab_order_id", "choose an order at this lab");
          }
          const note = trimmedOrNull(input.note);
          if (note !== null && note.length > 300) {
            return invalid("note", "at most 300 characters");
          }
          const ref = trimmedOrNull(input.lab_invoice_ref);
          if (ref !== null && ref.length > 60) {
            return invalid("lab_invoice_ref", "at most 60 characters");
          }
          if (input.method != null && !LAB_PAYMENT_METHODS.includes(input.method)) {
            return invalid("method", "must be cash, upi, card or bank");
          }
          const now = clock();
          const expense: FakeExpense = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            category: "lab",
            spent_on: input.paid_on,
            amount_paise: input.amount_paise,
            note: `Lab: ${vendor.name}`,
            recorded_by: caller.membership.id,
            created_at: now.toISOString(),
          };
          (state.expenses ??= []).push(expense);
          const row: FakeLabPayment = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            vendor_id: vendor.id,
            lab_order_id: input.lab_order_id ?? null,
            paid_on: input.paid_on,
            amount_paise: input.amount_paise,
            lab_invoice_ref: ref,
            note,
            ...(input.method == null ? {} : { method: input.method }),
            expense_id: expense.id,
            status: "recorded",
            void_reason: null,
            voided_at: null,
            recorded_by: caller.membership.id,
            created_at: now.toISOString(),
          };
          labs.payments.push(row);
          return reply(wireLabPayment(row));
        }),

      uploadLabPaymentProof: (id, form, opts) =>
        respond(S.labPayment, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!hasPermission(caller.membership.role.permissions, "finance.view")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const found = labsOf().payments.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const file = form.get("file");
          if (!(file instanceof File) || file.size === 0 || !LAB_PROOF_TYPES.includes(file.type)) {
            return invalid("file", "must be a JPEG, PNG or PDF");
          }
          if (file.size > 10 * 1024 * 1024) {
            return refuse(413, "too_large", "file: must be at most 10 MB");
          }
          if (found.status === "void") {
            return refuse(409, "conflict", "a voided payment takes no new proof");
          }
          found.proof = { mime_type: file.type, size_bytes: file.size, ...(file.name === "" ? {} : { file_name: file.name }) };
          found.proof_file_id = fakeUuid(random, clock());
          return reply(wireLabPayment(found));
        }),

      removeLabPaymentProof: (id, opts) =>
        respond(S.labPayment, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!hasPermission(caller.membership.role.permissions, "finance.view")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const found = labsOf().payments.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined || found.proof == null) {
            return notFound;
          }
          if (found.status === "void") {
            return refuse(409, "conflict", "a voided payment keeps its proof");
          }
          delete found.proof;
          delete found.proof_file_id;
          return reply(wireLabPayment(found));
        }),

      getLabPaymentProofDownloadLink: (id, opts) =>
        respond(S.downloadLink, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().payments.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found?.proof_file_id === undefined) {
            return notFound;
          }
          return reply({
            url: `/api/v1/lab-payment-files/${found.proof_file_id}/content?token=fake`,
            expires_at: new Date(clock().getTime() + 5 * 60_000).toISOString(),
          } satisfies C.DownloadLink);
        }),

      voidLabPayment: (id, reason, opts) =>
        respond(S.labPayment, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = labsOf().payments.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const why = reason.reason.trim();
          if (why.length < 3 || why.length > 500) {
            return invalid("reason", "3 to 500 characters");
          }
          if (found.status === "void") {
            return refuse(409, "conflict", "The payment is already void.");
          }
          const now = clock().toISOString();
          found.status = "void";
          found.void_reason = why;
          found.voided_at = now;
          const expense = (state.expenses ?? []).find((e) => e.id === found.expense_id);
          if (expense !== undefined) {
            expense.voided_at = now;
            expense.void_reason = why;
          }
          return reply(wireLabPayment(found));
        }),

      updatePatient: (id, changes, opts) =>
        respond(S.patient, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = clinicPatients(caller).find((p) => p.id === id);
          if (found === undefined) {
            return notFound;
          }
          const touchesContact = changes.phone !== undefined || changes.email !== undefined;
          if (touchesContact && !hasPermission(caller.membership.role.permissions, "patients.contact")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const problem = validatePatientChanges(changes, clock());
          if (problem !== null) {
            return problem;
          }
          if (changes.full_name != null) found.full_name = changes.full_name.trim().replace(/\s+/g, " ");
          if (changes.sex != null) found.sex = S.sex.catch(found.sex).parse(changes.sex);
          if (changes.date_of_birth !== undefined) {
            found.date_of_birth = changes.date_of_birth === "" ? null : changes.date_of_birth;
            found.birth_date_estimated = false;
          } else if (changes.age_years != null) {
            found.date_of_birth = `${String(clock().getUTCFullYear() - changes.age_years)}-01-01`;
            found.birth_date_estimated = true;
          }
          if (changes.phone !== undefined) found.phone = changes.phone === "" ? null : changes.phone;
          if (changes.email !== undefined) found.email = changes.email === "" ? null : changes.email;
          if (changes.preferred_language != null) found.preferred_language = changes.preferred_language;
          if (changes.address !== undefined) found.address = changes.address;
          return reply(wirePatient(found, caller) satisfies C.Patient);
        }),

      listRooms: (opts) =>
        respond(S.roomList, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = state.rooms
            .filter((r) => r.clinic_id === caller.clinic.id)
            .sort((a, b) => a.sort_order - b.sort_order)
            .map(wireRoom);
          return reply({ items } satisfies C.RoomList);
        }),

      addRoom: (input, opts) =>
        respond(S.room, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const name = (input.name ?? "").trim();
          if (name.length < 1 || name.length > 60) {
            return invalid("name", "must be 1 to 60 characters");
          }
          const kindParsed = S.roomKind.safeParse(input.kind ?? "chair");
          if (!kindParsed.success) {
            return invalid("kind", "must be chair, room or lab");
          }
          const sortOrder = input.sort_order ?? state.rooms.filter((r) => r.clinic_id === caller.clinic.id).length;
          const record: FakeRoom = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            branch_id: input.branch_id ?? caller.clinic.id,
            name,
            kind: kindParsed.data,
            active: input.active ?? true,
            sort_order: sortOrder,
          };
          state.rooms.push(record);
          return reply(wireRoom(record) satisfies C.Room);
        }),

      changeRoom: (id, changes, opts) =>
        respond(S.room, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.rooms.find((r) => r.id === id && r.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (changes.name != null) {
            const name = changes.name.trim();
            if (name.length < 1 || name.length > 60) {
              return invalid("name", "must be 1 to 60 characters");
            }
            found.name = name;
          }
          if (changes.kind != null) {
            const kindParsed = S.roomKind.safeParse(changes.kind);
            if (!kindParsed.success) {
              return invalid("kind", "must be chair, room or lab");
            }
            found.kind = kindParsed.data;
          }
          if (changes.active != null) found.active = changes.active;
          if (changes.sort_order != null) found.sort_order = changes.sort_order;
          return reply(wireRoom(found) satisfies C.Room);
        }),

      removeRoom: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.rooms.find((r) => r.id === id && r.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const now = clock().toISOString();
          const hasUpcoming = state.appointments.some(
            (a) => a.room_id === id && a.ends_at > now && a.status !== "cancelled" && a.status !== "no_show",
          );
          if (hasUpcoming) {
            return refuse(409, "conflict", "This chair has upcoming appointments.");
          }
          state.rooms = state.rooms.filter((r) => r.id !== id);
          return { ok: true, body: undefined };
        }),

      listPractitioners: (opts) =>
        respond(S.practitionerList, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = state.practitioners
            .filter((p) => p.clinic_id === caller.clinic.id)
            .sort((a, b) => a.display_name.localeCompare(b.display_name))
            .map(wirePractitioner);
          return reply({ items } satisfies C.PractitionerList);
        }),

      addPractitioner: (input, opts) =>
        respond(S.practitioner, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const name = (input.display_name ?? "").trim();
          if (name.length < 1 || name.length > 120) {
            return invalid("display_name", "must be 1 to 120 characters");
          }
          if (input.calendar_color != null && !HEX_COLOR.test(input.calendar_color)) {
            return invalid("calendar_color", "must be a #RRGGBB colour");
          }
          const record: FakePractitioner = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            display_name: name,
            calendar_color: input.calendar_color ?? "#64748b",
            active: input.active ?? true,
            membership_id: input.membership_id ?? null,
            registration_number: input.registration_number ?? null,
            qualifications: input.qualifications ?? null,
            specialty: input.specialty ?? null,
          };
          state.practitioners.push(record);
          return reply(wirePractitioner(record) satisfies C.Practitioner);
        }),

      changePractitioner: (id, changes, opts) =>
        respond(S.practitioner, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.practitioners.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (changes.display_name != null) {
            const name = changes.display_name.trim();
            if (name.length < 1 || name.length > 120) {
              return invalid("display_name", "must be 1 to 120 characters");
            }
            found.display_name = name;
          }
          if (changes.calendar_color != null) {
            if (!HEX_COLOR.test(changes.calendar_color)) {
              return invalid("calendar_color", "must be a #RRGGBB colour");
            }
            found.calendar_color = changes.calendar_color;
          }
          if (changes.active != null) found.active = changes.active;
          if (changes.membership_id !== undefined) found.membership_id = changes.membership_id === "" ? null : changes.membership_id;
          if (changes.registration_number !== undefined) {
            found.registration_number = changes.registration_number === "" ? null : changes.registration_number;
          }
          if (changes.qualifications !== undefined) found.qualifications = changes.qualifications === "" ? null : changes.qualifications;
          if (changes.specialty !== undefined) found.specialty = changes.specialty === "" ? null : changes.specialty;
          return reply(wirePractitioner(found) satisfies C.Practitioner);
        }),

      removePractitioner: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.practitioners.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const now = clock().toISOString();
          const hasUpcoming = state.appointments.some(
            (a) => a.practitioner_id === id && a.ends_at > now && a.status !== "cancelled" && a.status !== "no_show",
          );
          if (hasUpcoming) {
            return refuse(409, "conflict", "This doctor has upcoming appointments.");
          }
          state.practitioners = state.practitioners.filter((p) => p.id !== id);
          state.workingShifts = state.workingShifts.filter((s) => s.practitioner_id !== id);
          return { ok: true, body: undefined };
        }),

      getWorkingHours: (id, opts) =>
        respond(S.workingHours, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.practitioners.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          return reply({ shifts: wireShifts(state, id) } satisfies C.WorkingHours);
        }),

      setWorkingHours: (id, hours, opts) =>
        respond(S.workingHours, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.practitioners.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          return replaceShifts(state, caller.clinic, id, hours, () => fakeUuid(random, clock()));
        }),

      listLeave: (range, opts) =>
        respond(S.leaveList, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const fromIso = atLocalTime(range.from, 0, caller.clinic.timezone).toISOString();
          const toIso = atLocalTime(range.to, 1440, caller.clinic.timezone).toISOString();
          const items = state.leave
            .filter((l) => l.clinic_id === caller.clinic.id && l.starts_at < toIso && l.ends_at > fromIso)
            .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
            .map(wireLeave);
          return reply({ items } satisfies C.LeaveList);
        }),

      addLeave: (input, opts) =>
        respond(S.leave, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const practitioner = state.practitioners.find((p) => p.id === input.practitioner_id && p.clinic_id === caller.clinic.id);
          if (practitioner === undefined) {
            return invalid("practitioner_id", "unknown doctor");
          }
          if (Date.parse(input.ends_at) <= Date.parse(input.starts_at)) {
            return invalid("ends_at", "must be after the start");
          }
          const record: FakeLeave = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            practitioner_id: input.practitioner_id,
            starts_at: input.starts_at,
            ends_at: input.ends_at,
            reason: input.reason ?? null,
          };
          state.leave.push(record);
          return reply(wireLeave(record) satisfies C.Leave);
        }),

      removeLeave: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.leave.find((l) => l.id === id && l.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          state.leave = state.leave.filter((l) => l.id !== id);
          return { ok: true, body: undefined };
        }),

      listTimeOff: (range, opts) =>
        respond(S.timeOffList, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1;
          if (Number.isNaN(days) || days < 1 || days > 42) {
            return invalid("to", "must be on or after from, and at most 42 days after it");
          }
          const fromIso = atLocalTime(range.from, 0, caller.clinic.timezone).toISOString();
          const toIso = atLocalTime(range.to, 1440, caller.clinic.timezone).toISOString();
          const viewer = { membershipId: caller.membership.id, manages: hasPermission(caller.membership.role.permissions, "time_off.manage") };
          const items = visibleTimeOff(state, caller.clinic, viewer, fromIso, toIso).map((r) => wireTimeOff(r, state, viewer));
          return reply({ items } satisfies C.TimeOffList);
        }),

      requestTimeOff: (input, opts) =>
        respond(S.timeOff, opts?.signal, async () => {
          const caller = await inClinic("time_off.request");
          if (!isCaller(caller)) {
            return caller;
          }
          const manages = hasPermission(caller.membership.role.permissions, "time_off.manage");
          const target = input.membership_id == null || input.membership_id === "" ? caller.membership.id : input.membership_id;
          const forSomeoneElse = target !== caller.membership.id;
          if (forSomeoneElse && !manages) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const kind = TIME_OFF_KINDS.find((k) => k === input.kind);
          if (kind === undefined) {
            return invalid("kind", "unknown value");
          }
          const window = windowOf(caller.clinic, input);
          if ("field" in window) {
            return invalid(window.field, window.problem);
          }
          const reason = cleanText(input.reason);
          if (typeof reason === "object" && reason !== null) {
            return invalid("reason", "must be 1 to 200 characters");
          }
          if (forSomeoneElse && !state.memberships.some((m) => m.id === target && m.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          const now = clock();
          const row: FakeTimeOff = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            membership_id: target,
            kind,
            starts_at: window.starts_at,
            ends_at: window.ends_at,
            all_day: window.all_day,
            status: "pending",
            reason,
            decided_by: null,
            decided_at: null,
            decision_note: null,
            leave_block_id: null,
          };
          timeOffOf(state).push(row);
          if (forSomeoneElse || !staffOpsOf(state, caller.clinic).requires_approval) {
            approveRow(state, row, caller.membership.id, null, now, () => fakeUuid(random, now));
          }
          return reply(wireTimeOff(row, state, { membershipId: caller.membership.id, manages }) satisfies C.TimeOff);
        }),

      approveTimeOff: (id, decision, opts) => decideTimeOff(id, decision, true, opts?.signal),
      declineTimeOff: (id, decision, opts) => decideTimeOff(id, decision, false, opts?.signal),

      cancelTimeOff: (id, opts) =>
        respond(S.timeOff, opts?.signal, async () => {
          const caller = await inClinic("time_off.request");
          if (!isCaller(caller)) {
            return caller;
          }
          const viewer = { membershipId: caller.membership.id, manages: hasPermission(caller.membership.role.permissions, "time_off.manage") };
          const row = timeOffOf(state).find((r) => r.id === id && r.clinic_id === caller.clinic.id);
          // To anyone but the person away and the owner it does not exist.
          if (row === undefined || !seesPrivate(row, viewer)) {
            return notFound;
          }
          if (row.status !== "pending" && row.status !== "approved") {
            return refuse(409, "conflict", "only a pending or approved request can be cancelled");
          }
          cancelRow(state, row);
          return reply(wireTimeOff(row, state, viewer) satisfies C.TimeOff);
        }),

      listAffectedAppointments: (id, opts) =>
        respond(S.affectedAppointmentList, opts?.signal, async () => {
          const caller = await inClinic("time_off.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const row = timeOffOf(state).find((r) => r.id === id && r.clinic_id === caller.clinic.id);
          if (row === undefined) {
            return notFound;
          }
          return reply({ items: affectedAppointments(state, caller.clinic, row) } satisfies C.AffectedAppointments);
        }),

      getStaffOpsSettings: (opts) =>
        respond(S.staffOpsSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wireStaffOps(staffOpsOf(state, caller.clinic)) satisfies C.StaffOpsSettingsBody);
        }),

      updateStaffOpsSettings: (changes, opts) =>
        respond(S.staffOpsSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const minutes = changes.tasks?.remind_every_minutes;
          if (minutes != null && (!Number.isInteger(minutes) || minutes < 15 || minutes > 1440)) {
            return invalid("tasks.remind_every_minutes", "must be from 15 to 1440 minutes");
          }
          const settings = staffOpsOf(state, caller.clinic);
          if (changes.time_off?.requires_approval != null) {
            settings.requires_approval = changes.time_off.requires_approval;
          }
          if (minutes != null) {
            settings.remind_every_minutes = minutes;
          }
          return reply(wireStaffOps(settings) satisfies C.StaffOpsSettingsBody);
        }),

      listAppointments: (filter, opts) =>
        respond(S.appointmentList, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const fromIso = atLocalTime(filter.from, 0, caller.clinic.timezone).toISOString();
          const toIso = atLocalTime(filter.to, 1440, caller.clinic.timezone).toISOString();
          const now = clock();
          const items = state.appointments
            .filter((a) => a.clinic_id === caller.clinic.id && a.starts_at >= fromIso && a.starts_at < toIso)
            .filter((a) => filter.roomId === undefined || a.room_id === filter.roomId)
            .filter((a) => filter.practitionerId === undefined || a.practitioner_id === filter.practitionerId)
            .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
            .flatMap((a) => {
              const wired = wireAppointment(a, state, now);
              return wired === undefined ? [] : [wired];
            });
          return reply({ items } satisfies C.AppointmentList);
        }),

      listWalkIns: (filter, opts) =>
        respond(S.calendarWalkInList, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const fromIso = atLocalTime(filter.from, 0, caller.clinic.timezone).toISOString();
          const toIso = atLocalTime(filter.to, 1440, caller.clinic.timezone).toISOString();
          const now = clock();
          const items = state.visits
            .filter((v) => v.clinic_id === caller.clinic.id && v.appointment_id == null && v.started_at >= fromIso && v.started_at < toIso)
            .sort((a, b) => a.started_at.localeCompare(b.started_at))
            .flatMap((v): C.CalendarWalkIn[] => {
              const token = v.queue_token_id == null ? undefined : state.queueTokens.find((t) => t.id === v.queue_token_id);
              const patient = state.patients.find((p) => p.id === v.patient_id);
              // A visit tied to an appointment through its token shows as that appointment.
              if (patient === undefined || token?.appointment_id != null) {
                return [];
              }
              const practitioner = state.practitioners.find((p) => p.clinic_id === caller.clinic.id && p.membership_id === v.clinician_membership_id && p.active);
              const room = token?.room_id == null ? undefined : state.rooms.find((r) => r.id === token.room_id);
              if (filter.roomId !== undefined && token?.room_id !== filter.roomId) {
                return [];
              }
              if (filter.practitionerId !== undefined && practitioner?.id !== filter.practitionerId) {
                return [];
              }
              return [
                {
                  visit_id: v.id,
                  patient: wirePatientBrief(patient, now),
                  ...(practitioner === undefined ? {} : { practitioner: wirePractitionerBrief(practitioner) }),
                  ...(room === undefined ? {} : { room_id: room.id, room: room.name }),
                  ...(token === undefined ? {} : { token_number: token.token_number }),
                  starts_at: v.started_at,
                  ...(v.ended_at == null ? {} : { ends_at: v.ended_at }),
                  status: v.status,
                },
              ];
            });
          return reply({ items } satisfies C.CalendarWalkInList);
        }),

      bookAppointment: (input, opts) =>
        respond(S.savedAppointment, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === input.patient_id)) {
            return invalid("patient_id", "unknown patient");
          }
          const practitioner = state.practitioners.find((p) => p.id === input.practitioner_id && p.clinic_id === caller.clinic.id);
          if (practitioner === undefined) {
            return invalid("practitioner_id", "unknown doctor");
          }
          const startsAt = input.starts_at;
          // Left out, an appointment lasts the clinic's default visit length.
          const endsAt = input.ends_at ?? new Date(Date.parse(startsAt) + bookingSettings(caller.clinic).default_visit_minutes * 60_000).toISOString();
          if (Date.parse(endsAt) <= Date.parse(startsAt)) {
            return invalid("ends_at", "must be after the start");
          }
          const durationMinutes = (Date.parse(endsAt) - Date.parse(startsAt)) / 60_000;
          if (durationMinutes < 5 || durationMinutes > 720) {
            return invalid("ends_at", "must be 5 minutes to 12 hours after the start");
          }
          let roomId: string | null = null;
          if (input.room_id != null && input.room_id !== "") {
            const roomRecord = state.rooms.find((r) => r.id === input.room_id && r.clinic_id === caller.clinic.id);
            if (roomRecord === undefined) {
              return invalid("room_id", "unknown chair or room");
            }
            const overlap = state.appointments.some(
              (a) =>
                a.clinic_id === caller.clinic.id &&
                a.room_id === input.room_id &&
                a.status !== "cancelled" &&
                a.status !== "no_show" &&
                overlaps(a.starts_at, a.ends_at, startsAt, endsAt),
            );
            if (overlap) {
              return refuse(409, "conflict", "That chair is already booked then.");
            }
            roomId = input.room_id;
          }
          if (onApprovedLeave(state, caller.clinic.id, input.practitioner_id, startsAt, endsAt)) {
            return onLeaveRefusal;
          }
          const warnings = bookingWarnings(state, caller.clinic, input.practitioner_id, startsAt, endsAt, undefined);
          const record: FakeAppointment = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            branch_id: input.branch_id ?? caller.clinic.id,
            patient_id: input.patient_id,
            practitioner_id: input.practitioner_id,
            room_id: roomId,
            starts_at: startsAt,
            ends_at: endsAt,
            status: "booked",
            kind: S.appointmentKind.catch("follow_up").parse(input.kind ?? "follow_up"),
            source: S.appointmentSource.catch("front_desk").parse(input.source ?? "front_desk"),
            reason: input.reason ?? null,
            notes: input.notes ?? null,
            cancel_reason: null,
            arrived_at: null,
            seated_at: null,
            completed_at: null,
            token_number: null,
          };
          const clashes = patientOverlaps(state, caller.clinic.id, input.patient_id, startsAt, endsAt, record.id);
          state.appointments.push(record);
          const wired = wireAppointment(record, state, clock());
          if (wired === undefined) {
            return notFound;
          }
          return reply({ appointment: wired, warnings, ...(clashes.length > 0 ? { patient_overlaps: clashes } : {}) } satisfies C.SavedAppointment);
        }),

      changeAppointment: (id, changes, opts) =>
        respond(S.savedAppointment, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.appointments.find((a) => a.id === id && a.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status === "completed" || found.status === "cancelled" || found.status === "no_show") {
            return refuse(409, "conflict", "That appointment can't be changed any more.");
          }
          const nextStart = changes.starts_at ?? found.starts_at;
          const nextEnd =
            changes.ends_at ??
            (changes.starts_at != null
              ? new Date(Date.parse(changes.starts_at) + (Date.parse(found.ends_at) - Date.parse(found.starts_at))).toISOString()
              : found.ends_at);
          if (Date.parse(nextEnd) <= Date.parse(nextStart)) {
            return invalid("ends_at", "must be after the start");
          }
          const nextRoomId = changes.room_id === undefined ? found.room_id ?? null : changes.room_id === "" ? null : changes.room_id;
          const nextPractitionerId = changes.practitioner_id ?? found.practitioner_id;
          if (changes.practitioner_id != null) {
            const practitioner = state.practitioners.find((p) => p.id === changes.practitioner_id && p.clinic_id === caller.clinic.id);
            if (practitioner === undefined) {
              return invalid("practitioner_id", "unknown doctor");
            }
          }
          if (nextRoomId != null) {
            const roomRecord = state.rooms.find((r) => r.id === nextRoomId && r.clinic_id === caller.clinic.id);
            if (roomRecord === undefined) {
              return invalid("room_id", "unknown chair or room");
            }
            const overlap = state.appointments.some(
              (a) =>
                a.id !== id &&
                a.clinic_id === caller.clinic.id &&
                a.room_id === nextRoomId &&
                a.status !== "cancelled" &&
                a.status !== "no_show" &&
                overlaps(a.starts_at, a.ends_at, nextStart, nextEnd),
            );
            if (overlap) {
              return refuse(409, "conflict", "That chair is already booked then.");
            }
          }
          // Only a move to another doctor or time is refused; editing a note on a booking inside the leave is not.
          if (
            (nextPractitionerId !== found.practitioner_id || nextStart !== found.starts_at || nextEnd !== found.ends_at) &&
            onApprovedLeave(state, caller.clinic.id, nextPractitionerId, nextStart, nextEnd)
          ) {
            return onLeaveRefusal;
          }
          const warnings = bookingWarnings(state, caller.clinic, nextPractitionerId, nextStart, nextEnd, id);
          // A note-only edit moved nothing, so it doesn't warn again.
          const moved = nextStart !== found.starts_at || nextEnd !== found.ends_at || nextPractitionerId !== found.practitioner_id;
          const clashes = moved ? patientOverlaps(state, caller.clinic.id, found.patient_id, nextStart, nextEnd, id) : [];
          found.starts_at = nextStart;
          found.ends_at = nextEnd;
          found.room_id = nextRoomId;
          found.practitioner_id = nextPractitionerId;
          if (changes.kind != null) found.kind = S.appointmentKind.catch(found.kind).parse(changes.kind);
          if (changes.reason !== undefined) found.reason = changes.reason === "" ? null : changes.reason;
          if (changes.notes !== undefined) found.notes = changes.notes === "" ? null : changes.notes;
          const wired = wireAppointment(found, state, clock());
          if (wired === undefined) {
            return notFound;
          }
          return reply({ appointment: wired, warnings, ...(clashes.length > 0 ? { patient_overlaps: clashes } : {}) } satisfies C.SavedAppointment);
        }),

      checkInAppointment: (id, input, opts) =>
        respond(S.checkedIn, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const perms = caller.membership.role.permissions;
          if (!hasPermission(perms, "patients.write") || !hasPermission(perms, "intake.write")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const found = state.appointments.find((a) => a.id === id && a.clinic_id === caller.clinic.id);
          const patient = found === undefined ? undefined : state.patients.find((p) => p.id === found.patient_id);
          if (found === undefined || patient === undefined) {
            return notFound;
          }
          const now = clock();
          const problem = checkInProblem(input, now);
          if (problem !== null) {
            return problem;
          }
          const allergies = (input.allergies ?? []).map((a) => a.trim());
          const active = state.allergies.filter((a) => a.clinic_id === caller.clinic.id && a.patient_id === patient.id && a.status === "active");
          if (input.no_known_allergies === true && active.length > 0) {
            return refuse(409, "conflict", "this patient has an allergy on record; a doctor must review it first");
          }
          if (!["booked", "confirmed", "arrived", "no_show"].includes(found.status)) {
            return refuse(409, "conflict", "That appointment can't be checked in from its status.");
          }
          if (input.sex != null) patient.sex = S.sex.parse(input.sex);
          if (input.date_of_birth != null) {
            patient.date_of_birth = input.date_of_birth;
            patient.birth_date_estimated = false;
          } else if (input.age_years != null) {
            patient.date_of_birth = `${String(now.getUTCFullYear() - input.age_years)}-01-01`;
            patient.birth_date_estimated = true;
          }
          if (patient.sex !== "unknown" && patient.date_of_birth != null) patient.registration_incomplete = false;
          const recordedAllergies = allergies.filter((substance, i) => allergies.indexOf(substance) === i && !active.some((a) => a.substance.toLowerCase() === substance.toLowerCase()));
          for (const substance of recordedAllergies) {
            const at = now.toISOString();
            state.allergies.push({
              id: fakeUuid(random, now),
              clinic_id: caller.clinic.id,
              patient_id: patient.id,
              substance,
              reaction: null,
              severity: "moderate",
              status: "active",
              source: "patient",
              code: null,
              verified_by: null,
              created_at: at,
              updated_at: at,
            });
          }
          if (input.no_known_allergies === true) patient.allergies_reviewed = "none_known";
          if (recordedAllergies.length + active.length > 0) patient.allergies_reviewed = "has_allergies";
          const recorded: C.ConsentPurpose[] = [];
          const stored = (state.consents ??= []);
          for (const c of input.consents ?? []) {
            const purpose = S.consentPurpose.parse(c.purpose);
            if (stored.some((x) => x.clinic_id === caller.clinic.id && x.patient_id === patient.id && x.purpose === purpose && x.status === "given")) continue;
            stored.push({
              id: S.consentId.parse(fakeUuid(random, now)),
              clinic_id: caller.clinic.id,
              patient_id: patient.id,
              purpose,
              notice_version: input.notice_version ?? "v1 2026-10",
              given_at: now.toISOString(),
              method: S.consentMethod.parse(c.method),
              recorded_by: caller.user.display_name,
              status: "given",
            });
            recorded.push(purpose);
          }
          const queueTokenId = found.status === "arrived" ? (state.queueTokens.find((t) => t.appointment_id === found.id)?.id ?? null) : issueArrivalToken(found, caller, now);
          found.status = "arrived";
          const wired = wireAppointment(found, state, now);
          if (wired === undefined) {
            return notFound;
          }
          return reply({ appointment: wired, allergies_recorded: recordedAllergies.length, consents_recorded: recorded, queue_token_id: queueTokenId } satisfies C.CheckedIn);
        }),

      setAppointmentStatus: (id, change, opts) =>
        respond(S.statusChanged, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.appointments.find((a) => a.id === id && a.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const parsedStatus = S.appointmentStatus.safeParse(change.status);
          if (!parsedStatus.success) {
            return invalid("status", "unknown status");
          }
          const target = parsedStatus.data;
          const lateArrival =
            found.status === "no_show" &&
            target === "arrived" &&
            localClock(new Date(found.starts_at), caller.clinic.timezone).date === localClock(clock(), caller.clinic.timezone).date;
          if (!lateArrival && (found.status === "completed" || found.status === "cancelled" || found.status === "no_show")) {
            return refuse(409, "conflict", "That appointment is already finished.");
          }
          if (target === "cancelled" && (change.reason ?? "").trim() === "") {
            return invalid("reason", "a reason is required to cancel");
          }
          if (found.status === "requested" && target !== "confirmed" && target !== "cancelled") {
            return invalid("status", "a requested appointment can only be confirmed or declined");
          }
          if (target === "no_show" && found.status !== "booked" && found.status !== "confirmed") {
            return refuse(409, "conflict", "Only a booked appointment can be marked no-show.");
          }
          if (target !== "cancelled" && target !== "no_show") {
            const currentIndex = APPOINTMENT_ORDER.indexOf(found.status);
            const targetIndex = APPOINTMENT_ORDER.indexOf(target);
            if (targetIndex <= currentIndex) {
              return refuse(409, "conflict", "That status doesn't come next.");
            }
          }
          if (found.status === "requested" && target === "confirmed" && onApprovedLeave(state, caller.clinic.id, found.practitioner_id, found.starts_at, found.ends_at)) {
            return onLeaveRefusal;
          }
          if (found.status === "requested" && target === "confirmed" && change.double_book !== true && holdsTime(state, found, found.starts_at, found.practitioner_id)) {
            return slotOccupiedRefusal;
          }
          const now = clock();
          let queueTokenId: string | null = null;
          found.status = target;
          if (target === "cancelled") {
            found.cancel_reason = change.reason ?? null;
          } else if (target === "arrived") {
            queueTokenId = issueArrivalToken(found, caller, now);
          } else if (target === "in_chair") {
            found.seated_at = now.toISOString();
            const token = state.queueTokens.find((t) => t.appointment_id === found.id);
            if (token !== undefined) {
              token.status = "in_chair";
              token.called_at = now.toISOString();
              queueTokenId = token.id;
              notices.tokenMoved(noticeContext(caller), token);
            }
          } else if (target === "completed") {
            found.completed_at = now.toISOString();
            const token = state.queueTokens.find((t) => t.appointment_id === found.id);
            if (token !== undefined) {
              token.status = "done";
              token.done_at = now.toISOString();
              queueTokenId = token.id;
              notices.tokenMoved(noticeContext(caller), token);
            }
          }
          const wired = wireAppointment(found, state, now);
          if (wired === undefined) {
            return notFound;
          }
          return reply({ appointment: wired, queue_token_id: queueTokenId } satisfies C.StatusChanged);
        }),

      moveAppointment: (id, to, opts) =>
        respond(S.statusChanged, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.appointments.find((a) => a.id === id && a.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "requested" && found.status !== "booked" && found.status !== "confirmed") {
            return refuse(409, "conflict", "That appointment can't be moved any more.");
          }
          const start = new Date(to.starts_at);
          if (Number.isNaN(start.getTime())) {
            return invalid("starts_at", "must be a date and time");
          }
          let doctorId = found.practitioner_id;
          if (to.practitioner_id != null) {
            if (!state.practitioners.some((p) => p.id === to.practitioner_id && p.clinic_id === caller.clinic.id && p.active)) {
              return invalid("practitioner_id", "no such doctor");
            }
            doctorId = to.practitioner_id;
          }
          const length = Date.parse(found.ends_at) - Date.parse(found.starts_at);
          const endsAt = new Date(start.getTime() + length).toISOString();
          if (onApprovedLeave(state, caller.clinic.id, doctorId, start.toISOString(), endsAt)) {
            return onLeaveRefusal;
          }
          if (holdsTime(state, found, start.toISOString(), doctorId)) {
            return slotOccupiedRefusal;
          }
          const clashes = patientOverlaps(state, caller.clinic.id, found.patient_id, start.toISOString(), endsAt, found.id);
          found.starts_at = start.toISOString();
          found.ends_at = endsAt;
          found.practitioner_id = doctorId;
          found.status = "confirmed";
          const wired = wireAppointment(found, state, clock());
          if (wired === undefined) {
            return notFound;
          }
          return reply({ appointment: wired, queue_token_id: null, ...(clashes.length > 0 ? { patient_overlaps: clashes } : {}) } satisfies C.StatusChanged);
        }),

      getConflictPolicy: (id, opts) =>
        respond(S.conflictPolicy, opts?.signal, async () => {
          const found = await policyTarget(id);
          return "practitioner" in found ? reply(policyView(found.practitioner, found.clinic)) : found;
        }),

      setConflictPolicy: (id, policy, opts) =>
        respond(S.conflictPolicy, opts?.signal, async () => {
          const found = await policyTarget(id);
          if (!("practitioner" in found)) {
            return found;
          }
          const value = policy.policy ?? null;
          if (value !== null && !["request", "strict"].includes(value)) {
            return invalid("policy", "must be request, strict or null");
          }
          found.practitioner.conflict_policy = value;
          return reply(policyView(found.practitioner, found.clinic));
        }),

      listQueue: (dateValue, opts) =>
        respond(S.queueDay, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const now = clock();
          const day = dateValue ?? localClock(now, caller.clinic.timezone).date;
          const items = state.queueTokens
            .filter((t) => t.clinic_id === caller.clinic.id && t.day === day)
            .filter((t) => opts?.practitionerId === undefined || t.practitioner_id === opts.practitionerId)
            .sort((a, b) => a.token_number - b.token_number)
            .flatMap((t) => {
              const wired = wireQueueToken(t, state, now);
              return wired === undefined ? [] : [wired];
            });
          return reply({ date: day, items } satisfies C.QueueDay);
        }),

      listMissedAppointments: (dateValue, opts) =>
        respond(S.missedList, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const day = dateValue ?? localClock(clock(), caller.clinic.timezone).date;
          const items = state.appointments
            .filter((a) => a.clinic_id === caller.clinic.id && a.status === "no_show")
            .filter((a) => localClock(new Date(a.starts_at), caller.clinic.timezone).date === day)
            .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
            .flatMap((a) => {
              const patient = state.patients.find((p) => p.id === a.patient_id);
              return patient === undefined
                ? []
                : [{ appointment_id: a.id, patient_id: a.patient_id, patient_number: patient.number, practitioner_id: a.practitioner_id, starts_at: a.starts_at }];
            });
          return reply({ date: day, items } satisfies C.MissedList);
        }),

      listQueueToCollect: (opts) =>
        respond(S.toCollectList, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const allowed = caller.membership.role.permissions;
          if (!hasPermission(allowed, "billing.read") && !hasPermission(allowed, "payments.collect")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          return reply({ items: [] } satisfies C.ToCollectList);
        }),

      listRecallsDue: (opts) =>
        respond(S.recallList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!demoRecalls.has(caller.clinic.id)) {
            const today = localClock(clock(), caller.clinic.timezone).date;
            const kinds: readonly (readonly [string, string])[] = [
              ["missed_visit", "Missed their visit"],
              ["follow_up", "Follow-up check"],
              ["cleaning", "Six-month cleaning"],
            ];
            demoRecalls.set(
              caller.clinic.id,
              clinicPatients(caller)
                .slice(0, kinds.length)
                .map((p, index) => ({
                  id: fakeUuid(random, clock()),
                  patient: { id: p.id, name: p.full_name, number: p.number },
                  kind: kinds[index]?.[0] ?? "follow_up",
                  reason: kinds[index]?.[1] ?? "Follow-up",
                  due_on: today,
                  status: "due",
                  done_at: null,
                })),
            );
          }
          const items = (demoRecalls.get(caller.clinic.id) ?? []).filter((r) => r.status !== "done" && r.status !== "dismissed");
          return reply({ items } satisfies C.RecallList);
        }),

      markRecallDone: (id, opts) =>
        respond(S.recall, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = (demoRecalls.get(caller.clinic.id) ?? []).find((r) => r.id === id);
          if (found === undefined) {
            return notFound;
          }
          found.status = "done";
          found.done_at = clock().toISOString();
          return reply(found satisfies C.Recall);
        }),

      dismissRecall: (id, input, opts) =>
        respond(S.recall, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if ((input.reason ?? "").trim().length > 200) {
            return refuse(400, "invalid", "reason is at most 200 characters");
          }
          const found = (demoRecalls.get(caller.clinic.id) ?? []).find((r) => r.id === id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status === "done" || found.status === "dismissed") {
            return refuse(409, "conflict", "this follow-up is already closed");
          }
          found.status = "dismissed";
          return reply(found satisfies C.Recall);
        }),

      addWalkIn: (input, opts) =>
        respond(S.queueToken, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === input.patient_id)) {
            return invalid("patient_id", "unknown patient");
          }
          if (input.practitioner_id != null) {
            const practitioner = state.practitioners.find((p) => p.id === input.practitioner_id && p.clinic_id === caller.clinic.id);
            if (practitioner === undefined) {
              return invalid("practitioner_id", "unknown doctor");
            }
          }
          const reason = (input.reason ?? "").trim();
          if (reason.length > 200) {
            return invalid("reason", "at most 200 characters");
          }
          const now = clock();
          const branchId = input.branch_id ?? caller.clinic.id;
          const day = localClock(now, caller.clinic.timezone).date;
          const nextNumber =
            1 +
            Math.max(
              0,
              ...state.queueTokens
                .filter((t) => t.clinic_id === caller.clinic.id && t.branch_id === branchId && t.day === day)
                .map((t) => t.token_number),
            );
          const token: FakeQueueToken = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            branch_id: branchId,
            day,
            token_number: nextNumber,
            patient_id: input.patient_id,
            practitioner_id: input.practitioner_id ?? null,
            appointment_id: null,
            status: "waiting",
            issued_at: now.toISOString(),
            called_at: null,
            done_at: null,
            reason: reason === "" ? null : reason,
          };
          state.queueTokens.push(token);
          notices.patientWaiting(noticeContext(caller), token);
          const wired = wireQueueToken(token, state, now);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.QueueToken);
        }),

      callQueueToken: (id, opts) =>
        respond(S.queueToken, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.queueTokens.find((t) => t.id === id && t.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "called") {
            if (found.status !== "waiting") {
              return refuse(409, "conflict", "That token can no longer be called.");
            }
            found.status = "called";
            found.called_at = clock().toISOString();
            notices.tokenMoved(noticeContext(caller), found);
          }
          const wired = wireQueueToken(found, state, clock());
          return wired === undefined ? notFound : reply(wired satisfies C.QueueToken);
        }),

      setQueueStatus: (id, change, opts) =>
        respond(S.queueToken, opts?.signal, async () => {
          const caller = await inClinic("appointments.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.queueTokens.find((t) => t.id === id && t.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const parsed = S.queueTokenStatus.safeParse(change.status);
          if (!parsed.success || parsed.data === "waiting" || parsed.data === "called") {
            return invalid("status", "must be in_chair, ready_to_bill, done or left");
          }
          if (found.status === "done" || found.status === "left") {
            return refuse(409, "conflict", "That token is already finished.");
          }
          if (!queueMoves[found.status].includes(parsed.data)) {
            return refuse(409, "conflict", `A ${found.status} token cannot become ${parsed.data}.`);
          }
          const chair = parsed.data === "in_chair" && change.room_id != null ? state.rooms.find((r) => r.id === change.room_id && r.clinic_id === caller.clinic.id && r.branch_id === found.branch_id) : undefined;
          if (parsed.data === "in_chair" && change.room_id != null && chair === undefined) {
            return invalid("room_id", "must be a chair of this branch");
          }
          const now = clock();
          found.status = parsed.data;
          if (chair !== undefined) found.room_id = chair.id;
          if (parsed.data === "in_chair" && found.called_at == null) found.called_at = now.toISOString();
          if (parsed.data === "done" || parsed.data === "left") found.done_at = now.toISOString();
          notices.tokenMoved(noticeContext(caller), found);
          if (found.appointment_id != null) {
            const appt = state.appointments.find((a) => a.id === found.appointment_id);
            if (appt !== undefined) {
              if (parsed.data === "in_chair" && appt.status === "arrived") {
                appt.status = "in_chair";
                appt.seated_at = now.toISOString();
                if (chair !== undefined) appt.room_id = chair.id;
              } else if (parsed.data === "done" && appt.status !== "completed") {
                appt.status = "completed";
                appt.completed_at = now.toISOString();
              }
            }
          }
          const wired = wireQueueToken(found, state, now);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.QueueToken);
        }),

      importPatients: (input, opts) =>
        respond(S.importResult, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const parsedMode = S.importMode.safeParse(input.mode);
          if (!parsedMode.success) {
            return invalid("mode", "must be preview or commit");
          }
          const rows = parseCsv(input.csv);
          if (rows.length < 2) {
            return invalid("csv", "no data rows found");
          }
          if (rows.length > 5001) {
            return invalid("csv", "at most 5,000 rows");
          }
          const header = rows[0] ?? [];
          const dataRows = rows.slice(1);
          const columnIndex = new Map<string, number>();
          for (const [field, column] of Object.entries(input.mapping)) {
            const index = header.findIndex((h) => h.trim().toLowerCase() === column.trim().toLowerCase());
            if (index >= 0) columnIndex.set(field, index);
          }
          const now = clock();
          const existingNumbers = state.patients.filter((p) => p.clinic_id === caller.clinic.id).map((p) => Number(p.number.split("-")[1] ?? 0));
          let nextNumber = 1 + Math.max(0, ...existingNumbers);
          const resultRows: C.ImportRow[] = [];
          for (const [rowIndex, cells] of dataRows.entries()) {
            const line = rowIndex + 2;
            const get = (field: string): string | undefined => {
              const index = columnIndex.get(field);
              const value = index === undefined ? undefined : cells[index];
              return value?.trim();
            };
            const fullName = get("full_name") ?? "";
            const errors: string[] = [];
            if (fullName.length < 1 || fullName.length > 200) {
              errors.push("full_name: must be 1 to 200 characters of text");
            }
            const sexRaw = get("sex");
            let sexValue: C.Sex = "unknown";
            if (sexRaw != null && sexRaw !== "") {
              const sexParsed = S.sex.safeParse(sexRaw.toLowerCase());
              if (sexParsed.success) {
                sexValue = sexParsed.data;
              } else {
                errors.push("sex: must be female, male, other or unknown");
              }
            }
            const phoneRaw = get("phone");
            const phone = phoneRaw == null || phoneRaw === "" ? null : phoneRaw.startsWith("+") ? phoneRaw : `+91${phoneRaw}`;
            if (phone != null && !(E164.test(phone) && (!phone.startsWith("+91") || INDIAN_MOBILE.test(phone)))) {
              errors.push("phone: invalid phone number");
            }
            const emailRaw = get("email");
            if (emailRaw != null && emailRaw !== "" && !EMAIL.test(emailRaw)) {
              errors.push("email: invalid email address");
            }
            const dobRaw = get("date_of_birth");
            const ageRaw = get("age_years");
            if (dobRaw != null && dobRaw !== "" && ageRaw != null && ageRaw !== "") {
              errors.push("date_of_birth: give a date of birth or an age, not both");
            }

            if (errors.length > 0) {
              resultRows.push({ line, valid: false, errors, patient_id: null, number: null });
              continue;
            }
            if (input.mode === "commit") {
              const number = `${caller.clinic.number_prefix}-${String(nextNumber)}`;
              nextNumber += 1;
              const record: FakePatient = {
                clinic_id: caller.clinic.id,
                id: fakeUuid(random, now),
                number,
                full_name: fullName.replace(/\s+/g, " "),
                sex: sexValue,
                date_of_birth: dobRaw ?? null,
                birth_date_estimated: (dobRaw == null || dobRaw === "") && ageRaw != null && ageRaw !== "",
                phone,
                email: emailRaw == null || emailRaw === "" ? null : emailRaw,
                preferred_language: get("preferred_language") ?? "en-IN",
                status: "active",
                created_at: now.toISOString(),
                last_visit_at: null,
              };
              state.patients.push(record);
              resultRows.push({ line, valid: true, errors: [], patient_id: record.id, number: record.number });
            } else {
              resultRows.push({ line, valid: true, errors: [], patient_id: null, number: null });
            }
          }
          const validCount = resultRows.filter((r) => r.valid).length;
          return reply({
            mode: input.mode,
            total: resultRows.length,
            valid: validCount,
            invalid: resultRows.length - validCount,
            import_id: input.mode === "commit" ? fakeUuid(random, now) : null,
            rows: resultRows,
          } satisfies C.ImportResult);
        }),

      uploadImportFile: (form, opts) =>
        respond(S.importSession, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const file = form.get("file");
          if (!(file instanceof File)) {
            return invalid("file", "is required");
          }
          if (file.size > 5 * 1024 * 1024) {
            return refuse(413, "too_large", "file: must be at most 5 MB");
          }
          if (/\.xlsx?$/i.test(file.name)) {
            return invalid("file", "the demo reads CSV files only");
          }
          const table = readCsv(await file.text());
          if (table === undefined || table.rows.length === 0) {
            return invalid("file", "the file has no rows under its header");
          }
          const now = clock();
          const id = fakeUuid(random, now);
          const stored: C.ImportFile = { file_name: file.name, size_bytes: file.size, mime_type: "text/csv", stored_at: now.toISOString() };
          importSessions.set(id, { clinicId: caller.clinic.id, fileName: file.name, table, status: "open", file: stored });
          return reply({
            id,
            file_name: file.name,
            kind: "csv",
            sheets: [],
            sheet: null,
            header_row: (table.rows[0]?.line ?? 2) - 1,
            headers: table.headers,
            row_count: table.rows.length,
            sample: table.rows.slice(0, 5).map((r) => table.headers.map((_, i) => r.cells[i] ?? "")),
            suggestions: suggestColumns(table.headers),
            expires_at: new Date(now.getTime() + 24 * 3600 * 1000).toISOString(),
            file: stored,
          } satisfies C.ImportSession);
        }),

      previewImport: (id, choices, opts) =>
        respond(S.smartImportResult, opts?.signal, async () => smartImport(id, choices, false)),

      commitImport: (id, choices, opts) =>
        respond(S.smartImportResult, opts?.signal, async () => smartImport(id, choices, true)),

      discardImport: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const session = importSessions.get(id);
          if (session?.clinicId !== caller.clinic.id) {
            return notFound;
          }
          if (session.status === "open") {
            session.status = "discarded";
            session.table = undefined;
          }
          return reply(undefined);
        }),

      getImportFileDownloadLink: (id, opts) =>
        respond(S.downloadLink, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const session = importSessions.get(id);
          if (session?.clinicId !== caller.clinic.id || session.file === undefined) {
            return notFound;
          }
          const expires = new Date(clock().getTime() + 5 * 60 * 1000);
          return reply({
            url: `/api/v1/imports/sessions/${id}/file/content?token=fake-${String(expires.getTime())}`,
            expires_at: expires.toISOString(),
          } satisfies C.DownloadLink);
        }),

      deleteImportFile: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const session = importSessions.get(id);
          if (session?.clinicId !== caller.clinic.id) {
            return notFound;
          }
          session.file = undefined;
          return reply(undefined);
        }),

      listIncompletePatients: (opts) =>
        respond(S.incompleteList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items: C.IncompletePatient[] = [];
          for (const gap of patientGaps) {
            const patient = state.patients.find((p) => p.id === gap.patientId);
            if (gap.clinicId !== caller.clinic.id || gap.dismissed || patient === undefined) continue;
            const missing = gap.missing.filter((m) =>
              m === "phone" ? patient.phone == null : m === "sex" ? patient.sex === "unknown" : patient.date_of_birth == null,
            );
            if (missing.length === 0) continue;
            items.push({
              id: gap.id,
              patient_id: patient.id,
              number: patient.number,
              full_name: patient.full_name,
              missing,
              file_name: gap.fileName,
              sheet: null,
              row: gap.row,
              imported_at: gap.importedAt,
            });
          }
          // Then patients registered here with no age or sex, unless an import entry covers them.
          for (const patient of clinicPatients(caller)) {
            if (patient.status !== "active" || patientGaps.some((g) => g.patientId === patient.id)) continue;
            const missing: C.IncompletePatient["missing"] = [];
            if (patient.sex === "unknown") missing.push("sex");
            if (patient.date_of_birth == null) missing.push("date_of_birth");
            if (missing.length === 0) continue;
            items.push({ id: null, patient_id: patient.id, number: patient.number, full_name: patient.full_name, missing, file_name: null, sheet: null, row: null, imported_at: null });
          }
          return reply({ items } satisfies C.IncompleteList);
        }),

      listPatientDuplicates: (opts) =>
        respond(S.duplicateList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const now = clock();
          const side = (p: FakePatient): C.DuplicateSide => ({ id: p.id, number: p.number, full_name: p.full_name, sex: p.sex, age_years: ageYears(p.date_of_birth, now) });
          const items: C.PossibleDuplicate[] = [];
          for (const flag of state.patientDuplicates ?? []) {
            const mine = clinicPatients(caller);
            const signup = mine.find((p) => p.id === flag.patient_id);
            const candidate = mine.find((p) => p.id === flag.candidate_id);
            if (flag.clinic_id !== caller.clinic.id || flag.dismissed || signup === undefined || candidate === undefined) continue;
            items.push({ id: flag.id, reason: flag.reason, flagged_at: flag.flagged_at, patient: side(signup), candidate: side(candidate) });
          }
          items.sort((a, b) => b.flagged_at.localeCompare(a.flagged_at));
          return reply({ items: items.slice(0, 200) } satisfies C.DuplicateList);
        }),

      dismissPatientDuplicate: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const flag = (state.patientDuplicates ?? []).find((f) => f.id === id && f.clinic_id === caller.clinic.id && !f.dismissed);
          if (flag === undefined) {
            return notFound;
          }
          flag.dismissed = true;
          return reply(undefined);
        }),

      mergePatient: (id, into, opts) =>
        respond(S.merged, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const signup = state.patients.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          const keeper = state.patients.find((p) => p.id === into.into_patient_id && p.clinic_id === caller.clinic.id);
          if (signup === undefined || keeper === undefined) {
            return notFound;
          }
          if (signup.id === keeper.id) {
            return invalid("into_patient_id", "must be another patient");
          }
          if (signup.status === "merged" || keeper.status === "merged") {
            return refuse(409, "conflict", "that record was already merged");
          }
          const flags = (state.patientDuplicates ?? []).filter((f) => f.clinic_id === caller.clinic.id && f.patient_id === signup.id);
          if (flags.length === 0) {
            return invalid("patient", "only a self-registered record can be merged into another");
          }
          if (hasClinicalOrBilling(state, signup)) {
            return refuse(409, "conflict", "the self-registered record already has clinical or billing records; it can't be merged");
          }
          const moved = state.appointments.filter((a) => a.patient_id === signup.id);
          for (const a of moved) a.patient_id = keeper.id;
          for (const t of state.queueTokens) if (t.patient_id === signup.id) t.patient_id = keeper.id;
          if (keeper.email == null) keeper.email = signup.email ?? null;
          signup.status = "merged";
          for (const f of flags) f.dismissed = true;
          return reply({ patient_id: keeper.id, appointments_moved: moved.length } satisfies C.Merged);
        }),

      listRecordShares: (id, opts) =>
        respond(S.recordShares, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.patients.some((p) => p.id === id && p.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          const now = clock().getTime();
          const items = recordShares
            .filter((r) => r.patient_id === id && r.clinic_id === caller.clinic.id)
            .map((r) => ({
              id: r.id,
              created_at: r.created_at,
              expires_at: r.expires_at,
              ...(r.opened_at === undefined ? {} : { opened_at: r.opened_at }),
              open_count: r.open_count,
              record_types: r.record_types,
              state: Date.parse(r.expires_at) <= now ? "expired" : r.state,
            }))
            .reverse();
          return reply({ items } satisfies C.RecordShares);
        }),

      createRecordShare: (id, input, opts) =>
        respond(S.recordShare, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.patients.some((p) => p.id === id && p.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          const life = { "1h": 1, "24h": 24, "7d": 168 }[input.expires_in];
          const kinds = input.record_types;
          if (life === undefined) {
            return invalid("expires_in", "must be 1h, 24h or 7d");
          }
          if (kinds.length < 1 || kinds.length > 3 || new Set(kinds).size !== kinds.length || kinds.some((k) => k !== "chart" && k !== "xrays" && k !== "bills")) {
            return invalid("record_types", "give one to three of chart, xrays, bills");
          }
          const granted = caller.membership.role.permissions;
          for (const kind of kinds) {
            if (!hasPermission(granted, kind === "bills" ? "billing.read" : "clinical.read")) {
              return refuse(403, "forbidden", "You don't have permission to do that.");
            }
          }
          const now = clock();
          const made = {
            id: fakeUuid(random, now),
            created_at: now.toISOString(),
            expires_at: new Date(now.getTime() + life * 3_600_000).toISOString(),
            opened_at: null,
            open_count: 0,
            record_types: kinds,
            state: "usable",
            patient_id: id,
            clinic_id: caller.clinic.id,
          };
          const token = random.hex(32);
          recordShares.push({ ...made, token });
          return reply({ id: made.id, token, pin: String(random.int(100_000, 999_999)), expires_at: made.expires_at, record_types: kinds } satisfies C.RecordShare);
        }),

      setPatientTags: (id, tags, opts) =>
        respond(S.patientTags, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.patients.some((p) => p.id === id && p.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          const cleaned = [...new Set(tags.map((t) => t.trim().toLowerCase()))];
          if (cleaned.some((t) => t.length < 1 || t.length > 40) || cleaned.length > 10) {
            return refuse(422, "invalid_tags", "a tag must be 1 to 40 characters and a patient has at most 10");
          }
          patientTagSets.set(id, cleaned);
          return reply({ tags: cleaned } satisfies C.PatientTags);
        }),

      listPatientTags: (opts) =>
        respond(S.tagCounts, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const counts = new Map<string, number>();
          for (const p of state.patients) {
            if (p.clinic_id !== caller.clinic.id) continue;
            for (const t of patientTagSets.get(p.id) ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
          }
          const items = [...counts].map(([tag, patients]) => ({ tag, patients })).sort((a, b) => b.patients - a.patients || a.tag.localeCompare(b.tag)).slice(0, 100);
          return reply({ items } satisfies C.TagCounts);
        }),

      setPatientLegalHold: (id, hold, opts) =>
        respond(S.legalHold, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.patients.some((p) => p.id === id && p.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          if (!hold.held) {
            legalHolds.delete(id);
            return reply({ held: false, reason: null, since: null } satisfies C.LegalHold);
          }
          const reason = (hold.reason ?? "").trim();
          if (reason.length < 3 || reason.length > 300) {
            return invalid("reason", "must be 3 to 300 characters");
          }
          const first = legalHolds.get(id);
          const since = first?.since ?? clock().toISOString();
          legalHolds.set(id, { reason, since });
          return reply({ held: true, reason, since } satisfies C.LegalHold);
        }),

      dismissIncompletePatient: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const gap = patientGaps.find((g) => g.id === id && g.clinicId === caller.clinic.id);
          if (gap === undefined) {
            return notFound;
          }
          gap.dismissed = true;
          return reply(undefined);
        }),

      getClinicalFlags: (id, opts) =>
        respond(S.clinicalFlags, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const detailsAllowed = hasPermission(caller.membership.role.permissions, "clinical.read");
          const allergies = state.allergies
            .filter((a) => a.clinic_id === caller.clinic.id && a.patient_id === id && a.status === "active")
            .sort((a, b) => Number(b.severity === "severe") - Number(a.severity === "severe"));
          const conditions = state.conditions.filter(
            (c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.status === "active" && c.flagged,
          );
          return reply({
            allergies: detailsAllowed ? allergies.map(wireAllergy) : [],
            allergy_count: allergies.length,
            conditions: detailsAllowed ? conditions.map(wireCondition) : [],
            condition_count: conditions.length,
            severe_allergy: allergies.some((a) => a.severity === "severe"),
            details_hidden: !detailsAllowed,
            allergies_reviewed: allergies.length > 0 ? "has_allergies" : (clinicPatients(caller).find((p) => p.id === id)?.allergies_reviewed ?? "unknown"),
          } satisfies C.ClinicalFlags);
        }),

      listAllergies: (id, opts) =>
        respond(S.allergyList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const items = state.allergies
            .filter((a) => a.clinic_id === caller.clinic.id && a.patient_id === id)
            .sort((a, b) => Number(b.severity === "severe") - Number(a.severity === "severe") || b.created_at.localeCompare(a.created_at))
            .map(wireAllergy);
          return reply({ items } satisfies C.AllergyList);
        }),

      addAllergy: (id, input, opts) =>
        respond(S.allergy, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const substance = (input.substance ?? "").trim();
          if (substance.length < 1 || substance.length > 200) {
            return invalid("substance", "must be 1 to 200 characters");
          }
          const severityParsed = S.severity.safeParse(input.severity ?? "moderate");
          if (!severityParsed.success) {
            return invalid("severity", "must be mild, moderate or severe");
          }
          const sourceParsed = S.clinicalSource.safeParse(input.source ?? "clinician");
          if (!sourceParsed.success) {
            return invalid("source", "must be clinician, assistant, patient or import");
          }
          const now = clock().toISOString();
          const record: FakeAllergy = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: id,
            substance,
            reaction: input.reaction ?? null,
            severity: severityParsed.data,
            status: "active",
            source: sourceParsed.data,
            code: input.code ?? null,
            verified_by: caller.membership.id,
            created_at: now,
            updated_at: now,
          };
          state.allergies.push(record);
          return reply(wireAllergy(record) satisfies C.Allergy);
        }),

      editAllergy: (id, allergyIdValue, input, opts) =>
        respond(S.allergy, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.allergies.find((a) => a.id === allergyIdValue && a.patient_id === id && a.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (input.substance != null) {
            const substance = input.substance.trim();
            if (substance.length < 1 || substance.length > 200) {
              return invalid("substance", "must be 1 to 200 characters");
            }
            found.substance = substance;
          }
          if (input.severity != null) {
            const severityParsed = S.severity.safeParse(input.severity);
            if (!severityParsed.success) {
              return invalid("severity", "must be mild, moderate or severe");
            }
            found.severity = severityParsed.data;
          }
          if (input.status != null) {
            const statusParsed = S.clinicalStatus.safeParse(input.status);
            if (!statusParsed.success) {
              return invalid("status", "must be active, resolved or entered_in_error");
            }
            found.status = statusParsed.data;
          }
          if (input.reaction !== undefined) {
            found.reaction = input.reaction === "" ? null : input.reaction;
          }
          found.updated_at = clock().toISOString();
          return reply(wireAllergy(found) satisfies C.Allergy);
        }),

      listConditions: (id, opts) =>
        respond(S.conditionList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const items = state.conditions
            .filter((c) => c.clinic_id === caller.clinic.id && c.patient_id === id)
            .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || b.created_at.localeCompare(a.created_at))
            .map(wireCondition);
          return reply({ items } satisfies C.ConditionList);
        }),

      addCondition: (id, input, opts) =>
        respond(S.condition, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const displayText = (input.display_text ?? "").trim();
          if (displayText.length < 1 || displayText.length > 300) {
            return invalid("display_text", "must be 1 to 300 characters");
          }
          const now = clock().toISOString();
          const record: FakeCondition = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: id,
            display_text: displayText,
            flagged: input.flagged ?? false,
            status: "active",
            source: S.clinicalSource.catch("clinician").parse(input.source ?? "clinician"),
            code: input.code ?? null,
            note: input.note ?? null,
            onset: input.onset ?? null,
            verified_by: caller.membership.id,
            visit_id: input.visit_id ?? null,
            created_at: now,
            updated_at: now,
          };
          state.conditions.push(record);
          return reply(wireCondition(record) satisfies C.Condition);
        }),

      listConsents: (id, opts) =>
        respond(S.consentList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const items = (state.consents ?? [])
            .filter((c) => c.clinic_id === caller.clinic.id && c.patient_id === id)
            .sort((a, b) => b.given_at.localeCompare(a.given_at))
            .map(wireConsent);
          return reply({ items } satisfies C.ConsentList);
        }),

      recordConsent: (id, input, opts) =>
        respond(S.consent, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const purpose = S.consentPurpose.safeParse(input.purpose);
          if (!purpose.success) {
            return invalid("purpose", "unknown value");
          }
          const method = S.consentMethod.safeParse(input.method);
          if (!method.success) {
            return invalid("method", "unknown value");
          }
          const version = input.notice_version ?? "v1 2026-10";
          if (version.length < 1 || version.length > 40 || version !== version.trim()) {
            return invalid("notice_version", "must be 1 to 40 characters, without spaces at either end");
          }
          const note = (input.note ?? "").trim();
          if (note.length > 500) {
            return invalid("note", "must be at most 500 characters of plain text");
          }
          const signature = input.signature_attachment_id ?? null;
          if (signature !== null) {
            const file = state.attachments.find((a) => a.id === signature && a.clinic_id === caller.clinic.id);
            if (file === undefined) {
              return notFound;
            }
            if (file.kind !== "consent" || file.patient_id !== id) {
              return invalid("signature_attachment_id", "must be a consent file of the patient");
            }
          }
          const consents = (state.consents ??= []);
          if (consents.some((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.purpose === purpose.data && c.status === "given")) {
            return refuse(409, "conflict", "this patient already has an active consent for that purpose; withdraw it first");
          }
          const now = clock().toISOString();
          const record: FakeConsent = {
            id: S.consentId.parse(fakeUuid(random, clock())),
            clinic_id: caller.clinic.id,
            patient_id: id,
            purpose: purpose.data,
            notice_version: version,
            given_at: input.given_at ?? now,
            method: method.data,
            recorded_by: caller.user.display_name,
            status: "given",
            ...(note === "" ? {} : { note }),
            ...(signature === null ? {} : { signature_attachment_id: signature }),
          };
          consents.push(record);
          return reply(wireConsent(record) satisfies C.Consent);
        }),

      setConsentSignature: (patient, consentId, input, opts) =>
        respond(S.consent, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = (state.consents ?? []).find((c) => c.id === consentId && c.patient_id === patient && c.clinic_id === caller.clinic.id);
          if (found === undefined || !clinicPatients(caller).some((p) => p.id === patient)) {
            return notFound;
          }
          if (found.status === "withdrawn") {
            return refuse(409, "consent_withdrawn", "this consent was withdrawn, so it can't take a signature");
          }
          const file = state.attachments.find((a) => a.id === input.signature_attachment_id && a.clinic_id === caller.clinic.id);
          if (file === undefined) {
            return notFound;
          }
          if (file.kind !== "consent" || file.patient_id !== patient) {
            return invalid("signature_attachment_id", "must be a consent file of the patient");
          }
          if (found.signature_attachment_id === undefined || found.signature_attachment_id === null) {
            found.signature_attachment_id = input.signature_attachment_id;
          } else if (found.signature_attachment_id !== input.signature_attachment_id) {
            return refuse(409, "signature_already_set", "this consent already has a different signature");
          }
          return reply(wireConsent(found) satisfies C.Consent);
        }),

      withdrawConsent: (id, input, opts) =>
        respond(S.consent, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = (state.consents ?? []).find((c) => c.id === id && c.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const method = S.consentMethod.safeParse(input.method);
          if (!method.success) {
            return invalid("method", "unknown value");
          }
          if (found.status === "withdrawn") {
            return refuse(409, "conflict", "that consent was already withdrawn");
          }
          found.status = "withdrawn";
          found.withdrawn_at = clock().toISOString();
          found.withdrawn_by = caller.user.display_name;
          found.withdrawn_method = method.data;
          const note = (input.note ?? "").trim();
          if (note !== "") {
            found.withdrawal_note = note;
          }
          return reply(wireConsent(found) satisfies C.Consent);
        }),

      getPatientNotes: (id, opts) =>
        respond(S.patientNotes, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const stored = (state.summaryNotes ?? []).find((s) => s.clinic_id === caller.clinic.id && s.patient_id === id);
          const visitNotes = state.notes
            .filter((n) => n.clinic_id === caller.clinic.id && !isReplaced(state, n.id))
            .flatMap((n): C.VisitNote[] => {
              const visit = state.visits.find((v) => v.id === n.visit_id && v.patient_id === id);
              const author = memberRefOf(state, n.author_membership_id);
              if (visit === undefined || author === undefined) {
                return [];
              }
              return [
                {
                  id: n.id,
                  visit_id: n.visit_id,
                  visit_number: visit.number,
                  kind: n.kind,
                  status: n.status,
                  sections: n.sections,
                  author,
                  signed_at: n.signed_at ?? null,
                  created_at: n.created_at,
                  updated_at: n.updated_at,
                  row_version: 1,
                  addenda_count: n.addenda.length,
                },
              ];
            })
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
          const summary = stored === undefined ? null : wireSummary(stored, state);
          return reply({ summary, visit_notes: visitNotes } satisfies C.PatientNotes);
        }),

      savePatientSummaryNote: (id, content, expectedVersion, opts) =>
        respond(S.summaryNote, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (/<[A-Za-z/!?]|!\[|\]\(|`/.test(content.body)) {
            return refuse(400, "invalid_request", "body: use only headings, lists, bold and italic; no HTML, links, images or code");
          }
          const summaries = (state.summaryNotes ??= []);
          const found = summaries.find((s) => s.clinic_id === caller.clinic.id && s.patient_id === id);
          if (expectedVersion !== undefined && expectedVersion !== (found?.row_version ?? 0)) {
            return refuse(412, "stale_version", "The note changed since you read it.");
          }
          const body = content.body.trim();
          const now = clock().toISOString();
          let record = found;
          if (record === undefined) {
            record = { clinic_id: caller.clinic.id, patient_id: id, body, row_version: 1, updated_at: now, updated_by_membership_id: caller.membership.id };
            summaries.push(record);
          } else if (record.body !== body) {
            record.body = body;
            record.row_version += 1;
            record.updated_at = now;
            record.updated_by_membership_id = caller.membership.id;
          }
          return reply(wireSummary(record, state) satisfies C.SummaryNote);
        }),

      getTimeline: (id, opts) =>
        respond(S.timeline, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const events: C.TimelineEvent[] = [];
          for (const v of state.visits.filter((entry) => entry.clinic_id === caller.clinic.id && entry.patient_id === id)) {
            const clinician = memberRefOf(state, v.clinician_membership_id);
            events.push({
              id: v.id,
              kind: "visit",
              at: v.started_at,
              title: v.number,
              detail: v.chief_complaint ?? null,
              status: v.status,
              by: clinician ?? null,
              visit_id: v.id,
              amount_paise: null,
            });
          }
          for (const n of state.notes.filter((entry) => entry.clinic_id === caller.clinic.id && entry.status === "signed" && !isReplaced(state, entry.id))) {
            const parentVisit = state.visits.find((v) => v.id === n.visit_id && v.patient_id === id);
            if (parentVisit === undefined) {
              continue;
            }
            const author = memberRefOf(state, n.author_membership_id);
            events.push({
              id: n.id,
              kind: "note",
              at: n.signed_at ?? n.created_at,
              title: `${n.kind} note`,
              detail: n.sections.assessment ?? n.sections.subjective ?? null,
              status: n.status,
              by: author ?? null,
              visit_id: n.visit_id,
              amount_paise: null,
            });
          }
          for (const p of state.procedures.filter(
            (entry) => entry.clinic_id === caller.clinic.id && entry.patient_id === id && entry.status !== "entered_in_error",
          )) {
            const clinician = memberRefOf(state, p.clinician_membership_id);
            events.push({
              id: p.id,
              kind: "procedure",
              at: p.performed_at ?? p.created_at,
              title: p.name,
              detail: p.tooth == null ? null : `Tooth ${String(p.tooth)}`,
              status: p.status,
              by: clinician ?? null,
              visit_id: p.visit_id,
              amount_paise: p.price_paise ?? null,
            });
          }
          for (const a of state.attachments.filter((entry) => entry.clinic_id === caller.clinic.id && entry.patient_id === id)) {
            events.push({
              id: a.id,
              kind: "attachment",
              at: a.created_at,
              title: a.kind,
              detail: a.caption ?? null,
              status: null,
              by: null,
              visit_id: a.visit_id ?? null,
              amount_paise: null,
            });
          }
          events.sort((a, b) => b.at.localeCompare(a.at));
          return reply({ items: events } satisfies C.Timeline);
        }),

      getPatientHistory: (id, before, opts) =>
        respond(S.patientHistory, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const clinic = caller.clinic.id;
          const money = hasPermission(caller.membership.role.permissions, "billing.read");
          const all = state.visits
            .filter((v) => v.clinic_id === clinic && v.patient_id === id)
            .sort((a, b) => (a.started_at === b.started_at ? b.id.localeCompare(a.id) : b.started_at.localeCompare(a.started_at)));
          const [at, lastId] = before === undefined ? [undefined, undefined] : before.split("~");
          const after = at === undefined ? all : all.filter((v) => v.started_at < at || (v.started_at === at && v.id < (lastId ?? "")));
          const page = after.slice(0, 200);
          const last = page.at(-1);
          const firstLine = (sections: Partial<Record<string, string | null | undefined>>): string | null => {
            for (const key of ["subjective", "objective", "assessment", "plan"]) {
              for (const raw of (sections[key] ?? "").split("\n")) {
                const line = raw.replace(/^\[\d{2}:\d{2}\]\s*/, "").replace(/^(?:[-*]|#{1,3})\s+/, "").trim();
                if (line !== "") return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line;
              }
            }
            return null;
          };
          const file = (a: FakeAttachment): C.HistoryFile => ({ id: a.id, kind: a.kind, mime_type: a.mime_type, label: a.label ?? null, created_at: a.created_at });
          const visits = page.map((v): C.HistoryVisit => {
            const notes = state.notes.filter((n) => n.visit_id === v.id && n.status === "signed" && !isReplaced(state, n.id));
            const teeth: C.HistoryTooth[] = state.chartEntries
              .filter((c) => c.visit_id === v.id && c.finding !== "sound")
              .map((c) => {
                const wired = wireChartEntry(c, state);
                const work = wired.elsewhere ? "elsewhere" : wired.in_progress ? "in_progress" : wired.status === "planned" ? "planned" : c.procedure != null || ["filled", "crown", "root_canal", "implant"].includes(c.finding) ? "done" : "found";
                return { tooth: c.tooth, finding: c.finding, procedure_key: c.procedure ?? null, label: wired.procedure?.label ?? null, work };
              });
            const procedures = state.procedures.filter((p) => p.visit_id === v.id && p.status !== "entered_in_error");
            for (const p of procedures) {
              if (p.tooth != null && !teeth.some((t) => t.tooth === p.tooth && t.label === p.name)) {
                const twice = teeth.findIndex((t) => t.tooth === p.tooth && t.work === "done" && (t.label == null || p.name.toLowerCase().includes(t.label.toLowerCase())));
                if (twice >= 0) teeth.splice(twice, 1);
                teeth.push({ tooth: p.tooth, finding: null, procedure_key: null, label: p.name, work: p.status === "planned" ? "planned" : "done" });
              }
            }
            const files = state.attachments.filter((a) => a.visit_id === v.id);
            const images = files.filter((a) => a.kind === "photo" || a.kind === "xray");
            const ended = v.ended_at ?? "9999";
            const medicines = [
              ...new Set(
                state.prescriptions
                  .filter((rx) => rx.patient_id === id && rx.status !== "cancelled")
                  .filter((rx) => (rx.encounter_id != null ? rx.encounter_id === v.id : (rx.issued_at ?? rx.created_at) >= v.started_at && (rx.issued_at ?? rx.created_at) <= ended))
                  .flatMap((rx) => rx.items.map((i) => i.drug_name ?? "")),
              ),
            ].filter((name) => name !== "");
            const bills = state.invoices
              .filter((i) => i.encounter_id === v.id && i.status === "issued")
              .map((i) => {
                const wired = wireInvoice(i, state, true);
                return { id: i.id, number: i.number ?? null, status: i.status, total_paise: wired.total_paise, paid_paise: wired.paid_paise };
              });
            const clinician = memberRefOf(state, v.clinician_membership_id);
            return {
              id: v.id,
              number: v.number,
              status: v.status,
              started_at: v.started_at,
              ended_at: v.ended_at ?? null,
              clinician: clinician ?? { id: v.clinician_membership_id, name: "" },
              chief_complaint: v.chief_complaint ?? null,
              teeth,
              images: images.slice(0, 4).map(file),
              image_count: images.length,
              note_first_line: notes.length === 0 ? null : firstLine(notes[0]?.sections ?? {}),
              medicines,
              ...(money ? { bills } : {}),
              plans: state.plans.filter((p) => p.visit_id === v.id).map((p) => ({ id: p.id, title: p.title, status: p.status })),
              counts: {
                notes: notes.length,
                recordings: files.filter((a) => a.kind === "audio").length,
                files: files.filter((a) => a.kind !== "audio" && a.kind !== "consent").length,
                procedures: procedures.length,
              },
            };
          });
          const loose = before === undefined
            ? state.attachments
                .filter((a) => a.clinic_id === clinic && a.patient_id === id && a.visit_id == null && !["audio", "consent", "payment_proof"].includes(a.kind))
                .sort((a, b) => b.created_at.localeCompare(a.created_at))
                .slice(0, 50)
                .map(file)
            : [];
          return reply({
            visits,
            loose_files: loose,
            ...(after.length > page.length && last !== undefined ? { next_cursor: `${last.started_at}~${last.id}` } : {}),
          } satisfies C.PatientHistory);
        }),

      listVisits: (id, opts) =>
        respond(S.visitList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const items = state.visits
            .filter((v) => v.clinic_id === caller.clinic.id && v.patient_id === id)
            .sort((a, b) => b.started_at.localeCompare(a.started_at))
            .flatMap((v) => {
              const wired = wireVisit(v, state);
              return wired === undefined ? [] : [wired];
            });
          return reply({ items } satisfies C.VisitList);
        }),

      getVisit: (id, opts) =>
        respond(S.visitDetail, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const wiredVisit = wireVisit(found, state);
          if (wiredVisit === undefined) {
            return notFound;
          }
          const notes = state.notes
            .filter((n) => n.visit_id === id && !isReplaced(state, n.id))
            .flatMap((n) => {
              const wired = wireNote(n, state);
              return wired === undefined ? [] : [wired];
            });
          const observations = state.observations.filter((o) => o.visit_id === id).map(wireObservation);
          const procedures = state.procedures
            .filter((p) => p.visit_id === id)
            .flatMap((p) => {
              const wired = wireProcedure(p, state);
              return wired === undefined ? [] : [wired];
            });
          const chart_entries = state.chartEntries.filter((c) => c.visit_id === id).map((c) => wireChartEntry(c, state));
          const attachments = state.attachments.filter((a) => a.visit_id === id).map(wireAttachment);
          return reply({ visit: wiredVisit, notes, observations, procedures, chart_entries, attachments } satisfies C.VisitDetail);
        }),

      startVisit: (patientIdValue, input, opts) =>
        respond(S.visit, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === patientIdValue)) {
            return notFound;
          }
          if (input.appointment_id != null) {
            const clash = state.visits.some(
              (v) => v.clinic_id === caller.clinic.id && v.appointment_id === input.appointment_id,
            );
            // One visit per appointment, open or closed (the unique index on visits.appointment_id).
            if (clash) {
              return refuse(409, "conflict", "that appointment already has a visit");
            }
          }
          const now = clock();
          const number = `V-${String(1 + state.visits.filter((v) => v.clinic_id === caller.clinic.id).length)}`;
          const record: FakeVisit = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            patient_id: patientIdValue,
            clinician_membership_id: caller.membership.id,
            number,
            appointment_id: input.appointment_id ?? null,
            chief_complaint: input.chief_complaint ?? null,
            status: "open",
            started_at: now.toISOString(),
            ended_at: null,
          };
          state.visits.push(record);
          const wired = wireVisit(record, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Visit);
        }),

      closeVisit: (id, opts) =>
        respond(S.visit, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status === "closed") {
            return refuse(409, "conflict", "That visit is already closed.");
          }
          closeFakeVisit(caller, found);
          const wired = wireVisit(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Visit);
        }),

      closeVisitWith: (id, input, opts) =>
        respond(S.closedVisit, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const wrap = checkWrapUp(caller, input);
          if ("ok" in wrap) {
            return wrap;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status === "closed") {
            return refuse(409, "visit_closed", "That visit is already closed.");
          }
          const made = applyWrapUp(caller, found, wrap);
          closeFakeVisit(caller, found, input.queue_status ?? "done");
          const wired = wireVisit(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply({ ...wired, follow_up: made.follow_up, invoice: made.invoice } satisfies C.ClosedVisit);
        }),

      finishVisit: (id, input, opts) =>
        respond(S.finishedVisit, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const body = input ?? {};
          if (body.prescription != null && !hasPermission(caller.membership.role.permissions, "prescriptions.issue")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const wrap = checkWrapUp(caller, body);
          if ("ok" in wrap) {
            return wrap;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status === "closed") {
            return refuse(409, "visit_closed", "That visit is already closed.");
          }
          let issued: C.IssuedPrescription | null = null;
          let shared: C.ShareLink | null = null;
          if (body.prescription != null) {
            const draft = state.prescriptions.find((rx) => rx.id === body.prescription?.id && rx.clinic_id === caller.clinic.id);
            if (draft === undefined) {
              return notFound;
            }
            const share = body.prescription.share === undefined || body.prescription.share === null ? undefined : checkShare(body.prescription.share);
            if (share !== undefined && "ok" in share) {
              return share;
            }
            const result = await api.issuePrescription(
              S.prescriptionId.parse(draft.id),
              {
                ...(body.prescription.override_reason == null ? {} : { override_reason: body.prescription.override_reason }),
                notify_patient: body.prescription.notify_patient ?? true,
              },
              opts,
            );
            if (!result.ok) {
              return result.error.alerts === undefined
                ? refuse(result.error.status, result.error.code, result.error.message)
                : { ok: false, status: 409, body: { code: result.error.code, alerts: result.error.alerts } };
            }
            issued = result.value;
            if (body.prescription.share != null) {
              const made = await api.createShareLinkWith(S.prescriptionId.parse(draft.id), body.prescription.share, opts);
              if (made.ok) {
                shared = made.value;
              }
            }
          }
          const signed: string[] = [];
          const unsigned: string[] = [];
          for (const note of state.notes.filter((n) => n.visit_id === found.id && n.clinic_id === caller.clinic.id && n.status === "draft")) {
            const hasContent = [note.sections.subjective, note.sections.objective, note.sections.assessment, note.sections.plan].some(
              (section) => section != null && section.trim() !== "",
            );
            if (body.sign_notes !== false && note.author_membership_id === caller.membership.id && hasContent) {
              const now = clock().toISOString();
              note.status = "signed";
              note.signed_at = now;
              note.updated_at = now;
              signed.push(note.id);
            } else {
              unsigned.push(note.id);
            }
          }
          const made = applyWrapUp(caller, found, wrap);
          closeFakeVisit(caller, found, body.queue_status ?? "done");
          const wired = wireVisit(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply({
            visit: wired,
            signed_note_ids: signed,
            unsigned_note_ids: unsigned,
            prescription: issued,
            share: shared,
            follow_up: made.follow_up,
            invoice: made.invoice,
          } satisfies C.FinishedVisit);
        }),

      shareVisit: (id, input, opts) =>
        respond(S.visitLink, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const share = checkShare(input);
          if ("ok" in share) {
            return share;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const now = clock();
          const link: FakeShareLink = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            prescription_id: null,
            encounter_id: found.id,
            channel: share.channel,
            token: random.hex(32),
            pin: String(random.int(100_000, 999_999)),
            created_at: now.toISOString(),
            expires_at: new Date(now.getTime() + share.hours * 3_600_000).toISOString(),
            failed_attempts: 0,
            locked: false,
          };
          state.shareLinks.push(link);
          return reply({ id: link.id, token: link.token, pin: link.pin, expires_at: link.expires_at, channel: share.channel } satisfies C.VisitLink);
        }),

      previewVisitPatientMessage: (id, input, opts) =>
        respond(S.messagePreview, opts?.signal, async () => {
          const reader = await inClinic("clinical.read");
          if (!isCaller(reader)) {
            return reader;
          }
          const caller = await inClinic("patients.contact");
          if (!isCaller(caller)) {
            return caller;
          }
          const unknown = (input.sections ?? []).find((s) => !isSection(s));
          if (unknown !== undefined) {
            return invalid("sections", "unknown section");
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          const patient = found === undefined ? undefined : state.patients.find((p) => p.id === found.patient_id);
          if (found === undefined || patient === undefined) {
            return notFound;
          }
          if (found.status !== "closed") {
            return refuse(409, "visit_open", "Finish the visit first.");
          }
          if (patient.phone == null) {
            return refuse(409, "no_phone", "This patient has no mobile number.");
          }
          // Mints nothing: a stand-in link and PIN as long as real ones.
          const url = `https://${caller.clinic.host}/shared/${"x".repeat(43)}`;
          return reply({ text: fakeSummaryText(caller.clinic.name, found.number, url, "XXXXXX", input.sections) } satisfies C.MessagePreview);
        }),

      handOffVisitPatientMessage: (id, input, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const reader = await inClinic("clinical.read");
          if (!isCaller(reader)) {
            return reader;
          }
          const caller = await inClinic("patients.contact");
          if (!isCaller(caller)) {
            return caller;
          }
          const version = input.template_version?.trim();
          if (version !== undefined && (version === "" || version.length > 40)) {
            return invalid("template_version", "1 to 40 characters");
          }
          if (!state.visits.some((v) => v.id === id && v.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          const prefs = memberPrefs(state, caller.membership.id);
          const today = clock().toISOString().slice(0, 10);
          prefs.handoffs += 1;
          if (prefs.last_handoff_on !== today) {
            prefs.handoff_days += 1;
          }
          prefs.last_handoff_on = today;
          return reply(undefined);
        }),

      getMessagePrefs: (opts) =>
        respond(S.messagePrefs, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wirePrefs(memberPrefs(state, caller.membership.id)));
        }),

      saveMessagePrefs: (input, opts) =>
        respond(S.messagePrefs, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (input.sections.some((s) => !isSection(s))) {
            return invalid("sections", "unknown section");
          }
          const prefs = memberPrefs(state, caller.membership.id);
          prefs.sections = S.MESSAGE_SECTIONS.filter((s) => input.sections.includes(s));
          return reply(wirePrefs(prefs));
        }),

      getUiPrefs: (opts) =>
        respond(S.uiPrefs, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wireUiPrefs(state.uiPrefs?.[caller.membership.id]));
        }),

      saveUiPrefs: (input, opts) =>
        respond(S.uiPrefs, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (input.present_style != null && !UI_STYLES.includes(input.present_style)) {
            return invalid("present_style", "unknown style");
          }
          if (input.history_view != null && !UI_VIEWS.includes(input.history_view)) {
            return invalid("history_view", "unknown view");
          }
          state.uiPrefs ??= {};
          const row = (state.uiPrefs[caller.membership.id] ??= { present_style: null, history_view: null });
          row.present_style = input.present_style ?? row.present_style;
          row.history_view = input.history_view ?? row.history_view;
          return reply(wireUiPrefs(row));
        }),

      getOfferSettings: (opts) =>
        respond(S.offerSettings, opts?.signal, async () => {
          const caller = await inClinicWithAny("settings.manage", "offers.give");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(state.offerSettings?.[caller.clinic.id] ?? DEFAULT_OFFER_SETTINGS);
        }),

      saveOfferSettings: (input, opts) =>
        respond(S.offerSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const problem = offerSettingsProblem(input);
          if (problem !== null) {
            return invalid(problem.field, problem.message);
          }
          state.offerSettings ??= {};
          state.offerSettings[caller.clinic.id] = input;
          return reply(input);
        }),

      getVisitOffers: (id, opts) =>
        respond(S.visitOffers, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          return reply(visitOffersBody(state, caller.clinic.id, id, caller.membership.role.key === "owner"));
        }),

      issueVisitOffers: (id, input, opts) =>
        respond(S.visitOffers, opts?.signal, async () => {
          const reader = await inClinic("clinical.read");
          if (!isCaller(reader)) {
            return reader;
          }
          const caller = await inClinic("offers.give");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "closed") {
            return refuse(409, "visit_open", "Finish the visit first.");
          }
          const owner = caller.membership.role.key === "owner";
          const settings = state.offerSettings?.[caller.clinic.id] ?? DEFAULT_OFFER_SETTINGS;
          const presets = presetsFor(settings, owner);
          state.offerCodes ??= [];
          const live = (purpose: FakeOfferCode["purpose"]) => state.offerCodes?.find((c) => c.visit_id === id && c.purpose === purpose && !c.revoked);
          const validTo = (days: number) => new Date(clock().getTime() + days * 86_400_000).toISOString().slice(0, 10);
          if (input.patient_offer != null && live("patient_offer") === undefined) {
            if (!presets.offer_enabled) {
              return refuse(403, "forbidden", "Offers are switched off.");
            }
            const terms = offerTerms(input.patient_offer, presets);
            if ("field" in terms) {
              return invalid(terms.field, terms.message);
            }
            state.offerCodes.push({
              id: fakeUuid(random, clock()),
              clinic_id: caller.clinic.id,
              visit_id: id,
              patient_id: found.patient_id,
              code: makeCode(() => random.next()),
              purpose: "patient_offer",
              kind: terms.kind,
              value: terms.value,
              max_discount_paise: terms.kind === "percent_bps" ? (presets.offer_max_discount_paise ?? null) : null,
              valid_to: validTo(terms.days),
              revoked: false,
              used: false,
            });
          }
          if (input.referral === true && live("referral") === undefined) {
            if (!presets.referral_enabled) {
              return refuse(403, "forbidden", "Referral codes are switched off.");
            }
            state.offerCodes.push({
              id: fakeUuid(random, clock()),
              clinic_id: caller.clinic.id,
              visit_id: id,
              patient_id: found.patient_id,
              code: makeCode(() => random.next()),
              purpose: "referral",
              kind: presets.referral_kind,
              value: presets.referral_value,
              max_discount_paise: presets.referral_max_discount_paise,
              valid_to: validTo(presets.referral_valid_days),
              revoked: false,
              used: false,
            });
          }
          return reply(visitOffersBody(state, caller.clinic.id, id, owner));
        }),

      revokePromoCode: (id, input, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinicWithAny("offers.give", "settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.offerCodes?.find((c) => c.id === id && c.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.revoked) {
            return refuse(409, "already_revoked", "That code is already taken back.");
          }
          if (input.reason !== "undo" && input.reason !== "staff") {
            return invalid("reason", "undo or staff");
          }
          found.revoked = true;
          return reply(undefined);
        }),

      getOfferReport: (_query, opts) =>
        respond(S.offerReport, opts?.signal, async () => {
          const caller = await inClinic("analytics.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const mine = (state.offerCodes ?? []).filter((c) => c.clinic_id === caller.clinic.id);
          const today = clinicToday(caller.clinic);
          const purposes: string[] = ["patient_offer", "referral", "referrer_reward"];
          const by_purpose = purposes.map((purpose) => {
            const codes = mine.filter((c) => c.purpose === purpose);
            return { purpose, issued: codes.length, redeemed: codes.filter((c) => c.used).length, reversed: 0, discount_paise: 0, revenue_paise: 0 };
          });
          return reply({ from: today, to: today, by_purpose, new_patients_referred: 0, by_issuer: [] });
        }),

      getPatientOffers: (id, _invoiceId, opts) =>
        respond(S.patientOffers, opts?.signal, async () => {
          const caller = await inClinicWithAny("billing.read", "payments.collect");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = state.patients.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (patient === undefined) {
            return notFound;
          }
          const today = clock().toISOString().slice(0, 10);
          const codes = (state.offerCodes ?? [])
            .filter((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && !c.revoked && !c.used && c.valid_to >= today)
            .map((c) => ({ offer: wireCode(c), eligible: true }));
          return reply({ codes });
        }),

      applyInvoicePromo: (id, input, opts) =>
        respond(S.invoice, opts?.signal, async () => {
          const caller = await inClinicWithAny("billing.write", "payments.collect");
          if (!isCaller(caller)) {
            return caller;
          }
          const inv = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          const typed = input.code.replace(/[\s-]/g, "").toUpperCase();
          const code = (state.offerCodes ?? []).find((c) => c.clinic_id === caller.clinic.id && c.code.replace("-", "") === typed);
          if (inv === undefined || code === undefined) {
            return notFound;
          }
          if (inv.status !== "draft") {
            return refuse(409, "not_draft", "Only a draft bill can take a code.");
          }
          if (inv.promo != null) {
            return refuse(409, "bill_has_promo", "This bill already has a code.");
          }
          if (code.revoked) {
            return refuse(409, "promo_revoked", "That code was taken back.");
          }
          if (code.used) {
            return refuse(409, "promo_used", "That code was already used.");
          }
          if (code.valid_to < clock().toISOString().slice(0, 10)) {
            return refuse(409, "promo_expired", "That code has expired.");
          }
          if (code.patient_id !== inv.patient_id && code.purpose === "patient_offer") {
            return refuse(409, "promo_not_this_patient", "That code is for another patient.");
          }
          const total = computeInvoiceAmounts(inv.items).total_paise;
          const raw = code.kind === "percent_bps" ? Math.floor((total * code.value) / 10000) : code.value;
          inv.promo = { code_id: code.id, discount_paise: Math.min(raw, code.max_discount_paise ?? raw, total) };
          return reply(wireInvoice(inv, state, false));
        }),

      removeInvoicePromo: (id, opts) =>
        respond(S.invoice, opts?.signal, async () => {
          const caller = await inClinicWithAny("billing.write", "payments.collect");
          if (!isCaller(caller)) {
            return caller;
          }
          const inv = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          if (inv === undefined) {
            return notFound;
          }
          if (inv.status !== "draft") {
            return refuse(409, "not_draft", "Only a draft bill can lose a code.");
          }
          inv.promo = null;
          return reply(wireInvoice(inv, state, false));
        }),

      prepareVisitPatientMessage: (id, opts, input) =>
        respond(S.visitPatientMessage, opts?.signal, async () => {
          const reader = await inClinic("clinical.read");
          if (!isCaller(reader)) {
            return reader;
          }
          const caller = await inClinic("patients.contact");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          const patient = found === undefined ? undefined : state.patients.find((p) => p.id === found.patient_id);
          if (found === undefined || patient === undefined) {
            return notFound;
          }
          if (found.status !== "closed") {
            return refuse(409, "visit_open", "Finish the visit first.");
          }
          if (patient.phone == null) {
            return refuse(409, "no_phone", "This patient has no mobile number.");
          }
          const sections = input?.sections ?? undefined;
          if (sections != null) {
            if (sections.some((s) => !isSection(s))) {
              return invalid("sections", "unknown section");
            }
            // Send saves the ticks as the doctor's defaults.
            memberPrefs(state, caller.membership.id).sections = S.MESSAGE_SECTIONS.filter((s) => sections.includes(s));
          }
          const now = clock();
          const link: FakeShareLink = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            prescription_id: null,
            encounter_id: found.id,
            channel: "whatsapp",
            token: random.hex(32),
            pin: String(random.int(100_000, 999_999)),
            created_at: now.toISOString(),
            expires_at: new Date(now.getTime() + 7 * 24 * 3_600_000).toISOString(),
            failed_attempts: 0,
            locked: false,
          };
          state.shareLinks.push(link);
          const url = `https://${caller.clinic.host}/shared/${link.token}`;
          const greeting = `Hello from ${caller.clinic.name}!`;
          const warning = "This link opens your health record. Please don't forward it.";
          return reply({
            phone_e164: patient.phone,
            text: fakeSummaryText(caller.clinic.name, found.number, url, link.pin, sections),
            short_text: `${greeting} Your visit summary: ${url} PIN: ${link.pin}. ${warning}`,
            desktop_text: `${greeting}\n\n*Done today*\nVisit ${found.number}\n\nYour visit summary: ${url}\nPIN: ${link.pin}\n${warning}`,
            url,
            pin: link.pin,
            expires_at: link.expires_at,
            recipient: "patient",
          } satisfies C.VisitPatientMessage);
        }),

      openSharedRecords: (token, opts) =>
        respond(S.sharedRecords, opts?.signal, () => {
          const link = recordShares.find((r) => r.token === token);
          if (link === undefined) {
            return notFound;
          }
          if (new Date(link.expires_at) < clock()) {
            return refuse(410, "expired", "This link has expired.");
          }
          const patient = state.patients.find((p) => p.id === link.patient_id);
          const kinds = link.record_types;
          return reply({
            patient_name: patient?.full_name ?? "",
            expires_at: link.expires_at,
            record_types: kinds,
            ...(kinds.includes("chart")
              ? {
                  chart: state.chartEntries
                    .filter((c) => c.patient_id === link.patient_id && c.status === "current")
                    .map((c) => ({ effective_at: c.effective_at, finding: c.finding, surface: c.surface ?? null, tooth: c.tooth, note: c.note ?? null })),
                }
              : {}),
            ...(kinds.includes("xrays")
              ? {
                  xrays: state.attachments
                    .filter((a) => a.patient_id === link.patient_id && a.kind === "xray")
                    .map((a) => ({
                      id: a.id,
                      caption: a.caption ?? null,
                      label: a.label ?? null,
                      mime_type: a.mime_type,
                      taken_at: a.taken_at ?? a.created_at,
                      tooth: a.tooth ?? null,
                      url: `/api/v1/shared/${token}/records/xrays/${a.id}?sig=fake`,
                    })),
                }
              : {}),
            ...(kinds.includes("bills")
              ? {
                  bills: state.invoices
                    .filter((i) => i.patient_id === link.patient_id && i.status === "issued")
                    .map((i) => {
                      const wired = wireInvoice(i, state, true);
                      return { id: i.id, number: i.number ?? null, issued_at: i.issued_at ?? null, total_paise: wired.total_paise, paid_paise: wired.paid_paise };
                    }),
                }
              : {}),
          } satisfies C.SharedRecords);
        }),

      openSharedVisit: (token, opts) =>
        respond(S.visitSummary, opts?.signal, () => {
          const link = state.shareLinks.find((l) => l.token === token && l.encounter_id != null);
          const found = link === undefined ? undefined : state.visits.find((v) => v.id === link.encounter_id);
          if (link === undefined || found === undefined) {
            return notFound;
          }
          if (new Date(link.expires_at) < clock()) {
            return refuse(410, "expired", "This link has expired.");
          }
          if (link.locked) {
            return refuse(423, "locked", "This link is locked after too many wrong PINs.");
          }
          const clinic = state.clinics.find((c) => c.id === link.clinic_id);
          const patient = state.patients.find((p) => p.id === found.patient_id);
          const doctor = memberRefOf(state, found.clinician_membership_id);
          return reply({
            clinic_name: clinic?.name ?? "",
            patient_name: patient?.full_name ?? "",
            visit_number: found.number,
            visited_on: found.started_at.slice(0, 10),
            doctor_name: doctor?.name ?? null,
            treatments: state.procedures
              .filter((p) => p.visit_id === found.id && p.status === "done")
              .map((p) => ({ name: p.name, tooth: p.tooth ?? null })),
            follow_up_on: null,
            booking_path: null,
            booking_host: null,
            expires_at: link.expires_at,
          } satisfies C.VisitSummary);
        }),

      listMedicineSets: (opts) =>
        respond(S.savedMedicineSetList, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const perms = caller.membership.role.permissions;
          if (!hasPermission(perms, "prescriptions.issue") && !hasPermission(perms, "clinical.read")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          return reply({ items: medicineSetsOf(caller.clinic.id).map(wireMedicineSet) } satisfies C.MedicineSetList);
        }),

      createMedicineSet: (input, opts) =>
        respond(S.savedMedicineSet, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const checked = checkMedicineSet(input, caller.clinic.id, null);
          if ("ok" in checked) {
            return checked;
          }
          const now = clock().toISOString();
          const record: FakeMedicineSet = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            label: checked.label,
            items: checked.items,
            created_at: now,
            updated_at: now,
          };
          state.medicineSets = [...(state.medicineSets ?? []), record];
          return reply(wireMedicineSet(record) satisfies C.MedicineSet);
        }),

      updateMedicineSet: (id, input, opts) =>
        respond(S.savedMedicineSet, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = medicineSetsOf(caller.clinic.id).find((m) => m.id === id);
          if (found === undefined) {
            return notFound;
          }
          const checked = checkMedicineSet(input, caller.clinic.id, found.id);
          if ("ok" in checked) {
            return checked;
          }
          found.label = checked.label;
          found.items = checked.items;
          found.updated_at = clock().toISOString();
          return reply(wireMedicineSet(found) satisfies C.MedicineSet);
        }),

      deleteMedicineSet: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!medicineSetsOf(caller.clinic.id).some((m) => m.id === id)) {
            return notFound;
          }
          state.medicineSets = (state.medicineSets ?? []).filter((m) => m.id !== id);
          return { ok: true, body: undefined };
        }),

      createNote: (visitIdValue, content, opts) =>
        respond(S.note, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const parentVisit = state.visits.find((v) => v.id === visitIdValue && v.clinic_id === caller.clinic.id);
          if (parentVisit === undefined) {
            return notFound;
          }
          if (parentVisit.status === "closed") {
            return refuse(409, "conflict", "That visit is closed.");
          }
          const kindParsed = S.noteKind.safeParse(content.kind ?? "soap");
          if (!kindParsed.success) {
            return invalid("kind", "unknown note kind");
          }
          const now = clock().toISOString();
          const record: FakeNote = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            visit_id: visitIdValue,
            author_membership_id: caller.membership.id,
            kind: kindParsed.data,
            source: "typed",
            status: "draft",
            sections: {
              subjective: content.sections?.subjective ?? null,
              objective: content.sections?.objective ?? null,
              assessment: content.sections?.assessment ?? null,
              plan: content.sections?.plan ?? null,
            },
            addenda: [],
            signed_at: null,
            created_at: now,
            updated_at: now,
          };
          state.notes.push(record);
          const wired = wireNote(record, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Note);
        }),

      editNote: (id, content, opts) =>
        respond(S.note, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.notes.find((n) => n.id === id && n.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.author_membership_id !== caller.membership.id) {
            return refuse(403, "forbidden", "Only the author may change this note.");
          }
          if (found.status !== "draft") {
            return refuse(409, "conflict", "A signed note can't be changed; add an addendum.");
          }
          if (state.visits.find((v) => v.id === found.visit_id)?.status === "closed") {
            return refuse(409, "conflict", "The visit is closed.");
          }
          if (isReplaced(state, found.id)) {
            return refuse(409, "conflict", "This note was corrected; change the latest version instead.");
          }
          found.sections = {
            subjective: content.sections?.subjective ?? null,
            objective: content.sections?.objective ?? null,
            assessment: content.sections?.assessment ?? null,
            plan: content.sections?.plan ?? null,
          };
          found.updated_at = clock().toISOString();
          const wired = wireNote(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Note);
        }),

      signNote: (id, opts) =>
        respond(S.note, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.notes.find((n) => n.id === id && n.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.author_membership_id !== caller.membership.id) {
            return refuse(403, "forbidden", "Only the author may sign this note.");
          }
          if (found.status !== "draft") {
            return refuse(409, "conflict", "That note can't be signed any more.");
          }
          const hasContent = [found.sections.subjective, found.sections.objective, found.sections.assessment, found.sections.plan].some(
            (section) => section != null && section.trim() !== "",
          );
          if (!hasContent) {
            return invalid("sections", "write at least one section before signing");
          }
          const now = clock().toISOString();
          found.status = "signed";
          found.signed_at = now;
          found.updated_at = now;
          const wired = wireNote(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Note);
        }),

      addAddendum: (id, input, opts) =>
        respond(S.note, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.notes.find((n) => n.id === id && n.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "signed") {
            return refuse(409, "conflict", "Only a signed note takes an addendum.");
          }
          const body = input.body.trim();
          if (body.length < 1 || body.length > 10_000) {
            return invalid("body", "must be 1 to 10,000 characters");
          }
          found.addenda.push({ id: fakeUuid(random, clock()), author_membership_id: caller.membership.id, body, created_at: clock().toISOString() });
          const wired = wireNote(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Note);
        }),

      amendNote: (id, input, opts) =>
        respond(S.note, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.notes.find((n) => n.id === id && n.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const closed = state.visits.find((v) => v.id === found.visit_id)?.status === "closed";
          if (found.status === "entered_in_error") {
            return refuse(409, "conflict", "The note is already marked entered in error.");
          }
          if (found.status === "conflict" || (found.status === "draft" && !closed)) {
            return refuse(409, "conflict", "Only a signed note can be corrected; edit the draft instead.");
          }
          if (found.status === "draft" && found.author_membership_id !== caller.membership.id) {
            return refuse(403, "forbidden", "Only the author may correct their own draft.");
          }
          if (isReplaced(state, found.id)) {
            return refuse(409, "conflict", "This note was already corrected; correct the latest version.");
          }
          const kindParsed = S.noteKind.safeParse(input.kind ?? found.kind);
          if (!kindParsed.success) {
            return invalid("kind", "unknown note kind");
          }
          // A retry with the same id returns the correction that exists.
          const again = input.id == null ? undefined : state.notes.find((n) => n.id === input.id);
          if (again !== undefined) {
            if (again.supersedes_id !== found.id) {
              return refuse(409, "id_conflict", "That id belongs to a different record.");
            }
            const wiredAgain = wireNote(again, state);
            return wiredAgain === undefined ? notFound : reply(wiredAgain satisfies C.Note);
          }
          const trimmed = (text: string | null | undefined) => (text == null || text.trim() === "" ? null : text.trim());
          const sections = {
            subjective: trimmed(input.sections?.subjective),
            objective: trimmed(input.sections?.objective),
            assessment: trimmed(input.sections?.assessment),
            plan: trimmed(input.sections?.plan),
          };
          if (Object.values(sections).every((section) => section === null)) {
            return refuse(409, "conflict", "Write at least one section before signing.");
          }
          const now = clock().toISOString();
          const record: FakeNote = {
            id: input.id ?? fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            visit_id: found.visit_id,
            author_membership_id: caller.membership.id,
            kind: kindParsed.data,
            source: "typed",
            status: "signed",
            sections,
            addenda: [],
            supersedes_id: found.id,
            signed_at: now,
            created_at: now,
            updated_at: now,
          };
          state.notes.push(record);
          const wired = wireNote(record, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Note);
        }),

      listNoteVersions: (id, opts) =>
        respond(S.noteVersions, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.notes.find((n) => n.id === id && n.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const items: C.Note[] = [];
          let before = state.notes.find((n) => n.id === found.supersedes_id);
          while (before !== undefined) {
            const wired = wireNote(before, state);
            if (wired !== undefined) {
              items.push(wired);
            }
            const previous: string | null | undefined = before.supersedes_id;
            before = state.notes.find((n) => n.id === previous);
          }
          return reply({ items } satisfies C.NoteVersions);
        }),

      recordObservations: (visitIdValue, input, opts) =>
        respond(S.observationList, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const parentVisit = state.visits.find((v) => v.id === visitIdValue && v.clinic_id === caller.clinic.id);
          if (parentVisit === undefined) {
            return notFound;
          }
          if (input.readings.length < 1 || input.readings.length > 20) {
            return invalid("readings", "give 1 to 20 readings");
          }
          const sourceParsed = S.clinicalSource.safeParse(input.source ?? "clinician");
          if (!sourceParsed.success) {
            return invalid("source", "unknown source");
          }
          const now = clock();
          const recordedAt = input.recorded_at ?? now.toISOString();
          const created: FakeObservation[] = [];
          for (const reading of input.readings) {
            const kindParsed = S.observationKind.safeParse(reading.kind);
            if (!kindParsed.success) {
              return invalid("kind", "unknown reading kind");
            }
            created.push({
              id: fakeUuid(random, now),
              clinic_id: caller.clinic.id,
              patient_id: parentVisit.patient_id,
              visit_id: visitIdValue,
              kind: kindParsed.data,
              value: reading.value,
              unit: reading.unit ?? OBSERVATION_UNITS[kindParsed.data],
              status: "final",
              source: sourceParsed.data,
              supersedes_id: reading.supersedes_id ?? null,
              recorded_at: recordedAt,
            });
          }
          state.observations.push(...created);
          return reply({ items: created.map(wireObservation) } satisfies C.ObservationList);
        }),

      listPlans: (id, opts) =>
        respond(S.planList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const items = state.plans
            .filter((p) => p.clinic_id === caller.clinic.id && p.patient_id === id)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .flatMap((p) => {
              const wired = wirePlan(p, state);
              return wired === undefined ? [] : [wired];
            });
          return reply({ items } satisfies C.PlanList);
        }),

      createPlan: (id, input, opts) =>
        respond(S.plan, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const title = input.title.trim();
          if (title.length < 1 || title.length > 200) {
            return invalid("title", "must be 1 to 200 characters");
          }
          if (input.items.length < 1 || input.items.length > 50) {
            return invalid("items", "give 1 to 50 items");
          }
          const items: FakePlanItem[] = [];
          for (const item of input.items) {
            const name = (item.name ?? "").trim();
            if (name.length < 1 || name.length > 200) {
              return invalid("items", "each item needs a name of 1 to 200 characters");
            }
            if (!Number.isInteger(item.estimate_paise) || item.estimate_paise < 0) {
              return invalid("items", "each estimate must be zero or more paise");
            }
            items.push({
              id: fakeUuid(random, clock()),
              name,
              tooth: item.tooth ?? null,
              surfaces: parseSurfaces(item.surfaces),
              phase: item.phase ?? 1,
              estimate_paise: item.estimate_paise,
              status: "proposed",
              procedure_id: null,
            });
          }
          const record: FakePlan = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: id,
            visit_id: input.visit_id ?? null,
            clinician_membership_id: caller.membership.id,
            title,
            status: "proposed",
            items,
            created_at: clock().toISOString(),
            accepted_at: null,
          };
          state.plans.push(record);
          const wired = wirePlan(record, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Plan);
        }),

      acceptPlan: (id, input, opts) =>
        respond(S.plan, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.plans.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "proposed") {
            return refuse(409, "conflict", "Only a proposed plan can be accepted.");
          }
          const chosen = input.item_ids ?? found.items.map((i) => i.id);
          for (const item of found.items) {
            item.status = chosen.includes(item.id) ? "accepted" : "cancelled";
          }
          found.status = "accepted";
          found.accepted_at = clock().toISOString();
          const wired = wirePlan(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Plan);
        }),

      setPlanItemStatus: (itemId, status, opts) =>
        respond(S.plan, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.plans.find((p) => p.clinic_id === caller.clinic.id && p.items.some((i) => i.id === itemId));
          const item = found?.items.find((i) => i.id === itemId);
          if (found === undefined || item === undefined) {
            return notFound;
          }
          // A proposed item can be withdrawn (cancelled) before the patient answers; only an accepted one can be done.
          const withdrawn = item.status === "proposed" && status === "cancelled";
          if (item.status !== "accepted" && !withdrawn) {
            return refuse(409, "conflict", "Only an accepted item can be finished, or a proposed one cancelled.");
          }
          item.status = status;
          if (!withdrawn) found.status = found.items.some((i) => i.status === "accepted") ? "in_progress" : "completed";
          const wired = wirePlan(found, state);
          return wired === undefined ? notFound : reply(wired satisfies C.Plan);
        }),

      listProcedures: (id, opts) =>
        respond(S.procedureList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const items = state.procedures
            .filter((p) => p.clinic_id === caller.clinic.id && p.patient_id === id)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .flatMap((p) => {
              const wired = wireProcedure(p, state);
              return wired === undefined ? [] : [wired];
            });
          return reply({ items } satisfies C.ProcedureList);
        }),

      recordProcedure: (visitIdValue, input, opts) =>
        respond(S.procedure, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const parentVisit = state.visits.find((v) => v.id === visitIdValue && v.clinic_id === caller.clinic.id);
          if (parentVisit === undefined) {
            return notFound;
          }
          const name = (input.name ?? "").trim();
          if (name.length < 1 || name.length > 200) {
            return invalid("name", "must be 1 to 200 characters");
          }
          const statusParsed = S.procedureStatus.safeParse(input.status ?? "done");
          if (!statusParsed.success || statusParsed.data === "entered_in_error") {
            return invalid("status", "must be done or planned");
          }
          const surfaces = parseSurfaces(input.surfaces);
          const now = clock().toISOString();
          const record: FakeProcedure = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: parentVisit.patient_id,
            visit_id: visitIdValue,
            clinician_membership_id: caller.membership.id,
            name,
            tooth: input.tooth ?? null,
            surfaces,
            status: statusParsed.data,
            note: input.note ?? null,
            price_paise: input.price_paise ?? null,
            plan_item_id: input.plan_item_id ?? null,
            performed_at: statusParsed.data === "done" ? now : null,
            created_at: now,
          };
          state.procedures.push(record);
          if (record.plan_item_id != null && record.status === "done") {
            markPlanItemDone(state, record.plan_item_id, record.id);
          }
          const wired = wireProcedure(record, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Procedure);
        }),

      completeProcedure: (id, opts) =>
        respond(S.procedure, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.procedures.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "planned") {
            return refuse(409, "conflict", "That procedure is already finished.");
          }
          found.status = "done";
          found.performed_at = clock().toISOString();
          const wired = wireProcedure(found, state);
          if (wired === undefined) {
            return notFound;
          }
          return reply(wired satisfies C.Procedure);
        }),

      getDentalChart: (id, tooth, opts) =>
        respond(S.dentalChart, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const current = state.chartEntries.filter((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.status === "current");
          const history =
            tooth === undefined
              ? []
              : state.chartEntries
                  .filter((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.tooth === tooth)
                  .sort((a, b) => b.effective_at.localeCompare(a.effective_at));
          return reply({ current: current.map((c) => wireChartEntry(c, state)), history: history.map((c) => wireChartEntry(c, state)), terms: clinicTerms(state.dentalTerms, caller.clinic.id), ...wireStatuses(state, caller.clinic.id, id), ...wireToothNoteMarks(state, caller.clinic.id, id), ...wireDetails(state.toothConditions, state.toothEruptions, caller.clinic.id, id) } satisfies C.DentalChart);
        }),

      recordChartEntries: (id, input, opts) =>
        respond(S.dentalChart, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (input.entries.length < 1 || input.entries.length > 64) {
            return invalid("entries", "give 1 to 64 entries");
          }
          const now = clock().toISOString();
          const currentChart = () =>
            reply({
              current: state.chartEntries.filter((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.status === "current").map((c) => wireChartEntry(c, state)),
              history: [],
              terms: clinicTerms(state.dentalTerms, caller.clinic.id),
              ...wireStatuses(state, caller.clinic.id, id), ...wireToothNoteMarks(state, caller.clinic.id, id), ...wireDetails(state.toothConditions, state.toothEruptions, caller.clinic.id, id),
            } satisfies C.DentalChart);
          if (input.client_id != null) {
            const key = `${caller.clinic.id}:${input.client_id}`;
            const fingerprint = JSON.stringify([id, input.entries]);
            const seen = state.chartClientIds?.[key];
            if (seen !== undefined) {
              // A retry of the same request returns the chart as it stands; another request is a clash.
              return seen === fingerprint ? currentChart() : refuse(409, "id_conflict", "That client_id made other entries.");
            }
            state.chartClientIds = { ...state.chartClientIds, [key]: fingerprint };
          }
          for (const entry of input.entries) {
            const findingParsed = S.chartFinding.safeParse(entry.finding);
            if (!findingParsed.success) {
              return invalid("finding", "unknown finding");
            }
            const canals = entry.canals ?? [];
            if (findingParsed.data !== "root_canal" && (canals.length > 0 || entry.sitting != null)) {
              return invalid("canals", "canals and sitting belong to a root_canal finding");
            }
            if (canals.length > 8 || new Set(canals.map((c) => c.name.trim().toLowerCase())).size !== canals.length || canals.some((c) => c.name.trim() === "" || (c.working_length_mm != null && c.working_length_mm <= 0))) {
              return invalid("canals", "give up to 8 distinct canals, each with a name and a positive working length");
            }
            if (entry.sitting != null && (!Number.isInteger(entry.sitting) || entry.sitting < 1 || entry.sitting > 20)) {
              return invalid("sitting", "must be 1 to 20");
            }
            const terms = clinicTerms(state.dentalTerms, caller.clinic.id);
            for (const kind of ["procedure", "material"] as const) {
              const wanted = entry[kind];
              if (wanted != null && !terms.some((t) => t.kind === kind && t.id === wanted)) {
                return invalid("entries", `unknown ${kind}`);
              }
            }
            if (findingParsed.data === "sound" && (entry.procedure != null || entry.material != null)) {
              return invalid("entries", "sound clears the tooth; leave the procedure and material out");
            }
            if (entry.elsewhere === true && !["filled", "crown", "implant", "root_canal", "bridge", "missing"].includes(findingParsed.data)) {
              return invalid("elsewhere", "elsewhere applies only to work: filled, crown, implant, root_canal, bridge or missing");
            }
            if (entry.elsewhere === true && entry.in_progress === true) {
              return invalid("elsewhere", "elsewhere can't be in progress; record finished work from elsewhere");
            }
            const surface = entry.surface ?? null;
            const existing = state.chartEntries.find(
              (c) =>
                c.clinic_id === caller.clinic.id &&
                c.patient_id === id &&
                c.status === "current" &&
                c.tooth === entry.tooth &&
                (c.surface ?? null) === surface,
            );
            let replaced = existing;
            if (entry.supersedes_id != null) {
              const named = state.chartEntries.find((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.id === entry.supersedes_id);
              if (named === undefined) {
                return invalid("supersedes_id", "not a chart entry of this patient");
              }
              if (named.status !== "current") {
                return refuse(409, "conflict", "the entry being corrected is no longer current; reload the chart");
              }
              named.status = "superseded";
              replaced = named;
            }
            if (existing !== undefined) {
              existing.status = "superseded";
            }
            const record: FakeChartEntry = {
              id: fakeUuid(random, clock()),
              clinic_id: caller.clinic.id,
              patient_id: id,
              tooth: entry.tooth,
              surface: parseSurface(surface),
              finding: findingParsed.data,
              procedure: entry.procedure ?? null,
              material: entry.material ?? null,
              note: entry.note ?? null,
              status: "current",
              recorded_by: caller.membership.id,
              supersedes_id: replaced?.id ?? null,
              visit_id: input.visit_id ?? null,
              in_progress: findingParsed.data !== "sound" && entry.in_progress === true,
              ...(entry.elsewhere === true ? { elsewhere: true } : {}),
              effective_at: now,
              canals: canals.map((c) => ({ name: c.name.trim(), working_length_mm: c.working_length_mm ?? null })),
              sitting: entry.sitting ?? null,
            };
            state.chartEntries.push(record);
          }
          const current = state.chartEntries.filter((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.status === "current");
          return reply({ current: current.map((c) => wireChartEntry(c, state)), history: [], terms: clinicTerms(state.dentalTerms, caller.clinic.id), ...wireStatuses(state, caller.clinic.id, id), ...wireToothNoteMarks(state, caller.clinic.id, id), ...wireDetails(state.toothConditions, state.toothEruptions, caller.clinic.id, id) } satisfies C.DentalChart);
        }),

      setToothStatus: (id, tooth, input, opts) =>
        respond(S.toothStatus, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (!validTooth(tooth)) {
            return invalid("tooth", "tooth must be an FDI number: 11-48, or 51-85 for primary teeth");
          }
          const health = S.toothHealth.safeParse(input.health);
          if (!health.success) {
            return invalid("health", "health must be healthy, watch or needs_treatment");
          }
          const note = input.note?.trim() ?? "";
          if (note.length > 500) {
            return invalid("note", "note must be at most 500 characters");
          }
          const months = input.treat_within_months ?? null;
          if (months !== null && ![1, 3, 6, 12].includes(months)) {
            return invalid("treat_within_months", "treat_within_months must be 1, 3, 6 or 12");
          }
          if (months !== null && health.data === "healthy") {
            return invalid("treat_within_months", "treat_within_months goes with watch or needs_treatment, not healthy");
          }
          const statuses = (state.toothStatuses ??= []);
          const fingerprint = JSON.stringify([id, tooth, health.data, note, months]);
          if (input.client_id != null) {
            const key = `${caller.clinic.id}:${input.client_id}`;
            const seen = statuses.find((s) => s.clinic_id === caller.clinic.id && s.client_id === input.client_id);
            if (seen !== undefined) {
              return seen.fingerprint === fingerprint ? reply(wireToothStatus(seen)) : refuse(409, "id_conflict", "That client_id made something else.");
            }
            if (state.chartClientIds?.[key] !== undefined) {
              return refuse(409, "id_conflict", "That client_id made something else.");
            }
          }
          for (const s of statuses) {
            if (s.clinic_id === caller.clinic.id && s.patient_id === id && s.tooth === tooth && s.status === "current") s.status = "superseded";
          }
          const record: FakeToothStatus = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: id,
            tooth,
            health: health.data,
            note: note === "" ? null : note,
            treat_within_months: months,
            status: "current",
            recorded_by: caller.membership.id,
            recorded_at: clock().toISOString(),
            client_id: input.client_id ?? null,
            fingerprint,
          };
          statuses.push(record);
          return reply(wireToothStatus(record));
        }),

      addToothNote: (id, tooth, body, opts) =>
        respond(S.toothNote, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (!validTooth(tooth)) {
            return invalid("tooth", "tooth must be an FDI number: 11-48, or 51-85 for primary teeth");
          }
          const text = body.trim();
          if (text === "" || text.length > 2000) {
            return invalid("body", "the note must be 1 to 2000 characters");
          }
          const notes = (state.toothNotes ??= []);
          const clientId = opts?.clientId;
          if (clientId !== undefined) {
            const seen = notes.find((n) => n.clinic_id === caller.clinic.id && n.client_id === clientId);
            if (seen !== undefined) {
              return seen.patient_id === id && seen.tooth === tooth && seen.body === text ? reply(wireToothNote(seen)) : refuse(409, "id_conflict", "That client_id made something else.");
            }
          }
          const record: FakeToothNote = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: id,
            tooth,
            body: text,
            recorded_by: caller.membership.id,
            recorded_by_name: caller.user.display_name,
            recorded_at: clock().toISOString(),
            client_id: clientId ?? null,
          };
          notes.push(record);
          return reply(wireToothNote(record));
        }),

      toothNotes: (id, tooth, opts) =>
        respond(S.toothNoteList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (!validTooth(tooth)) {
            return invalid("tooth", "tooth must be an FDI number: 11-48, or 51-85 for primary teeth");
          }
          const items = (state.toothNotes ?? []).filter((n) => n.clinic_id === caller.clinic.id && n.patient_id === id && n.tooth === tooth).reverse();
          return reply({ items: items.slice(0, 50).map(wireToothNote) } satisfies C.ToothNoteList);
        }),

      clearToothStatus: (id, tooth, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (!validTooth(tooth)) {
            return invalid("tooth", "tooth must be an FDI number: 11-48, or 51-85 for primary teeth");
          }
          for (const s of state.toothStatuses ?? []) {
            if (s.clinic_id === caller.clinic.id && s.patient_id === id && s.tooth === tooth && s.status === "current") s.status = "superseded";
          }
          return { ok: true, body: undefined };
        }),

      setToothCondition: (id, tooth, input, opts) =>
        respond(S.toothCondition, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (!validTooth(tooth)) {
            return invalid("tooth", "tooth must be an FDI number: 11-48, or 51-85 for primary teeth");
          }
          const rows = (state.toothConditions ??= []);
          const current = rows.find((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.tooth === tooth && c.status === "current");
          const merged = mergeCondition(current, input);
          if ("problem" in merged) {
            return invalid(merged.field, merged.problem);
          }
          if (current !== undefined) current.status = "superseded";
          const record = { id: fakeUuid(random, clock()), clinic_id: caller.clinic.id, patient_id: id, tooth, ...merged, status: "current" as const, recorded_by: caller.membership.id, recorded_at: clock().toISOString() };
          rows.push(record);
          return reply(wireToothCondition(record));
        }),

      markToothConditionInError: (id, tooth, input, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const reason = input.reason.trim();
          if (reason.length < 3 || reason.length > 500) {
            return invalid("reason", "reason must be 3 to 500 characters");
          }
          const current = (state.toothConditions ?? []).find((c) => c.clinic_id === caller.clinic.id && c.patient_id === id && c.tooth === tooth && c.status === "current");
          if (current === undefined) {
            return notFound;
          }
          current.status = "entered_in_error";
          return { ok: true, body: undefined };
        }),

      setToothEruption: (id, tooth, input, opts) =>
        respond(S.toothEruption, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (!validTooth(tooth) || tooth > 48) {
            return invalid("tooth", "eruption is recorded on permanent teeth only");
          }
          if (!ERUPTIONS.includes(input.eruption)) {
            return invalid("eruption", "eruption must be erupted, partial, impacted or unerupted");
          }
          const angulation = input.angulation ?? undefined;
          if (angulation !== undefined && (input.eruption === "erupted" || !ANGULATIONS.includes(angulation))) {
            return invalid("angulation", "angulation goes with partial, impacted or unerupted");
          }
          const rows = (state.toothEruptions ??= []);
          for (const e of rows) {
            if (e.clinic_id === caller.clinic.id && e.patient_id === id && e.tooth === tooth && e.status === "current") e.status = "superseded";
          }
          const record = { id: fakeUuid(random, clock()), clinic_id: caller.clinic.id, patient_id: id, tooth, eruption: input.eruption, ...(angulation === undefined ? {} : { angulation }), status: "current" as const, recorded_by: caller.membership.id, recorded_at: clock().toISOString() };
          rows.push(record);
          return reply(wireEruption(record));
        }),

      markToothEruptionInError: (id, tooth, input, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const reason = input.reason.trim();
          if (reason.length < 3 || reason.length > 500) {
            return invalid("reason", "reason must be 3 to 500 characters");
          }
          const current = (state.toothEruptions ?? []).find((e) => e.clinic_id === caller.clinic.id && e.patient_id === id && e.tooth === tooth && e.status === "current");
          if (current === undefined) {
            return notFound;
          }
          current.status = "entered_in_error";
          return { ok: true, body: undefined };
        }),

      getVisitMouth: (id, opts) =>
        respond(S.mouthSnapshot, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.visits.some((v) => v.id === id && v.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          return reply(FIXTURE_MOUTH);
        }),

      getVisitPresent: (id, opts) =>
        respond(S.presentStudio, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.visits.some((v) => v.id === id && v.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          const studio = fakePresentStudio(FIXTURE_MOUTH);
          const settings = presentByClinic.get(caller.clinic.id);
          if (settings?.show_prices !== true || !hasPermission(caller.membership.role.permissions, "billing.read")) {
            return reply(studio);
          }
          const list = state.priceItems
            .filter((p) => p.clinic_id === caller.clinic.id && p.active && p.code != null)
            .map((p) => ({ code: p.code ?? "", paise: p.price_paise }));
          return reply(withPrices(studio, settings, list));
        }),

      listImagePins: (id, opts) =>
        respond(S.imagePins, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.attachments.some((a) => a.id === id && a.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          return reply({ pins: imagePins.get(id) ?? [] });
        }),

      saveImagePins: (id, input, opts) =>
        respond(S.imagePins, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.attachments.some((a) => a.id === id && a.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          // Like the server: the note is trimmed, and an empty one is none.
          const pins = input.pins
            .map(({ label, ...rest }) => (label?.trim() ? { ...rest, label: label.trim() } : rest))
            .toSorted((a, b) => a.tooth - b.tooth);
          imagePins.set(id, pins);
          return reply({ pins });
        }),

      getSmileShade: (id, opts) =>
        respond(S.smileShade, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          return reply({ shade: smileShades.get(id) ?? null });
        }),

      saveSmileShade: (id, input, opts) =>
        respond(S.smileShade, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (!Number.isInteger(input.shade) || input.shade < 0 || input.shade > 100) {
            return invalid("shade", "between 0 and 100");
          }
          smileShades.set(id, input.shade);
          return reply({ shade: input.shade });
        }),

      listPresentDiscussions: (id, opts) =>
        respond(S.presentDiscussionList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.visits.some((v) => v.id === id && v.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          return reply({ discussions: discussions.filter((d) => d.visit_id === id && d.status === "current").map((d) => d.row) });
        }),

      savePresentDiscussion: (id, input, opts) =>
        respond(S.presentDiscussion, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const visit = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (visit === undefined) {
            return notFound;
          }
          if (visit.status === "closed") {
            return refuse(409, "conflict", "That visit is already closed.");
          }
          const problem = discussionProblem(input);
          if (problem !== undefined) {
            return invalid("options", problem);
          }
          const before = discussions.find((d) => d.visit_id === id && d.status === "current" && (d.row.tooth ?? 0) === (input.tooth ?? 0) && d.row.situation === input.situation);
          if (before !== undefined) before.status = "superseded";
          const row: S.PresentDiscussion = {
            id: fakeUuid(random, clock()),
            ...(input.tooth == null ? {} : { tooth: input.tooth }),
            situation: input.situation,
            // a caller's price is never kept: the server freezes it
            options: input.options.map((o) => ({ key: o.key, ...(o.material == null ? {} : { material: o.material }), preferred: o.preferred === true })),
            send_to_patient: input.send_to_patient === true,
            ...(before === undefined ? {} : { supersedes_id: before.row.id }),
            created_at: new Date(clock()).toISOString(),
          };
          discussions.push({ clinic_id: caller.clinic.id, visit_id: id, status: "current", row });
          return { ok: true, status: 201, body: row };
        }),

      markPresentDiscussionInError: (id, discussionId, input, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const visit = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          if (visit === undefined) {
            return notFound;
          }
          if (visit.status === "closed") {
            return refuse(409, "conflict", "That visit is already closed.");
          }
          const reason = input.reason.trim();
          if (reason.length < 3 || reason.length > 500) {
            return invalid("reason", "reason must be 3 to 500 characters");
          }
          const found = discussions.find((d) => d.visit_id === id && d.row.id === discussionId && d.status === "current");
          if (found === undefined) {
            return notFound;
          }
          found.status = "entered_in_error";
          return { ok: true, body: undefined };
        }),

      getPresentSettings: (opts) =>
        respond(S.presentSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(presentByClinic.get(caller.clinic.id) ?? { show_prices: false, price_map: {} });
        }),

      updatePresentSettings: (settings, opts) =>
        respond(S.presentSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const codes = state.priceItems.filter((p) => p.clinic_id === caller.clinic.id && p.active && p.code != null).map((p) => p.code ?? "");
          const problem = presentSettingsProblem(settings, codes);
          if (problem !== undefined) {
            return invalid("price_map", problem);
          }
          presentByClinic.set(caller.clinic.id, settings);
          return reply(settings);
        }),

      getVisitStory: (id, opts) =>
        respond(S.visitStory, opts?.signal, async () => {
          const reader = await inClinic("clinical.read");
          if (!isCaller(reader)) {
            return reader;
          }
          const caller = await inClinic("patients.contact");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.visits.find((v) => v.id === id && v.clinic_id === caller.clinic.id);
          const patient = found === undefined ? undefined : state.patients.find((p) => p.id === found.patient_id);
          if (found === undefined || patient === undefined) {
            return notFound;
          }
          if (found.status !== "closed") {
            return refuse(409, "visit_open", "Finish the visit first.");
          }
          if (patient.phone == null) {
            return refuse(409, "no_phone", "This patient has no mobile number.");
          }
          // The golden Aarav mouth for every visit; no patient name, phone, link or PIN.
          return reply({
            story_version: FIXTURE_MOUTH.story_version,
            visit_number: found.number,
            visited_on: localClock(new Date(found.started_at), caller.clinic.timezone).date,
            clinic_name: caller.clinic.name,
            ...(FIXTURE_MOUTH.next_visit === undefined ? {} : { next_visit: FIXTURE_MOUTH.next_visit }),
            chart: FIXTURE_MOUTH,
          } satisfies C.VisitStory);
        }),

      addDentalTerm: (input, opts) =>
        respond(S.dentalTerm, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const kind = S.dentalTermKind.safeParse(input.kind);
          if (!kind.success) {
            return invalid("kind", "must be procedure or material");
          }
          const label = input.label.split(/\s+/).filter((w) => w !== "").join(" ");
          if (label.length < 1 || label.length > 80) {
            return invalid("label", "label must be 1 to 80 characters");
          }
          const found = clinicTerms(state.dentalTerms, caller.clinic.id).find(
            (t) => t.kind === kind.data && (t.id === label || t.label.toLowerCase() === label.toLowerCase()),
          );
          if (found !== undefined) {
            return reply(found satisfies C.DentalTerm);
          }
          const term = { id: fakeUuid(random, clock()), clinic_id: caller.clinic.id, kind: kind.data, label, added_at: clock().toISOString() };
          (state.dentalTerms ??= []).push(term);
          return reply({ id: term.id, kind: term.kind, label, own: true, retired: false } satisfies C.DentalTerm);
        }),

      listOwnDentalTerms: (opts) =>
        respond(S.ownDentalTermList, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const perms = caller.membership.role.permissions;
          if (!hasPermission(perms, "clinical.read") && !hasPermission(perms, "settings.manage")) {
            return refuse(403, "forbidden", "Your role can't do this.");
          }
          const items = ownTermsOf(caller.clinic.id).map(wireOwnTerm);
          return reply({ items } satisfies C.OwnDentalTermList);
        }),

      renameDentalTerm: (id, input, opts) =>
        respond(S.ownDentalTerm, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = ownTermsOf(caller.clinic.id).find((t) => t.id === id);
          if (found === undefined) {
            return notFound;
          }
          const label = input.label.split(/\s+/).filter((w) => w !== "").join(" ");
          if (label.length < 1 || label.length > 80) {
            return invalid("label", "label must be 1 to 80 characters");
          }
          const taken = clinicTerms(state.dentalTerms, caller.clinic.id).some((t) => t.id !== id && t.kind === found.kind && t.label.toLowerCase() === label.toLowerCase());
          if (taken) {
            return refuse(409, "conflict", "The list already has that label.");
          }
          found.label = label;
          return reply(wireOwnTerm(found) satisfies C.OwnDentalTerm);
        }),

      retireDentalTerm: (id, opts) =>
        respond(S.ownDentalTerm, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = ownTermsOf(caller.clinic.id).find((t) => t.id === id);
          if (found === undefined) {
            return notFound;
          }
          found.retired_at ??= clock().toISOString();
          return reply(wireOwnTerm(found) satisfies C.OwnDentalTerm);
        }),

      restoreDentalTerm: (id, opts) =>
        respond(S.ownDentalTerm, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = ownTermsOf(caller.clinic.id).find((t) => t.id === id);
          if (found === undefined) {
            return notFound;
          }
          delete found.retired_at;
          return reply(wireOwnTerm(found) satisfies C.OwnDentalTerm);
        }),

      listSupportGrants: (opts) =>
        respond(S.supportGrantList, opts?.signal, async () => {
          const caller = await inClinic("support.grant");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = grantsOf(caller.clinic.id)
            .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
            .map(wireSupportGrant);
          return reply({ items } satisfies C.SupportGrantList);
        }),

      createSupportGrant: (input, opts) =>
        respond(S.supportGrantView, opts?.signal, async () => {
          const caller = await inClinic("support.grant");
          if (!isCaller(caller)) {
            return caller;
          }
          const now = clock();
          const reason = input.reason.trim();
          const ends = new Date(input.ends_at);
          if (reason.length < 3 || reason.length > 500) {
            return invalid("reason", "reason must be 3 to 500 characters");
          }
          const span = ends.getTime() - now.getTime();
          if (Number.isNaN(span) || span < MIN_GRANT_MS || span > MAX_GRANT_MS) {
            return invalid("ends_at", "access must end 15 minutes to 7 days from now");
          }
          const email = input.staff_email.trim().toLowerCase();
          const staff = state.platformUsers.find((u) => u.email.toLowerCase() === email && (u.role === "owner" || u.role === "support"));
          if (staff === undefined) {
            return invalid("staff_email", "that person is not Sakalya support staff");
          }
          if (grantsOf(caller.clinic.id).some((g) => g.staff_user_id === staff.id && grantStatus(g, now) === "active")) {
            return refuse(409, "conflict", "That person already has access; revoke it first.");
          }
          const grant = { id: fakeUuid(random, now), clinic_id: caller.clinic.id, staff_user_id: staff.id, starts_at: now.toISOString(), ends_at: ends.toISOString(), reason, granted_by: caller.membership.id };
          (state.supportGrants ??= []).push(grant);
          return reply(wireSupportGrant(grant) satisfies C.SupportGrantView);
        }),

      revokeSupportGrant: (id, opts) =>
        respond(S.supportGrantView, opts?.signal, async () => {
          const caller = await inClinic("support.grant");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = grantsOf(caller.clinic.id).find((g) => g.id === id);
          if (found === undefined) {
            return notFound;
          }
          if (grantStatus(found, clock()) !== "active") {
            return refuse(409, "conflict", "That access already ended.");
          }
          found.revoked_at = clock().toISOString();
          found.revoked_by = caller.membership.id;
          return reply(wireSupportGrant(found) satisfies C.SupportGrantView);
        }),

      listSupportGrantActions: (id, opts) =>
        respond(S.supportActionList, opts?.signal, async () => {
          const caller = await inClinic("support.grant");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!grantsOf(caller.clinic.id).some((g) => g.id === id)) {
            return notFound;
          }
          const items = (state.supportActions ?? [])
            .filter((a) => a.grant_id === id)
            .sort((a, b) => b.at.localeCompare(a.at))
            .map(({ at, method, route }) => ({ at, method, route }));
          return reply({ items } satisfies C.SupportActionList);
        }),

      listAttachments: (id, opts) =>
        respond(S.attachmentList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const items = state.attachments
            .filter((a) => a.clinic_id === caller.clinic.id && a.patient_id === id)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map(wireAttachment);
          return reply({ items } satisfies C.AttachmentList);
        }),

      uploadAttachment: (id, form, opts) =>
        respond(S.attachment, opts?.signal, async () => {
          const proofOnly = form.get("kind") === "payment_proof";
          const caller = proofOnly ? await inClinicWithAny("clinical.write", "billing.write", "payments.collect") : await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const file = form.get("file");
          if (!(file instanceof File)) {
            return invalid("file", "choose a file");
          }
          if (file.size > 10 * 1024 * 1024) {
            return refuse(413, "payload_too_large", "That file is larger than 10 MB.");
          }
          const kindParsed = S.attachmentKind.safeParse(form.get("kind") ?? "document");
          if (!kindParsed.success) {
            return invalid("kind", "unknown file kind");
          }
          const captionRaw = form.get("caption");
          const labelRaw = form.get("label");
          const toothRaw = form.get("tooth");
          const visitRaw = form.get("visit_id");
          const noteRaw = form.get("note_id");
          const addendumRaw = form.get("addendum_id");
          const durationRaw = form.get("duration_seconds");
          const languageRaw = form.get("language");
          const linkedNote =
            typeof noteRaw === "string" && noteRaw !== "" ? state.notes.find((n) => n.id === noteRaw && n.clinic_id === caller.clinic.id) : undefined;
          if (typeof noteRaw === "string" && noteRaw !== "") {
            if (linkedNote === undefined) {
              return notFound;
            }
            if (linkedNote.status === "draft" ? linkedNote.author_membership_id !== caller.membership.id : typeof addendumRaw !== "string" || addendumRaw === "") {
              return invalid("note_id", "that note takes no recording from you");
            }
          }
          if (kindParsed.data === "audio") {
            const seconds = typeof durationRaw === "string" ? Number.parseInt(durationRaw, 10) : Number.NaN;
            if (!(seconds >= 1 && seconds <= 600)) {
              return invalid("duration_seconds", "must be 1 to 600");
            }
          }
          if (linkedNote?.status === "draft") {
            linkedNote.source = "voice";
          }
          if (typeof labelRaw === "string" && labelRaw.trim().length > 60) {
            return invalid("label", "must be at most 60 characters");
          }
          const toothParsed = typeof toothRaw === "string" && toothRaw !== "" ? Number.parseInt(toothRaw, 10) : undefined;
          const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : `blob:fake/${fakeUuid(random, clock())}`;
          const record: FakeAttachment = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            patient_id: id,
            visit_id: linkedNote?.visit_id ?? (typeof visitRaw === "string" && visitRaw !== "" ? visitRaw : null),
            note_id: linkedNote?.id ?? null,
            addendum_id: typeof addendumRaw === "string" && addendumRaw !== "" ? addendumRaw : null,
            duration_seconds: typeof durationRaw === "string" && durationRaw !== "" ? Number.parseInt(durationRaw, 10) : null,
            language: typeof languageRaw === "string" && languageRaw !== "" ? languageRaw : null,
            kind: kindParsed.data,
            mime_type: file.type || "application/octet-stream",
            size_bytes: file.size,
            sha256: random.hex(64),
            caption: typeof captionRaw === "string" && captionRaw !== "" ? captionRaw : null,
            label: typeof labelRaw === "string" && labelRaw.trim() !== "" ? labelRaw.trim() : null,
            tooth: toothParsed ?? null,
            taken_at: null,
            created_at: clock().toISOString(),
            url,
          };
          state.attachments.push(record);
          return reply(wireAttachment(record) satisfies C.Attachment);
        }),

      getDownloadLink: (id, opts) =>
        respond(S.downloadLink, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.attachments.find((a) => a.id === id && a.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          return reply({ url: found.url, expires_at: new Date(clock().getTime() + 5 * 60_000).toISOString() } satisfies C.DownloadLink);
        }),

      setAttachmentSharing: (id, sharing, opts) =>
        respond(S.fileSharing, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.attachments.find((a) => a.id === id && a.clinic_id === caller.clinic.id && a.kind !== "audio");
          if (found === undefined) {
            return notFound;
          }
          found.shared_with_patient = sharing.shared_with_patient;
          return reply({ shared_with_patient: sharing.shared_with_patient } satisfies C.FileSharing);
        }),

      getPatientAppAccess: (id, opts) =>
        respond(S.patientAppAccess, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = clinicPatients(caller).find((p) => p.id === id);
          if (patient === undefined) {
            return notFound;
          }
          const access = appAccessOf(id);
          return reply({ links: access.links, code_expires_at: access.code_expires_at, has_email: patient.email != null } satisfies C.PatientAppAccess);
        }),

      invitePatientToApp: (id, opts) =>
        respond(S.patientAppInvitation, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = clinicPatients(caller).find((p) => p.id === id);
          if (patient === undefined) {
            return notFound;
          }
          if (patient.email == null) {
            return refuse(409, "conflict", "add the patient's email first: they sign in to the app with it");
          }
          const alphabet = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F", "G", "H", "J", "K", "M", "N", "P", "Q", "R", "S", "T", "V", "W", "X", "Y", "Z"];
          const half = () => Array.from({ length: 5 }, () => random.pick(alphabet)).join("");
          const expires = new Date(clock().getTime() + 7 * 86_400_000).toISOString();
          appAccessOf(id).code_expires_at = expires;
          return reply({ code: `${half()}-${half()}`, expires_at: expires, emailed: true } satisfies C.PatientAppInvitation);
        }),

      decidePatientLink: (id, decision, opts) =>
        respond(S.patientLinkDecided, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          for (const patient of clinicPatients(caller)) {
            const link = appAccess.get(patient.id)?.links.find((l) => l.id === id);
            if (link === undefined) {
              continue;
            }
            const from = decision === "revoke" ? "active" : "pending";
            if (link.status !== from) {
              return notFound;
            }
            link.status = decision === "confirm" ? "active" : decision === "decline" ? "declined" : "revoked";
            if (decision === "confirm") {
              link.linked_at = clock().toISOString();
            }
            if (decision === "revoke") {
              link.revoked_at = clock().toISOString();
            }
            return reply({ id, status: link.status } satisfies C.PatientLinkDecided);
          }
          return notFound;
        }),

      getBadges: (opts) =>
        respond(S.badges, opts?.signal, async () =>
          withWho("chat.use", (who) => {
            const membership = state.memberships.find((m) => m.id === who.membership_id);
            const clinic = state.clinics.find((c) => c.id === who.clinic_id);
            const mayUse = membership !== undefined && hasPermission(membership.role.permissions, "tasks.use");
            const tasks = mayUse && clinic !== undefined ? tasksOf(clinic) : undefined;
            const open = tasks?.occurrences.filter((o) => o.clinic_id === who.clinic_id && o.status === "open" && membership !== undefined && isForMember(o, membership.id, membership.role.key)).length ?? 0;
            return { ...M.badges(state, who, clock()), tasks_open: open };
          }),
        ),
      sendMessages: (input, opts) =>
        respond(S.messagesQueued, opts?.signal, async () =>
          withWho("messages.send", (who) => M.sendMessages(state, who, input, clock())),
        ),
      listPatientMessages: (patientId, opts) =>
        respond(S.messageList, opts?.signal, async () => withWho("messages.send", (who) => M.patientMessages(state, who, patientId, clock()))),
      listMessageTemplates: (opts) =>
        respond(S.messageTemplates, opts?.signal, async () =>
          withWho("messages.send", (who) => ({ items: M.templatesOf(state, who.clinic_id, clock()).map(M.wireTemplate) })),
        ),
      createAudience: (input, opts) =>
        respond(S.audience, opts?.signal, async () => withWho("campaigns.manage", (who) => M.createAudience(state, who, input, clock()))),
      previewAudience: (filter, opts) =>
        respond(S.audiencePreview, opts?.signal, async () => withWho("campaigns.manage", (who) => M.previewAudience(state, who, filter, clock()))),
      listCampaigns: (opts) =>
        respond(S.campaigns, opts?.signal, async () => withWho("campaigns.manage", (who) => M.campaignsOf(state, who, clock()))),
      getCampaign: (id, opts) =>
        respond(S.campaign, opts?.signal, async () =>
          withWho("campaigns.manage", (who) => {
            const row = M.campaignOf(state, who, id);
            return M.isRefusal(row) ? row : M.wireCampaign(row, clock());
          }),
        ),
      createCampaign: (input, opts) =>
        respond(S.campaign, opts?.signal, async () => withWho("campaigns.manage", (who) => M.createCampaign(state, who, input, clock()))),
      scheduleCampaign: (id, input, opts) =>
        respond(S.campaign, opts?.signal, async () => withWho("campaigns.manage", (who) => M.scheduleCampaign(state, who, id, input, clock()))),
      testSendCampaign: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => withWho("campaigns.manage", (who) => M.testSendCampaign(state, who, id))),
      cancelCampaign: (id, opts) =>
        respond(S.campaign, opts?.signal, async () => withWho("campaigns.manage", (who) => M.cancelCampaign(state, who, id, clock()))),
      listConversations: (limit, opts, query) =>
        respond(S.conversationList, opts?.signal, async () => withWho("chat.use", (who) => M.listConversations(state, who, clock(), limit, query?.include_archived === true))),
      editConversation: (id, input, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("chat.use");
          if (!isCaller(caller)) return caller;
          const manager = hasPermission(caller.membership.role.permissions, "settings.manage");
          return withWho("chat.use", (who) => M.editConversation(state, who, id, input, clock(), manager));
        }),
      getConversation: (id, opts) =>
        respond(S.conversation, opts?.signal, async () => withWho("chat.use", (who) => M.getConversation(state, who, id))),
      postChatAttachment: (id, form, opts) =>
        respond(S.chatMessage, opts?.signal, async () => withWho("chat.use", (who) => M.postChatAttachment(state, who, id, form, clock()))),
      getChatAttachmentDownloadLink: (id, opts) =>
        respond(S.downloadLink, opts?.signal, async () => withWho("chat.use", (who) => M.chatAttachmentLink(state, who, id, clock()))),
      getMessageStats: (opts) =>
        respond(S.messageStats, opts?.signal, async () => withWho("messages.send", (who) => M.messageStats(state, who, clock()))),
      listPatientThreads: (opts) =>
        respond(S.patientThreadList, opts?.signal, async () => withWho("messages.send", (who) => PT.listPatientThreads(state, who, clock()))),
      getPatientThread: (id, opts) =>
        respond(S.patientThreadDetail, opts?.signal, async () => withWho("messages.send", (who) => PT.getPatientThread(state, who, id, clock()))),
      replyPatientThread: (id, input, opts) =>
        respond(S.patientThreadDetail, opts?.signal, async () => withWho("messages.send", (who) => PT.replyPatientThread(state, who, id, input, clock()))),
      linkPatientThread: (id, input, opts) =>
        respond(S.patientThreadDetail, opts?.signal, async () => withWho("messages.send", (who) => PT.linkPatientThread(state, who, id, input, clock()))),
      readPatientThread: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => withWho("messages.send", (who) => PT.readPatientThread(state, who, id, clock()))),
      startConversation: (input, opts) =>
        respond(S.conversationStarted, opts?.signal, async () =>
          withWho("chat.use", (who) => {
            const made = M.startConversation(state, who, input, clock());
            return M.isRefusal(made) ? made : made.body;
          }),
        ),
      listChatMessages: (id, query, opts) =>
        respond(S.chatMessageList, opts?.signal, async () => withWho("chat.use", (who) => M.chatMessages(state, who, id, query ?? {}))),
      postChatMessage: (id, input, opts) =>
        respond(S.chatMessage, opts?.signal, async () => withWho(input.is_notice === true ? "chat.notice" : "chat.use", (who) => M.postChatMessage(state, who, id, input, clock()))),
      editChatMessage: (id, messageId, input, opts) =>
        respond(S.chatMessage, opts?.signal, async () => withWho("chat.use", (who) => M.editChatMessage(state, who, id, messageId, input, clock()))),
      deleteChatMessage: (id, messageId, opts) =>
        respond(S.voidResponse, opts?.signal, async () => withWho("chat.use", (who) => M.deleteChatMessage(state, who, id, messageId))),
      markConversationRead: (id, messageId, opts) =>
        respond(S.voidResponse, opts?.signal, async () => withWho("chat.use", (who) => M.markRead(state, who, id, messageId))),
      muteConversation: (id, muted, opts) =>
        respond(S.voidResponse, opts?.signal, async () => withWho("chat.use", (who) => M.muteConversation(state, who, id, muted))),
      leaveConversation: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => withWho("chat.use", (who) => M.leaveConversation(state, who, id))),

      listStaff: (opts) =>
        respond(S.staffResponse, opts?.signal, async () => {
          const caller = await inClinic("staff.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const members = state.memberships
            .filter((m) => m.clinic_id === caller.clinic.id)
            .map((m) => wireMember(m, state))
            .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || a.display_name.localeCompare(b.display_name));
          const pending = [...invitations.entries()]
            .filter(([, inv]) => inv.clinicId === caller.clinic.id && !inv.used && inv.expiresAt > clock().toISOString())
            .map(([, inv]): C.PendingInvitation => ({ id: inv.id, email: inv.email, ...(inv.displayName === undefined ? {} : { display_name: inv.displayName }), role_key: inv.roleKey, created_at: inv.createdAt, expires_at: inv.expiresAt }))
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
          return reply({ members, invitations: pending } satisfies C.Staff);
        }),

      inviteStaff: (input, opts) =>
        respond(S.createdInvitation, opts?.signal, async () => {
          const caller = await inClinic("staff.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!EMAIL.test(input.email)) {
            return invalid("email", "invalid email address");
          }
          // As the server: 1 to 200 characters of name, and a phone that is E.164 or 10 Indian digits.
          const displayName = input.display_name?.trim() ?? "";
          if (displayName.length > 200) {
            return invalid("display_name", "is longer than 200 characters");
          }
          const phoneDigits = input.phone?.replace(/[\s-]/g, "") ?? "";
          if (phoneDigits !== "" && !/^(\+[1-9]\d{7,14}|[6-9]\d{9})$/.test(phoneDigits)) {
            return invalid("phone", "is not a phone number");
          }
          const role = roleByKey(input.role_key, caller.clinic.id);
          if (role === undefined) {
            return invalid("role_key", "unknown role");
          }
          if (role.key === "owner" && caller.membership.role.key !== "owner") {
            return refuse(403, "forbidden", "Only an owner may invite an owner.");
          }
          const now = clock();
          const id = fakeUuid(random, now);
          const expiresAt = new Date(now.getTime() + 7 * 86_400_000).toISOString();
          const token = random.hex(32);
          invitations.set(token, { id, clinicId: caller.clinic.id, email: input.email, ...(displayName === "" ? {} : { displayName }), roleKey: role.key, createdAt: now.toISOString(), expiresAt, used: false });
          return reply({ id, email: input.email, role_key: role.key, expires_at: expiresAt, invite_token: token } satisfies C.CreatedInvitation);
        }),

      resendStaffInvitation: (id, opts) =>
        respond(S.createdInvitation, opts?.signal, async () => {
          const caller = await inClinic("staff.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = pendingInvitation(id, caller.clinic.id, clock().toISOString());
          if (found === undefined) {
            return notFound;
          }
          const [oldToken, inv] = found;
          if (inv.roleKey === "owner" && caller.membership.role.key !== "owner") {
            return refuse(403, "forbidden", "Only an owner may invite an owner.");
          }
          // A new link, valid for another 7 days; the old one stops working.
          const expiresAt = new Date(clock().getTime() + 7 * 86_400_000).toISOString();
          const token = random.hex(32);
          invitations.delete(oldToken);
          invitations.set(token, { ...inv, expiresAt });
          return reply({ id: inv.id, email: inv.email, role_key: inv.roleKey, expires_at: expiresAt, invite_token: token } satisfies C.CreatedInvitation);
        }),

      cancelStaffInvitation: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("staff.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = pendingInvitation(id, caller.clinic.id, clock().toISOString());
          if (found === undefined) {
            return notFound;
          }
          const [, inv] = found;
          if (inv.roleKey === "owner" && caller.membership.role.key !== "owner") {
            return refuse(403, "forbidden", "Only an owner may invite an owner.");
          }
          inv.expiresAt = clock().toISOString();
          return reply(undefined);
        }),

      changeStaffMember: (membershipId, changes, opts) =>
        respond(S.member, opts?.signal, async () => {
          const caller = await inClinic("staff.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const target = state.memberships.find((m) => m.id === membershipId && m.clinic_id === caller.clinic.id);
          if (target === undefined) {
            return notFound;
          }
          if (target.id === caller.membership.id) {
            return refuse(409, "conflict", "You can't change your own membership.");
          }
          const nextRole = changes.role_key == null ? undefined : roleByKey(changes.role_key, caller.clinic.id);
          if (changes.role_key != null && nextRole === undefined) {
            return invalid("role_key", "unknown role");
          }
          const rawStatus = changes.status ?? undefined;
          const nextStatus = rawStatus === undefined ? undefined : parseMemberStatus(rawStatus);
          if (rawStatus !== undefined && nextStatus === undefined) {
            return invalid("status", "unknown status");
          }
          const touchesOwner = target.role.key === "owner" || nextRole?.key === "owner";
          if (touchesOwner && caller.membership.role.key !== "owner") {
            return refuse(403, "forbidden", "Only an owner may do this.");
          }
          const wasActiveOwner = target.role.key === "owner" && (target.status ?? "active") === "active";
          const leavingOwner = wasActiveOwner && ((nextRole !== undefined && nextRole.key !== "owner") || (nextStatus !== undefined && nextStatus !== "active"));
          if (leavingOwner) {
            const otherActiveOwners = state.memberships.filter(
              (m) => m.clinic_id === caller.clinic.id && m.id !== target.id && m.role.key === "owner" && (m.status ?? "active") === "active",
            );
            if (otherActiveOwners.length === 0) {
              return refuse(409, "conflict", "The last active owner can't be changed.");
            }
          }
          if (nextRole !== undefined) target.role = nextRole;
          if (nextStatus !== undefined) target.status = nextStatus;
          return reply(wireMember(target, state) satisfies C.Member);
        }),

      listRoles: (opts) =>
        respond(S.rolesResponse, opts?.signal, async () => {
          // Both the team list (staff.manage) and the roles editor (roles.manage) need the list.
          let caller = await inClinic("staff.manage");
          if (!isCaller(caller) && !caller.ok && caller.status === 403) {
            caller = await inClinic("roles.manage");
          }
          if (!isCaller(caller)) {
            return caller;
          }
          const items = rolesOf(caller.clinic.id)
            .map((role): C.Role => wireRole(caller.clinic.id, role))
            .sort((a, b) => Number(b.is_template) - Number(a.is_template) || a.name.localeCompare(b.name));
          return reply({ items } satisfies C.Roles);
        }),

      getAccessCatalogue: (opts) =>
        respond(S.accessCatalogue, opts?.signal, async () => {
          const caller = await inClinic("roles.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const templates = Object.values(ROLES)
            .map(
              (t): C.RoleTemplate => ({
                key: t.key,
                name: t.name,
                description: t.name,
                permissions: sortGrants(t.permissions.map((key) => ({ key, scope: "all" }))),
              }),
            )
            .sort((a, b) => a.name.localeCompare(b.name));
          return reply({ permissions: PERMISSION_CATALOGUE.map((p) => ({ ...p, scopes: [...p.scopes] })), templates } satisfies C.AccessCatalogue);
        }),

      getRole: (key, opts) =>
        respond(S.roleDetail, opts?.signal, async () => {
          const caller = await inClinic("roles.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const role = rolesOf(caller.clinic.id).find((r) => r.key === key);
          return role === undefined ? notFound : reply(roleDetailOf(caller.clinic.id, role));
        }),

      setRolePermissions: (key, update, opts) =>
        respond(S.savedRole, opts?.signal, async () => {
          const caller = await inClinic("roles.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const role = rolesOf(caller.clinic.id).find((r) => r.key === key);
          if (role === undefined) {
            return notFound;
          }
          if (role.key === "owner") {
            return refuse(403, "forbidden", "the owner role always has full access and can't be changed or removed");
          }
          if (role.key === caller.membership.role.key) {
            return refuse(409, "conflict", "you can't change your own role's access; ask an owner");
          }
          const grants: C.RolePermission[] = [];
          for (const item of update.permissions) {
            const entry = PERMISSION_CATALOGUE.find((p) => p.key === item.key);
            const scope = item.scope ?? "all";
            if (entry === undefined) {
              return invalid("permissions", `unknown permission ${item.key}`);
            }
            if (scope !== "all" && scope !== "own" && scope !== "assigned") {
              return invalid("permissions", "scope must be all, own or assigned");
            }
            if (!entry.scopes.includes(scope)) {
              return invalid("permissions", `${item.key} can't be limited to ${scope} records`);
            }
            if (grants.some((g) => g.key === item.key)) {
              return invalid("permissions", `${item.key} is listed twice`);
            }
            grants.push({ key: item.key, scope });
          }
          const held: readonly string[] = caller.membership.role.permissions;
          const granting = grants.some((g) => !held.includes(g.key) && !role.permissions.some((p) => p.key === g.key && (p.scope === "all" || p.scope === g.scope)));
          if (granting) {
            return refuse(403, "forbidden", "you can only give access you have yourself");
          }
          const after = sortGrants(grants);
          const changed = JSON.stringify(after) !== JSON.stringify(role.permissions);
          if (changed) {
            role.history.unshift({
              id: fakeUuid(random, clock()),
              action: "permissions_changed",
              at: clock().toISOString(),
              changed_by: caller.user.id,
              changed_by_name: caller.user.display_name,
              before: role.permissions,
              after,
            });
            setGrants(caller.clinic.id, role, after);
          }
          return reply({ id: role.key, key: role.key, name: role.name, description: role.description, is_template: role.isTemplate, permissions: after, changed } satisfies C.SavedRole);
        }),

      createRole: (input, opts) =>
        respond(S.roleDetail, opts?.signal, async () => {
          const caller = await inClinic("roles.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const name = input.name.trim();
          if (name === "" || name.length > 80) {
            return invalid("name", "must be 1 to 80 characters");
          }
          const key = (input.key ?? name.toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_+|_+$/g, "")).slice(0, 40);
          if (!/^[a-z_]{2,40}$/.test(key)) {
            return invalid("key", "use 2 to 40 lower-case letters a to z and underscores");
          }
          if (input.template_key === "owner") {
            return invalid("template_key", "start from another role; only the owner role has full access");
          }
          const template = rolesOf(caller.clinic.id).find((r) => r.isTemplate && r.key === input.template_key);
          if (template === undefined) {
            return invalid("template_key", "is not a standard role");
          }
          const roles = rolesOf(caller.clinic.id);
          if (roles.some((r) => r.key === key)) {
            return refuse(409, "conflict", "a role with that key already exists");
          }
          const defaults = sortGrants(Object.values(ROLES).find((t) => t.key === template.key)?.permissions.map((k) => ({ key: k, scope: "all" as const })) ?? []);
          const role: ClinicRole = {
            key,
            name,
            description: input.description ?? null,
            isTemplate: false,
            templateKey: template.key,
            permissions: defaults,
            history: [{ id: fakeUuid(random, clock()), action: "created", at: clock().toISOString(), changed_by: caller.user.id, changed_by_name: caller.user.display_name, before: [], after: defaults }],
            role: asFakeRole(key, name, defaults),
          };
          roles.push(role);
          return reply(roleDetailOf(caller.clinic.id, role));
        }),

      deleteRole: (key, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("roles.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const roles = rolesOf(caller.clinic.id);
          const role = roles.find((r) => r.key === key);
          if (role === undefined) {
            return notFound;
          }
          if (role.key === "owner") {
            return refuse(403, "forbidden", "the owner role always has full access and can't be changed or removed");
          }
          if (role.isTemplate) {
            return refuse(409, "conflict", "standard roles can be edited or reset, not removed");
          }
          if (membersWith(caller.clinic.id, key) > 0) {
            return refuse(409, "conflict", "people still have this role or are invited with it; move them to another role first");
          }
          roles.splice(roles.indexOf(role), 1);
          return reply(undefined);
        }),

      listNotifications: (params, opts) =>
        respond(S.notificationList, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          if (!canSeeNotifications(caller)) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const limit = Math.min(Math.max(params?.limit ?? 30, 1), 100);
          const items = visibleNotifications(state, caller, clock())
            .filter((n) => params?.before === undefined || n.id < params.before)
            .filter((n) => params?.unreadOnly !== true || isUnread(n, caller))
            .sort((a, b) => (a.id < b.id ? 1 : -1))
            .slice(0, limit)
            .map((n): C.Notification => {
              const read = isRead(n, caller);
              // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the clinic and the readers stay on the server
              const { clinic_id, read_by, for_member, for_role, step_no, token_id, invoice_id, ...wire } = n;
              const token = token_id === undefined ? undefined : state.queueTokens.find((t) => t.id === token_id);
              const bill = invoice_id === undefined ? undefined : state.invoices.find((i) => i.id === invoice_id);
              return {
                ...wire,
                read,
                read_at: read ? n.created_at : null,
                ...(token === undefined ? {} : { queue_token: { id: token.id, number: token.token_number } }),
                ...(bill === undefined ? {} : { invoice: { id: bill.id, number: bill.number ?? null, ...invoiceMoney(bill, state) } }),
              };
            });
          return reply({ items } satisfies C.NotificationList);
        }),

      listInbox: (params, opts) =>
        respond(S.inboxList, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          if (!hasPermission(caller.membership.role.permissions, "appointments.read")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const limit = Math.min(Math.max(params?.limit ?? 30, 1), 100);
          const items = visibleNotifications(state, caller, clock())
            .filter((n) => n.kind === "booking_requested" && n.appointment != null)
            .filter((n) => params?.before === undefined || n.id < params.before)
            .sort((a, b) => (a.id < b.id ? 1 : -1))
            .flatMap((n): C.InboxMessage[] => {
              const a = n.appointment;
              if (a == null) return [];
              const open = a.status === "requested";
              return [
                {
                  id: n.id,
                  kind: "booking_reminder",
                  audience: "clinic",
                  created_at: n.created_at,
                  notification_id: n.id,
                  open,
                  handled_at: open ? null : n.created_at,
                  appointment_id: a.id,
                  starts_at: a.starts_at,
                  practitioner_id: a.practitioner_id,
                  practitioner_name: a.practitioner_name,
                },
              ];
            })
            .filter((m) => params?.openOnly !== true || m.open)
            .slice(0, limit);
          return reply({ items } satisfies C.InboxList);
        }),

      countUnreadNotifications: (opts) =>
        respond(S.unreadCount, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          if (!canSeeNotifications(caller)) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const unread = visibleNotifications(state, caller, clock()).filter((n) => isUnread(n, caller)).length;
          return reply({ unread: Math.min(unread, 100) } satisfies C.UnreadCount);
        }),

      markNotificationRead: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const found = visibleNotifications(state, caller, clock()).find((n) => n.id === id);
          if (found === undefined) {
            return notFound;
          }
          found.read_by = [...new Set([...(found.read_by ?? []), caller.membership.id])];
          return { ok: true, body: undefined };
        }),

      markAllNotificationsRead: (opts) =>
        respond(S.markedRead, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const unread = visibleNotifications(state, caller, clock()).filter((n) => isUnread(n, caller));
          for (const n of unread) {
            n.read_by = [...(n.read_by ?? []), caller.membership.id];
          }
          return reply({ marked: unread.length } satisfies C.MarkedRead);
        }),

      getMyDashboardLayout: (opts) =>
        respond(S.dashboardLayoutView, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const own = dashboardLayouts.get(`member:${caller.membership.id}`);
          if (own !== undefined) return reply(dashboardView(own, "member"));
          const clinic = dashboardLayouts.get(`clinic:${caller.clinic.id}`);
          return reply(clinic === undefined ? dashboardView(builtInLayout(), "template") : dashboardView(clinic, "clinic"));
        }),

      saveMyDashboardLayout: (layout, opts) =>
        respond(S.dashboardLayoutView, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const checked = validateLayout(layout);
          if (!checked.ok) return refused(checked.message);
          dashboardLayouts.set(`member:${caller.membership.id}`, checked.layout);
          return reply(dashboardView(checked.layout, "member"));
        }),

      resetMyDashboardLayout: (opts) =>
        respond(S.dashboardLayoutView, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          dashboardLayouts.delete(`member:${caller.membership.id}`);
          const clinic = dashboardLayouts.get(`clinic:${caller.clinic.id}`);
          return reply(clinic === undefined ? dashboardView(builtInLayout(), "template") : dashboardView(clinic, "clinic"));
        }),

      getDashboardLayout: (opts) =>
        respond(S.dashboardLayoutView, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const clinic = dashboardLayouts.get(`clinic:${caller.clinic.id}`);
          return reply(clinic === undefined ? dashboardView(builtInLayout(), "template") : dashboardView(clinic, "clinic"));
        }),

      saveDashboardLayout: (layout, opts) =>
        respond(S.dashboardLayoutView, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const checked = validateLayout(layout);
          if (!checked.ok) return refused(checked.message);
          dashboardLayouts.set(`clinic:${caller.clinic.id}`, checked.layout);
          return reply(dashboardView(checked.layout, "clinic"));
        }),

      resetDashboardLayout: (opts) =>
        respond(S.dashboardLayoutView, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          dashboardLayouts.delete(`clinic:${caller.clinic.id}`);
          return reply(dashboardView(builtInLayout(), "template"));
        }),

      getClinicSettings: (opts) =>
        respond(S.clinicSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wireClinicSettings(caller.clinic) satisfies C.ClinicSettings);
        }),

      updateClinicSettings: (changes, opts) =>
        respond(S.clinicSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const problem = validateClinicSettingsChanges(changes);
          if (problem !== null) {
            return problem;
          }
          const clinic = caller.clinic;
          if (changes.letterhead != null) {
            const letterheadProblem = validateLetterheadChanges(changes.letterhead, clinic, state.practitioners);
            if (letterheadProblem !== null) {
              return letterheadProblem;
            }
            applyLetterheadChanges(clinic, changes.letterhead);
          }
          if (changes.name != null) clinic.name = changes.name;
          if (changes.legal_name !== undefined) clinic.legal_name = changes.legal_name === "" ? null : changes.legal_name;
          if (changes.gstin !== undefined) clinic.gstin = changes.gstin === "" ? null : changes.gstin;
          if (changes.timezone != null) clinic.timezone = changes.timezone;
          if (changes.phone !== undefined) {
            clinic.phone = changes.phone === "" || changes.phone === null ? null : normalizeClinicPhone(changes.phone);
          }
          if (changes.upi_id !== undefined) clinic.upi_id = changes.upi_id === "" ? null : changes.upi_id;
          if (changes.month_revenue_target_paise != null) {
            clinic.month_revenue_target_paise = changes.month_revenue_target_paise === 0 ? null : changes.month_revenue_target_paise;
          }
          if (changes.prescription_footer !== undefined) clinic.prescription_footer = changes.prescription_footer === "" ? null : changes.prescription_footer;
          if (changes.address !== undefined) clinic.address = changes.address ?? {};
          if (changes.online_booking != null) {
            const next = { ...bookingSettings(clinic) };
            for (const [key, value] of Object.entries(changes.online_booking)) {
              if (value != null) {
                Object.assign(next, { [key]: value });
              }
            }
            clinic.online_booking = next;
          }
          if (changes.branding !== undefined) {
            const rawMode = changes.branding?.mode ?? undefined;
            clinic.branding = {
              brand: changes.branding?.brand ?? clinic.branding.brand,
              mode: (rawMode === undefined ? undefined : parseThemeMode(rawMode)) ?? clinic.branding.mode,
            };
          }
          return reply(wireClinicSettings(clinic) satisfies C.ClinicSettings);
        }),

      getLetterhead: (opts) =>
        respond(S.letterheadDocument, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wireLetterheadDocument(caller.clinic, state.practitioners) satisfies C.LetterheadDocument);
        }),

      uploadLetterheadImage: (slot, form, opts) =>
        respond(S.letterhead, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const file = form.get("file");
          if (!(file instanceof File) || file.size === 0) {
            return invalid("image", "image must be a PNG or JPEG of at most 2 MB");
          }
          if (file.size > 2 * 1024 * 1024) {
            return refuse(413, "payload_too_large", "image: must be at most 2 MB");
          }
          if (file.type !== "image/png" && file.type !== "image/jpeg") {
            return invalid("image", "image must be a PNG or JPEG of at most 2 MB");
          }
          const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : `blob:fake/${fakeUuid(random, clock())}`;
          caller.clinic.letterhead_images = { ...caller.clinic.letterhead_images, [slot]: url };
          return reply(wireLetterhead(caller.clinic) satisfies C.Letterhead);
        }),

      removeLetterheadImage: (slot, opts) =>
        respond(S.letterhead, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const images = caller.clinic.letterhead_images ?? {};
          caller.clinic.letterhead_images = {
            ...(slot !== "letterhead" && images.letterhead !== undefined ? { letterhead: images.letterhead } : {}),
            ...(slot !== "logo" && images.logo !== undefined ? { logo: images.logo } : {}),
          };
          return reply(wireLetterhead(caller.clinic) satisfies C.Letterhead);
        }),

      getClinicHours: (opts) =>
        respond(S.clinicHours, opts?.signal, async () => {
          const caller = await inClinic("appointments.read");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply({ shifts: caller.clinic.opening_shifts ?? [] } satisfies C.ClinicHours);
        }),

      setClinicHours: (change, opts) =>
        respond(S.clinicHours, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (change.shifts.length > 28) {
            return invalid("shifts", "at most 28");
          }
          const sorted = [...change.shifts].sort((a, b) => a.weekday - b.weekday || a.starts.localeCompare(b.starts));
          for (const [i, s] of sorted.entries()) {
            const before = sorted[i - 1];
            if (s.starts >= s.ends) {
              return invalid("shifts", "the end must be after the start");
            }
            if (before !== undefined && before.weekday === s.weekday && s.starts < before.ends) {
              return invalid("shifts", "shifts overlap");
            }
          }
          const branch = change.branch_id ?? caller.clinic.id;
          caller.clinic.opening_shifts = sorted.map((s) => ({ branch_id: branch, weekday: s.weekday, starts: s.starts, ends: s.ends }));
          return reply({ shifts: caller.clinic.opening_shifts } satisfies C.ClinicHours);
        }),

      listConsentNotices: (opts) =>
        respond(S.consentNoticeList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply({ items: [...(caller.clinic.consent_notices ?? [])].reverse() } satisfies C.ConsentNoticeList);
        }),

      publishConsentNotice: (notice, opts) =>
        respond(S.consentNotice, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const label = notice.label.trim();
          if (label.length < 1 || label.length > 40) {
            return invalid("label", "must be 1 to 40 characters");
          }
          if (notice.body.trim() === "" || notice.body.length > 20000) {
            return invalid("body", "must be 1 to 20,000 characters");
          }
          const list = (caller.clinic.consent_notices ??= []);
          const row: C.ConsentNotice = {
            id: fakeUuid(random, clock()),
            version: list.length + 1,
            label,
            body: notice.body,
            published_at: new Date(clock()).toISOString(),
            published_by: caller.user.display_name,
          };
          list.push(row);
          return { ok: true, status: 201, body: row };
        }),

      getNotificationSettings: (opts) =>
        respond(S.notificationSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(notificationSettings(caller.clinic) satisfies C.NotificationSettings);
        }),

      updateNotificationSettings: (changes, opts) =>
        respond(S.notificationSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const next = applyNotificationChanges(caller.clinic, changes);
          if ("ok" in next) {
            return next;
          }
          caller.clinic.notification_settings = next;
          return reply(next satisfies C.NotificationSettings);
        }),

      uploadClinicLogo: (form, opts) =>
        respond(S.clinicSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const file = form.get("file");
          if (!(file instanceof File) || file.size === 0) {
            return invalid("image", "image must be a PNG or JPEG of at most 2 MB");
          }
          if (file.size > 2 * 1024 * 1024) {
            return refuse(413, "payload_too_large", "image: must be at most 2 MB");
          }
          if (file.type !== "image/png" && file.type !== "image/jpeg") {
            return invalid("image", "image must be a PNG or JPEG of at most 2 MB");
          }
          const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : `blob:fake/${fakeUuid(random, clock())}`;
          caller.clinic.letterhead_images = { ...caller.clinic.letterhead_images, logo: url };
          return reply(wireClinicSettings(caller.clinic) satisfies C.ClinicSettings);
        }),

      updateMe: (changes, opts) =>
        respond(S.profile, opts?.signal, async () => {
          const id = await subject();
          const user = state.users.find((u) => u.id === id);
          if (user === undefined) {
            return signedOut;
          }
          if (changes.display_name != null && (changes.display_name.trim().length < 1 || changes.display_name.length > 200)) {
            return invalid("display_name", "must be 1 to 200 characters");
          }
          let phone: string | null | undefined;
          if (changes.phone != null) {
            phone = changes.phone.trim() === "" ? null : normalizeClinicPhone(changes.phone.replace(/\s+/g, ""));
            if (phone !== null && !(E164.test(phone) && (!phone.startsWith("+91") || INDIAN_MOBILE.test(phone)))) {
              return invalid("phone", "is not a valid phone number");
            }
            if (phone !== null && state.users.some((u) => u.id !== user.id && u.phone === phone)) {
              return refuse(409, "conflict", "that phone number belongs to another account");
            }
          }
          if (changes.display_name != null) {
            user.display_name = changes.display_name.trim();
          }
          if (phone === null) {
            delete user.phone;
          } else if (phone !== undefined) {
            user.phone = phone;
          }
          return reply({ display_name: user.display_name, phone: user.phone ?? null } satisfies C.Profile);
        }),

      putMyAvatar: (form, opts) =>
        respond(S.avatar, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const file = form.get("file");
          const preset = form.get("preset");
          const hasFile = file instanceof File && file.size > 0;
          const hasPreset = typeof preset === "string" && preset !== "";
          if (hasFile === hasPreset) {
            return refuse(400, "invalid_request", "send exactly one of preset and file");
          }
          if (hasPreset) {
            if (!/^[a-z][a-z0-9_]{0,31}$/.test(preset)) {
              return refuse(400, "invalid_request", "preset is not a valid preset id");
            }
            caller.user.avatar = { preset };
          } else if (file instanceof File) {
            if (file.type !== "image/png" && file.type !== "image/jpeg") {
              return refuse(400, "invalid_request", "the photo must be a PNG or JPEG");
            }
            if (file.size > 2 * 1024 * 1024) {
              return refuse(400, "invalid_request", "the photo must be at most 2 MB");
            }
            const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : `blob:fake/${fakeUuid(random, clock())}`;
            caller.user.avatar = { photo_url: url };
          }
          return reply({ ...caller.user.avatar } satisfies C.Avatar);
        }),

      deleteMyAvatar: (opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          delete caller.user.avatar;
          return reply(undefined);
        }),

      revokeCurrentSession: (opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const id = await subject();
          if (id === undefined) {
            return signedOut;
          }
          const now = clock().toISOString();
          // The current session is the most recently used one, as `listMySessions` says.
          const current = state.sessions
            .filter((s) => s.user_id === id && !s.revoked && s.expires_at > now)
            .sort((a, b) => b.last_active_at.localeCompare(a.last_active_at))[0];
          if (current !== undefined) {
            current.revoked = true;
          }
          return reply(undefined);
        }),

      deleteMyAccount: (opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const id = await subject();
          const user = state.users.find((u) => u.id === id);
          if (id === undefined || user === undefined) {
            // Unknown, or already deleted: the session ended with the first call.
            return state.platformUsers.some((u) => u.id === id)
              ? refuse(409, "platform_staff", "Sakalya staff accounts are managed in the console.")
              : signedOut;
          }
          const active = (m: FakeMembership) => (m.status ?? "active") === "active";
          const mine = state.memberships.filter((m) => m.user_id === id);
          const sole = mine.filter(
            (m) =>
              m.role.key === "owner" &&
              active(m) &&
              !state.memberships.some((o) => o.clinic_id === m.clinic_id && o.user_id !== id && o.role.key === "owner" && active(o)),
          );
          if (sole.length > 0) {
            const clinics = sole.flatMap((m) => state.clinics.filter((c) => c.id === m.clinic_id).map((c) => ({ id: c.id, name: c.name })));
            return {
              ok: false,
              status: 409,
              body: { error: { code: "last_owner", message: "Make another member an owner of these clinics first." }, clinics },
            };
          }
          for (const m of mine) {
            m.status = "left";
          }
          for (const session of state.sessions.filter((s) => s.user_id === id)) {
            session.revoked = true;
          }
          state.users.splice(state.users.indexOf(user), 1);
          return reply(undefined);
        }),

      revokeOtherSessions: (opts) =>
        respond(S.revokedSessions, opts?.signal, async () => {
          const id = await subject();
          if (id === undefined) {
            return signedOut;
          }
          const now = clock().toISOString();
          const mine = state.sessions
            .filter((s) => s.user_id === id && !s.revoked && s.expires_at > now)
            .sort((a, b) => b.last_active_at.localeCompare(a.last_active_at));
          // The current session is the most recently used one, as `listMySessions` says.
          const others = mine.slice(1);
          for (const session of others) {
            session.revoked = true;
          }
          return reply({ revoked: others.length } satisfies C.RevokedSessions);
        }),

      listMySessions: (opts) =>
        respond(S.mySessionsResponse, opts?.signal, async () => {
          const id = await subject();
          if (id === undefined) {
            return signedOut;
          }
          const now = clock().toISOString();
          const mine = state.sessions
            .filter((s) => s.user_id === id && !s.revoked && s.expires_at > now)
            .sort((a, b) => b.last_active_at.localeCompare(a.last_active_at));
          const newest = mine[0];
          return reply({
            items: mine.map(
              (s): C.MySession => ({
                id: s.id,
                audience: s.audience,
                created_at: s.created_at,
                last_active_at: s.last_active_at,
                expires_at: s.expires_at,
                current: s === newest,
              }),
            ),
          } satisfies C.MySessions);
        }),

      revokeMySession: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const userId = await subject();
          if (userId === undefined) {
            return signedOut;
          }
          const found = state.sessions.find((s) => s.id === id && s.user_id === userId);
          if (found === undefined) {
            return notFound;
          }
          found.revoked = true;
          return { ok: true, body: undefined };
        }),

      listClinics: (opts) =>
        respond(S.consoleClinics, opts?.signal, () =>
          inConsole(() =>
            reply({
              items: [...state.clinics]
                .sort((a, b) => b.created_at.localeCompare(a.created_at))
                .map((c) => ({
                  id: c.id,
                  slug: c.slug,
                  name: c.name,
                  specialty: c.specialty,
                  status: c.status,
                  created_at: c.created_at,
                  portal_host: c.host,
                  address_status: c.address_status ?? "ready",
                  active_members: state.memberships.filter((m) => m.clinic_id === c.id).length,
                  patients: state.patients.filter((p) => p.clinic_id === c.id).length,
                })),
            } satisfies C.ConsoleClinics),
          ),
        ),

      createClinic: (input, opts) =>
        respond(S.createdClinic, opts?.signal, () =>
          inConsole(() => {
            const slug = input.slug ?? deriveSlug(input.name);
            const problem = validateNewClinic(input, slug, state.clinics);
            if (problem !== null) {
              return problem;
            }
            const now = clock();
            const clinic: FakeClinic = {
              id: fakeUuid(random, now),
              slug,
              name: input.name.trim(),
              host: `${slug}.localtest.me`,
              timezone: "Asia/Kolkata",
              branding: { brand: "#14a89a", mode: "light" },
              specialty: input.specialty ?? "dental",
              status: "trial",
              created_at: now.toISOString(),
              number_prefix: slug.slice(0, 2).toUpperCase(),
              address_status: "pending",
            };
            state.clinics.push(clinic);
            const inviteToken = random.hex(32);
            const expiresAt = new Date(now.getTime() + 7 * 86_400_000).toISOString();
            invitations.set(inviteToken, {
              id: fakeUuid(random, now),
              clinicId: clinic.id,
              email: input.owner_email,
              roleKey: "owner",
              createdAt: now.toISOString(),
              expiresAt,
              used: false,
            });
            return reply({
              id: clinic.id,
              slug,
              portal_host: clinic.host,
              invitation_id: fakeUuid(random, now),
              invite_token: inviteToken,
              invite_expires_at: expiresAt,
            } satisfies C.CreatedClinic);
          }),
        ),

      getMetrics: (range, opts) =>
        respond(S.metricsResponse, opts?.signal, () => inConsole(() => reply(createMetrics(range, clock()) satisfies C.ServiceMetrics))),

      getRouteInsights: (range, opts) =>
        respond(S.routeInsights, opts?.signal, () => inConsole(() => reply(createRouteInsights(range, clock()) satisfies C.ApiRouteInsights))),

      getFrontEndInsights: (range, opts) =>
        respond(S.frontEndInsights, opts?.signal, () => inConsole(() => reply(createFrontEndInsights(range, clock()) satisfies C.FrontEndInsights))),

      getPageInsights: (range, opts) =>
        respond(S.pageInsights, opts?.signal, () => inConsole(() => reply(createPageInsights(range, clock()) satisfies C.PageInsights))),

      getDbInsights: (range, opts) =>
        respond(S.dbInsights, opts?.signal, () => inConsole(() => reply(createDbInsights(range, clock()) satisfies C.DbInsights))),

      getUsageInsights: (range, opts) =>
        respond(S.usageInsights, opts?.signal, () => inConsole(() => reply(createUsageInsights(range, clock()) satisfies C.UsageInsights))),

      getCostInsights: (opts) => respond(S.costInsights, opts?.signal, () => inConsole(() => reply(createCostInsights(clock()) satisfies C.CostInsights))),

      getQuality: (limit, opts) =>
        respond(S.qualityReport, opts?.signal, () =>
          inConsole(() => {
            const runs = state.quality.runs.slice(0, limit ?? 30);
            return reply({ ...state.quality, runs } satisfies C.QualityReport);
          }),
        ),

      submitRegistration: (input, opts) =>
        respond(S.registrationReceived, opts?.signal, () => {
          const clinicName = input.clinic_name.trim();
          const city = input.city.trim();
          const contactName = input.contact_name.trim();
          const email = input.email.trim();
          if (clinicName.length < 2) return invalid("clinic_name", "enter the clinic's name");
          if (city.length < 2) return invalid("city", "enter the clinic's city");
          if (contactName.length < 2) return invalid("contact_name", "enter a contact name");
          if (!EMAIL.test(email)) return invalid("email", "invalid email address");
          const specialty = input.specialty === "general" ? "general" : "dental";
          const now = clock();
          const existing = state.applications.find((a) => a.status === "pending" && a.email.toLowerCase() === email.toLowerCase());
          if (existing !== undefined) {
            existing.submissions += 1;
            existing.clinic_name = clinicName;
            existing.city = city;
            existing.specialty = specialty;
            existing.contact_name = contactName;
            existing.phone = input.phone ?? existing.phone ?? null;
            existing.message = input.message ?? existing.message ?? null;
            existing.updated_at = now.toISOString();
          } else {
            state.applications.push({
              id: fakeUuid(random, now),
              clinic_name: clinicName,
              city,
              specialty,
              contact_name: contactName,
              email,
              phone: input.phone ?? null,
              message: input.message ?? null,
              status: "pending",
              submissions: 1,
              created_at: now.toISOString(),
              updated_at: now.toISOString(),
            });
          }
          return reply({
            status: "received",
            message: "Thanks. We'll be in touch within a couple of working days.",
          } satisfies C.RegistrationReceived);
        }),

      listMySupportGrants: (opts) =>
        respond(S.staffSupportGrants, opts?.signal, async () => {
          const staffId = await subject();
          return inConsole(() => reply({ items: supportGrantsOf(state, staffId, clock(), taskMemberName) } satisfies C.StaffSupportGrants));
        }),

      listApplications: (status, opts) =>
        respond(S.applications, opts?.signal, () =>
          inConsole(() => {
            const items = state.applications
              .filter((a) => status === undefined || a.status === status)
              .sort((a, b) => b.created_at.localeCompare(a.created_at))
              .map(wireApplication);
            return reply({ items } satisfies C.Applications);
          }),
        ),

      checkSlug: (query, opts) =>
        respond(S.slugCheck, opts?.signal, () =>
          inConsole(() => {
            const typed = query.slug?.trim() ?? "";
            const slug = typed === "" ? deriveSlug(query.name) : typed;
            const host = `${slug}.localtest.me`;
            if (!SLUG.test(slug) || slug.includes("--") || RESERVED_SLUGS.has(slug)) {
              const problem = RESERVED_SLUGS.has(slug) ? "is reserved" : "use 3 to 30 lowercase letters, digits or single hyphens";
              return reply({ slug, portal_host: host, available: false, problem, suggestions: [deriveSlug(query.name)] } satisfies C.SlugCheck);
            }
            const taken = (s: string) => state.clinics.some((c) => c.slug === s);
            if (!taken(slug)) {
              return reply({ slug, portal_host: host, available: true, problem: null, suggestions: [] } satisfies C.SlugCheck);
            }
            const city = query.city === undefined ? "" : deriveSlug(query.city);
            const candidates = [city === "" ? "" : `${slug}-${city}`, `${slug}-${random.hex(3).slice(0, 3)}`, `${slug}-${random.hex(3).slice(0, 3)}`];
            const suggestions = candidates.filter((s) => s !== "" && SLUG.test(s) && !taken(s));
            return reply({ slug, portal_host: host, available: false, problem: null, suggestions } satisfies C.SlugCheck);
          }),
        ),

      approveApplication: (id, input, opts) =>
        respond(S.approvedApplication, opts?.signal, async () => {
          const callerId = await subject();
          return inConsole(() => {
            const application = state.applications.find((a) => a.id === id);
            if (application === undefined || application.status !== "pending") {
              return notFound;
            }
            const slug = input.slug ?? deriveSlug(application.clinic_name);
            const problem = validateNewClinic(
              { name: application.clinic_name, slug, specialty: application.specialty, owner_email: application.email },
              slug,
              state.clinics,
            );
            if (problem !== null) {
              return problem;
            }
            const now = clock();
            const clinic: FakeClinic = {
              id: fakeUuid(random, now),
              slug,
              name: application.clinic_name,
              host: `${slug}.localtest.me`,
              timezone: "Asia/Kolkata",
              branding: { brand: "#14a89a", mode: "light" },
              specialty: application.specialty,
              status: "trial",
              created_at: now.toISOString(),
              number_prefix: slug.slice(0, 2).toUpperCase(),
              address_status: "pending",
            };
            state.clinics.push(clinic);
            const invitationId = fakeUuid(random, now);
            const token = random.hex(32);
            const expiresAt = new Date(now.getTime() + 7 * 86_400_000).toISOString();
            invitations.set(token, {
              id: invitationId,
              clinicId: clinic.id,
              email: application.email,
              roleKey: "owner",
              createdAt: now.toISOString(),
              expiresAt,
              used: false,
            });
            application.status = "approved";
            application.clinic_id = clinic.id;
            application.decided_at = now.toISOString();
            application.decided_by = callerId ?? null;
            application.updated_at = now.toISOString();
            return reply({
              clinic_id: clinic.id,
              slug,
              portal_host: clinic.host,
              invitation_id: invitationId,
              invite_link: `https://${clinic.host}/invite#${token}`,
              invite_expires_at: expiresAt,
              account_ready: true,
            } satisfies C.ApprovedApplication);
          });
        }),

      rejectApplication: (id, input, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const callerId = await subject();
          return inConsole(() => {
            const application = state.applications.find((a) => a.id === id);
            if (application === undefined || application.status !== "pending") {
              return notFound;
            }
            const now = clock();
            application.status = "rejected";
            application.decided_at = now.toISOString();
            application.decided_by = callerId ?? null;
            application.decision_reason = input.reason ?? null;
            application.updated_at = now.toISOString();
            return { ok: true, body: undefined };
          });
        }),

      getClinicDetail: (id, opts) =>
        respond(S.clinicDetail, opts?.signal, () =>
          inConsole(() => {
            const clinic = state.clinics.find((c) => c.id === id);
            if (clinic === undefined) {
              return notFound;
            }
            const members = state.memberships.filter((m) => m.clinic_id === clinic.id).map((m) => wireClinicMember(m, state));
            const now = clock().toISOString();
            const pending = [...invitations.entries()]
              .filter(([, inv]) => inv.clinicId === clinic.id && !inv.used && inv.expiresAt > now)
              .map(
                ([, inv]): C.ClinicInvitation => ({
                  id: inv.id,
                  email: inv.email,
                  role_key: inv.roleKey,
                  role_name: roleByKey(inv.roleKey)?.name ?? inv.roleKey,
                  expires_at: inv.expiresAt,
                  created_at: inv.createdAt,
                }),
              )
              .sort((a, b) => b.created_at.localeCompare(a.created_at));
            return reply({
              id: clinic.id,
              slug: clinic.slug,
              name: clinic.name,
              specialty: clinic.specialty,
              status: clinic.status,
              timezone: clinic.timezone,
              created_at: clinic.created_at,
              hosts: [clinic.host],
              address_status: clinic.address_status ?? "ready",
              address_error: clinic.address_error ?? null,
              active_members: members.filter((m) => m.status === "active").length,
              patients: state.patients.filter((p) => p.clinic_id === clinic.id).length,
              pending_invitations: pending.length,
              whatsapp_phone_number_id: whatsappNumbers.get(clinic.id) ?? null,
              members,
              invitations: pending,
            } satisfies C.ClinicDetail);
          }),
        ),

      inviteToClinic: (id, input, opts) =>
        respond(S.clinicInvited, opts?.signal, () =>
          inConsole(() => {
            const clinic = state.clinics.find((c) => c.id === id);
            if (clinic === undefined) {
              return notFound;
            }
            if (!EMAIL.test(input.email)) {
              return invalid("email", "invalid email address");
            }
            const role = roleByKey(input.role_key);
            if (role === undefined) {
              return invalid("role_key", "unknown role");
            }
            const now = clock();
            const invitationId = fakeUuid(random, now);
            const token = random.hex(32);
            const expiresAt = new Date(now.getTime() + 7 * 86_400_000).toISOString();
            invitations.set(token, {
              id: invitationId,
              clinicId: clinic.id,
              email: input.email,
              roleKey: role.key,
              createdAt: now.toISOString(),
              expiresAt,
              used: false,
            });
            return reply({
              id: invitationId,
              email: input.email,
              role_key: role.key,
              invite_link: `https://${clinic.host}/invite#${token}`,
              expires_at: expiresAt,
              account_ready: true,
            } satisfies C.ClinicInvited);
          }),
        ),

      resendOwnerInvitation: (id, opts) =>
        respond(S.resentOwnerInvitation, opts?.signal, () =>
          inConsole(() => {
            const clinic = state.clinics.find((c) => c.id === id);
            if (clinic === undefined) {
              return notFound;
            }
            const owner = [...invitations.entries()]
              .filter(([, inv]) => inv.clinicId === clinic.id && inv.roleKey === "owner")
              .sort(([, a], [, b]) => a.createdAt.localeCompare(b.createdAt))[0];
            if (owner === undefined) {
              return notFound;
            }
            const [oldToken, invitation] = owner;
            if (invitation.used) {
              return refuse(409, "conflict", "The owner has already joined.");
            }
            invitations.delete(oldToken);
            const token = random.hex(32);
            const expiresAt = new Date(clock().getTime() + 7 * 86_400_000).toISOString();
            invitations.set(token, { ...invitation, expiresAt });
            return reply({
              id: invitation.id,
              email: invitation.email,
              invite_link: `https://${clinic.host}/invite#${token}`,
              expires_at: expiresAt,
            } satisfies C.ResentOwnerInvitation);
          }),
        ),

      setClinicWhatsappNumber: (id, input, opts) =>
        respond(S.clinicWhatsappNumber, opts?.signal, () =>
          inConsole(() => {
            if (!state.clinics.some((c) => c.id === id)) {
              return notFound;
            }
            const number = input.phone_number_id;
            if (number !== null && !/^[0-9]{1,30}$/.test(number)) {
              return refuse(422, "invalid_whatsapp_number", "phone_number_id must be 1 to 30 digits.");
            }
            if (number !== null && [...whatsappNumbers].some(([clinic, n]) => n === number && clinic !== id)) {
              return refuse(409, "number_in_use", "Another clinic already has that WhatsApp number.");
            }
            if (number === null) {
              whatsappNumbers.delete(id);
            } else {
              whatsappNumbers.set(id, number);
            }
            return reply({ phone_number_id: number } satisfies C.ClinicWhatsappNumber);
          }),
        ),

      getOwnerInvitationDelivery: (id, opts) =>
        respond(S.ownerInvitationDelivery, opts?.signal, () =>
          inConsole(() => {
            const clinic = state.clinics.find((c) => c.id === id);
            if (clinic === undefined) {
              return notFound;
            }
            const owner = [...invitations.values()]
              .filter((inv) => inv.clinicId === clinic.id && inv.roleKey === "owner")
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
            // The fake has no email provider, so a queued email only reached the log.
            return reply(
              owner === undefined
                ? ({ status: "not_queued", attempts: 0 } satisfies C.OwnerInvitationDelivery)
                : ({ status: "not_sent", provider: "log", attempts: 1, queued_at: owner.createdAt, sent_at: owner.createdAt } satisfies C.OwnerInvitationDelivery),
            );
          }),
        ),

      searchDrugs: (input, opts) =>
        respond(S.drugList, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const q = (input.q ?? "").trim().toLowerCase();
          const limit = input.limit ?? 20;
          const matches = state.drugs.filter(
            (d) => q === "" || d.generic_name.toLowerCase().includes(q) || (d.brand_name ?? "").toLowerCase().includes(q) || d.strength.toLowerCase().includes(q),
          );
          const sorted = matches.sort((a, b) => {
            const aStarts = a.generic_name.toLowerCase().startsWith(q) ? 0 : 1;
            const bStarts = b.generic_name.toLowerCase().startsWith(q) ? 0 : 1;
            return aStarts - bStarts || a.generic_name.localeCompare(b.generic_name);
          });
          return reply({ items: sorted.slice(0, limit).map(wireDrug) } satisfies C.DrugList);
        }),

      listPriceItems: (opts) =>
        respond(S.priceItemList, opts?.signal, async () => {
          const caller = await inClinic("billing.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = state.priceItems
            .filter((p) => p.clinic_id === caller.clinic.id)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(wirePriceItem);
          return reply({ items } satisfies C.PriceItemList);
        }),

      addPriceItem: (input, opts) =>
        respond(S.priceItem, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const name = (input.name ?? "").trim();
          if (name.length < 1) {
            return invalid("name", "name is required");
          }
          const price = input.price_paise;
          if (price == null || !Number.isInteger(price) || price < 0) {
            return invalid("price_paise", "price_paise is required");
          }
          const code = input.code == null || input.code === "" ? null : input.code;
          if (code !== null && state.priceItems.some((p) => p.clinic_id === caller.clinic.id && p.code === code)) {
            return refuse(409, "conflict", "another entry has this code");
          }
          const gstRate = input.gst_rate ?? 0;
          const taxable = input.taxable ?? gstRate > 0;
          const item: FakePriceItem = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            name,
            code,
            category: input.category == null || input.category === "" ? null : input.category,
            treatment_code: input.treatment_code == null || input.treatment_code === "" ? null : input.treatment_code.trim().toLowerCase(),
            price_paise: price,
            taxable,
            gst_rate: gstRate,
            sac_hsn: input.sac_hsn == null || input.sac_hsn === "" ? null : input.sac_hsn,
            active: input.active ?? true,
          };
          state.priceItems.push(item);
          return reply(wirePriceItem(item) satisfies C.PriceItem);
        }),

      changePriceItem: (id, input, opts) =>
        respond(S.priceItem, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const item = state.priceItems.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (item === undefined) {
            return notFound;
          }
          if (input.code !== undefined) {
            const code = input.code === "" || input.code === null ? null : input.code;
            if (code !== null && state.priceItems.some((p) => p.id !== item.id && p.clinic_id === caller.clinic.id && p.code === code)) {
              return refuse(409, "conflict", "another entry has this code");
            }
            item.code = code;
          }
          if (input.name != null) item.name = input.name;
          if (input.category !== undefined) item.category = input.category === "" ? null : input.category;
          if (input.treatment_code !== undefined) {
            item.treatment_code =
              input.treatment_code === "" || input.treatment_code === null ? null : input.treatment_code.trim().toLowerCase();
          }
          if (input.price_paise != null) item.price_paise = input.price_paise;
          if (input.taxable != null) item.taxable = input.taxable;
          if (input.gst_rate != null) item.gst_rate = input.gst_rate;
          if (input.sac_hsn !== undefined) item.sac_hsn = input.sac_hsn === "" ? null : input.sac_hsn;
          if (input.active != null) item.active = input.active;
          return reply(wirePriceItem(item) satisfies C.PriceItem);
        }),

      getStock: (opts) =>
        respond(S.stockSummary, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const levels = byUrgency(clinicLevels(caller.clinic));
          const active = levels.filter((l) => l.item.active);
          const count = (status: C.StockLevel["status"]): number => active.filter((l) => l.status === status).length;
          return reply({
            counts: { critical: count("critical"), low: count("low"), expiring: count("expiring"), ok: count("ok") },
            items: levels,
          } satisfies C.StockSummary);
        }),

      listLowStock: (opts) =>
        respond(S.inventoryItemList, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = byUrgency(clinicLevels(caller.clinic))
            .filter((l) => l.item.active && (l.status === "low" || l.status === "critical"))
            .map((level): C.StockLevel => {
              const item = inventoryItemOf(caller.clinic, level.item.id);
              const insight = item === undefined ? undefined : insightOf(caller.clinic, item);
              return insight?.days_cover == null ? level : { ...level, days_cover: insight.days_cover, runs_out_on: insight.runs_out_on ?? null };
            });
          return reply({ items } satisfies C.InventoryItemList);
        }),

      getStockAnalytics: (params, opts) =>
        respond(S.stockAnalytics, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const named = params?.itemId;
          if (named !== undefined && inventoryItemOf(caller.clinic, named) === undefined) {
            return notFound;
          }
          const items = state.inventoryItems
            .filter((i) => i.clinic_id === caller.clinic.id && (named === undefined ? i.active : i.id === named))
            .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
            .map((i) => insightOf(caller.clinic, i));
          const reorderList = items
            .filter((i) => i.needs_reorder)
            .sort((a, b) => (a.days_cover ?? -1) - (b.days_cover ?? -1) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
          return reply({ items, reorder_list: reorderList } satisfies C.StockAnalytics);
        }),

      changeInventoryItemAlerts: (id, input, opts) =>
        respond(S.inventoryItemAlerts, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const item = inventoryItemOf(caller.clinic, id);
          if (item === undefined) {
            return notFound;
          }
          const days = input.lead_time_days;
          if (days != null && (!Number.isInteger(days) || days < 0 || days > 120)) {
            return invalid("lead_time_days", "must be between 0 and 120");
          }
          if (days != null) item.lead_time_days = days;
          if (input.alerts_enabled != null) item.alerts_enabled = input.alerts_enabled;
          return reply({
            item_id: item.id,
            lead_time_days: item.lead_time_days ?? 7,
            alerts_enabled: item.alerts_enabled ?? true,
          } satisfies C.InventoryItemAlerts);
        }),

      listExpiring: (days, opts) =>
        respond(S.expiringList, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const ahead = days ?? 30;
          if (!Number.isInteger(ahead) || ahead < 0 || ahead > 3650) {
            return invalid("days", "must be between 0 and 3650");
          }
          const today = clinicToday(caller.clinic);
          const items = state.stockBatches
            .filter((b) => b.clinic_id === caller.clinic.id && b.quantity > 0 && b.expiry != null && b.expiry <= addDays(today, ahead))
            .flatMap((b) => {
              const item = state.inventoryItems.find((i) => i.id === b.item_id);
              return item === undefined || b.expiry == null
                ? []
                : [{ batch_id: b.id, item_id: item.id, item_name: item.name, unit: item.unit, batch_no: b.batch_no ?? null, expiry: b.expiry, quantity: b.quantity, days_left: daysBetween(today, b.expiry) }];
            })
            .sort((a, b) => a.expiry.localeCompare(b.expiry) || a.item_name.localeCompare(b.item_name));
          return reply({ items } satisfies C.ExpiringList);
        }),

      listInventoryItems: (opts) =>
        respond(S.inventoryItemList, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = clinicLevels(caller.clinic).sort((a, b) => a.item.name.localeCompare(b.item.name));
          return reply({ items } satisfies C.InventoryItemList);
        }),

      getInventoryItem: (id, opts) =>
        respond(S.inventoryItemDetail, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const item = inventoryItemOf(caller.clinic, id);
          if (item === undefined) {
            return notFound;
          }
          const batches = state.stockBatches.filter((b) => b.item_id === item.id);
          return reply({
            stock: levelOf(item, batches, clinicToday(caller.clinic)),
            batches: [...batches]
              .sort((a, b) => Number(a.quantity === 0) - Number(b.quantity === 0) || (a.expiry ?? "9999").localeCompare(b.expiry ?? "9999"))
              .map(wireBatch),
            movements: state.stockMovements
              .filter((m) => m.item_id === item.id)
              .sort((a, b) => b.at.localeCompare(a.at))
              .slice(0, 50)
              .map(wireMovement),
          } satisfies C.InventoryItemDetail);
        }),

      addInventoryItem: (input, opts) =>
        respond(S.inventoryItem, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const name = (input.name ?? "").trim();
          if (name === "") {
            return invalid("name", "is required");
          }
          const unit = input.unit ?? "piece";
          if (!isStockUnit(unit)) {
            return invalid("unit", "must be piece, ml, g, box or pack");
          }
          const reorder = input.reorder_level ?? 0;
          if (!Number.isInteger(reorder) || reorder < 0 || reorder > MAX_MOVEMENT) {
            return invalid("reorder_level", "must be between 0 and 1000000");
          }
          if (inventoryItemNamed(caller.clinic, name) !== undefined) {
            return refuse(409, "conflict", "an item has this name");
          }
          const maxLevel = input.max_level === undefined || input.max_level === 0 ? null : input.max_level;
          if (maxLevel !== null && (!Number.isInteger(maxLevel) || maxLevel < reorder || maxLevel > MAX_MOVEMENT)) {
            return invalid("max_level", "must be between the reorder level and 1000000");
          }
          const item: FakeInventoryItem = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            name,
            category: (input.category ?? "").trim().toLowerCase() || null,
            unit,
            reorder_level: reorder,
            max_level: maxLevel,
            active: input.active ?? true,
          };
          state.inventoryItems.push(item);
          return reply(wireItem(item) satisfies C.InventoryItem);
        }),

      changeInventoryItem: (id, input, opts) =>
        respond(S.inventoryItem, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const item = inventoryItemOf(caller.clinic, id);
          if (item === undefined) {
            return notFound;
          }
          if (input.name != null) {
            const name = input.name.trim();
            if (name === "") {
              return invalid("name", "is required");
            }
            const same = inventoryItemNamed(caller.clinic, name);
            if (same !== undefined && same.id !== item.id) {
              return refuse(409, "conflict", "an item has this name");
            }
            item.name = name;
          }
          if (input.unit != null) {
            if (!isStockUnit(input.unit)) {
              return invalid("unit", "must be piece, ml, g, box or pack");
            }
            item.unit = input.unit;
          }
          if (input.reorder_level != null) {
            if (!Number.isInteger(input.reorder_level) || input.reorder_level < 0 || input.reorder_level > MAX_MOVEMENT) {
              return invalid("reorder_level", "must be between 0 and 1000000");
            }
            item.reorder_level = input.reorder_level;
          }
          if (input.max_level != null) {
            const level = input.max_level === 0 ? null : input.max_level;
            if (level !== null && (!Number.isInteger(level) || level > MAX_MOVEMENT)) {
              return invalid("max_level", "must be between the reorder level and 1000000");
            }
            item.max_level = level;
          }
          if (item.max_level != null && item.max_level < item.reorder_level) {
            return invalid("max_level", "must not be below the reorder level");
          }
          if (input.category != null) item.category = input.category.trim().toLowerCase() || null;
          if (input.active != null) item.active = input.active;
          return reply(wireItem(item) satisfies C.InventoryItem);
        }),

      removeInventoryItem: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const item = inventoryItemOf(caller.clinic, id);
          if (item === undefined) {
            return notFound;
          }
          if (state.stockBatches.some((b) => b.item_id === item.id && b.quantity > 0)) {
            return refuse(409, "conflict", "the item still has stock; use or write it off first");
          }
          state.inventoryItems = state.inventoryItems.filter((i) => i.id !== item.id);
          return { ok: true, body: undefined };
        }),

      listMyTasks: (date, opts) =>
        respond(S.myTasks, opts?.signal, async () => {
          const caller = await inClinic("tasks.use");
          if (!isCaller(caller)) {
            return caller;
          }
          const day = date !== undefined && date !== "" ? date : clinicToday(caller.clinic);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
            return invalid("date", "must be YYYY-MM-DD");
          }
          const tasks = tasksOf(caller.clinic);
          const items = tasks.occurrences
            .filter((o) => o.clinic_id === caller.clinic.id && isForMember(o, caller.membership.id, caller.membership.role.key))
            .filter((o) => o.local_date === day || (o.status === "open" && o.local_date < day))
            .sort((a, b) => (a.due_at < b.due_at ? -1 : 1))
            .map((o) => wireOccurrence(o, taskMemberName, o.action === "confirm_photos" ? patientsWithoutPhotos(caller.clinic, o.local_date) : undefined));
          return reply({ date: day, items } satisfies C.MyTasks);
        }),

      completeTask: (id, input, opts) =>
        respond(S.taskOccurrence, opts?.signal, async () => {
          const caller = await inClinic("tasks.use");
          if (!isCaller(caller)) {
            return caller;
          }
          const tasks = tasksOf(caller.clinic);
          const found = tasks.occurrences.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const note = input.note?.trim() ?? "";
          if (note.length > TASK_NOTE_MAX) {
            return invalid("note", "must be at most 300 characters");
          }
          if (!isForMember(found, caller.membership.id, caller.membership.role.key)) {
            return refuse(403, "forbidden", "this task is not yours to complete");
          }
          if (input.proof_file_id !== undefined && input.proof_file_id !== found.proof_file_id) {
            return invalid("proof_file_id", "upload the proof photo for this task first");
          }
          if (found.status !== "open") {
            if (found.status === "done" && found.completed_by === caller.membership.id) {
              return reply(wireOccurrence(found, taskMemberName) satisfies C.TaskOccurrence);
            }
            return refuse(409, "conflict", found.status === "done" ? "this task is already done" : "this task is no longer open");
          }
          // Materials come off the shelf first; a shortage cancels the whole completion.
          const usage = input.usage ?? [];
          const before = state.stockBatches.filter((b) => b.clinic_id === caller.clinic.id).map((b) => [b, b.quantity] as const);
          const moved = state.stockMovements.length;
          for (const line of usage) {
            const item = inventoryItemOf(caller.clinic, line.item_id);
            if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_MOVEMENT) {
              return invalid("quantity", "must be between 1 and 1000000");
            }
            if (item === undefined) {
              return notFound;
            }
            const picks = pickFefo(state.stockBatches.filter((b) => b.item_id === item.id), line.quantity, clinicToday(caller.clinic));
            if (picks === null) {
              for (const [batch, quantity] of before) {
                batch.quantity = quantity;
              }
              state.stockMovements.length = moved;
              return refuse(409, "conflict", "not enough stock on the shelf");
            }
            for (const { batch, take } of picks) {
              batch.quantity -= take;
              record(caller, item, batch, "use", -take, USAGE_REASON);
            }
          }
          found.status = "done";
          found.completed_at = clock().toISOString();
          found.completed_by = caller.membership.id;
          found.note = note === "" ? null : note;
          return reply(wireOccurrence(found, taskMemberName) satisfies C.TaskOccurrence);
        }),

      uploadTaskProof: (id, form, opts) =>
        respond(S.taskProofUploaded, opts?.signal, async () => {
          const caller = await inClinic("tasks.use");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = tasksOf(caller.clinic).occurrences.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (!isForMember(found, caller.membership.id, caller.membership.role.key)) {
            return refuse(403, "forbidden", "this task is not yours");
          }
          if (found.status !== "open" && !(found.status === "done" && found.completed_by === caller.membership.id)) {
            return refuse(409, "conflict", "this task is no longer open");
          }
          const file = form.get("file");
          if (!(file instanceof File) || file.size === 0 || (file.type !== "image/png" && file.type !== "image/jpeg")) {
            return invalid("file", "send a PNG or JPEG photo of at most 2 MB");
          }
          if (file.size > 2 * 1024 * 1024) {
            return refuse(413, "payload_too_large", "file: must be at most 2 MB");
          }
          found.proof = file;
          found.proof_file_id = fakeUuid(random, clock());
          return reply({ proof_file_id: found.proof_file_id } satisfies C.ProofUploaded);
        }),

      getTaskProof: async (id, opts) => {
        let found: Blob | undefined;
        const result = await respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("tasks.use");
          if (!isCaller(caller)) {
            return caller;
          }
          const occurrence = tasksOf(caller.clinic).occurrences.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (occurrence === undefined) {
            return notFound;
          }
          const allowed =
            hasPermission(caller.membership.role.permissions, "tasks.manage") ||
            occurrence.completed_by === caller.membership.id ||
            isForMember(occurrence, caller.membership.id, caller.membership.role.key);
          if (!allowed) {
            return refuse(403, "forbidden", "this task is not yours");
          }
          found = occurrence.proof;
          return found === undefined ? notFound : reply(undefined);
        });
        return result.ok && found !== undefined ? success(found) : failure(result.ok ? { status: 404, code: "not_found", message: "Not found." } : result.error);
      },

      reopenTask: (id, opts) =>
        respond(S.taskOccurrence, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = tasksOf(caller.clinic).occurrences.find((o) => o.id === id && o.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status === "missed") {
            return refuse(409, "conflict", "a missed task cannot be reopened");
          }
          if (found.status !== "open") {
            found.status = "open";
            found.completed_at = null;
            found.completed_by = null;
            found.note = null;
          }
          return reply(wireOccurrence(found, taskMemberName) satisfies C.TaskOccurrence);
        }),

      listTasks: (opts) =>
        respond(S.taskList, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = tasksOf(caller.clinic)
            .templates.filter((t) => t.clinic_id === caller.clinic.id)
            .sort((a, b) => Number(b.active) - Number(a.active) || a.title.localeCompare(b.title))
            .map((t) => wireTemplate(t, taskMemberName, (key) => taskRoleName(caller.clinic, key)));
          return reply({ items } satisfies C.TaskList);
        }),

      createTask: (input, opts) =>
        respond(S.task, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const tasks = tasksOf(caller.clinic);
          const title = input.title.trim();
          if (title === "" || title.length > 120) {
            return invalid("title", "must be 1 to 120 characters");
          }
          const assignee = readAssignee(caller.clinic, input.assignee_membership_id, input.assignee_role_id, true);
          if ("ok" in assignee) {
            return assignee;
          }
          const schedule = readSchedule(caller.clinic, input.schedule);
          if ("ok" in schedule) {
            return schedule;
          }
          const remind = input.remind_every_minutes ?? null;
          if (remind !== null && remind !== 0 && (remind < 15 || remind > 1440)) {
            return invalid("remind_every_minutes", "reminders must be 15 to 1440 minutes apart");
          }
          const escalate = input.escalate_after ?? 3;
          if (!Number.isInteger(escalate) || escalate < 0 || escalate > 24) {
            return invalid("escalate_after", "escalate after at most 24 reminders");
          }
          const action = readAction(input.action ?? "none");
          if (action === null) {
            return invalid("action", "is none, record_usage or confirm_photos");
          }
          const description = input.description?.trim() ?? "";
          if (description.length > 500) {
            return invalid("description", "must be at most 500 characters");
          }
          const now = clock().toISOString();
          const template: FakeTaskTemplate = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            title,
            description: description === "" ? null : description,
            assignee_membership_id: assignee.membership,
            assignee_role_id: assignee.role,
            schedule,
            remind_every_minutes: remind === 0 ? null : remind,
            escalate_after: escalate,
            action,
            active: input.active ?? true,
            activated_at: now,
            is_default: false,
            default_key: null,
            created_at: now,
            updated_at: now,
          };
          tasks.templates.push(template);
          return { ok: true, status: 201, body: wireTemplate(template, taskMemberName, (key) => taskRoleName(caller.clinic, key)) satisfies C.Task };
        }),

      getTask: (id, opts) =>
        respond(S.task, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = tasksOf(caller.clinic).templates.find((t) => t.id === id && t.clinic_id === caller.clinic.id);
          return found === undefined ? notFound : reply(wireTemplate(found, taskMemberName, (key) => taskRoleName(caller.clinic, key)) satisfies C.Task);
        }),

      updateTask: (id, changes, opts) =>
        respond(S.task, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const ch = {
            title: changes.title ?? undefined,
            description: changes.description ?? undefined,
            assignee_membership_id: changes.assignee_membership_id ?? undefined,
            assignee_role_id: changes.assignee_role_id ?? undefined,
            schedule: changes.schedule ?? undefined,
            remind_every_minutes: changes.remind_every_minutes ?? undefined,
            escalate_after: changes.escalate_after ?? undefined,
            action: changes.action ?? undefined,
            active: changes.active ?? undefined,
          };
          const found = tasksOf(caller.clinic).templates.find((t) => t.id === id && t.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (ch.title !== undefined) {
            const title = ch.title.trim();
            if (title === "" || title.length > 120) {
              return invalid("title", "must be 1 to 120 characters");
            }
            found.title = title;
          }
          if (ch.description !== undefined) {
            const description = ch.description.trim();
            if (description.length > 500) {
              return invalid("description", "must be at most 500 characters");
            }
            found.description = description === "" ? null : description;
          }
          if ((ch.assignee_membership_id ?? "") !== "" || (ch.assignee_role_id ?? "") !== "") {
            const assignee = readAssignee(caller.clinic, ch.assignee_membership_id, ch.assignee_role_id, true);
            if ("ok" in assignee) {
              return assignee;
            }
            found.assignee_membership_id = assignee.membership;
            found.assignee_role_id = assignee.role;
          }
          let restarts = false;
          if (ch.schedule !== undefined) {
            const schedule = readSchedule(caller.clinic, ch.schedule);
            if ("ok" in schedule) {
              return schedule;
            }
            found.schedule = schedule;
            restarts = true;
          }
          if (ch.remind_every_minutes !== undefined) {
            const remind = ch.remind_every_minutes;
            if (remind !== 0 && (remind < 15 || remind > 1440)) {
              return invalid("remind_every_minutes", "reminders must be 15 to 1440 minutes apart");
            }
            found.remind_every_minutes = remind === 0 ? null : remind;
          }
          if (ch.escalate_after !== undefined) {
            if (!Number.isInteger(ch.escalate_after) || ch.escalate_after < 0 || ch.escalate_after > 24) {
              return invalid("escalate_after", "escalate after at most 24 reminders");
            }
            found.escalate_after = ch.escalate_after;
          }
          if (ch.action !== undefined) {
            const action = readAction(ch.action);
            if (action === null) {
              return invalid("action", "is none, record_usage or confirm_photos");
            }
            found.action = action;
          }
          if (ch.active !== undefined) {
            restarts = restarts || (ch.active && !found.active);
            found.active = ch.active;
          }
          const now = clock().toISOString();
          if (restarts) {
            found.activated_at = now;
          }
          found.updated_at = now;
          return reply(wireTemplate(found, taskMemberName, (key) => taskRoleName(caller.clinic, key)) satisfies C.Task);
        }),

      deleteTask: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const tasks = tasksOf(caller.clinic);
          const found = tasks.templates.find((t) => t.id === id && t.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.is_default) {
            return refuse(409, "conflict", "a standard task cannot be deleted, only switched off");
          }
          tasks.templates.splice(tasks.templates.indexOf(found), 1);
          return reply(undefined);
        }),

      previewTask: (id, opts) =>
        respond(S.taskPreview, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = tasksOf(caller.clinic).templates.find((t) => t.id === id && t.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const now = clock();
          const items = found.active ? dueDates(found, caller.clinic.timezone, now, new Date(now.getTime() + 800 * 86_400_000)).slice(0, 5) : [];
          return reply({ items } satisfies C.TaskPreview);
        }),

      listTaskHistory: (filter, opts) =>
        respond(S.taskHistory, opts?.signal, async () => {
          const caller = await inClinic("tasks.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const to = filter?.to ?? clinicToday(caller.clinic);
          const from = filter?.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
          if (from > to) {
            return invalid("from", "is after to");
          }
          if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > 92) {
            return invalid("from", "the range is at most 92 days");
          }
          const tasks = tasksOf(caller.clinic);
          const roleOfAssignee = filter?.assignee === undefined ? undefined : state.memberships.find((m) => m.id === filter.assignee)?.role.key;
          const items = tasks.occurrences
            .filter((o) => o.clinic_id === caller.clinic.id && o.local_date >= from && o.local_date <= to)
            .filter((o) => filter?.assignee === undefined || o.assignee_membership_id === filter.assignee || o.completed_by === filter.assignee || (o.assignee_role_id !== null && o.assignee_role_id === roleOfAssignee))
            .filter((o) => filter?.status === undefined || o.status === filter.status)
            .filter((o) => filter?.templateId === undefined || o.template_id === filter.templateId)
            .sort((a, b) => (a.due_at < b.due_at ? 1 : -1))
            .slice(0, 500)
            .map((o) => wireOccurrence(o, taskMemberName));
          return reply({ items } satisfies C.TaskHistory);
        }),

      listSuppliers: (opts) =>
        respond(S.supplierList, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = state.suppliers
            .filter((s) => s.clinic_id === caller.clinic.id)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(wireSupplier);
          return reply({ items } satisfies C.SupplierList);
        }),

      addSupplier: (input, opts) =>
        respond(S.supplier, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const name = (input.name ?? "").trim();
          if (name === "") {
            return invalid("name", "is required");
          }
          if (state.suppliers.some((s) => s.clinic_id === caller.clinic.id && s.name.toLowerCase() === name.toLowerCase())) {
            return refuse(409, "conflict", "a supplier has this name");
          }
          const phone = (input.phone ?? "").trim();
          const e164 = phone === "" ? null : phone.startsWith("+") ? phone.replace(/\s/g, "") : `+91${phone.replace(/\D/g, "")}`;
          if (e164 !== null && !E164.test(e164)) {
            return invalid("phone", "must be a phone number");
          }
          const supplier: FakeSupplier = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            name,
            phone: e164,
            gstin: (input.gstin ?? "").trim().toUpperCase() || null,
            active: input.active ?? true,
          };
          state.suppliers.push(supplier);
          return reply(wireSupplier(supplier) satisfies C.Supplier);
        }),

      changeSupplier: (id, input, opts) =>
        respond(S.supplier, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const supplier = state.suppliers.find((s) => s.id === id && s.clinic_id === caller.clinic.id);
          if (supplier === undefined) {
            return notFound;
          }
          if (input.name != null) {
            const name = input.name.trim();
            if (name === "") {
              return invalid("name", "is required");
            }
            if (state.suppliers.some((s) => s.id !== supplier.id && s.clinic_id === caller.clinic.id && s.name.toLowerCase() === name.toLowerCase())) {
              return refuse(409, "conflict", "a supplier has this name");
            }
            supplier.name = name;
          }
          if (input.phone != null) supplier.phone = input.phone.trim() === "" ? null : input.phone.trim();
          if (input.gstin != null) supplier.gstin = input.gstin.trim().toUpperCase() || null;
          if (input.active != null) supplier.active = input.active;
          return reply(wireSupplier(supplier) satisfies C.Supplier);
        }),

      removeSupplier: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!state.suppliers.some((s) => s.id === id && s.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          state.suppliers = state.suppliers.filter((s) => s.id !== id);
          return { ok: true, body: undefined };
        }),

      receiveStock: (input, opts) =>
        respond(S.stockChange, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_MOVEMENT) {
            return invalid("quantity", "must be between 1 and 1000000");
          }
          const cost = input.unit_cost_paise ?? 0;
          if (!Number.isInteger(cost) || cost < 0) {
            return invalid("unit_cost_paise", "must not be negative");
          }
          const item = inventoryItemOf(caller.clinic, input.item_id);
          if (item === undefined) {
            return notFound;
          }
          const supplierId = input.supplier_id == null || input.supplier_id === "" ? null : input.supplier_id;
          if (supplierId !== null && !state.suppliers.some((s) => s.id === supplierId && s.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          const today = clinicToday(caller.clinic);
          const batch: FakeStockBatch = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            item_id: item.id,
            supplier_id: supplierId,
            batch_no: input.batch_no?.trim() || null,
            expiry: input.expiry || null,
            received_quantity: input.quantity,
            quantity: input.quantity,
            unit_cost_paise: cost,
            received_on: input.received_on || today,
          };
          state.stockBatches.push(batch);
          const movement = record(caller, item, batch, "receive", input.quantity, null);
          return reply(stockChangeOf(caller.clinic, item, [movement]) satisfies C.StockChange);
        }),

      useStock: (input, opts) =>
        respond(S.stockChange, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_MOVEMENT) {
            return invalid("quantity", "must be between 1 and 1000000");
          }
          const item = inventoryItemOf(caller.clinic, input.item_id);
          if (item === undefined) {
            return notFound;
          }
          const picks = pickFefo(
            state.stockBatches.filter((b) => b.item_id === item.id),
            input.quantity,
            clinicToday(caller.clinic),
          );
          if (picks === null) {
            return refuse(409, "conflict", "not enough stock on the shelf");
          }
          const reason = input.reason?.trim() || null;
          const movements = picks.map(({ batch, take }) => {
            batch.quantity -= take;
            return record(caller, item, batch, "use", -take, reason);
          });
          return reply(stockChangeOf(caller.clinic, item, movements) satisfies C.StockChange);
        }),

      adjustStock: (input, opts) =>
        respond(S.stockChange, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!Number.isInteger(input.quantity) || input.quantity === 0 || Math.abs(input.quantity) > MAX_MOVEMENT) {
            return invalid("quantity", "must be between 1 and 1000000");
          }
          const reason = input.reason.trim();
          if (reason === "") {
            return invalid("reason", "is required");
          }
          const item = inventoryItemOf(caller.clinic, input.item_id);
          if (item === undefined) {
            return notFound;
          }
          const mine = state.stockBatches.filter((b) => b.item_id === item.id);
          const today = clinicToday(caller.clinic);
          if (input.quantity > 0) {
            const latest = [...mine].sort((a, b) => b.received_on.localeCompare(a.received_on))[0];
            const batch: FakeStockBatch = {
              id: fakeUuid(random, clock()),
              clinic_id: caller.clinic.id,
              item_id: item.id,
              supplier_id: null,
              batch_no: null,
              expiry: input.expiry || null,
              received_quantity: input.quantity,
              quantity: input.quantity,
              unit_cost_paise: latest?.unit_cost_paise ?? 0,
              received_on: today,
            };
            state.stockBatches.push(batch);
            return reply(stockChangeOf(caller.clinic, item, [record(caller, item, batch, "adjust", input.quantity, reason)]) satisfies C.StockChange);
          }
          // A recount sees expired stock too.
          const picks = pickFefo(mine, -input.quantity, today, true);
          if (picks === null) {
            return refuse(409, "conflict", "not enough stock on the shelf");
          }
          const movements = picks.map(({ batch, take }) => {
            batch.quantity -= take;
            return record(caller, item, batch, "adjust", -take, reason);
          });
          return reply(stockChangeOf(caller.clinic, item, movements) satisfies C.StockChange);
        }),

      expireBatch: (id, input, opts) =>
        respond(S.stockChange, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const batch = state.stockBatches.find((b) => b.id === id && b.clinic_id === caller.clinic.id);
          const item = batch === undefined ? undefined : state.inventoryItems.find((i) => i.id === batch.item_id);
          if (batch === undefined || item === undefined) {
            return notFound;
          }
          if (batch.quantity === 0) {
            return refuse(409, "conflict", "the batch is already empty");
          }
          if (!isExpired(batch.expiry, clinicToday(caller.clinic))) {
            return refuse(409, "conflict", "the batch has not expired");
          }
          const left = batch.quantity;
          batch.quantity = 0;
          const movement = record(caller, item, batch, "expire", -left, input.reason?.trim() || "expired");
          return reply(stockChangeOf(caller.clinic, item, [movement]) satisfies C.StockChange);
        }),

      previewStockImport: (form, opts) =>
        respond(S.stockImportPreview, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const file = form.get("file");
          if (!(file instanceof File)) {
            return invalid("file", "is required");
          }
          if (file.size > 5 * 1024 * 1024) {
            return refuse(413, "too_large", "file: must be at most 5 MB");
          }
          if (/\.xlsx?$/i.test(file.name)) {
            return invalid("file", "the demo reads CSV files only");
          }
          const text = await file.text();
          const parsed = parseStockCsv(text);
          if (typeof parsed === "string") {
            return invalid("file", parsed);
          }
          const imports = (state.stockImports ??= []);
          const errors = [...parsed.errors];
          const passed: FakeImportRow[] = [];
          const seenNew = new Set<string>();
          let newItems = 0;
          for (const row of parsed.rows) {
            const item = inventoryItemNamed(caller.clinic, row.name);
            const max = row.max_level ?? item?.max_level ?? null;
            const reorder = row.reorder_level ?? item?.reorder_level ?? 0;
            if (max !== null && max < reorder) {
              errors.push({ row: row.row, field: "max_level", message: "must not be below the reorder level" });
            } else if (row.supplier !== null && supplierNamed(caller.clinic, row.supplier) === undefined) {
              errors.push({ row: row.row, field: "supplier", message: "is not one of the clinic's suppliers" });
            } else {
              if (item === undefined && !seenNew.has(row.name.toLowerCase())) {
                seenNew.add(row.name.toLowerCase());
                newItems += 1;
              }
              passed.push(row);
            }
          }
          errors.sort((a, b) => a.row - b.row);
          const sha = String(text.length) + ":" + text.slice(0, 64);
          const warnings = imports.some((i) => i.clinic_id === caller.clinic.id && i.status === "committed" && i.file_sha === sha)
            ? ["a file with exactly these contents was imported before; committing it again receives the stock again"]
            : [];
          const now = clock();
          const token = fakeUuid(random, now);
          const expires = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();
          imports.push({ clinic_id: caller.clinic.id, token, file_name: file.name, file_sha: sha, rows: passed, status: "open", result: null, expires_at: expires });
          return reply({
            token,
            file_name: file.name,
            row_count: parsed.rowCount,
            valid_rows: passed.length,
            error_rows: parsed.rowCount - passed.length,
            errors,
            rows: passed.map((r) => ({ row: r.row, name: r.name, quantity: r.quantity, new_item: inventoryItemNamed(caller.clinic, r.name) === undefined })),
            new_items: newItems,
            warnings,
            expires_at: expires,
          } satisfies C.StockImportPreview);
        }),

      commitStockImport: (input, opts) =>
        respond(S.stockImportResult, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (input.token.trim() === "") {
            return invalid("token", "is required");
          }
          const held = (state.stockImports ?? []).find((i) => i.clinic_id === caller.clinic.id && i.token === input.token.trim());
          if (held === undefined) {
            return notFound;
          }
          if (held.status === "committed" && held.result !== null) {
            return reply({ ...held.result, replayed: true } satisfies C.StockImportResult);
          }
          if (held.status === "expired" || held.expires_at < clock().toISOString()) {
            held.status = "expired";
            return refuse(409, "conflict", "this preview has expired; upload the file again");
          }
          const result: C.StockImportResult = { items_created: 0, items_updated: 0, batches_received: 0, units_received: 0, skipped: [], replayed: false };
          const today = clinicToday(caller.clinic);
          for (const row of held.rows) {
            let item = inventoryItemNamed(caller.clinic, row.name);
            if (item === undefined) {
              item = {
                id: fakeUuid(random, clock()),
                clinic_id: caller.clinic.id,
                name: row.name,
                category: row.category,
                unit: row.unit !== null && isStockUnit(row.unit) ? row.unit : "piece",
                reorder_level: row.reorder_level ?? 0,
                max_level: row.max_level,
                active: true,
              };
              state.inventoryItems.push(item);
              result.items_created += 1;
            } else {
              const before = JSON.stringify([item.category, item.unit, item.reorder_level, item.max_level]);
              if (row.category !== null) item.category = row.category;
              if (row.unit !== null && isStockUnit(row.unit)) item.unit = row.unit;
              if (row.reorder_level !== null) item.reorder_level = row.reorder_level;
              if (row.max_level !== null) item.max_level = row.max_level;
              if (before !== JSON.stringify([item.category, item.unit, item.reorder_level, item.max_level])) result.items_updated += 1;
            }
            if (row.quantity > 0) {
              receiveInto(caller, item, row.supplier === null ? null : (supplierNamed(caller.clinic, row.supplier)?.id ?? null), row.batch_no, row.expiry, row.quantity, row.unit_cost_paise ?? 0, today);
              result.batches_received += 1;
              result.units_received += row.quantity;
            }
          }
          held.status = "committed";
          held.result = result;
          held.rows = [];
          return reply(result satisfies C.StockImportResult);
        }),

      listPurchaseOrders: (filter, opts) =>
        respond(S.purchaseOrderList, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const costs = hasPermission(caller.membership.role.permissions, "finance.view");
          const items = (state.purchaseOrders ?? [])
            .filter((o) => o.clinic_id === caller.clinic.id && (filter?.status === undefined || o.status === filter.status) && (filter?.supplierId === undefined || o.supplier_id === filter.supplierId))
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, 200)
            .map((o) => wirePurchaseOrder(caller.clinic, o, costs));
          return reply({ items } satisfies C.PurchaseOrderList);
        }),

      getPurchaseOrder: (id, opts) =>
        respond(S.purchaseOrder, opts?.signal, async () => {
          const caller = await inClinic("inventory.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const order = purchaseOrderOf(caller.clinic, id);
          if (order === undefined) {
            return notFound;
          }
          return reply(wirePurchaseOrder(caller.clinic, order, hasPermission(caller.membership.role.permissions, "finance.view")) satisfies C.PurchaseOrder);
        }),

      createPurchaseOrder: (input, opts) =>
        respond(S.purchaseOrder, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const costs = hasPermission(caller.membership.role.permissions, "finance.view");
          const lines = poLinesOf(caller.clinic, input.lines, costs);
          if ("ok" in lines) {
            return lines;
          }
          if (!state.suppliers.some((s) => s.id === input.supplier_id && s.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          if (input.expected_on != null && !/^\d{4}-\d{2}-\d{2}$/.test(input.expected_on)) {
            return invalid("expected_on", "must be YYYY-MM-DD");
          }
          const orders = (state.purchaseOrders ??= []);
          const now = clock().toISOString();
          const order: FakePurchaseOrder = {
            id: fakeUuid(random, clock()),
            clinic_id: caller.clinic.id,
            number: `PO-${String(orders.filter((o) => o.clinic_id === caller.clinic.id).length + 1)}`,
            supplier_id: input.supplier_id,
            status: input.order_now === true ? "ordered" : "draft",
            expected_on: input.expected_on || null,
            notes: input.notes?.trim() || null,
            ordered_at: input.order_now === true ? now : null,
            received_at: null,
            cancelled_at: null,
            created_at: now,
            lines,
            receipts: [],
          };
          orders.push(order);
          return reply(wirePurchaseOrder(caller.clinic, order, costs) satisfies C.PurchaseOrder);
        }),

      updatePurchaseOrder: (id, input, opts) =>
        respond(S.purchaseOrder, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const costs = hasPermission(caller.membership.role.permissions, "finance.view");
          const order = purchaseOrderOf(caller.clinic, id);
          if (order === undefined) {
            return notFound;
          }
          if (order.status === "received" || order.status === "cancelled") {
            return refuse(409, "conflict", `a ${order.status} order can't be changed`);
          }
          if ((input.lines != null || input.supplier_id != null) && order.status !== "draft") {
            return refuse(409, "conflict", "the lines and supplier of a sent order can't be changed");
          }
          if (input.status != null && input.status !== "ordered" && input.status !== "cancelled") {
            return invalid("status", "must be ordered or cancelled");
          }
          if (input.status === "ordered" && order.status !== "draft") {
            return refuse(409, "conflict", "the order was already sent");
          }
          if (input.status === "cancelled" && order.receipts.length > 0) {
            return refuse(409, "conflict", "stock has come in against this order; it can't be cancelled");
          }
          let lines: FakePoLine[] | undefined;
          if (input.lines != null) {
            const made = poLinesOf(caller.clinic, input.lines, costs);
            if ("ok" in made) {
              return made;
            }
            lines = made;
          }
          if (input.supplier_id != null && !state.suppliers.some((s) => s.id === input.supplier_id && s.clinic_id === caller.clinic.id)) {
            return notFound;
          }
          if (input.expected_on != null && !/^\d{4}-\d{2}-\d{2}$/.test(input.expected_on)) {
            return invalid("expected_on", "must be YYYY-MM-DD");
          }
          if (lines !== undefined) order.lines = lines;
          if (input.supplier_id != null) order.supplier_id = input.supplier_id;
          if (input.expected_on !== undefined) order.expected_on = input.expected_on || null;
          if (input.notes != null) order.notes = input.notes.trim() || null;
          if (input.status === "ordered") {
            order.status = "ordered";
            order.ordered_at = clock().toISOString();
          } else if (input.status === "cancelled") {
            order.status = "cancelled";
            order.cancelled_at = clock().toISOString();
          }
          return reply(wirePurchaseOrder(caller.clinic, order, costs) satisfies C.PurchaseOrder);
        }),

      deletePurchaseOrder: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const order = purchaseOrderOf(caller.clinic, id);
          if (order === undefined) {
            return notFound;
          }
          if (order.status !== "draft") {
            return refuse(409, "conflict", "only a draft can be deleted; cancel an order that was sent");
          }
          state.purchaseOrders = (state.purchaseOrders ?? []).filter((o) => o.id !== order.id);
          return { ok: true, body: undefined };
        }),

      receivePurchaseOrder: (id, input, opts) =>
        respond(S.purchaseOrder, opts?.signal, async () => {
          const caller = await inClinic("inventory.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const costs = hasPermission(caller.membership.role.permissions, "finance.view");
          const order = purchaseOrderOf(caller.clinic, id);
          if (order === undefined) {
            return notFound;
          }
          const asked = input.lines ?? [];
          if (asked.some((l) => l.unit_cost_paise != null) && !costs) {
            return refuse(403, "forbidden", "setting costs needs finance.view");
          }
          const picks: { line: FakePoLine; quantity: number; batch_no: string | null; expiry: string | null; cost: number }[] = [];
          for (const line of asked) {
            const found = order.lines.find((l) => l.id === line.line_id);
            if (found === undefined) {
              return notFound;
            }
            if (picks.some((p) => p.line.id === found.id)) {
              return invalid("lines", "a line can be received once per call");
            }
            if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > found.quantity - found.received_quantity) {
              return invalid("quantity", "must be between 1 and what is still to come");
            }
            picks.push({ line: found, quantity: line.quantity, batch_no: line.batch_no?.trim() || null, expiry: line.expiry || null, cost: line.unit_cost_paise ?? found.unit_cost_paise ?? 0 });
          }
          if (order.status !== "ordered") {
            return refuse(409, "conflict", "only an order that was sent can be received");
          }
          if (asked.length === 0) {
            for (const line of order.lines) {
              if (line.quantity > line.received_quantity) {
                picks.push({ line, quantity: line.quantity - line.received_quantity, batch_no: null, expiry: null, cost: line.unit_cost_paise ?? 0 });
              }
            }
          }
          const today = input.received_on || clinicToday(caller.clinic);
          for (const pick of picks) {
            const item = inventoryItemOf(caller.clinic, pick.line.item_id);
            if (item === undefined) {
              return notFound;
            }
            const batch = receiveInto(caller, item, order.supplier_id, pick.batch_no, pick.expiry, pick.quantity, pick.cost, today);
            pick.line.received_quantity += pick.quantity;
            order.receipts.push({ line_id: pick.line.id, batch_id: batch.id, quantity: pick.quantity, at: clock().toISOString() });
          }
          if (order.lines.every((l) => l.received_quantity === l.quantity)) {
            order.status = "received";
            order.received_at = clock().toISOString();
          }
          return reply(wirePurchaseOrder(caller.clinic, order, costs) satisfies C.PurchaseOrder);
        }),

      listInvoices: (filter, opts) =>
        respond(S.invoiceList, opts?.signal, async () => {
          const caller = await inClinic("billing.read");
          if (!isCaller(caller)) {
            return caller;
          }
          let items = state.invoices.filter((i) => i.clinic_id === caller.clinic.id);
          if (filter.status !== undefined) items = items.filter((i) => i.status === filter.status);
          if (filter.patientId !== undefined) items = items.filter((i) => i.patient_id === filter.patientId);
          const from = filter.from;
          const to = filter.to;
          if (from !== undefined) items = items.filter((i) => (i.issued_at ?? i.created_at).slice(0, 10) >= from);
          if (to !== undefined) items = items.filter((i) => (i.issued_at ?? i.created_at).slice(0, 10) <= to);
          const sorted = items.sort((a, b) => (b.issued_at ?? b.created_at).localeCompare(a.issued_at ?? a.created_at)).slice(0, 50);
          return reply({ items: sorted.map((i) => wireInvoice(i, state, true)) } satisfies C.InvoiceList);
        }),

      getInvoice: (id, opts) =>
        respond(S.invoice, opts?.signal, async () => {
          const caller = await inClinic("billing.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          return reply(wireInvoice(found, state, false) satisfies C.Invoice);
        }),

      // The fake answers like a server without the suggestion, so screens use their own lines.
      suggestVisitBill: (_id, opts) =>
        respond(S.billSuggestion, opts?.signal, async () => {
          const caller = await inClinic("billing.read");
          if (!isCaller(caller)) {
            return caller;
          }
          return notFound;
        }),

      getInvoiceCollectSummary: (id, opts) =>
        respond(S.collectSummary, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const permissions = caller.membership.role.permissions;
          if (!hasPermission(permissions, "payments.collect") && !hasPermission(permissions, "billing.read")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const found = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status === "void") {
            return refuse(409, "conflict", "the bill is void");
          }
          const money = invoiceMoney(found, state);
          if (money.balance_paise <= 0) {
            return refuse(409, "conflict", "the bill has nothing left to pay");
          }
          const upiId = caller.clinic.upi_id;
          const upi =
            upiId == null || upiId === ""
              ? null
              : (() => {
                  const uri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(caller.clinic.name)}&am=${(money.balance_paise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(found.number ?? "")}`;
                  return { uri, qr_data: uri, upi_id: upiId, payee_name: caller.clinic.name };
                })();
          return reply({
            invoice_id: found.id,
            ...(found.number == null ? {} : { number: found.number }),
            patient: patientRefFor(state, found.patient_id),
            status: found.status,
            total_paise: money.total_paise,
            balance_paise: money.balance_paise,
            ...(upi === null ? {} : { upi }),
          } satisfies C.CollectSummary);
        }),

      getInvoiceUpiLink: (id, opts) =>
        respond(S.upiLink, opts?.signal, async () => {
          const caller = await inClinic("billing.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const wire = wireInvoice(found, state, false);
          if (found.status !== "issued" || wire.balance_paise <= 0) {
            return refuse(409, "conflict", "the bill is not issued or has nothing left to pay");
          }
          const payNow = opts?.amountPaise ?? wire.balance_paise;
          if (!Number.isInteger(payNow) || payNow <= 0 || payNow > wire.balance_paise) {
            return invalid("amount_paise", "must be more than zero and no more than the balance");
          }
          const clinic = caller.clinic;
          if (clinic.upi_id == null || clinic.upi_id === "") {
            return refuse(409, "conflict", "the clinic has no UPI ID");
          }
          const uri = `upi://pay?pa=${encodeURIComponent(clinic.upi_id)}&pn=${encodeURIComponent(clinic.name)}&am=${(payNow / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(found.number ?? "")}`;
          return reply({ uri, qr_data: uri, upi_id: clinic.upi_id, payee_name: clinic.name, invoice_number: found.number ?? "", amount_paise: payNow } satisfies C.UpiLink);
        }),

      createInvoice: (input, opts) =>
        respond(S.invoice, opts?.signal, async () => {
          const caller = await inClinicWithAny("billing.write", "clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = state.patients.find((p) => p.id === input.patient_id && p.clinic_id === caller.clinic.id);
          if (patient === undefined) {
            return notFound;
          }
          const clinicPriceItems = state.priceItems.filter((p) => p.clinic_id === caller.clinic.id);
          const lines: FakeInvoiceLine[] = [];
          let lineNo = 1;
          for (const rawLine of input.items ?? []) {
            const built = buildInvoiceLine(lineNo, rawLine, clinicPriceItems);
            if ("error" in built) {
              return built.error;
            }
            lines.push(built.line);
            lineNo += 1;
          }
          const now = clock();
          const invoiceRecord: FakeInvoice = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            patient_id: patient.id,
            status: "draft",
            encounter_id: input.encounter_id ?? null,
            items: lines,
            notes: input.notes ?? null,
            place_of_supply: input.place_of_supply ?? null,
            replaces_invoice_id: input.replaces_invoice_id ?? null,
            created_at: now.toISOString(),
          };
          state.invoices.push(invoiceRecord);
          notices.invoiceMade(noticeContext(caller), invoiceRecord);
          return reply(wireInvoice(invoiceRecord, state, false) satisfies C.Invoice);
        }),

      editInvoice: (id, changes, opts) =>
        respond(S.invoice, opts?.signal, async () => {
          const caller = await inClinicWithAny("billing.write", "clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "draft") {
            return refuse(409, "conflict", "the bill is issued or void");
          }
          if (changes.items !== undefined && changes.items !== null) {
            const clinicPriceItems = state.priceItems.filter((p) => p.clinic_id === caller.clinic.id);
            const lines: FakeInvoiceLine[] = [];
            let lineNo = 1;
            for (const rawLine of changes.items) {
              const built = buildInvoiceLine(lineNo, rawLine, clinicPriceItems);
              if ("error" in built) {
                return built.error;
              }
              lines.push(built.line);
              lineNo += 1;
            }
            found.items = lines;
          }
          if (changes.encounter_id !== undefined) found.encounter_id = changes.encounter_id === "" ? null : changes.encounter_id;
          if (changes.notes !== undefined) found.notes = changes.notes === "" ? null : changes.notes;
          if (changes.place_of_supply !== undefined) found.place_of_supply = changes.place_of_supply === "" ? null : changes.place_of_supply;
          return reply(wireInvoice(found, state, false) satisfies C.Invoice);
        }),

      issueInvoice: (id, opts) =>
        respond(S.invoice, opts?.signal, async () => {
          const caller = await inClinic("billing.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "draft") {
            return refuse(409, "conflict", "already issued or void");
          }
          if (found.items.length === 0) {
            return refuse(400, "invalid_request", "the bill has no lines");
          }
          const now = clock();
          found.status = "issued";
          found.number = nextInvoiceNumber(state, caller.clinic);
          found.issued_at = now.toISOString();
          return reply(wireInvoice(found, state, false) satisfies C.Invoice);
        }),

      voidInvoice: (id, reason, opts) =>
        respond(S.invoice, opts?.signal, async () => {
          const caller = await inClinic("billing.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.invoices.find((i) => i.id === id && i.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "issued") {
            return refuse(409, "conflict", "already void, or not issued");
          }
          if (reason.reason.trim().length < 3) {
            return invalid("reason", "give a short reason");
          }
          if (paymentsFor(state, found.id).length > 0) {
            return refuse(409, "conflict", "payments still count towards it");
          }
          found.status = "void";
          found.void_reason = reason.reason;
          found.voided_at = clock().toISOString();
          notices.invoiceSettled(noticeContext(caller), found);
          return reply(wireInvoice(found, state, false) satisfies C.Invoice);
        }),

      listPayments: (range, opts) =>
        respond(S.paymentList, opts?.signal, async () => {
          const caller = await inClinic("billing.read");
          if (!isCaller(caller)) {
            return caller;
          }
          let items = state.payments.filter((p) => p.clinic_id === caller.clinic.id);
          const from = range.from;
          const to = range.to;
          if (from !== undefined) items = items.filter((p) => p.received_at.slice(0, 10) >= from);
          if (to !== undefined) items = items.filter((p) => p.received_at.slice(0, 10) <= to);
          const sorted = items.sort((a, b) => b.received_at.localeCompare(a.received_at)).slice(0, 100);
          return reply({ items: sorted.map((p) => wirePayment(p, state)) } satisfies C.PaymentList);
        }),

      getPayment: (id, opts) =>
        respond(S.payment, opts?.signal, async () => {
          const caller = await inClinic("billing.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.payments.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          return reply(wirePayment(found, state) satisfies C.Payment);
        }),

      recordPayment: (input, idempotencyKey, opts) =>
        respond(S.payment, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          // Billing keepers take any payment; `payments.collect` takes it on a bill that is draft or issued with a balance.
          const permissions = caller.membership.role.permissions;
          const collectOnly = !hasPermission(permissions, "billing.write");
          if (collectOnly && !hasPermission(permissions, "payments.collect")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          if (idempotencyKey.trim() === "") {
            return invalid("idempotency_key", "an Idempotency-Key is required");
          }
          const already = paymentByIdempotencyKey.get(idempotencyKey);
          if (already !== undefined) {
            const existing = state.payments.find((p) => p.id === already);
            if (existing !== undefined) {
              return reply(wirePayment(existing, state) satisfies C.Payment);
            }
          }
          const patient = state.patients.find((p) => p.id === input.patient_id && p.clinic_id === caller.clinic.id);
          if (patient === undefined) {
            return notFound;
          }
          if (!Number.isInteger(input.amount_paise) || input.amount_paise <= 0) {
            return invalid("amount_paise", "must be more than zero");
          }
          const method = input.method;
          if (method !== "cash" && method !== "upi" && method !== "card" && method !== "bank") {
            return invalid("method", "unknown payment method");
          }
          const allocations: { invoice_id: string; amount_paise: number }[] = [];
          let allocatedTotal = 0;
          for (const alloc of input.allocations ?? []) {
            const invoiceFound = state.invoices.find((i) => i.id === alloc.invoice_id && i.clinic_id === caller.clinic.id && i.patient_id === patient.id);
            if (invoiceFound === undefined) {
              return notFound;
            }
            // The desk's payments.collect path issues a draft with the payment; billing.write must issue it first.
            if (invoiceFound.status === "draft" && !hasPermission(caller.membership.role.permissions, "billing.write") && invoiceFound.items.length > 0) {
              invoiceFound.status = "issued";
              invoiceFound.number = nextInvoiceNumber(state, caller.clinic);
              invoiceFound.issued_at = clock().toISOString();
            }
            if (invoiceFound.status !== "issued") {
              return refuse(409, "conflict", "a bill isn't issued");
            }
            if (collectOnly && invoiceMoney(invoiceFound, state).balance_paise <= 0) {
              return refuse(409, "conflict", "nothing is left to pay on that bill");
            }
            const wired = { balance_paise: invoiceMoney(invoiceFound, state).balance_paise };
            if (alloc.amount_paise > wired.balance_paise) {
              return invalid("allocations", "an allocation is past a bill's balance");
            }
            allocations.push({ invoice_id: invoiceFound.id, amount_paise: alloc.amount_paise });
            allocatedTotal += alloc.amount_paise;
          }
          if (allocatedTotal > input.amount_paise) {
            return invalid("allocations", "allocations can't exceed the payment");
          }
          // The API refuses a payment above the balance due on the bills it pays.
          if (allocations.length > 0) {
            const balanceDue = allocations.reduce((sum, a) => {
              const bill = state.invoices.find((i) => i.id === a.invoice_id);
              return sum + (bill === undefined ? 0 : invoiceMoney(bill, state).balance_paise);
            }, 0);
            if (input.amount_paise > balanceDue) {
              return invalid("amount", "must not be more than the balance due");
            }
          }
          if (input.attachment_id != null) {
            const proof = state.attachments.find((a) => a.id === input.attachment_id && a.clinic_id === caller.clinic.id);
            if (proof === undefined || proof.patient_id !== patient.id || proof.kind !== "payment_proof") {
              return invalid("attachment_id", "must be a payment proof file of the same patient");
            }
          }
          const now = clock();
          const paymentRecord: FakePayment = {
            attachment_id: input.attachment_id ?? null,
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            patient_id: patient.id,
            number: nextReceiptNumber(state, caller.clinic),
            status: "received",
            method,
            amount_paise: input.amount_paise,
            allocations,
            reference: input.reference ?? null,
            received_at: now.toISOString(),
            idempotency_key: idempotencyKey,
          };
          state.payments.push(paymentRecord);
          paymentByIdempotencyKey.set(idempotencyKey, paymentRecord.id);
          for (const a of allocations) {
            const bill = state.invoices.find((i) => i.id === a.invoice_id);
            if (bill === undefined) continue;
            // Taking a payment on a draft issues it, so it has a number and a receipt to point at.
            if (bill.status === "draft") {
              bill.status = "issued";
              bill.number = nextInvoiceNumber(state, caller.clinic);
              bill.issued_at = now.toISOString();
            }
            notices.invoiceSettled(noticeContext(caller), bill);
            // As the API: a bill paid in full finishes its visit's token (ready_to_bill -> done) and completes the booking.
            const visit = bill.encounter_id == null ? undefined : state.visits.find((v) => v.id === bill.encounter_id && v.clinic_id === bill.clinic_id);
            const token =
              visit === undefined || invoiceMoney(bill, state).balance_paise > 0
                ? undefined
                : state.queueTokens.find(
                    (t) => t.clinic_id === bill.clinic_id && t.status === "ready_to_bill" && t.id === visit.queue_token_id,
                  );
            if (token !== undefined) {
              token.status = "done";
              token.done_at = now.toISOString();
              notices.tokenMoved(noticeContext(caller), token);
              const appt = token.appointment_id == null ? undefined : state.appointments.find((x) => x.id === token.appointment_id);
              if (appt !== undefined && appt.status !== "completed") {
                appt.status = "completed";
                appt.completed_at = now.toISOString();
              }
            }
          }
          return reply(wirePayment(paymentRecord, state) satisfies C.Payment);
        }),

      voidPayment: (id, reason, opts) =>
        respond(S.payment, opts?.signal, async () => {
          const caller = await inClinic("billing.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.payments.find((p) => p.id === id && p.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "received") {
            return refuse(409, "conflict", "already void");
          }
          if (reason.reason.trim().length < 3) {
            return invalid("reason", "give a short reason");
          }
          found.status = "void";
          found.void_reason = reason.reason;
          return reply(wirePayment(found, state) satisfies C.Payment);
        }),

      getCollections: (range, opts) =>
        respond(S.collections, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const now = clock();
          const to = range.to ?? dateOnly(now);
          if (range.weeks !== undefined) {
            if (range.from !== undefined || range.to !== undefined) {
              return invalid("weeks", "cannot be combined with from or to");
            }
            if (!Number.isInteger(range.weeks) || range.weeks < 1 || range.weeks > 52) {
              return invalid("weeks", "must be 1 to 52");
            }
          }
          const from =
            range.weeks !== undefined
              ? dateOnly(new Date(new Date(`${mondayOf(to)}T00:00:00Z`).getTime() - (range.weeks - 1) * 7 * 86_400_000))
              : (range.from ?? dateOnly(new Date(new Date(`${to}T00:00:00Z`).getTime() - 6 * 86_400_000)));
          if (from > to) {
            return invalid("from", "must be before to");
          }
          const days = Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000) + 1;
          if (days > 366) {
            return invalid("from", "the range is too long");
          }
          const compareWith: string | undefined = range.compare;
          if (compareWith !== undefined && compareWith !== "prev") {
            return invalid("compare", "must be prev");
          }
          const paymentsIn = (start: string, end: string): FakePayment[] =>
            state.payments.filter((p) => p.clinic_id === caller.clinic.id && p.status === "received" && p.received_at.slice(0, 10) >= start && p.received_at.slice(0, 10) <= end);
          const invoicesIn = (start: string, end: string): FakeInvoice[] =>
            state.invoices.filter((i) => i.clinic_id === caller.clinic.id && i.status === "issued" && (i.issued_at ?? "").slice(0, 10) >= start && (i.issued_at ?? "").slice(0, 10) <= end);
          const clinicPayments = paymentsIn(from, to);
          const invoicesInRange = invoicesIn(from, to);
          const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
          const previousFrom = dateOnly(new Date(new Date(`${from}T00:00:00Z`).getTime() - days * 86_400_000));
          const previousTo = dateOnly(new Date(new Date(`${from}T00:00:00Z`).getTime() - 86_400_000));
          const previousPayments = paymentsIn(previousFrom, previousTo);
          const previousInvoices = invoicesIn(previousFrom, previousTo);
          const outstanding = state.invoices
            .filter((i) => i.clinic_id === caller.clinic.id && i.status === "issued")
            .reduce((sum, i) => sum + wireInvoice(i, state, false).balance_paise, 0);
          return reply({
            from,
            to,
            collected_paise: clinicPayments.reduce((sum, p) => sum + p.amount_paise, 0),
            invoiced_paise: invoicesInRange.reduce((sum, i) => sum + computeInvoiceAmounts(i.items).total_paise, 0),
            discount_paise: sum(invoicesInRange.map((i) => computeInvoiceAmounts(i.items).discount_paise)),
            outstanding_paise: outstanding,
            invoices: invoicesInRange.length,
            payments: clinicPayments.length,
            by_day: buildDayTotals(clinicPayments, from, to),
            by_week: buildWeekTotals(clinicPayments, from, to),
            by_method: buildMethodTotals(clinicPayments),
            revenue_mix: buildRevenueMix(invoicesInRange, state.priceItems.filter((p) => p.clinic_id === caller.clinic.id)),
            ...(range.compare === "prev"
              ? {
                  previous: {
                    from: previousFrom,
                    to: previousTo,
                    collected_paise: sum(previousPayments.map((p) => p.amount_paise)),
                    payments: previousPayments.length,
                    by_method: buildMethodTotals(previousPayments),
                    invoiced_paise: sum(previousInvoices.map((i) => computeInvoiceAmounts(i.items).total_paise)),
                    invoices: previousInvoices.length,
                    discount_paise: sum(previousInvoices.map((i) => computeInvoiceAmounts(i.items).discount_paise)),
                  },
                }
              : {}),
          } satisfies C.Collections);
        }),

      getPendingReport: (opts) =>
        respond(S.pendingReport, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = pendingItemsFor(state, caller.clinic.id, clock()).sort((a, b) => (a.issued_at ?? "").localeCompare(b.issued_at ?? ""));
          const buckets = { "0_30": 0, "31_60": 0, "61_90": 0, "90_plus": 0 };
          for (const item of items) {
            buckets[item.bucket] += 1;
          }
          return reply({
            outstanding_paise: items.reduce((sum, i) => sum + i.balance_paise, 0),
            patients: new Set(items.map((i) => i.patient.id)).size,
            buckets,
            items,
          } satisfies C.PendingReport);
        }),

      listSterilisationCycles: (date, opts) =>
        respond(S.sterilisationCycleList, opts?.signal, async () => {
          const caller = await inClinic("tasks.use");
          if (!isCaller(caller)) {
            return caller;
          }
          const day = date !== undefined && date !== "" ? date : clinicToday(caller.clinic);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
            return invalid("date", "must be YYYY-MM-DD");
          }
          const items = (state.sterilisationCycles ?? [])
            .filter((c) => c.clinic_id === caller.clinic.id && localClock(new Date(c.run_at), caller.clinic.timezone).date === day)
            .sort((a, b) => b.run_at.localeCompare(a.run_at))
            .map((c) => ({ id: c.id, run_at: c.run_at, load_note: c.load_note, recorded_by_name: taskMemberName(c.recorded_by) }));
          return reply({ date: day, items } satisfies C.SterilisationCycleList);
        }),

      recordSterilisationCycle: (input, opts) =>
        respond(S.sterilisationCycle, opts?.signal, async () => {
          const caller = await inClinic("tasks.use");
          if (!isCaller(caller)) {
            return caller;
          }
          const note = input.load_note?.trim() ?? "";
          if (note.length > 120) {
            return invalid("load_note", "at most 120 characters");
          }
          const cycle = { id: fakeUuid(random, clock()), clinic_id: caller.clinic.id, run_at: clock().toISOString(), load_note: note === "" ? null : note, recorded_by: caller.membership.id };
          (state.sterilisationCycles ??= []).push(cycle);
          return reply({ id: cycle.id, run_at: cycle.run_at, load_note: cycle.load_note, recorded_by_name: taskMemberName(cycle.recorded_by) } satisfies C.SterilisationCycle);
        }),

      listExpenses: (range, opts) =>
        respond(S.expenseList, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const { from, to } = range;
          if (from !== undefined && to !== undefined && from > to) {
            return invalid("from", "must be before to");
          }
          recordRecurring(caller.clinic);
          const items = (state.expenses ?? [])
            .filter((e) => e.clinic_id === caller.clinic.id && (from === undefined || e.spent_on >= from) && (to === undefined || e.spent_on <= to))
            .sort((a, b) => b.spent_on.localeCompare(a.spent_on) || b.created_at.localeCompare(a.created_at))
            .slice(0, 500);
          return reply({ items: items.map(wireExpense) } satisfies C.ExpenseList);
        }),

      recordExpense: (input, opts) =>
        respond(S.expense, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!(input.category in EXPENSE_NAMES)) {
            return invalid("category", "unknown category");
          }
          if (!Number.isInteger(input.amount_paise) || input.amount_paise <= 0 || input.amount_paise > 1_000_000_000) {
            return invalid("amount_paise", "must be more than zero and at most 1,00,00,000 rupees");
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(input.spent_on) || input.spent_on > clinicToday(caller.clinic)) {
            return invalid("spent_on", "must be today or earlier");
          }
          const note = input.note?.trim() ?? "";
          if (note.length > 300) {
            return invalid("note", "at most 300 characters");
          }
          if (input.method != null && !LAB_PAYMENT_METHODS.includes(input.method)) {
            return invalid("method", "must be cash, upi, card or bank");
          }
          const now = clock();
          const row: FakeExpense = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            category: input.category,
            spent_on: input.spent_on,
            amount_paise: input.amount_paise,
            note: note === "" ? null : note,
            ...(input.method == null ? {} : { method: input.method }),
            recorded_by: caller.membership.id,
            created_at: now.toISOString(),
          };
          (state.expenses ??= []).push(row);
          return reply(wireExpense(row) satisfies C.Expense);
        }),

      voidExpense: (id, reason, opts) =>
        respond(S.expense, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = (state.expenses ?? []).find((e) => e.id === id && e.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const why = reason.reason.trim();
          if (why.length < 3 || why.length > 500) {
            return invalid("reason", "give a short reason");
          }
          if (found.voided_at != null) {
            return refuse(409, "conflict", "already void");
          }
          found.voided_at = clock().toISOString();
          found.void_reason = why;
          return reply(wireExpense(found) satisfies C.Expense);
        }),

      uploadExpenseBill: (id, form, opts) =>
        respond(S.expense, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = (state.expenses ?? []).find((e) => e.id === id && e.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          const file = form.get("file");
          if (!(file instanceof File) || file.size === 0 || !LAB_PROOF_TYPES.includes(file.type)) {
            return invalid("file", "must be a JPEG, PNG or PDF");
          }
          if (file.size > 10 * 1024 * 1024) {
            return refuse(413, "too_large", "file: must be at most 10 MB");
          }
          if (found.voided_at != null) {
            return refuse(409, "conflict", "a voided expense takes no new bill");
          }
          found.bill = { mime_type: file.type, size_bytes: file.size, ...(file.name === "" ? {} : { file_name: file.name }) };
          found.bill_file_id = fakeUuid(random, clock());
          return reply(wireExpense(found));
        }),

      removeExpenseBill: (id, opts) =>
        respond(S.expense, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = (state.expenses ?? []).find((e) => e.id === id && e.clinic_id === caller.clinic.id);
          if (found === undefined || found.bill == null) {
            return notFound;
          }
          if (found.voided_at != null) {
            return refuse(409, "conflict", "a voided expense keeps its bill");
          }
          delete found.bill;
          delete found.bill_file_id;
          return reply(wireExpense(found));
        }),

      listRecurringExpenses: (opts) =>
        respond(S.recurringExpenseList, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          recordRecurring(caller.clinic);
          const items = (state.recurringExpenses ?? [])
            .filter((r) => r.clinic_id === caller.clinic.id)
            .sort((a, b) => Number(a.stopped_at !== null) - Number(b.stopped_at !== null) || a.next_due_on.localeCompare(b.next_due_on));
          return reply({ items: items.map(wireRecurring) } satisfies C.RecurringExpenseList);
        }),

      createRecurringExpense: (input, opts) =>
        respond(S.recurringExpense, opts?.signal, async () => {
          const caller = await inClinic("expenses.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const now = clock();
          const made = newRecurring(input, {
            id: fakeUuid(random, now),
            clinicId: caller.clinic.id,
            recordedBy: caller.membership.id,
            now: now.toISOString(),
            today: clinicToday(caller.clinic),
          });
          if (isRefusal(made)) {
            return invalid(made[0], made[1]);
          }
          (state.recurringExpenses ??= []).push(made);
          return reply(wireRecurring(made) satisfies C.RecurringExpense);
        }),

      updateRecurringExpense: (id, changes, opts) =>
        actOnRecurring(id, opts, (rule, today) => {
          const bad = changeRecurring(rule, changes, today);
          return bad === null ? null : invalid(bad[0], bad[1]);
        }),

      pauseRecurringExpense: (id, opts) =>
        actOnRecurring(id, opts, (rule) => {
          if (rule.paused_at !== null) {
            return refuse(409, "conflict", "this recurring expense is already paused");
          }
          rule.paused_at = clock().toISOString();
          return null;
        }),

      resumeRecurringExpense: (id, opts) =>
        actOnRecurring(id, opts, (rule, today) => {
          if (rule.paused_at === null) {
            return refuse(409, "conflict", "this recurring expense is not paused");
          }
          resumeRecurring(rule, today);
          return null;
        }),

      stopRecurringExpense: (id, opts) =>
        actOnRecurring(id, opts, (rule) => {
          rule.stopped_at = clock().toISOString();
          return null;
        }),

      getExpenseBillDownloadLink: (id, opts) =>
        respond(S.downloadLink, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = (state.expenses ?? []).find((e) => e.id === id && e.clinic_id === caller.clinic.id);
          if (found?.bill_file_id === undefined) {
            return notFound;
          }
          return reply({
            url: `/api/v1/expense-files/${found.bill_file_id}/content?token=fake`,
            expires_at: new Date(clock().getTime() + 5 * 60_000).toISOString(),
          } satisfies C.DownloadLink);
        }),

      getAnalytics: (query, opts) =>
        respond(S.analytics, opts?.signal, async () => {
          const caller = await inClinic("analytics.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const bucket = query.bucket ?? "month";
          const to = query.to ?? clinicToday(caller.clinic);
          const toDate = new Date(`${to}T00:00:00Z`);
          const from = query.from ?? new Date(Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth() - 11, 1)).toISOString().slice(0, 10);
          if (from > to) {
            return invalid("from", "must be before to");
          }
          if (daysInclusive(from, to) > 731) {
            return invalid("from", "the range is too long");
          }
          if (bucket === "day" && daysInclusive(from, to) > 92) {
            return invalid("bucket", "day needs a range of at most 92 days");
          }
          const clinicId = caller.clinic.id;
          return reply(
            buildAnalytics({
              from,
              to,
              bucket,
              moneyVisible: hasPermission(caller.membership.role.permissions, "finance.view"),
              chairs: state.rooms
                .filter((r) => r.clinic_id === clinicId && r.kind === "chair" && r.active)
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((r) => ({ id: r.id, name: r.name, uses_clinic_hours: false })),
              expenses: (state.expenses ?? []).filter((e) => e.clinic_id === clinicId),
              stockBatches: state.stockBatches.filter((b) => b.clinic_id === clinicId),
              payments: state.payments.filter((p) => p.clinic_id === clinicId && p.status === "received"),
            }) satisfies C.Analytics,
          );
        }),

      getTodayMoney: (opts) =>
        respond(S.todayMoney, opts?.signal, async () => {
          const caller = await inClinic("finance.view");
          if (!isCaller(caller)) {
            return caller;
          }
          const now = clock();
          const today = dateOnly(now);
          const monthStart = `${today.slice(0, 7)}-01`;
          const paymentsToday = state.payments.filter(
            (p) => p.clinic_id === caller.clinic.id && p.status === "received" && p.received_at.slice(0, 10) === today,
          );
          const paymentsThisMonth = state.payments.filter(
            (p) => p.clinic_id === caller.clinic.id && p.status === "received" && p.received_at.slice(0, 10) >= monthStart && p.received_at.slice(0, 10) <= today,
          );
          const invoicesToday = state.invoices.filter(
            (i) => i.clinic_id === caller.clinic.id && i.status === "issued" && (i.issued_at ?? "").slice(0, 10) === today,
          );
          const invoicesThisMonth = state.invoices.filter(
            (i) => i.clinic_id === caller.clinic.id && i.status === "issued" && (i.issued_at ?? "").slice(0, 10) >= monthStart && (i.issued_at ?? "").slice(0, 10) <= today,
          );
          const pending = pendingItemsFor(state, caller.clinic.id, now);
          const pendingTop5 = [...pending].sort((a, b) => b.balance_paise - a.balance_paise).slice(0, 5);
          const methodTotalsThisMonth = buildMethodTotals(paymentsThisMonth);
          return reply({
            date: today,
            collected_paise: paymentsToday.reduce((sum, p) => sum + p.amount_paise, 0),
            collected_this_month_paise: paymentsThisMonth.reduce((sum, p) => sum + p.amount_paise, 0),
            invoiced_paise: invoicesToday.reduce((sum, i) => sum + computeInvoiceAmounts(i.items).total_paise, 0),
            invoices_today: invoicesToday.length,
            payments_today: paymentsToday.length,
            pending: pendingTop5,
            pending_dues_paise: pending.reduce((sum, i) => sum + i.balance_paise, 0),
            pending_dues_patients: new Set(pending.map((i) => i.patient.id)).size,
            revenue_mix: buildRevenueMix(invoicesThisMonth, state.priceItems.filter((p) => p.clinic_id === caller.clinic.id)),
            upi_share_bps: methodTotalsThisMonth.find((m) => m.method === "upi")?.share_bps ?? 0,
            month_target_paise: caller.clinic.month_revenue_target_paise ?? null,
            month_collected_paise: paymentsThisMonth.reduce((sum, p) => sum + p.amount_paise, 0),
          } satisfies C.TodayMoney);
        }),

      listPrescriptions: (patientId, opts) =>
        respond(S.prescriptionList, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = state.patients.find((p) => p.id === patientId && p.clinic_id === caller.clinic.id);
          if (patient === undefined) {
            return notFound;
          }
          const items = state.prescriptions
            .filter((rx) => rx.patient_id === patientId && rx.clinic_id === caller.clinic.id)
            .sort((a, b) => (b.issued_at ?? b.created_at).localeCompare(a.issued_at ?? a.created_at))
            .map((rx) => wirePrescription(rx, state));
          return reply({ items } satisfies C.PrescriptionList);
        }),

      getLastPrescription: (patientId, opts) =>
        respond(S.prescription, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = state.patients.find((p) => p.id === patientId && p.clinic_id === caller.clinic.id);
          if (patient === undefined) {
            return notFound;
          }
          const last = state.prescriptions
            .filter((rx) => rx.patient_id === patientId && rx.clinic_id === caller.clinic.id && rx.status === "issued")
            .sort((a, b) => (b.issued_at ?? "").localeCompare(a.issued_at ?? ""))[0];
          if (last === undefined) {
            return notFound;
          }
          return reply(wirePrescription(last, state) satisfies C.Prescription);
        }),

      getPrescription: (id, opts) =>
        respond(S.prescription, opts?.signal, async () => {
          const caller = await inClinic("clinical.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.prescriptions.find((rx) => rx.id === id && rx.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          return reply(wirePrescription(found, state) satisfies C.Prescription);
        }),

      createPrescription: (patientId, input, opts) =>
        respond(S.prescription, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = state.patients.find((p) => p.id === patientId && p.clinic_id === caller.clinic.id);
          if (patient === undefined) {
            return notFound;
          }
          const itemsResult = buildRxItems(input.items ?? []);
          if ("error" in itemsResult) {
            return itemsResult.error;
          }
          const now = clock();
          const rx: FakePrescription = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            patient_id: patient.id,
            status: "draft",
            encounter_id: input.encounter_id ?? null,
            diagnosis_text: input.diagnosis_text ?? null,
            items: itemsResult.items,
            advice: input.advice ?? null,
            follow_up_on: input.follow_up_on ?? null,
            language: input.language ?? patient.preferred_language,
            alerts: [],
            created_at: now.toISOString(),
            issued_by_membership_id: caller.membership.id,
          };
          state.prescriptions.push(rx);
          return reply(wirePrescription(rx, state) satisfies C.Prescription);
        }),

      editPrescription: (id, input, opts) =>
        respond(S.prescription, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.prescriptions.find((rx) => rx.id === id && rx.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "draft") {
            return refuse(409, "conflict", "issued or cancelled");
          }
          if (input.items !== undefined && input.items !== null) {
            const itemsResult = buildRxItems(input.items);
            if ("error" in itemsResult) {
              return itemsResult.error;
            }
            found.items = itemsResult.items;
          }
          if (input.encounter_id !== undefined) found.encounter_id = input.encounter_id === "" ? null : input.encounter_id;
          if (input.diagnosis_text !== undefined) found.diagnosis_text = input.diagnosis_text === "" ? null : input.diagnosis_text;
          if (input.advice !== undefined) found.advice = input.advice === "" ? null : input.advice;
          if (input.follow_up_on !== undefined) found.follow_up_on = input.follow_up_on === "" ? null : input.follow_up_on;
          if (input.language != null) found.language = input.language;
          return reply(wirePrescription(found, state) satisfies C.Prescription);
        }),

      issuePrescription: (id, input, opts) =>
        respond(S.issuedPrescription, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.prescriptions.find((rx) => rx.id === id && rx.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "draft") {
            return refuse(409, "conflict", "already issued or void");
          }
          if (found.items.length === 0) {
            return refuse(400, "invalid_request", "no medicines");
          }
          const detected = findAllergyAlerts(state, found.patient_id, caller.clinic.id, found.items, state.drugs);
          const overrideReason = input.override_reason ?? undefined;
          if (detected.length > 0 && (overrideReason === undefined || overrideReason.trim() === "")) {
            return blocked(detected.map((a) => ({ ...a, line_no: a.line_no ?? null, action: null, override_reason: null })));
          }
          const now = clock();
          found.status = "issued";
          found.number = nextPrescriptionNumber(state, caller.clinic);
          found.issued_at = now.toISOString();
          found.issued_by_membership_id = caller.membership.id;
          found.verify_token = random.hex(24);
          if (detected.length > 0) {
            found.alerts = detected.map((a) => ({ ...a, action: "overridden", override_reason: overrideReason ?? null }));
            found.override_reason = overrideReason ?? null;
          }
          const patient = state.patients.find((p) => p.id === found.patient_id);
          let patientMessage: C.PatientMessage;
          if (input.notify_patient === false) {
            patientMessage = { status: "not_sent", reason: "declined" };
          } else if (patient?.email == null || patient.email === "") {
            patientMessage = { status: "not_sent", reason: "no_email" };
          } else {
            const link: FakeShareLink = {
              id: fakeUuid(random, now),
              clinic_id: caller.clinic.id,
              prescription_id: found.id,
              token: random.hex(32),
              pin: String(random.int(100_000, 999_999)),
              created_at: now.toISOString(),
              expires_at: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
              failed_attempts: 0,
              locked: false,
            };
            state.shareLinks.push(link);
            patientMessage = { status: "sent", pin: link.pin, expires_at: link.expires_at };
          }
          return reply({ ...wirePrescription(found, state), patient_message: patientMessage } satisfies C.IssuedPrescription);
        }),

      checkAllergies: (patientId, items, opts) =>
        respond(S.allergyCheck, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = state.patients.find((p) => p.id === patientId && p.clinic_id === caller.clinic.id);
          if (patient === undefined) {
            return notFound;
          }
          if (items.length > 50) {
            return invalid("items", "at most 50 medicines");
          }
          if (items.some((item) => item.drug_name.trim() === "")) {
            return invalid("items.drug_name", "is required");
          }
          const lines = items.map((item) => ({ drug_id: item.drug_id ?? null, drug_name: item.drug_name }));
          const alerts = findAllergyAlerts(state, patient.id, caller.clinic.id, lines, state.drugs);
          return reply({ alerts: alerts.map((a) => ({ ...a, line_no: a.line_no ?? null, action: null, override_reason: null })) } satisfies C.AllergyCheck);
        }),

      cancelPrescription: (id, input, opts) =>
        respond(S.cancelled, opts?.signal, async () => {
          const caller = await inClinic("prescriptions.issue");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.prescriptions.find((rx) => rx.id === id && rx.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.status !== "issued") {
            return refuse(409, "conflict", "not issued");
          }
          if (input.reason.trim().length < 3) {
            return invalid("reason", "give a short reason");
          }
          const now = clock();
          found.status = "cancelled";
          found.cancel_reason = input.reason;
          found.cancelled_at = now.toISOString();
          let draft: FakePrescription | undefined;
          if (input.reissue !== false) {
            draft = {
              id: fakeUuid(random, now),
              clinic_id: caller.clinic.id,
              patient_id: found.patient_id,
              status: "draft",
              encounter_id: found.encounter_id ?? null,
              diagnosis_text: found.diagnosis_text ?? null,
              items: found.items.map((i) => ({ ...i })),
              advice: found.advice ?? null,
              follow_up_on: found.follow_up_on ?? null,
              language: found.language,
              alerts: [],
              supersedes_id: found.id,
              created_at: now.toISOString(),
              issued_by_membership_id: caller.membership.id,
            };
            state.prescriptions.push(draft);
            found.superseded_by = draft.id;
          }
          return reply({
            cancelled: wirePrescription(found, state),
            draft: draft === undefined ? null : wirePrescription(draft, state),
          } satisfies C.Cancelled);
        }),

      createShareLink: (id, opts) => makePrescriptionLink(id, undefined, opts),

      createShareLinkWith: (id, input, opts) => makePrescriptionLink(id, input, opts),

      getSharedPreview: (token, opts) =>
        respond(S.sharedPreview, opts?.signal, () => {
          const records = recordShares.find((r) => r.token === token);
          if (records !== undefined) {
            return reply({
              resource: "records",
              state: new Date(records.expires_at) < clock() ? "expired" : "usable",
              clinic_name: state.clinics.find((c) => c.id === records.clinic_id)?.name ?? "",
              expires_at: records.expires_at,
              record_types: records.record_types,
            } satisfies C.SharedPreview);
          }
          const link = state.shareLinks.find((l) => l.token === token);
          if (link === undefined) {
            return notFound;
          }
          const clinic = state.clinics.find((c) => c.id === link.clinic_id);
          const now = clock();
          const linkState = link.locked ? "locked" : new Date(link.expires_at) < now ? "expired" : "usable";
          return reply({
            resource: link.encounter_id == null ? "prescription" : "visit",
            state: linkState,
            clinic_name: clinic?.name ?? "",
            expires_at: link.expires_at,
          } satisfies C.SharedPreview);
        }),

      getSharedLetterhead: (token, opts) =>
        respond(S.letterheadDocument, opts?.signal, () => {
          const link = state.shareLinks.find((l) => l.token === token) ?? recordShares.find((r) => r.token === token);
          const clinic = link === undefined ? undefined : state.clinics.find((c) => c.id === link.clinic_id);
          return clinic === undefined ? notFound : reply(wireLetterheadDocument(clinic, state.practitioners) satisfies C.LetterheadDocument);
        }),

      openShared: (token, opts) =>
        respond(S.prescription, opts?.signal, () => {
          const link = state.shareLinks.find((l) => l.token === token);
          if (link === undefined) {
            return notFound;
          }
          const now = clock();
          if (new Date(link.expires_at) < now) {
            return refuse(410, "expired", "This link has expired.");
          }
          if (link.locked) {
            return refuse(423, "locked", "This link is locked after too many wrong PINs.");
          }
          const rx = state.prescriptions.find((r) => r.id === link.prescription_id);
          if (rx === undefined) {
            return notFound;
          }
          return reply(wirePrescription(rx, state) satisfies C.Prescription);
        }),

      getBookingOptions: (opts) =>
        respond(S.bookingOptions, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          if (clinic === undefined || clinic.status === "suspended" || clinic.status === "churned") {
            return notFound;
          }
          const settings = bookingSettings(clinic);
          const doctors = settings.enabled
            ? state.practitioners
                .filter((p) => p.clinic_id === clinic.id && p.active && state.workingShifts.some((s) => s.practitioner_id === p.id))
                .map((p): C.BookableDoctor => ({ id: p.id, name: p.display_name, specialty: p.specialty ?? null }))
            : [];
          return reply({
            clinic_name: clinic.name,
            timezone: clinic.timezone,
            today: clinicToday(clinic),
            enabled: settings.enabled,
            slot_minutes: settings.slot_minutes,
            auto_confirm: settings.auto_confirm,
            horizon_days: settings.horizon_days,
            doctors,
          } satisfies C.BookingOptions);
        }),

      getAvailability: (date, practitionerId, opts) =>
        respond(S.availability, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          if (clinic === undefined || !bookingSettings(clinic).enabled) {
            return notFound;
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return invalid("date", "must be YYYY-MM-DD");
          }
          if (!state.practitioners.some((p) => p.id === practitionerId && p.clinic_id === clinic.id && p.active)) {
            return invalid("practitioner_id", "no such doctor");
          }
          return reply({
            date,
            practitioner_id: practitionerId,
            slot_minutes: bookingSettings(clinic).slot_minutes,
            slots: freeSlots(state, clinic, practitionerId, date, clock()),
            requestable_slots: requestableSlots(state, clinic, practitionerId, date, clock()),
          } satisfies C.Availability);
        }),

      getWebsiteSettings: (opts) =>
        respond(S.websiteSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wireSettings(state, caller.clinic, siteOf(state, caller.clinic.id), bookingSettings(caller.clinic).enabled) satisfies C.WebsiteSettings);
        }),

      updateWebsite: (changes, opts) =>
        respond(S.websiteSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const clinic = caller.clinic;
          const site = siteOf(state, clinic.id);
          const doctors = state.practitioners.filter((p) => p.clinic_id === clinic.id).map((p) => p.id);
          const portraits = photosOf(state, clinic.id).filter((p) => p.kind === "doctor").map((p) => p.id);
          const problem = checkChanges(changes, site, doctors, portraits);
          if (problem !== null) {
            return invalid(problem[0], problem[1]);
          }
          if (changes.layout != null) site.layout = changes.layout === "multi" ? "multi" : "one";
          if (changes.template != null && changes.template !== site.template) {
            site.template = changes.template;
            site.palette = wireSettings(state, clinic, site, true).templates.find((t) => t.id === changes.template)?.palettes[0] ?? site.palette;
          }
          if (changes.palette != null) site.palette = changes.palette;
          if (changes.fonts != null) site.fonts = changes.fonts;
          if (changes.content != null) site.content = cleanContent(changes.content);
          if (changes.custom_domain != null) {
            const domain = parseDomain(changes.custom_domain);
            if (domain === null) {
              site.custom_domain = null;
              site.domain_status = "none";
              site.domain_token = null;
            } else if (domain !== site.custom_domain) {
              site.custom_domain = domain;
              site.domain_status = "pending";
              site.domain_token = `aarogyam-verify-${fakeUuid(random, clock()).replaceAll("-", "").slice(0, 24)}`;
            }
          }
          if (changes.published != null) {
            if (changes.published && !site.published) {
              site.published_at = clock().toISOString();
            }
            site.published = changes.published;
          }
          return reply(wireSettings(state, clinic, site, bookingSettings(clinic).enabled) satisfies C.WebsiteSettings);
        }),

      uploadWebsitePhoto: (form, opts) =>
        respond(S.sitePhoto, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const file = form.get("file");
          if (!(file instanceof File)) {
            return invalid("file", "choose a picture");
          }
          if (file.size > 5 * 1024 * 1024) {
            return refuse(413, "payload_too_large", "That picture is larger than 5 MB.");
          }
          if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
            return invalid("file", "must be a JPEG, PNG or WebP picture");
          }
          const rawKind = form.get("kind");
          const kind = typeof rawKind === "string" && rawKind !== "" ? rawKind : "gallery";
          if (!isPhotoKind(kind)) {
            return invalid("kind", "unknown picture kind");
          }
          const alt = form.get("alt");
          state.websitePhotos ??= [];
          if (kind === "logo" || kind === "hero" || kind === "about") {
            state.websitePhotos = state.websitePhotos.filter((p) => !(p.clinic_id === caller.clinic.id && p.kind === kind));
          }
          const id = fakeUuid(random, clock());
          const photo: FakePhoto = {
            id,
            clinic_id: caller.clinic.id,
            kind,
            alt: typeof alt === "string" && alt.trim() !== "" ? alt.trim() : null,
            url: typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : `blob:fake/${id}`,
          };
          state.websitePhotos.push(photo);
          return reply(wirePhoto(photo) satisfies C.SitePhoto);
        }),

      describeWebsitePhoto: (id, changes, opts) =>
        respond(S.sitePhoto, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const photo = photosOf(state, caller.clinic.id).find((p) => p.id === id);
          if (photo === undefined) {
            return notFound;
          }
          photo.alt = changes.alt.trim() === "" ? null : changes.alt.trim();
          return reply(wirePhoto(photo) satisfies C.SitePhoto);
        }),

      deleteWebsitePhoto: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!photosOf(state, caller.clinic.id).some((p) => p.id === id)) {
            return notFound;
          }
          state.websitePhotos = (state.websitePhotos ?? []).filter((p) => p.id !== id);
          const site = siteOf(state, caller.clinic.id);
          for (const doctor of site.content.doctors) {
            if (doctor.photo_id === id) doctor.photo_id = null;
          }
          return { ok: true, body: undefined };
        }),

      getSetup: (opts) =>
        respond(S.setup, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wireSetup(setupOf(state, `clinic:${caller.clinic.id}`), CLINIC_STEPS));
        }),

      updateSetup: (update, opts) =>
        respond(S.setup, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const result = applySetup(state, `clinic:${caller.clinic.id}`, CLINIC_STEPS, update, true);
          return typeof result === "string" ? invalid(result.split(": ")[0] ?? "step", result.split(": ")[1] ?? result) : reply(result);
        }),

      getMySetup: (opts) =>
        respond(S.setup, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(wireSetup(setupOf(state, `member:${caller.membership.id}`), MEMBER_STEPS));
        }),

      updateMySetup: (update, opts) =>
        respond(S.setup, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const result = applySetup(state, `member:${caller.membership.id}`, MEMBER_STEPS, update, false);
          return typeof result === "string" ? invalid(result.split(": ")[0] ?? "step", result.split(": ")[1] ?? result) : reply(result);
        }),

      getMyPractitioner: (opts) =>
        respond(S.practitioner, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.practitioners.find((p) => p.clinic_id === caller.clinic.id && p.membership_id === caller.membership.id);
          return found === undefined ? notFound : reply(wirePractitioner(found));
        }),

      changeMyPractitioner: (changes, opts) =>
        respond(S.practitioner, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          let found = state.practitioners.find((p) => p.clinic_id === caller.clinic.id && p.membership_id === caller.membership.id);
          if (found === undefined) {
            // Only someone who can issue prescriptions gets a doctor record, made on first save.
            if (!hasPermission(caller.membership.role.permissions, "prescriptions.issue")) {
              return notFound;
            }
            found = {
              id: fakeUuid(random, clock()),
              clinic_id: caller.clinic.id,
              display_name: caller.user.display_name,
              calendar_color: "#64748b",
              active: true,
              membership_id: caller.membership.id,
              registration_number: null,
              qualifications: null,
              specialty: null,
            };
            state.practitioners.push(found);
          }
          if (changes.display_name != null) {
            const name = changes.display_name.trim();
            if (name.length < 1 || name.length > 120) {
              return invalid("display_name", "must be 1 to 120 characters");
            }
            found.display_name = name;
          }
          for (const [field, max] of [["registration_number", 40], ["qualifications", 160], ["specialty", 80]] as const) {
            const given = changes[field];
            if (given != null) {
              if (given.trim().length > max) {
                return invalid(field, `must be at most ${String(max)} characters`);
              }
              found[field] = given.trim() === "" ? null : given.trim();
            }
          }
          return reply(wirePractitioner(found));
        }),

      getMyWorkingHours: (opts) =>
        respond(S.workingHours, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.practitioners.find((p) => p.clinic_id === caller.clinic.id && p.membership_id === caller.membership.id);
          return found === undefined ? notFound : reply({ shifts: wireShifts(state, found.id) } satisfies C.WorkingHours);
        }),

      setMyWorkingHours: (hours, opts) =>
        respond(S.workingHours, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.practitioners.find((p) => p.clinic_id === caller.clinic.id && p.membership_id === caller.membership.id);
          if (found === undefined) {
            return notFound;
          }
          return replaceShifts(state, caller.clinic, found.id, hours, () => fakeUuid(random, clock()));
        }),

      getPublicSite: (opts) =>
        respond(S.sitePage, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          if (clinic === undefined || clinic.status === "suspended" || clinic.status === "churned") {
            return notFound;
          }
          const site = siteOf(state, clinic.id);
          if (!site.published) {
            return notFound;
          }
          return reply(buildPage(state, clinic, site, bookingSettings(clinic).enabled) satisfies C.SitePage);
        }),

      createOnlineBooking: (input, opts) =>
        respond(S.booked, opts?.signal, async () => {
          const who = await claims();
          if (who === undefined) {
            return signedOut;
          }
          const clinic = state.clinics.find((c) => c.host === options.host);
          if (clinic === undefined || !bookingSettings(clinic).enabled) {
            return notFound;
          }
          if (who.email === undefined) {
            return refuse(403, "email_required", "Verify your email address to book.");
          }
          const email = who.email.trim().toLowerCase();
          const doctor = state.practitioners.find((p) => p.id === input.practitioner_id && p.clinic_id === clinic.id && p.active);
          if (doctor === undefined) {
            return invalid("practitioner_id", "no such doctor");
          }
          if (input.full_name.trim() === "") {
            return invalid("full_name", "must be 1 to 200 characters");
          }
          const phone = normalizeClinicPhone(input.phone.replace(/\s+/g, ""));
          if (!INDIAN_MOBILE.test(phone) && !E164.test(phone)) {
            return invalid("phone", "invalid phone number");
          }
          const now = clock();
          const open = state.appointments.filter(
            (a) =>
              a.clinic_id === clinic.id &&
              a.booked_by_account === who.id &&
              (a.status === "requested" || a.status === "booked" || a.status === "confirmed") &&
              Date.parse(a.ends_at) > now.getTime(),
          ).length;
          if (open >= MAX_OPEN_SELF_BOOKINGS) {
            return refuse(409, "conflict", "you already have the most upcoming booking requests this clinic allows; wait for one to be answered");
          }
          const start = new Date(input.starts_at);
          const day = localClock(start, clinic.timezone).date;
          const isFree = freeSlots(state, clinic, doctor.id, day, now).some((slot) => Date.parse(slot) === start.getTime());
          const isRequestable = !isFree && requestableSlots(state, clinic, doctor.id, day, now).some((slot) => Date.parse(slot) === start.getTime());
          if (!isFree && !isRequestable) {
            return refuse(409, "conflict", "that time is no longer available; choose another");
          }
          const settings = bookingSettings(clinic);
          let patient = state.patients.find((p) => p.clinic_id === clinic.id && p.email?.toLowerCase() === email && p.status === "active");
          const isNew = patient === undefined;
          if (patient === undefined) {
            const numbers = state.patients.filter((p) => p.clinic_id === clinic.id).map((p) => Number(p.number.split("-")[1] ?? 0));
            patient = {
              clinic_id: clinic.id,
              id: fakeUuid(random, now),
              number: `${clinic.number_prefix}-${String(1 + Math.max(0, ...numbers))}`,
              full_name: input.full_name.trim().replace(/\s+/g, " "),
              sex: "unknown",
              date_of_birth: null,
              birth_date_estimated: false,
              phone,
              email,
              preferred_language: "en-IN",
              status: "active",
              created_at: now.toISOString(),
              last_visit_at: null,
            } satisfies FakePatient;
            state.patients.push(patient);
          }
          const record: FakeAppointment = {
            id: fakeUuid(random, now),
            clinic_id: clinic.id,
            branch_id: clinic.id,
            patient_id: patient.id,
            practitioner_id: doctor.id,
            room_id: null,
            starts_at: start.toISOString(),
            ends_at: new Date(start.getTime() + settings.slot_minutes * 60_000).toISOString(),
            status: settings.auto_confirm && !isRequestable ? "confirmed" : "requested",
            kind: isNew ? "new" : "follow_up",
            source: "website",
            reason: input.reason ?? null,
            notes: null,
            cancel_reason: null,
            arrived_at: null,
            seated_at: null,
            completed_at: null,
            token_number: null,
            booked_by_account: who.id,
          };
          state.appointments.push(record);
          if (isRequestable) {
            (state.notifications ??= []).push({
              id: fakeUuid(random, now),
              clinic_id: clinic.id,
              kind: "booking_conflict",
              created_at: now.toISOString(),
              appointment: {
                id: record.id,
                starts_at: record.starts_at,
                ends_at: record.ends_at,
                status: record.status,
                practitioner_id: doctor.id,
                practitioner_name: doctor.display_name,
              },
              href: "/calendar",
            });
          }
          const offsetStart = localIso(day, localClock(start, clinic.timezone).minutes, clinic.timezone);
          const endLocal = localClock(new Date(record.ends_at), clinic.timezone);
          return reply({
            id: record.id,
            status: record.status === "confirmed" ? "confirmed" : "requested",
            starts_at: offsetStart,
            ends_at: localIso(endLocal.date, endLocal.minutes, clinic.timezone),
            doctor_name: doctor.display_name,
            clinic_name: clinic.name,
          } satisfies C.Booked);
        }),

      verifyPrescription: (token, opts) =>
        respond(S.verification, opts?.signal, () => {
          const rx = state.prescriptions.find((r) => r.verify_token === token);
          if (rx === undefined) {
            return notFound;
          }
          const clinic = state.clinics.find((c) => c.id === rx.clinic_id);
          return reply({
            status: rx.status === "cancelled" ? "cancelled" : "valid",
            number: rx.number ?? null,
            clinic_name: clinic?.name ?? "",
            issued_on: rx.issued_at == null ? null : rx.issued_at.slice(0, 10),
          } satisfies C.Verification);
        }),

      unsubscribe: (token, opts) =>
        respond(S.unsubscribed, opts?.signal, () =>
          // As the server: an opaque token of up to 100 characters; the fake treats any such token as known.
          token.trim() === "" || token.length > 100 ? notFound : reply({ unsubscribed: true } satisfies C.Unsubscribed),
        ),

      // QR self check-in.
      patientIntake: (id, opts) =>
        respond(S.patientIntake, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          return reply(patientIntakes.get(id) ?? {});
        }),
      setPatientIntake: (id, input, opts) =>
        respond(S.patientIntake, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          if (input.blood_group != null && !QR_BLOOD_GROUPS.some((c) => c.code === input.blood_group)) {
            return invalid("blood_group", "unknown value");
          }
          const saved = S.patientIntake.parse(Object.fromEntries(Object.entries(input).filter(([, v]) => v != null && v !== "")));
          patientIntakes.set(id, saved);
          return reply(saved);
        }),
      intakeOptions: (opts) =>
        respond(S.intakeOptions, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply({
            health_flags: QR_HEALTH,
            blood_groups: QR_BLOOD_GROUPS,
            call_times: QR_CALL_TIMES,
            heard_via: QR_HEARD_VIA,
          } satisfies C.IntakeOptions);
        }),
      getSelfCheckInSettings: (opts) =>
        respond(S.selfCheckInSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          return reply(qrView(caller.clinic, qrSettings.get(caller.clinic.id)));
        }),
      setSelfCheckIn: (enabled, opts) =>
        respond(S.selfCheckInSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const current = qrSettings.get(caller.clinic.id) ?? { enabled: false, key: null };
          const next = { enabled, key: current.key ?? (enabled ? fakeKey(random) : null) };
          qrSettings.set(caller.clinic.id, next);
          return reply(qrView(caller.clinic, next));
        }),
      newSelfCheckInKey: (opts) =>
        respond(S.selfCheckInSettings, opts?.signal, async () => {
          const caller = await inClinic("settings.manage");
          if (!isCaller(caller)) {
            return caller;
          }
          const next = { enabled: qrSettings.get(caller.clinic.id)?.enabled ?? false, key: fakeKey(random) };
          qrSettings.set(caller.clinic.id, next);
          return reply(qrView(caller.clinic, next));
        }),
      getArrivePage: (key, opts) =>
        respond(S.arrivePage, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          if (clinic === undefined || !qrOpen(clinic, qrSettings.get(clinic.id), key)) {
            return notFound;
          }
          return reply({
            clinic_name: clinic.name,
            reasons: QR_REASONS,
            health_flags: QR_HEALTH,
            relations: QR_RELATIONS,
            blood_groups: QR_BLOOD_GROUPS,
            call_times: QR_CALL_TIMES,
            heard_via: QR_HEARD_VIA,
            notice_version: "v1 2026-10",
            notice_url: "/privacy",
          } satisfies C.ArrivePage);
        }),
      sendArrival: (input, opts) =>
        respond(S.received, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          if (clinic === undefined || !qrOpen(clinic, qrSettings.get(clinic.id), input.k)) {
            return notFound;
          }
          if ((input.website ?? "").trim() !== "") {
            // The honeypot: answer as if stored, store nothing.
            return reply({});
          }
          if (!input.consent_care) {
            return invalid("consent_care", "must be agreed to check in");
          }
          if (input.first_name.trim() === "") {
            return invalid("first_name", "must be 1 to 100 characters of text");
          }
          if (input.phone.replace(/\D/g, "").length < 10) {
            return invalid("phone", "is not a valid phone number");
          }
          const reasons = input.reasons ?? [];
          if (reasons.some((r) => !QR_REASONS.some((c) => c.code === r))) {
            return invalid("reasons", "unknown value");
          }
          if (reasons.length === 0 && (input.reason_text ?? "").trim() === "") {
            return invalid("reasons", "choose at least one");
          }
          if ((input.health ?? []).some((h) => !QR_HEALTH.some((c) => c.code === h))) {
            return invalid("health", "unknown value");
          }
          if ((input.health ?? []).includes("none") && (input.health ?? []).length > 1) {
            return invalid("health", "\"none\" can't be combined with other conditions");
          }
          if (input.intake?.blood_group != null && !QR_BLOOD_GROUPS.some((c) => c.code === input.intake?.blood_group)) {
            return invalid("blood_group", "unknown value");
          }
          if (!input.for_self && ((input.contact_name ?? "").trim() === "" || !QR_RELATIONS.some((c) => c.code === input.relation))) {
            return invalid("contact_name", "name the person and what they are to the patient");
          }
          if (input.address?.pincode != null && !/^[1-9][0-9]{5}$/.test(input.address.pincode)) {
            return invalid("address", "pincode must be six digits, not starting with 0");
          }
          if (arrivalRows.filter((r) => r.clinic_id === clinic.id).length >= 200) {
            return refuse(429, "list_full", "The front desk has too many check-ins waiting. Please tell the desk.");
          }
          // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the key and the honeypot are not kept for the desk
          const { k, website, ...body } = input;
          arrivalRows.push({ id: fakeUuid(random, clock()), clinic_id: clinic.id, created_at: clock().toISOString(), body });
          return reply({});
        }),
      lookupPincode: (pin, opts) =>
        respond(S.pincodeInfo, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          if (clinic === undefined) {
            return notFound;
          }
          if (!/^[1-9][0-9]{5}$/.test(pin)) {
            return invalid("pin", "pincode must be six digits, not starting with 0");
          }
          const found = FAKE_PINCODES[pin];
          return found === undefined ? notFound : reply({ pin, district: found[0], state: found[1] } satisfies C.Pincode);
        }),
      listArrivals: (opts) =>
        respond(S.arrivalList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const items = arrivalRows
            .filter((r) => r.clinic_id === caller.clinic.id)
            .map((r): C.Arrival => {
              const digits = r.body.phone.replace(/\D/g, "").slice(-10);
              const matches = clinicPatients(caller).filter((p) => (p.phone ?? "").replace(/\D/g, "").endsWith(digits));
              return {
                id: r.id,
                created_at: r.created_at,
                first_name: r.body.first_name,
                last_name: r.body.last_name ?? null,
                phone: hasPermission(caller.membership.role.permissions, "patients.contact") ? `+91${digits}` : `+91******${digits.slice(-4)}`,
                for_self: r.body.for_self,
                contact_name: r.body.contact_name ?? null,
                relation: r.body.relation ?? null,
                reasons: r.body.reasons ?? [],
                reason_labels: (r.body.reasons ?? []).flatMap((code) => QR_REASONS.filter((c) => c.code === code).map((c) => c.label)),
                reason_text: r.body.reason_text ?? null,
                health: r.body.health ?? [],
                health_labels: (r.body.health ?? []).flatMap((code) => QR_HEALTH.filter((c) => c.code === code).map((c) => c.label)),
                allergies_text: r.body.allergies_text ?? null,
                email: r.body.email ?? null,
                sex: r.body.sex ?? null,
                age_years: r.body.age_years ?? null,
                date_of_birth: r.body.date_of_birth ?? null,
                address: r.body.address ?? null,
                reminders: r.body.reminders ?? false,
                intake: r.body.intake ?? null,
                matches: {
                  items: matches.map((p) => ({ id: p.id, number: p.number, full_name: p.full_name, sex: p.sex, age_years: null })),
                  family_group: [],
                },
              };
            });
          return reply({ items } satisfies C.ArrivalList);
        }),
      acceptArrival: (id, input, opts) =>
        respond(S.walkIn, opts?.signal, async () => {
          const caller = await inClinic("intake.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const perms = caller.membership.role.permissions;
          if (!hasPermission(perms, "patients.write") || !hasPermission(perms, "appointments.write")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const row = arrivalRows.find((r) => r.id === id && r.clinic_id === caller.clinic.id);
          if (row === undefined) {
            return notFound;
          }
          const b = row.body;
          const reason = [...(b.reasons ?? []).flatMap((code) => QR_REASONS.filter((c) => c.code === code).map((c) => c.label)), ...(b.reason_text ? [b.reason_text] : [])]
            .join(", ")
            .slice(0, 200);
          const consents = [{ purpose: "care", method: "app" }, ...(b.reminders === true ? [{ purpose: "reminders", method: "app" }] : [])];
          const request: C.WalkInRequest = {
            ...(input.patient_id != null
              ? { patient_id: input.patient_id }
              : {
                  patient: {
                    full_name: [b.first_name, b.last_name].filter((x) => x != null && x !== "").join(" "),
                    phone: `+91${b.phone.replace(/\D/g, "").slice(-10)}`,
                    ...(b.sex != null ? { sex: b.sex } : {}),
                    ...(b.email != null ? { email: b.email } : {}),
                    ...(b.date_of_birth != null ? { date_of_birth: b.date_of_birth } : {}),
                    ...(b.age_years != null ? { age_years: b.age_years } : {}),
                  },
                }),
            ...(input.practitioner_id != null ? { practitioner_id: input.practitioner_id } : {}),
            allergies: (b.allergies_text ?? "")
              .split(/[,;\n]/)
              .map((a) => a.trim().slice(0, 200))
              .filter((a) => a !== "")
              .slice(0, 20),
            conditions: (b.health ?? []).filter((code) => code !== "none").flatMap((code) => QR_HEALTH.filter((c) => c.code === code).map((c) => c.label)),
            consents,
            ...(reason === "" ? {} : { reason }),
            check_in: input.check_in ?? true,
          };
          // The same path as a walk-in, then the request is handled and removed.
          const done = await api.registerWalkIn(request);
          if (!done.ok) {
            return refuse(done.error.status, done.error.code, done.error.message);
          }
          arrivalRows.splice(arrivalRows.indexOf(row), 1);
          return reply(done.value);
        }),
      dismissArrival: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const at = arrivalRows.findIndex((r) => r.id === id && r.clinic_id === caller.clinic.id);
          if (at < 0) {
            return notFound;
          }
          arrivalRows.splice(at, 1);
          return reply(undefined);
        }),

      // Walk-in fast path.
      registerWalkIn: (input, opts) =>
        respond(S.walkIn, opts?.signal, async () => {
          const caller = await inClinic("intake.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const perms = caller.membership.role.permissions;
          if (!hasPermission(perms, "patients.write") || !hasPermission(perms, "appointments.write")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const now = clock();
          if ((input.patient == null) === (input.patient_id == null)) {
            return invalid("patient", "give either patient or patient_id");
          }
          const reason = (input.reason ?? "").trim();
          if (reason.length > 200) {
            return invalid("reason", "at most 200 characters");
          }
          const allergies = (input.allergies ?? []).map((a) => a.trim());
          if (input.no_known_allergies === true && allergies.length > 0) {
            return invalid("no_known_allergies", "can't be given together with allergies");
          }
          if (allergies.some((a) => a.length < 1 || a.length > 200) || allergies.length > 20) {
            return invalid("allergies", "must be 1 to 200 characters of text");
          }
          const conditionTexts = (input.conditions ?? []).map((c) => c.trim());
          if (conditionTexts.length > 20 || conditionTexts.some((c) => c.length < 1 || c.length > 300)) {
            return invalid("conditions", "at most 20, each 1 to 300 characters of text");
          }
          const relation = input.family_of == null ? undefined : S.familyRelation.safeParse(input.family_of.relation);
          if (relation !== undefined && !relation.success) {
            return invalid("family_of.relation", "unknown value");
          }
          const relative =
            input.family_of == null ? undefined : clinicPatients(caller).find((p) => p.id === input.family_of?.patient_id);
          if (input.family_of != null && relative === undefined) {
            return notFound;
          }
          if (relative !== undefined && input.patient_id != null && relative.id === input.patient_id) {
            return refuse(409, "conflict", "a patient can't be related to themselves");
          }
          const consents = input.consents ?? [];
          const purposes: C.ConsentPurpose[] = [];
          for (const c of consents) {
            const purpose = S.consentPurpose.safeParse(c.purpose);
            const method = S.consentMethod.safeParse(c.method);
            if (!purpose.success) return invalid("purpose", "unknown value");
            if (!method.success) return invalid("method", "unknown value");
            if (purposes.includes(purpose.data)) return invalid("consents", "name each purpose once");
            purposes.push(purpose.data);
          }
          if (input.practitioner_id != null && !state.practitioners.some((p) => p.id === input.practitioner_id && p.clinic_id === caller.clinic.id)) {
            return invalid("practitioner_id", "no such doctor");
          }
          let patient: FakePatient | undefined;
          if (input.patient != null) {
            const problem = validateNewPatient(input.patient, now);
            if (problem !== null) {
              return problem;
            }
          } else {
            patient = clinicPatients(caller).find((p) => p.id === input.patient_id);
            if (patient === undefined) {
              return notFound;
            }
          }
          const active = (id: string) => state.allergies.filter((a) => a.clinic_id === caller.clinic.id && a.patient_id === id && a.status === "active");
          if (patient !== undefined && input.no_known_allergies === true && active(patient.id).length > 0) {
            return refuse(409, "conflict", "this patient has an allergy on record; a doctor must review it first");
          }
          const registered = patient === undefined;
          if (patient === undefined && input.patient != null) {
            const details = input.patient;
            const numbers = state.patients.filter((p) => p.clinic_id === caller.clinic.id).map((p) => Number(p.number.split("-")[1] ?? 0));
            const estimated = details.date_of_birth == null && details.age_years != null;
            patient = {
              clinic_id: caller.clinic.id,
              id: fakeUuid(random, now),
              number: `${caller.clinic.number_prefix}-${String(1 + Math.max(0, ...numbers))}`,
              full_name: details.full_name.trim().replace(/\s+/g, " "),
              sex: S.sex.catch("unknown").parse(details.sex),
              date_of_birth: details.date_of_birth ?? (estimated ? `${String(now.getUTCFullYear() - (details.age_years ?? 0))}-01-01` : null),
              birth_date_estimated: estimated,
              phone: details.phone ?? null,
              email: details.email ?? null,
              preferred_language: details.preferred_language ?? "en-IN",
              status: "active",
              created_at: now.toISOString(),
              last_visit_at: null,
            };
            state.patients.push(patient);
          }
          if (patient === undefined) {
            return notFound;
          }
          const target = patient;
          let allergiesRecorded = 0;
          for (const substance of allergies) {
            if (active(target.id).some((a) => a.substance.toLowerCase() === substance.toLowerCase())) continue;
            const at = clock().toISOString();
            state.allergies.push({
              id: fakeUuid(random, clock()),
              clinic_id: caller.clinic.id,
              patient_id: target.id,
              substance,
              reaction: null,
              severity: "moderate",
              status: "active",
              source: "patient",
              code: null,
              verified_by: null,
              created_at: at,
              updated_at: at,
            });
            allergiesRecorded += 1;
          }
          let conditionsRecorded = 0;
          for (const text of conditionTexts) {
            if (state.conditions.some((c) => c.patient_id === target.id && c.status === "active" && c.display_text.toLowerCase() === text.toLowerCase())) continue;
            const at = clock().toISOString();
            state.conditions.push({
              id: fakeUuid(random, clock()),
              clinic_id: caller.clinic.id,
              patient_id: target.id,
              display_text: text,
              flagged: true,
              status: "active",
              source: "patient",
              code: null,
              note: null,
              onset: null,
              verified_by: null,
              visit_id: null,
              created_at: at,
              updated_at: at,
            });
            conditionsRecorded += 1;
          }
          let familyLinkId: string | null = null;
          if (relative !== undefined && relation?.success === true) {
            const links = (state.patientRelations ??= []);
            if (linkBetween(links, caller.clinic.id, relative.id, target.id) !== undefined) {
              return refuse(409, "conflict", "these patients are already linked");
            }
            familyLinkId = fakeUuid(random, clock());
            links.push({
              id: familyLinkId,
              clinic_id: caller.clinic.id,
              patient_id: relative.id,
              related_patient_id: target.id,
              relation: relation.data,
              is_primary_contact: false,
            });
          }
          if (input.no_known_allergies === true) target.allergies_reviewed = "none_known";
          if (active(target.id).length > 0) target.allergies_reviewed = "has_allergies";
          const recorded: C.ConsentPurpose[] = [];
          const recordedRows: { id: S.ConsentId; purpose: C.ConsentPurpose }[] = [];
          const stored = (state.consents ??= []);
          for (const c of consents) {
            const purpose = S.consentPurpose.parse(c.purpose);
            if (stored.some((x) => x.clinic_id === caller.clinic.id && x.patient_id === target.id && x.purpose === purpose && x.status === "given")) continue;
            const consentRowId = S.consentId.parse(fakeUuid(random, clock()));
            recordedRows.push({ id: consentRowId, purpose });
            stored.push({
              id: consentRowId,
              clinic_id: caller.clinic.id,
              patient_id: target.id,
              purpose,
              notice_version: input.notice_version ?? "v1 2026-10",
              given_at: now.toISOString(),
              method: S.consentMethod.parse(c.method),
              recorded_by: caller.user.display_name,
              status: "given",
            });
            recorded.push(purpose);
          }
          const branchId = input.branch_id ?? caller.clinic.id;
          const day = localClock(now, caller.clinic.timezone).date;
          const nextNumber =
            1 +
            Math.max(
              0,
              ...state.queueTokens.filter((t) => t.clinic_id === caller.clinic.id && t.branch_id === branchId && t.day === day).map((t) => t.token_number),
            );
          const token: FakeQueueToken = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            branch_id: branchId,
            day,
            token_number: nextNumber,
            patient_id: target.id,
            practitioner_id: input.practitioner_id ?? null,
            appointment_id: null,
            status: "waiting",
            issued_at: now.toISOString(),
            called_at: null,
            done_at: null,
            reason: reason === "" ? null : reason,
            // A new patient is sent the welcome when the clinic has it on (the worker sends it later).
            ...(registered && notificationSettings(caller.clinic).welcome ? { welcome_status: "queued" as const, welcome_skip_reason: null } : {}),
          };
          state.queueTokens.push(token);
          notices.patientWaiting(noticeContext(caller), token);
          const wired = wireQueueToken(token, state, now);
          if (wired === undefined) {
            return notFound;
          }
          return reply({
            patient: wirePatient(target, caller),
            registered,
            token: wired,
            allergies_recorded: allergiesRecorded,
            conditions_recorded: conditionsRecorded,
            ...(familyLinkId === null ? {} : { family_link_id: familyLinkId }),
            consents_recorded: recorded,
            consents: recordedRows,
          } satisfies C.WalkIn);
        }),

      lookupPatientsByPhone: (phone, opts) =>
        respond(S.phoneMatches, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const digits = phone.replace(/[\s-]/g, "");
          const e164 = digits.startsWith("+") ? digits : `+91${digits.replace(/^0/, "")}`;
          if (!E164.test(e164)) {
            return invalid("phone", "invalid phone number");
          }
          const now = clock();
          const items = clinicPatients(caller)
            .filter((p) => p.phone === e164)
            .sort((a, b) => a.full_name.localeCompare(b.full_name))
            .slice(0, 10)
            .map((p) => ({
              id: p.id,
              number: p.number,
              full_name: p.full_name,
              age_years: ageYears(p.date_of_birth, now),
              sex: p.sex,
            }));
          const matched = new Set(items.map((m) => m.id));
          const family_group = items.flatMap((m) =>
            familyOf(state, caller.clinic.id, m.id)
              .filter((r) => !matched.has(r.patient_id))
              .map((r) => ({ of_patient_id: m.id, id: r.patient_id, number: r.number, full_name: r.full_name, relation: r.relation })),
          );
          return reply({ items, family_group } satisfies C.PhoneMatches);
        }),

      getPatientsSummary: (opts) =>
        respond(S.patientsSummary, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          const month = localClock(clock(), caller.clinic.timezone).date.slice(0, 7);
          const money = hasPermission(caller.membership.role.permissions, "billing.read");
          const patients = clinicPatients(caller);
          return reply({
            total: patients.length,
            new_this_month: patients.filter((p) => localClock(new Date(p.created_at), caller.clinic.timezone).date.slice(0, 7) === month).length,
            recalls_due: 0,
            with_balance: money ? patients.filter((p) => (patientSummary(state, p, clock(), true).balance_paise ?? 0) > 0).length : null,
          } satisfies C.PatientsSummary);
        }),

      putPatientPhoto: (id, form, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          const file = form.get("file");
          if (!(file instanceof File)) {
            return invalid("file", "choose a photo");
          }
          if (file.size > 2 * 1024 * 1024) {
            return refuse(413, "payload_too_large", "That photo is larger than 2 MB.");
          }
          if (!["image/jpeg", "image/png"].includes(file.type)) {
            return invalid("file", "must be a JPEG or PNG photo");
          }
          const photos = (state.patientPhotos ??= []);
          state.patientPhotos = photos.filter((x) => !(x.clinic_id === caller.clinic.id && x.patient_id === id));
          state.patientPhotos.push({ clinic_id: caller.clinic.id, patient_id: id, file });
          return reply(undefined);
        }),

      getPatientPhoto: async (id, opts) => {
        let found: Blob | undefined;
        const result = await respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          found = (state.patientPhotos ?? []).find((x) => x.clinic_id === caller.clinic.id && x.patient_id === id)?.file;
          return found === undefined || !clinicPatients(caller).some((p) => p.id === id) ? notFound : reply(undefined);
        });
        return result.ok && found !== undefined ? success(found) : failure(result.ok ? { status: 404, code: "not_found", message: "Not found." } : result.error);
      },

      deletePatientPhoto: (id, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const photos = state.patientPhotos ?? [];
          if (!clinicPatients(caller).some((p) => p.id === id) || !photos.some((x) => x.clinic_id === caller.clinic.id && x.patient_id === id)) {
            return notFound;
          }
          state.patientPhotos = photos.filter((x) => !(x.clinic_id === caller.clinic.id && x.patient_id === id));
          return reply(undefined);
        }),

      listFamily: (id, opts) =>
        respond(S.familyList, opts?.signal, async () => {
          const caller = await inClinic("patients.read");
          if (!isCaller(caller)) {
            return caller;
          }
          if (!clinicPatients(caller).some((p) => p.id === id)) {
            return notFound;
          }
          return reply({ items: familyOf(state, caller.clinic.id, id) } satisfies C.FamilyList);
        }),

      addFamilyLink: (id, input, opts) =>
        respond(S.familyLink, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const relation = S.familyRelation.safeParse(input.relation);
          if (!relation.success) {
            return invalid("relation", "unknown value");
          }
          const patients = clinicPatients(caller);
          if (!patients.some((p) => p.id === id) || !patients.some((p) => p.id === input.related_patient_id)) {
            return notFound;
          }
          if (id === input.related_patient_id) {
            return refuse(409, "conflict", "a patient can't be related to themselves");
          }
          const links = (state.patientRelations ??= []);
          if (linkBetween(links, caller.clinic.id, id, input.related_patient_id) !== undefined) {
            return refuse(409, "conflict", "these patients are already linked");
          }
          const linkId = fakeUuid(random, clock());
          links.push({
            id: linkId,
            clinic_id: caller.clinic.id,
            patient_id: id,
            related_patient_id: input.related_patient_id,
            relation: relation.data,
            is_primary_contact: input.is_primary_contact === true,
          });
          const made = familyOf(state, caller.clinic.id, id).find((l) => l.id === linkId);
          return made === undefined ? notFound : reply(made);
        }),

      removeFamilyLink: (id, linkId, opts) =>
        respond(S.voidResponse, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const links = state.patientRelations ?? [];
          // A link is listed from either side, so either side may remove it.
          const found = links.find((l) => l.id === linkId && l.clinic_id === caller.clinic.id && (l.patient_id === id || l.related_patient_id === id));
          if (!clinicPatients(caller).some((p) => p.id === id) || found === undefined) {
            return notFound;
          }
          state.patientRelations = links.filter((l) => l !== found);
          return reply(undefined);
        }),

      requestConsent: (id, input, opts) =>
        respond(S.consentRequested, opts?.signal, async () => {
          const caller = await inClinic("patients.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const patient = clinicPatients(caller).find((p) => p.id === id);
          if (patient === undefined) {
            return notFound;
          }
          const purposes = input?.purposes ?? ["care"];
          if (purposes.length < 1 || purposes.length > 5 || new Set(purposes).size !== purposes.length || !purposes.every((x) => S.consentPurpose.safeParse(x).success)) {
            return invalid("purposes", "name 1 to 5 known purposes, each once");
          }
          if (patient.email == null) {
            return refuse(409, "conflict", "this patient has no email address to send the link to");
          }
          const now = clock();
          const request: FakeConsentRequest = {
            id: fakeUuid(random, now),
            clinic_id: caller.clinic.id,
            patient_id: id,
            token: `${fakeUuid(random, now)}${fakeUuid(random, now)}`.replace(/-/g, ""),
            purposes,
            notice_version: "v1 2026-10",
            expires_at: new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
            signed_at: null,
          };
          (state.consentRequests ??= []).push(request);
          return reply({
            id: request.id,
            channel: "email",
            purposes,
            notice_version: request.notice_version,
            expires_at: request.expires_at,
          } satisfies C.ConsentRequested);
        }),

      getConsentLink: (token, opts) =>
        respond(S.consentLink, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          const request = clinic === undefined ? undefined : (state.consentRequests ?? []).find((r) => r.clinic_id === clinic.id && r.token === token);
          if (clinic === undefined || request === undefined) {
            return notFound;
          }
          return reply({
            clinic_name: clinic.name,
            state: request.signed_at !== null ? "signed" : new Date(request.expires_at) <= clock() ? "expired" : "pending",
            purposes: request.purposes,
            notice: { version: request.notice_version, body: null },
            expires_at: request.expires_at,
          } satisfies C.ConsentLink);
        }),

      signConsentLink: (token, input, opts) =>
        respond(S.consentSigned, opts?.signal, () => {
          const clinic = state.clinics.find((c) => c.host === options.host);
          const request = clinic === undefined ? undefined : (state.consentRequests ?? []).find((r) => r.clinic_id === clinic.id && r.token === token);
          if (clinic === undefined || request === undefined) {
            return notFound;
          }
          if (!input.agree) {
            return invalid("agree", "must be true");
          }
          const chosen = input.purposes ?? request.purposes;
          if (chosen.length < 1 || !chosen.every((x) => request.purposes.includes(x))) {
            return invalid("purposes", "choose from the purposes asked about");
          }
          if (request.signed_at !== null || new Date(request.expires_at) <= clock()) {
            return refuse(409, "conflict", "this link was already used or has expired");
          }
          const stored = (state.consents ??= []);
          const recorded: C.ConsentPurpose[] = [];
          for (const purpose of chosen) {
            if (stored.some((x) => x.clinic_id === clinic.id && x.patient_id === request.patient_id && x.purpose === purpose && x.status === "given")) continue;
            stored.push({
              id: S.consentId.parse(fakeUuid(random, clock())),
              clinic_id: clinic.id,
              patient_id: request.patient_id,
              purpose,
              notice_version: request.notice_version,
              given_at: clock().toISOString(),
              method: S.consentMethod.parse("app"),
              recorded_by: "the patient",
              status: "given",
            });
            recorded.push(purpose);
          }
          request.signed_at = clock().toISOString();
          return reply({ recorded } satisfies C.Signed);
        }),

      startVisitFromQueue: (id, opts) =>
        respond(S.startedVisit, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const token = state.queueTokens.find((t) => t.id === id && t.clinic_id === caller.clinic.id);
          if (token === undefined) {
            return notFound;
          }
          const now = clock();
          let existing = state.visits.find(
            (v) => v.clinic_id === caller.clinic.id && (v.queue_token_id === token.id || (token.appointment_id != null && v.appointment_id === token.appointment_id)),
          );
          if (existing === undefined && token.status === "left") {
            return refuse(409, "conflict", "the patient left without being seen; issue a new token");
          }
          if (token.status === "waiting" || token.status === "called") {
            const appt = state.appointments.find((a) => a.id === token.appointment_id);
            // As the server: the appointment must be able to take the chair, or nothing moves.
            if (appt !== undefined && appt.status !== "arrived" && appt.status !== "in_chair") {
              return refuse(409, "conflict", "the appointment can't move to the chair from its status");
            }
            token.status = "in_chair";
            token.called_at = now.toISOString();
            notices.tokenMoved(noticeContext(caller), token);
            if (appt !== undefined && appt.status === "arrived") {
              appt.status = "in_chair";
              appt.seated_at = now.toISOString();
            }
          }
          const created = existing === undefined;
          if (existing === undefined) {
            existing = {
              id: fakeUuid(random, now),
              clinic_id: caller.clinic.id,
              patient_id: token.patient_id,
              clinician_membership_id: caller.membership.id,
              number: `V-${String(1 + state.visits.filter((v) => v.clinic_id === caller.clinic.id).length)}`,
              appointment_id: token.appointment_id ?? null,
              queue_token_id: token.id,
              chief_complaint: null,
              status: "open",
              started_at: now.toISOString(),
              ended_at: null,
            };
            state.visits.push(existing);
          } else {
            existing.queue_token_id ??= token.id;
          }
          const visit = wireVisit(existing, state);
          const wired = wireQueueToken(token, state, now);
          if (visit === undefined || wired === undefined) {
            return notFound;
          }
          return reply({ visit, token: wired, created } satisfies C.StartedVisit);
        }),

      confirmAllergy: (id, allergyIdValue, opts) =>
        respond(S.allergy, opts?.signal, async () => {
          const caller = await inClinic("clinical.write");
          if (!isCaller(caller)) {
            return caller;
          }
          const found = state.allergies.find((a) => a.id === allergyIdValue && a.patient_id === id && a.clinic_id === caller.clinic.id);
          if (found === undefined) {
            return notFound;
          }
          if (found.verified_by == null) {
            found.verified_by = caller.membership.id;
            found.updated_at = clock().toISOString();
          }
          return reply(wireAllergy(found) satisfies C.Allergy);
        }),

      getQuickPicks: (opts) =>
        respond(S.quickPicks, opts?.signal, async () => {
          const caller = await inClinic();
          if (!isCaller(caller)) {
            return caller;
          }
          const perms = caller.membership.role.permissions;
          if (!hasPermission(perms, "patients.read") && !hasPermission(perms, "clinical.read")) {
            return refuse(403, "forbidden", "You don't have permission to do that.");
          }
          const own = medicineSetsOf(caller.clinic.id).map((m): C.QuickMedicineSet => ({ id: m.id, label: m.label, items: m.items, own: true }));
          return reply({ ...QUICK_PICKS, medicine_sets: [...QUICK_PICKS.medicine_sets, ...own] } satisfies C.QuickPicks);
        }),
    };
    return api;
  }

  return {
    client,
    users: () => state.users,
    platformUsers: () => state.platformUsers,
    sentConsentLinks: () => (state.consentRequests ?? []).map((r) => ({ patient_id: r.patient_id, token: r.token })),
  };
}

/** A fake client over its own copy of `fixtures`. Use `createFakeBackend` to share data between hosts. */
const QR_REASONS: C.CheckInChoice[] = [
  { code: "tooth_pain", label: "Tooth pain" },
  { code: "cleaning", label: "Cleaning" },
  { code: "check_up", label: "Check-up" },
  { code: "broken_tooth", label: "Broken tooth" },
  { code: "braces", label: "Braces" },
  { code: "follow_up", label: "Follow-up" },
  { code: "other", label: "Other" },
];
const QR_HEALTH: C.CheckInChoice[] = [
  { code: "aids", label: "AIDS / HIV" },
  { code: "asthma", label: "Asthma" },
  { code: "drug_allergies", label: "Drug allergies" },
  { code: "arthritis", label: "Arthritis" },
  { code: "high_bp", label: "Hypertension (high BP)" },
  { code: "diabetes", label: "Diabetes" },
  { code: "anaemia", label: "Anaemia" },
  { code: "hepatitis", label: "Hepatitis" },
  { code: "dengue", label: "Dengue" },
  { code: "abnormal_bleeding", label: "Abnormal bleeding" },
  { code: "liver_disease", label: "Liver disease" },
  { code: "radiation_treatment", label: "Radiation treatment" },
  { code: "jaundice", label: "Jaundice" },
  { code: "kidney_disease", label: "Kidney disease" },
  { code: "fits_faints", label: "Fits or fainting" },
  { code: "psychiatric", label: "Psychiatric treatment" },
  { code: "cancer", label: "Cancer" },
  { code: "ulcer", label: "Ulcer" },
  { code: "tb", label: "Tuberculosis (TB)" },
  { code: "acidity", label: "Acidity" },
  { code: "thyroid", label: "Thyroid" },
  { code: "respiratory_disease", label: "Respiratory disease" },
  { code: "heart", label: "Heart condition" },
  { code: "pacemaker", label: "Pacemaker" },
  { code: "blood_thinners", label: "Blood thinners" },
  { code: "major_surgery", label: "Major surgery" },
  { code: "pregnant", label: "Pregnant" },
  { code: "nursing", label: "Nursing" },
  { code: "none", label: "None of these" },
];
const QR_BLOOD_GROUPS: C.CheckInChoice[] = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((code) => ({ code, label: code }));
const QR_CALL_TIMES: C.CheckInChoice[] = [
  { code: "morning", label: "Morning" },
  { code: "afternoon", label: "Afternoon" },
  { code: "evening", label: "Evening" },
  { code: "any", label: "Any time" },
];
const QR_HEARD_VIA: C.CheckInChoice[] = [
  { code: "friend_family", label: "Friend or family" },
  { code: "doctor", label: "Doctor" },
  { code: "google", label: "Google" },
  { code: "social_media", label: "Social media" },
  { code: "walk_by", label: "Walked by" },
  { code: "other", label: "Other" },
];
const QR_RELATIONS: C.CheckInChoice[] = [
  { code: "parent", label: "Parent" },
  { code: "spouse", label: "Spouse" },
  { code: "child", label: "Child" },
  { code: "sibling", label: "Sibling" },
  { code: "other", label: "Other" },
];
/** A few PIN codes: district and state. */
const FAKE_PINCODES: Record<string, [string, string]> = {
  "411001": ["Pune", "Maharashtra"],
  "400001": ["Mumbai", "Maharashtra"],
  "110001": ["New Delhi", "Delhi"],
};

function fakeKey(random: { next(): number }): string {
  return Array.from({ length: 22 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(random.next() * 36)]).join("");
}

function qrView(clinic: { host: string }, settings: { enabled: boolean; key: string | null } | undefined): C.SelfCheckInSettings {
  return {
    enabled: settings?.enabled ?? false,
    ...(settings?.key != null ? { url: `https://${clinic.host}/arrive?k=${settings.key}` } : {}),
  };
}

function qrOpen(_clinic: unknown, settings: { enabled: boolean; key: string | null } | undefined, key: string): boolean {
  return settings?.enabled === true && settings.key !== null && key !== "" && settings.key === key;
}

export function createFakeClient(fixtures: Fixtures, options: FakeClientOptions = {}): ApiClient {
  return createFakeBackend(fixtures).client(options);
}

/** Waits `ms`, resolving `false` if the request is cancelled first. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<boolean> {
  if (signal?.aborted === true) {
    return Promise.resolve(false);
  }
  if (ms <= 0) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve(true);
    }, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve(false);
      },
      { once: true },
    );
  });
}

/** `+91 ••••• •3210`, as the API masks phones for members without `patients.contact`. */
function maskPhone(phone: string): string {
  return phone.startsWith("+91") ? `+91 ••••• •${phone.slice(-4)}` : `•••• ${phone.slice(-4)}`;
}

function maskEmail(email: string): string {
  const at = email.indexOf("@");
  return at <= 0 ? "•••" : `${email.charAt(0)}•••${email.slice(at)}`;
}

function ageYears(dateOfBirth: string | null | undefined, now: Date): number | null {
  if (dateOfBirth == null) {
    return null;
  }
  const [year = 0, month = 1, day = 1] = dateOfBirth.split("-").map((part) => Number.parseInt(part, 10));
  const hadBirthday = now.getUTCMonth() + 1 > month || (now.getUTCMonth() + 1 === month && now.getUTCDate() >= day);
  return Math.max(0, now.getUTCFullYear() - year - (hadBirthday ? 0 : 1));
}

function deriveSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/, "");
}

/** Name (word prefixes, any order, then any part), clinic number, or the phone's last four or more digits, like the API. */
/** The server's order for `GET /patients`: the key, then the id; patients never seen come last for `last_visit`. */
function sortPatients(patients: readonly FakePatient[], sort: string, dir: "asc" | "desc" | undefined): FakePatient[] {
  if (sort === "recent" && dir === undefined) return [...patients];
  const asc = dir === undefined ? sort === "name" || sort === "number" : dir === "asc";
  const sign = asc ? 1 : -1;
  const text = (a: string, b: string) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0);
  const byNumber = (a: FakePatient, b: FakePatient) => a.number.length - b.number.length || text(a.number, b.number);
  return [...patients].sort((a, b) => {
    let order: number;
    if (sort === "name") order = sign * text(a.full_name, b.full_name);
    else if (sort === "number") order = sign * byNumber(a, b);
    else if (sort === "last_visit") {
      if (a.last_visit_at == null || b.last_visit_at == null) order = Number(a.last_visit_at == null) - Number(b.last_visit_at == null);
      else order = sign * a.last_visit_at.localeCompare(b.last_visit_at);
    } else order = sign * a.created_at.localeCompare(b.created_at);
    return order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}

function searchPatients(patients: readonly FakePatient[], q: string): FakePatient[] {
  const query = q.trim().toLowerCase();
  const recent = (a: FakePatient, b: FakePatient) =>
    (b.last_visit_at ?? "").localeCompare(a.last_visit_at ?? "") || b.created_at.localeCompare(a.created_at);
  if (query === "") {
    return [...patients].sort(recent);
  }
  const tokens = query.split(/\s+/);
  const digits = query.replace(/\D/g, "");
  const score = (p: FakePatient): number => {
    const number = p.number.toLowerCase();
    if (number === query || number.endsWith(`-${query}`)) return 4;
    const words = p.full_name.toLowerCase().split(/\s+/);
    if (tokens.every((t) => words.some((w) => w.startsWith(t)))) return 3;
    if (digits.length >= 4 && digits === query.replace(/[\s+-]/g, "") && (p.phone ?? "").replace(/\D/g, "").endsWith(digits)) return 2;
    if (p.full_name.toLowerCase().includes(query) || number.includes(query)) return 1;
    return 0;
  };
  return patients
    .map((p) => ({ p, s: score(p) }))
    .filter(({ s }) => s > 0)
    .sort((a, b) => b.s - a.s || recent(a.p, b.p))
    .map(({ p }) => p);
}

/** Whether a patient has any clinical or billing record, which stops a merge (the API checks the same tables). */
function hasClinicalOrBilling(state: Fixtures, patient: FakePatient): boolean {
  const id = patient.id;
  const mine = (rows: readonly object[] | undefined) => (rows ?? []).some((r) => "patient_id" in r && r.patient_id === id);
  return (
    (patient.allergies_reviewed ?? "unknown") !== "unknown" ||
    [state.visits, state.allergies, state.conditions, state.observations, state.notes, state.procedures, state.plans, state.prescriptions, state.attachments, state.summaryNotes, state.invoices, state.payments, state.shareLinks].some(mine)
  );
}

/** What is wrong with a check-in body, as the API's 400; null when it is fine. */
function checkInProblem(input: C.CheckInRequest, now: Date): Outcome | null {
  if (input.sex != null && !S.sex.safeParse(input.sex).success) {
    return invalid("sex", "must be female, male, other or unknown");
  }
  if (input.age_years != null && input.date_of_birth != null) {
    return invalid("age_years", "give age_years or date_of_birth, not both");
  }
  if (input.date_of_birth != null && !(/^\d{4}-\d{2}-\d{2}$/.test(input.date_of_birth) && new Date(input.date_of_birth) <= now)) {
    return invalid("date_of_birth", "must be a past date, YYYY-MM-DD");
  }
  if (input.age_years != null && input.age_years > 130) {
    return invalid("age_years", "must be 130 or less");
  }
  const allergies = (input.allergies ?? []).map((a) => a.trim());
  if (input.no_known_allergies === true && allergies.length > 0) {
    return invalid("no_known_allergies", "can't be given together with allergies");
  }
  if (allergies.length > 20 || allergies.some((a) => a.length < 1 || a.length > 200)) {
    return invalid("allergies", "at most 20, each 1 to 200 characters of text");
  }
  const purposes = new Set<string>();
  for (const c of input.consents ?? []) {
    if (!S.consentPurpose.safeParse(c.purpose).success) return invalid("purpose", "unknown value");
    if (!S.consentMethod.safeParse(c.method).success) return invalid("method", "unknown value");
    if (purposes.has(c.purpose)) return invalid("consents", "name each purpose once");
    purposes.add(c.purpose);
  }
  return null;
}

function validateNewPatient(input: C.NewPatient, now: Date): Outcome | null {
  const name = input.full_name.trim();
  if (name.length < 1 || name.length > 200) {
    return invalid("full_name", "full_name must be 1 to 200 characters of text");
  }
  if (input.sex != null && !S.sex.safeParse(input.sex).success) {
    return invalid("sex", "must be female, male, other or unknown");
  }
  if (input.date_of_birth != null && input.age_years != null) {
    return invalid("date_of_birth", "give a date of birth or an age, not both");
  }
  if (input.date_of_birth != null) {
    const dob = new Date(`${input.date_of_birth}T00:00:00Z`);
    if (Number.isNaN(dob.getTime()) || dob > now || dob.getUTCFullYear() < now.getUTCFullYear() - 130) {
      return invalid("date_of_birth", "must be a real date, not in the future");
    }
  }
  if (input.age_years != null && (!Number.isInteger(input.age_years) || input.age_years < 0 || input.age_years > 130)) {
    return invalid("age_years", "must be between 0 and 130");
  }
  if (input.phone != null && !(E164.test(input.phone) && (!input.phone.startsWith("+91") || INDIAN_MOBILE.test(input.phone)))) {
    return invalid("phone", "invalid phone number");
  }
  if (input.email != null && !EMAIL.test(input.email)) {
    return invalid("email", "invalid email address");
  }
  return null;
}

function validatePatientChanges(changes: C.PatientChanges, now: Date): Outcome | null {
  if (changes.full_name != null) {
    const name = changes.full_name.trim();
    if (name.length < 1 || name.length > 200) {
      return invalid("full_name", "full_name must be 1 to 200 characters of text");
    }
  }
  if (changes.sex != null && !S.sex.safeParse(changes.sex).success) {
    return invalid("sex", "must be female, male, other or unknown");
  }
  if (changes.date_of_birth != null && changes.date_of_birth !== "") {
    const dob = new Date(`${changes.date_of_birth}T00:00:00Z`);
    if (Number.isNaN(dob.getTime()) || dob > now || dob.getUTCFullYear() < now.getUTCFullYear() - 130) {
      return invalid("date_of_birth", "must be a real date, not in the future");
    }
  }
  if (changes.age_years != null && (!Number.isInteger(changes.age_years) || changes.age_years < 0 || changes.age_years > 130)) {
    return invalid("age_years", "must be between 0 and 130");
  }
  if (
    changes.phone != null &&
    changes.phone !== "" &&
    !(E164.test(changes.phone) && (!changes.phone.startsWith("+91") || INDIAN_MOBILE.test(changes.phone)))
  ) {
    return invalid("phone", "invalid phone number");
  }
  if (changes.email != null && changes.email !== "" && !EMAIL.test(changes.email)) {
    return invalid("email", "invalid email address");
  }
  return null;
}

function parseMemberStatus(value: string): "invited" | "active" | "suspended" | "left" | undefined {
  return value === "invited" || value === "active" || value === "suspended" || value === "left" ? value : undefined;
}

function parseThemeMode(value: string): "light" | "dark" | "auto" | undefined {
  return value === "light" || value === "dark" || value === "auto" ? value : undefined;
}

/** A membership plus its person's name, status and branches, as the API serves it. */
function wireMember(membership: FakeMembership, state: Fixtures): C.Member {
  const user = state.users.find((u) => u.id === membership.user_id);
  return {
    id: membership.id,
    user_id: membership.user_id,
    display_name: user?.display_name ?? "Unknown",
    role_key: membership.role.key,
    role_name: membership.role.name,
    status: membership.status ?? "active",
    branches: [],
    joined_at: membership.joined_at ?? null,
  };
}

/** The clinic's notifications the caller's role reaches: each kind by the permission that shows it. */
function visibleNotifications(state: Fixtures, caller: { clinic: FakeClinic; membership: FakeMembership }, now: Date) {
  const inClinic = (state.notifications ?? []).filter((n) => n.clinic_id === caller.clinic.id);
  const mine = inClinic.filter((n) => notificationAudience(state, n, caller.membership, now));
  // A task shows only its newest step among the rows this member could see.
  return mine.filter(
    (n) => n.task_occurrence_id == null || !mine.some((later) => later.task_occurrence_id === n.task_occurrence_id && taskStepAfter(later, n)),
  );
}

/** Whether `later` is a newer step of the same task than `n`; an escalation outranks the reminder that took its step. */
function taskStepAfter(later: FakeNotification, n: FakeNotification): boolean {
  const a = later.step_no ?? 0;
  const b = n.step_no ?? 0;
  return a > b || (a === b && later.kind === "task_escalated" && n.kind !== "task_escalated");
}

/** Who each kind is for, as the API decides it; the older kinds by their permission. */
function notificationAudience(state: Fixtures, n: FakeNotification, membership: FakeMembership, now: Date): boolean {
  const permissions = membership.role.permissions;
  switch (n.kind) {
    case "patient_waiting":
    case "send_in":
    case "collect_payment":
      return notices.visitNoticeVisible(state, n, membership, now);
    case "task_due":
    case "task_reminder":
      return hasPermission(permissions, "tasks.use") && (n.for_member === membership.id || n.for_role === membership.role.key);
    case "task_escalated":
      return hasPermission(permissions, "tasks.use") && membership.role.key === "owner";
    case "time_off_requested":
      return hasPermission(permissions, "time_off.manage");
    case "time_off_decided":
      return n.for_member === membership.id;
    case "stock_alert":
      return hasPermission(permissions, "inventory.read");
    default:
      return hasPermission(permissions, NOTIFICATION_PERMISSION[n.kind] ?? "appointments.read");
  }
}

function wireClinicSettings(clinic: FakeClinic): C.ClinicSettings {
  return {
    name: clinic.name,
    specialty: clinic.specialty,
    legal_name: clinic.legal_name ?? null,
    gstin: clinic.gstin ?? null,
    timezone: clinic.timezone,
    phone: clinic.phone ?? null,
    upi_id: clinic.upi_id ?? null,
    month_revenue_target_paise: clinic.month_revenue_target_paise ?? null,
    prescription_footer: clinic.prescription_footer ?? null,
    address: {
      line1: clinic.address?.line1 ?? null,
      line2: clinic.address?.line2 ?? null,
      city: clinic.address?.city ?? null,
      state: clinic.address?.state ?? null,
      pincode: clinic.address?.pincode ?? null,
    },
    branding: { brand: clinic.branding.brand, mode: clinic.branding.mode },
    online_booking: bookingSettings(clinic),
    letterhead: wireLetterhead(clinic),
  };
}

const LETTERHEAD_TEMPLATES = ["logo_left", "classic", "modern_band", "minimal_line", "two_doctor", "bilingual", "heritage_serif", "modern_split", "monogram", "clinical_clean", "bilingual_elegant", "signature"] as const;
const LETTERHEAD_DEFAULTS: Omit<C.Letterhead, "has_image" | "has_logo"> = {
  mode: "template",
  template: "classic",
  accent: null,
  show: { logo: true, doctors: true, registration: true, address: true, phone: true, email: true, timings: true, gstin: false },
  local_name: null,
  footer: null,
  email: null,
  timings: null,
  doctor_ids: [],
};

/** The stored settings over the defaults; upload mode without an image is template mode, as in the API. */
function effectiveLetterhead(clinic: FakeClinic): Omit<C.Letterhead, "has_image" | "has_logo"> {
  const stored = clinic.letterhead ?? {};
  const hasImage = clinic.letterhead_images?.letterhead !== undefined;
  const mode = stored.mode === "upload" && !hasImage ? "template" : (stored.mode ?? LETTERHEAD_DEFAULTS.mode);
  return { ...LETTERHEAD_DEFAULTS, ...stored, mode, show: { ...LETTERHEAD_DEFAULTS.show, ...stored.show } };
}

function wireLetterhead(clinic: FakeClinic): C.Letterhead {
  const images = clinic.letterhead_images ?? {};
  return { ...effectiveLetterhead(clinic), has_image: images.letterhead !== undefined, has_logo: images.logo !== undefined };
}

const LETTERHEAD_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@.]+$/;

/** Mirrors the API's letterhead rules, naming the same fields. */
function validateLetterheadChanges(changes: C.LetterheadChanges, clinic: FakeClinic, practitioners: readonly FakePractitioner[]): Outcome | null {
  const next = wireLetterhead(clinic);
  if (changes.mode != null && changes.mode !== "upload" && changes.mode !== "template") {
    return invalid("letterhead.mode", "mode must be upload or template");
  }
  if ((changes.mode ?? next.mode) === "upload" && !next.has_image) {
    return invalid("letterhead.mode", "upload a letterhead image before choosing upload mode");
  }
  if (changes.template != null && !LETTERHEAD_TEMPLATES.some((t) => t === changes.template)) {
    return invalid("letterhead.template", "template must be one of the listed designs");
  }
  if (changes.accent != null && changes.accent !== "" && !HEX_COLOR.test(changes.accent)) {
    return invalid("letterhead.accent", "accent must be a colour like #0F766E");
  }
  if (changes.local_name != null && changes.local_name.length > 120) {
    return invalid("letterhead.local_name", "local_name must be at most 120 characters");
  }
  if (changes.footer != null && changes.footer.length > 200) {
    return invalid("letterhead.footer", "footer must be at most 200 characters");
  }
  if (changes.email != null && changes.email !== "" && !LETTERHEAD_EMAIL.test(changes.email)) {
    return invalid("letterhead.email", "email must be a valid email address");
  }
  if (changes.timings != null && changes.timings.length > 200) {
    return invalid("letterhead.timings", "timings must be at most 200 characters");
  }
  if (changes.doctor_ids != null) {
    const ids = changes.doctor_ids;
    const mine = (id: string) => practitioners.some((p) => p.id === id && p.clinic_id === clinic.id);
    if (ids.length > 4 || new Set(ids).size !== ids.length || !ids.every(mine)) {
      return invalid("letterhead.doctor_ids", "doctor_ids must list at most 4 different doctors of this clinic");
    }
  }
  return null;
}

function applyLetterheadChanges(clinic: FakeClinic, changes: C.LetterheadChanges): void {
  const rest = effectiveLetterhead(clinic);
  const show = { ...rest.show };
  for (const [key, value] of Object.entries(changes.show ?? {})) {
    if (typeof value === "boolean" && key in show) {
      Object.assign(show, { [key]: value });
    }
  }
  const text = (given: string | null | undefined, kept: string | null | undefined): string | null =>
    given == null ? (kept ?? null) : given.trim() === "" ? null : given.trim();
  clinic.letterhead = {
    ...rest,
    mode: changes.mode === "upload" || changes.mode === "template" ? changes.mode : rest.mode,
    template: LETTERHEAD_TEMPLATES.find((t) => t === changes.template) ?? rest.template,
    accent: changes.accent == null ? (rest.accent ?? null) : changes.accent === "" ? null : changes.accent.toUpperCase(),
    show,
    local_name: text(changes.local_name, rest.local_name),
    footer: text(changes.footer, rest.footer),
    email: text(changes.email, rest.email)?.toLowerCase() ?? null,
    timings: text(changes.timings, rest.timings),
    doctor_ids: changes.doctor_ids ?? rest.doctor_ids,
  };
}

function wireLetterheadDocument(clinic: FakeClinic, practitioners: readonly FakePractitioner[]): C.LetterheadDocument {
  const letterhead = wireLetterhead(clinic);
  const active = practitioners.filter((p) => p.clinic_id === clinic.id && p.active).sort((a, b) => a.display_name.localeCompare(b.display_name));
  const chosen = letterhead.doctor_ids.length === 0 ? active.slice(0, 4) : letterhead.doctor_ids.flatMap((id) => active.filter((p) => p.id === id));
  const images = clinic.letterhead_images ?? {};
  return {
    clinic: {
      name: clinic.name,
      legal_name: clinic.legal_name ?? null,
      gstin: clinic.gstin ?? null,
      address: {
        line1: clinic.address?.line1 ?? null,
        line2: clinic.address?.line2 ?? null,
        city: clinic.address?.city ?? null,
        state: clinic.address?.state ?? null,
        pincode: clinic.address?.pincode ?? null,
      },
      phone: clinic.phone ?? null,
    },
    brand: clinic.branding.brand,
    letterhead,
    doctors: chosen.map((p) => ({
      name: p.display_name,
      qualifications: p.qualifications ?? null,
      registration_number: p.registration_number ?? null,
      specialty: p.specialty ?? null,
    })),
    image_url: letterhead.mode === "upload" ? (images.letterhead ?? null) : null,
    logo_url: images.logo ?? null,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  };
}

const BOOKING_DEFAULTS: C.OnlineBooking = {
  enabled: true,
  slot_minutes: 15,
  buffer_minutes: 0,
  auto_confirm: false,
  horizon_days: 30,
  min_notice_minutes: 60,
  reminder_minutes: 15,
  default_visit_minutes: 30,
  no_show_auto: true,
  no_show_grace_minutes: 30,
  conflict_policy: "request",
};
/** Most open self-bookings one verified person may hold in a clinic. */
const MAX_OPEN_SELF_BOOKINGS = 2;

function bookingSettings(clinic: FakeClinic): C.OnlineBooking {
  return { ...BOOKING_DEFAULTS, ...clinic.online_booking };
}

/** `9876543210` or `+919876543210` both become `+919876543210`: +91 is assumed without a country code. */
function normalizeClinicPhone(raw: string): string {
  return raw.startsWith("+") ? raw : `+91${raw}`;
}

const UPI_ID = /^[\w.-]{2,256}@[a-zA-Z]{2,64}$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function validateOnlineBooking(changes: C.OnlineBookingChanges): Outcome | null {
  const { slot_minutes: slot, buffer_minutes: buffer, horizon_days: horizon, min_notice_minutes: notice, reminder_minutes: reminder } = changes;
  if (slot != null && (slot < 5 || slot > 240 || slot % 5 !== 0)) {
    return invalid("booking.slot_minutes", "must be 5 to 240 minutes, in steps of 5");
  }
  if (buffer != null && (buffer < 0 || buffer > 120)) {
    return invalid("booking.buffer_minutes", "must be 0 to 120 minutes");
  }
  if (horizon != null && (horizon < 1 || horizon > 180)) {
    return invalid("booking.horizon_days", "must be 1 to 180 days");
  }
  if (notice != null && (notice < 0 || notice > 10_080)) {
    return invalid("booking.min_notice_minutes", "must be 0 to 10080 minutes");
  }
  if (reminder != null && (reminder < 5 || reminder > 240)) {
    return invalid("booking.reminder_minutes", "must be 5 to 240 minutes");
  }
  if (changes.default_visit_minutes != null && ![15, 30, 45, 60].includes(changes.default_visit_minutes)) {
    return invalid("booking.default_visit_minutes", "must be 15, 30, 45 or 60 minutes");
  }
  if (changes.no_show_grace_minutes != null && (changes.no_show_grace_minutes < 0 || changes.no_show_grace_minutes > 240)) {
    return invalid("booking.no_show_grace_minutes", "must be 0 to 240 minutes");
  }
  if (changes.conflict_policy != null && !["request", "strict"].includes(changes.conflict_policy)) {
    return invalid("booking.conflict_policy", "must be request or strict");
  }
  return null;
}

function validateClinicSettingsChanges(changes: C.ClinicSettingsChanges): Outcome | null {
  if (changes.online_booking != null) {
    const problem = validateOnlineBooking(changes.online_booking);
    if (problem !== null) {
      return problem;
    }
  }
  if (changes.name != null && (changes.name.length < 1 || changes.name.length > 200)) {
    return invalid("name", "must be 1 to 200 characters");
  }
  if (changes.phone != null && changes.phone !== "") {
    const phone = normalizeClinicPhone(changes.phone);
    if (!(E164.test(phone) && (!phone.startsWith("+91") || INDIAN_MOBILE.test(phone)))) {
      return invalid("phone", "invalid phone number");
    }
  }
  if (changes.month_revenue_target_paise != null && (changes.month_revenue_target_paise < 0 || changes.month_revenue_target_paise > 100_000_000_000)) {
    return invalid("month_revenue_target_paise", "must be 0 (none) or a positive amount");
  }
  if (changes.upi_id != null && changes.upi_id !== "" && !UPI_ID.test(changes.upi_id)) {
    return invalid("upi_id", "invalid UPI ID");
  }
  if (changes.gstin != null && changes.gstin !== "" && !GSTIN.test(changes.gstin)) {
    return invalid("gstin", "invalid GSTIN");
  }
  if (changes.prescription_footer != null && changes.prescription_footer.length > 500) {
    return invalid("prescription_footer", "must be at most 500 characters");
  }
  if (changes.branding?.mode != null && parseThemeMode(changes.branding.mode) === undefined) {
    return invalid("branding.mode", "must be light, dark or auto");
  }
  return null;
}

const NOTIFICATION_DEFAULTS: C.NotificationSettings = {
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
  quiet_hours: { enabled: true, start: "21:00", end: "09:00" },
  promo_per_patient_per_week: 2,
  promo_daily_cap: 200,
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function notificationSettings(clinic: FakeClinic): C.NotificationSettings {
  const stored = clinic.notification_settings ?? {};
  return { ...NOTIFICATION_DEFAULTS, ...stored, quiet_hours: { ...NOTIFICATION_DEFAULTS.quiet_hours, ...stored.quiet_hours } };
}

/** The switches after `changes`, or the problem the API reports (quiet hours must be `HH:MM` and not empty). */
function applyNotificationChanges(clinic: FakeClinic, changes: C.NotificationSettingsChanges): C.NotificationSettings | Outcome {
  const next = notificationSettings(clinic);
  for (const key of ["reminder_24h", "reminder_2h", "receipts", "recall", "low_stock", "lab_due", "welcome", "visit_summary", "follow_up_booking", "thanks", "lab_updates"] as const) {
    const value = changes[key];
    if (value != null) {
      next[key] = value;
    }
  }
  for (const [key, max] of [["promo_per_patient_per_week", 14], ["promo_daily_cap", 2000]] as const) {
    const value = changes[key];
    if (value != null) {
      if (!Number.isInteger(value) || value < 0 || value > max) {
        return invalid(key, `must be from 0 to ${String(max)}`);
      }
      next[key] = value;
    }
  }
  const quiet = changes.quiet_hours;
  if (quiet != null) {
    if (quiet.start != null) {
      if (!HHMM.test(quiet.start)) {
        return invalid("quiet_hours.start", "must be a time such as 21:00");
      }
      next.quiet_hours.start = quiet.start;
    }
    if (quiet.end != null) {
      if (!HHMM.test(quiet.end)) {
        return invalid("quiet_hours.end", "must be a time such as 09:00");
      }
      next.quiet_hours.end = quiet.end;
    }
    if (quiet.enabled != null) {
      next.quiet_hours.enabled = quiet.enabled;
    }
    if (next.quiet_hours.start === next.quiet_hours.end) {
      return invalid("quiet_hours.start", "must differ from the end");
    }
  }
  return next;
}

/** The permission that shows each kind of notification, as the API reads it. */
const NOTIFICATION_PERMISSION: Readonly<Record<string, Permission>> = {
  lab_overdue: "labs.read",
  payment_due: "billing.read",
  recall_due: "patients.read",
};

function canSeeNotifications(caller: { membership: FakeMembership }): boolean {
  const permissions = caller.membership.role.permissions;
  return (["appointments.read", "labs.read", "tasks.use", "inventory.read", "time_off.manage", "time_off.request"] as const).some((p) =>
    hasPermission(permissions, p),
  );
}

function isRead(n: FakeNotification, caller: { membership: FakeMembership }): boolean {
  return (n.read_by ?? []).includes(caller.membership.id);
}

/** What the bell counts: not read, and not an actionable notice somebody has already handled. */
function isUnread(n: FakeNotification, caller: { membership: FakeMembership }): boolean {
  return !isRead(n, caller) && !(notices.isActionable(n.kind) && n.handled != null);
}

function validateNewClinic(input: C.NewClinic, slug: string, clinics: readonly FakeClinic[]): Outcome | null {
  if (input.name.trim().length < 2) {
    return invalid("name", "must be 2 to 80 characters");
  }
  if (!SLUG.test(slug) || slug.includes("--")) {
    return invalid("slug", "use 3 to 30 lowercase letters, digits or single hyphens");
  }
  if (RESERVED_SLUGS.has(slug)) {
    return invalid("slug", "is reserved");
  }
  if (clinics.some((c) => c.slug === slug)) {
    return refuse(409, "conflict", "that subdomain is taken");
  }
  if (!EMAIL.test(input.owner_email)) {
    return invalid("owner_email", "invalid email address");
  }
  return null;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const APPOINTMENT_ORDER: readonly C.AppointmentStatus[] = ["requested", "booked", "confirmed", "arrived", "in_chair", "completed"];

function wireRoom(r: FakeRoom): C.Room {
  return { id: r.id, branch_id: r.branch_id, name: r.name, kind: r.kind, active: r.active, sort_order: r.sort_order };
}

function wirePractitioner(p: FakePractitioner): C.Practitioner {
  return {
    id: p.id,
    display_name: p.display_name,
    calendar_color: p.calendar_color,
    active: p.active,
    membership_id: p.membership_id ?? null,
    registration_number: p.registration_number ?? null,
    qualifications: p.qualifications ?? null,
    specialty: p.specialty ?? null,
  };
}

function wirePractitionerBrief(p: FakePractitioner): C.PractitionerBrief {
  return { id: p.id, display_name: p.display_name, calendar_color: p.calendar_color };
}

function wireLeave(l: FakeLeave): C.Leave {
  return { id: l.id, practitioner_id: l.practitioner_id, starts_at: l.starts_at, ends_at: l.ends_at, reason: l.reason ?? null };
}

/** Replaces a doctor's weekly hours after the API's checks (weekday 1 to 7, end after start, no overlap). */
function replaceShifts(state: Fixtures, clinic: FakeClinic, practitionerId: string, hours: C.WorkingHours, newId: () => string): Outcome {
  for (const shift of hours.shifts) {
    if (!Number.isInteger(shift.weekday) || shift.weekday < 1 || shift.weekday > 7) {
      return invalid("shifts", "weekday must be 1 to 7");
    }
    if (shift.starts >= shift.ends) {
      return invalid("shifts", "end must be after the start");
    }
  }
  const sorted = [...hours.shifts].sort((a, b) => a.weekday - b.weekday || a.starts.localeCompare(b.starts));
  for (let i = 1; i < sorted.length; i += 1) {
    const [before, after] = [sorted[i - 1], sorted[i]];
    if (before !== undefined && after !== undefined && before.weekday === after.weekday && after.starts < before.ends) {
      return invalid("shifts", "shifts on one day must not overlap");
    }
  }
  state.workingShifts = state.workingShifts.filter((s) => s.practitioner_id !== practitionerId);
  for (const shift of hours.shifts) {
    state.workingShifts.push({
      id: newId(),
      clinic_id: clinic.id,
      practitioner_id: practitionerId,
      branch_id: shift.branch_id ?? clinic.id,
      weekday: shift.weekday,
      starts: shift.starts,
      ends: shift.ends,
    });
  }
  return reply({ shifts: wireShifts(state, practitionerId) } satisfies C.WorkingHours);
}

function wireShifts(state: Fixtures, practitionerId: string): C.WorkingShift[] {
  return state.workingShifts
    .filter((s) => s.practitioner_id === practitionerId)
    .map((s) => ({ weekday: s.weekday, starts: s.starts, ends: s.ends, branch_id: s.branch_id }));
}

/** What the list and the record header add to a patient: the next booking and the money. */
function patientSummary(
  state: Fixtures,
  p: FakePatient,
  now: Date,
  money: boolean,
): {
  next_appointment: { starts_at: string; practitioner: string } | null;
  balance_paise: number | null;
  lifetime_paid_paise: number | null;
  recall_due: boolean;
} {
  const next = state.appointments
    .filter((a) => a.patient_id === p.id && (a.status === "booked" || a.status === "confirmed") && new Date(a.starts_at) >= now)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  const practitioner = next === undefined ? undefined : state.practitioners.find((x) => x.id === next.practitioner_id);
  const balance = state.invoices
    .filter((i) => i.patient_id === p.id && i.status === "issued")
    .reduce((sum, i) => sum + wireInvoice(i, state, false).balance_paise, 0);
  const paid = state.payments.filter((x) => x.patient_id === p.id && x.status === "received").reduce((sum, x) => sum + x.amount_paise, 0);
  return {
    next_appointment: next === undefined || practitioner === undefined ? null : { starts_at: next.starts_at, practitioner: practitioner.display_name },
    // Without billing.read the money keys are null.
    balance_paise: money ? balance : null,
    lifetime_paid_paise: money ? paid : null,
    recall_due: false,
  };
}

const INVERSE_RELATION = { guardian: "child", parent: "child", child: "parent", spouse: "spouse", sibling: "sibling", other: "other" } as const;

function linkBetween(links: FakePatientRelation[], clinicId: string, a: string, b: string): FakePatientRelation | undefined {
  return links.find(
    (l) => l.clinic_id === clinicId && ((l.patient_id === a && l.related_patient_id === b) || (l.patient_id === b && l.related_patient_id === a)),
  );
}

/** The relatives of a patient, each with what they are to that patient. */
function familyOf(state: Fixtures, clinicId: string, patientId: string): C.FamilyLink[] {
  const out: C.FamilyLink[] = [];
  for (const link of state.patientRelations ?? []) {
    if (link.clinic_id !== clinicId) continue;
    const forward = link.patient_id === patientId;
    const otherId = forward ? link.related_patient_id : link.related_patient_id === patientId ? link.patient_id : undefined;
    const other = otherId === undefined ? undefined : state.patients.find((p) => p.id === otherId);
    if (other === undefined) continue;
    out.push({
      id: link.id,
      patient_id: other.id,
      number: other.number,
      full_name: other.full_name,
      relation: forward ? link.relation : INVERSE_RELATION[link.relation],
      is_primary_contact: forward && link.is_primary_contact,
    });
  }
  return out.sort((x, y) => x.full_name.localeCompare(y.full_name));
}

function wirePatientBrief(p: FakePatient, now: Date): C.PatientBrief {
  return {
    id: p.id,
    number: p.number,
    full_name: p.full_name,
    sex: p.sex,
    age_years: ageYears(p.date_of_birth, now),
    registration_incomplete: p.registration_incomplete === true,
  };
}

function wireAppointment(appt: FakeAppointment, state: Fixtures, now: Date): C.Appointment | undefined {
  const patient = state.patients.find((p) => p.id === appt.patient_id);
  const practitioner = state.practitioners.find((p) => p.id === appt.practitioner_id);
  if (patient === undefined || practitioner === undefined) {
    return undefined;
  }
  const room = appt.room_id == null ? undefined : state.rooms.find((r) => r.id === appt.room_id);
  return {
    id: appt.id,
    row_version: 1,
    branch_id: appt.branch_id,
    starts_at: appt.starts_at,
    ends_at: appt.ends_at,
    status: appt.status,
    kind: appt.kind,
    source: appt.source,
    reason: appt.reason ?? null,
    notes: appt.notes ?? null,
    has_notes: appt.notes != null && appt.notes !== "",
    room: room?.name ?? null,
    room_id: appt.room_id ?? null,
    patient: wirePatientBrief(patient, now),
    practitioner: wirePractitionerBrief(practitioner),
    arrived_at: appt.arrived_at ?? null,
    seated_at: appt.seated_at ?? null,
    completed_at: appt.completed_at ?? null,
    cancel_reason: appt.cancel_reason ?? null,
    token_number: appt.token_number ?? null,
    patient_type: isFollowUp(state, appt, patient) ? "follow_up" : "new",
  };
}

/** Mirrors the API's `patient_type`: a completed appointment, a closed visit or an imported last visit before this one starts. */
function isFollowUp(state: Fixtures, appt: FakeAppointment, patient: FakePatient): boolean {
  const completedBefore = state.appointments.some(
    (other) => other.id !== appt.id && other.clinic_id === appt.clinic_id && other.patient_id === appt.patient_id && other.status === "completed" && other.starts_at < appt.starts_at,
  );
  const closedBefore = state.visits.some(
    (v) => v.clinic_id === appt.clinic_id && v.patient_id === appt.patient_id && v.status === "closed" && v.started_at < appt.starts_at && v.appointment_id !== appt.id,
  );
  const last = patient.last_visit_at ?? null;
  // A last visit that no recorded visit of ours started at was imported with the patient.
  const imported = last !== null && last < appt.starts_at && !state.visits.some((v) => v.clinic_id === appt.clinic_id && v.patient_id === appt.patient_id && v.started_at === last);
  return completedBefore || closedBefore || imported;
}

function wireQueueToken(token: FakeQueueToken, state: Fixtures, now: Date): C.QueueToken | undefined {
  const patient = state.patients.find((p) => p.id === token.patient_id);
  if (patient === undefined) {
    return undefined;
  }
  const practitioner = token.practitioner_id == null ? null : state.practitioners.find((p) => p.id === token.practitioner_id) ?? null;
  const waitUntil = token.status === "waiting" ? now.toISOString() : token.called_at ?? token.done_at ?? now.toISOString();
  const waitMinutes = Math.max(0, Math.round((Date.parse(waitUntil) - Date.parse(token.issued_at)) / 60_000));
  return {
    id: token.id,
    branch_id: token.branch_id,
    day: token.day,
    token_number: token.token_number,
    patient: wirePatientBrief(patient, now),
    practitioner: practitioner === null ? null : wirePractitionerBrief(practitioner),
    appointment_id: token.appointment_id ?? null,
    status: token.status,
    issued_at: token.issued_at,
    called_at: token.called_at ?? null,
    done_at: token.done_at ?? null,
    room_id: token.room_id ?? null,
    reason: token.reason ?? null,
    ...(token.welcome_status == null ? {} : { welcome_status: token.welcome_status, welcome_skip_reason: token.welcome_skip_reason ?? null }),
    ...(token.thanks_status == null ? {} : { thanks_status: token.thanks_status, thanks_skip_reason: token.thanks_skip_reason ?? null }),
    visit_id: newestVisitOfToken(state, token.id)?.id ?? null,
    wait_minutes: waitMinutes,
  };
}

/** The visit started from a token, newest first, as the API reads it. */
function newestVisitOfToken(state: Fixtures, tokenId: string): FakeVisit | undefined {
  return state.visits
    .filter((v) => v.queue_token_id === tokenId)
    .reduce<FakeVisit | undefined>((newest, v) => (newest === undefined || v.started_at > newest.started_at ? v : newest), undefined);
}

/** The member a clinical record names, as the API shows them there: ID and display name. */
function memberRefOf(state: Fixtures, membershipId: string): C.MemberRef | undefined {
  const membership = state.memberships.find((m) => m.id === membershipId);
  if (membership === undefined) {
    return undefined;
  }
  const member = wireMember(membership, state);
  return { id: member.id, name: member.display_name };
}

function wireAllergy(a: FakeAllergy): C.Allergy {
  return {
    id: a.id,
    substance: a.substance,
    reaction: a.reaction ?? null,
    severity: a.severity,
    status: a.status,
    source: a.source,
    code: a.code ?? null,
    verified_by: a.verified_by ?? null,
    confirmed: a.verified_by != null,
    created_at: a.created_at,
    updated_at: a.updated_at,
  };
}

function wireCondition(c: FakeCondition): C.Condition {
  return {
    id: c.id,
    display_text: c.display_text,
    flagged: c.flagged,
    status: c.status,
    source: c.source,
    code: c.code ?? null,
    note: c.note ?? null,
    onset: c.onset ?? null,
    verified_by: c.verified_by ?? null,
    visit_id: c.visit_id ?? null,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

function wireVisit(v: FakeVisit, state: Fixtures): C.Visit | undefined {
  const clinician = memberRefOf(state, v.clinician_membership_id);
  if (clinician === undefined) {
    return undefined;
  }
  return {
    id: v.id,
    number: v.number,
    patient_id: v.patient_id,
    clinician,
    appointment_id: v.appointment_id ?? null,
    chief_complaint: v.chief_complaint ?? null,
    status: v.status,
    started_at: v.started_at,
    ended_at: v.ended_at ?? null,
  };
}

function wireSummary(s: FakeSummaryNote, state: Fixtures): C.SummaryNote {
  return {
    body: s.body,
    row_version: s.row_version,
    updated_at: s.updated_at,
    updated_by: memberRefOf(state, s.updated_by_membership_id)?.name ?? null,
  };
}

/** Whether a live correction replaced the note: one marked entered in error no longer counts. */
function isReplaced(state: Fixtures, noteIdValue: string): boolean {
  return state.notes.some((n) => n.supersedes_id === noteIdValue && n.status !== "entered_in_error");
}

function wireNote(n: FakeNote, state: Fixtures): C.Note | undefined {
  const author = memberRefOf(state, n.author_membership_id);
  if (author === undefined) {
    return undefined;
  }
  const addenda = n.addenda.flatMap((addendum): C.Addendum[] => {
    const addendumAuthor = memberRefOf(state, addendum.author_membership_id);
    return addendumAuthor === undefined ? [] : [{ id: addendum.id, author: addendumAuthor, body: addendum.body, created_at: addendum.created_at }];
  });
  return {
    id: n.id,
    row_version: 1,
    visit_id: n.visit_id,
    author,
    kind: n.kind,
    source: n.source,
    status: n.status,
    sections: n.sections,
    addenda,
    error_reason: n.error_reason ?? null,
    conflicts_with_id: n.conflicts_with_id ?? null,
    ...(n.supersedes_id == null ? {} : { supersedes_id: n.supersedes_id }),
    signed_at: n.signed_at ?? null,
    created_at: n.created_at,
    updated_at: n.updated_at,
  };
}

function wireObservation(o: FakeObservation): C.Observation {
  return {
    id: o.id,
    visit_id: o.visit_id ?? null,
    kind: o.kind,
    value: o.value,
    unit: o.unit,
    status: o.status,
    source: o.source,
    supersedes_id: o.supersedes_id ?? null,
    error_reason: o.error_reason ?? null,
    recorded_at: o.recorded_at,
  };
}

function wirePlan(p: FakePlan, state: Fixtures): C.Plan | undefined {
  const clinician = memberRefOf(state, p.clinician_membership_id);
  if (clinician === undefined) {
    return undefined;
  }
  return {
    id: p.id,
    patient_id: p.patient_id,
    visit_id: p.visit_id ?? null,
    clinician,
    title: p.title,
    status: p.status,
    items: p.items.map((i) => ({
      id: i.id,
      name: i.name,
      code: i.code ?? null,
      tooth: i.tooth ?? null,
      surfaces: i.surfaces,
      phase: i.phase,
      estimate_paise: i.estimate_paise,
      status: i.status,
      procedure_id: i.procedure_id ?? null,
    })),
    estimate_paise: p.items.filter((i) => i.status !== "cancelled").reduce((sum, i) => sum + i.estimate_paise, 0),
    created_at: p.created_at,
    accepted_at: p.accepted_at ?? null,
  };
}

/** A done procedure carrying out a plan item finishes the item, and the plan once every kept item is done. */
function markPlanItemDone(state: Fixtures, itemId: string, procedureId: string): void {
  for (const plan of state.plans) {
    const item = plan.items.find((i) => i.id === itemId);
    if (item === undefined) {
      continue;
    }
    item.status = "done";
    item.procedure_id = procedureId;
    const kept = plan.items.filter((i) => i.status !== "cancelled");
    plan.status = kept.every((i) => i.status === "done") ? "completed" : "in_progress";
  }
}

function wireProcedure(p: FakeProcedure, state: Fixtures): C.Procedure | undefined {
  const clinician = memberRefOf(state, p.clinician_membership_id);
  if (clinician === undefined) {
    return undefined;
  }
  return {
    id: p.id,
    visit_id: p.visit_id,
    clinician,
    name: p.name,
    tooth: p.tooth ?? null,
    surfaces: p.surfaces,
    status: p.status,
    note: p.note ?? null,
    price_paise: p.price_paise ?? null,
    plan_item_id: p.plan_item_id ?? null,
    performed_at: p.performed_at ?? null,
    error_reason: p.error_reason ?? null,
    created_at: p.created_at,
  };
}

function wireChartEntry(c: FakeChartEntry, state: Fixtures): C.ChartEntry {
  const terms = clinicTerms(state.dentalTerms, c.clinic_id);
  const term = (id: string | null | undefined) => (id == null ? null : (terms.find((t) => t.id === id) ?? null));
  return {
    id: c.id,
    tooth: c.tooth,
    surface: c.surface ?? null,
    finding: c.finding,
    procedure: term(c.procedure),
    material: term(c.material),
    note: c.note ?? null,
    status: c.status,
    recorded_by: c.recorded_by ?? null,
    supersedes_id: c.supersedes_id ?? null,
    visit_id: c.visit_id ?? null,
    effective_at: c.effective_at,
    canals: c.canals ?? [],
    sitting: c.sitting ?? null,
    in_progress: c.in_progress ?? false,
    ...(c.elsewhere === true ? { elsewhere: true } : {}),
    ...(c.source === undefined || c.source === "clinician" ? {} : { source: c.source }),
  };
}

/** An FDI tooth number: 11-48 permanent, 51-85 primary. */
function validTooth(tooth: number): boolean {
  const quadrant = Math.floor(tooth / 10);
  const position = tooth % 10;
  return Number.isInteger(tooth) && ((quadrant >= 1 && quadrant <= 4 && position >= 1 && position <= 8) || (quadrant >= 5 && quadrant <= 8 && position >= 1 && position <= 5));
}

function wireToothNote(n: FakeToothNote): C.ToothNote {
  return { id: n.id, tooth: n.tooth, body: n.body, recorded_by: n.recorded_by, recorded_by_name: n.recorded_by_name, recorded_at: n.recorded_at };
}

/** The newest note of each tooth that has one, left out when none, as the server does. */
function wireToothNoteMarks(state: Fixtures, clinicId: string, patientId: string): { tooth_notes?: C.ToothNoteMark[] } {
  const newest = new Map<number, string>();
  for (const n of state.toothNotes ?? []) {
    if (n.clinic_id === clinicId && n.patient_id === patientId) newest.set(n.tooth, n.body.slice(0, 120));
  }
  const marks = [...newest].sort((a, b) => a[0] - b[0]).map(([tooth, latest_note]) => ({ tooth, latest_note }));
  return marks.length === 0 ? {} : { tooth_notes: marks };
}

function wireToothStatus(s: FakeToothStatus): C.ToothStatus {
  return {
    tooth: s.tooth,
    health: s.health,
    ...(s.note == null ? {} : { note: s.note }),
    ...(s.treat_within_months == null ? {} : { treat_within_months: s.treat_within_months }),
    recorded_by: s.recorded_by,
    recorded_at: s.recorded_at,
  };
}

/** The patient's current statuses, left out when none, as the server does. */
function wireStatuses(state: Fixtures, clinicId: string, patientId: string): { statuses?: C.ToothStatus[] } {
  const current = (state.toothStatuses ?? []).filter((s) => s.clinic_id === clinicId && s.patient_id === patientId && s.status === "current").sort((a, b) => a.tooth - b.tooth);
  return current.length === 0 ? {} : { statuses: current.map(wireToothStatus) };
}

function wireAttachment(a: FakeAttachment): C.Attachment {
  return {
    shared_with_patient: a.shared_with_patient ?? false,
    id: a.id,
    kind: a.kind,
    mime_type: a.mime_type,
    size_bytes: a.size_bytes,
    sha256: a.sha256,
    caption: a.caption ?? null,
    label: a.label ?? null,
    tooth: a.tooth ?? null,
    taken_at: a.taken_at ?? null,
    visit_id: a.visit_id ?? null,
    created_at: a.created_at,
    note_id: a.note_id ?? null,
    addendum_id: a.addendum_id ?? null,
    duration_seconds: a.duration_seconds ?? null,
    language: a.language ?? null,
  };
}

const OBSERVATION_UNITS: Readonly<Record<C.ObservationKind, string>> = {
  bp_systolic: "mmHg",
  bp_diastolic: "mmHg",
  pulse: "/min",
  temperature: "Cel",
  spo2: "%",
  weight: "kg",
  height: "cm",
  blood_sugar: "mg/dL",
};

function parseSurface(value: string | null | undefined): C.ToothSurface | null {
  return value === "M" || value === "O" || value === "D" || value === "B" || value === "L" ? value : null;
}

function parseSurfaces(values: readonly string[] | undefined): C.ToothSurface[] {
  return (values ?? []).flatMap((value) => {
    const parsed = parseSurface(value);
    return parsed === null ? [] : [parsed];
  });
}

/** Whether two `[start, end)` instants (as ISO strings) overlap. */
function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return Date.parse(aStart) < Date.parse(bEnd) && Date.parse(bStart) < Date.parse(aEnd);
}

function toMinutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(":").map((part) => Number.parseInt(part, 10));
  return h * 60 + m;
}

/** 1 Monday to 7 Sunday, for a `YYYY-MM-DD` local date. */
function isoWeekday(date: string): number {
  const [year = 1970, month = 1, day = 1] = date.split("-").map((part) => Number.parseInt(part, 10));
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

function withinWorkingHours(state: Fixtures, clinic: FakeClinic, practitionerId: string, startsAt: string, endsAt: string): boolean {
  const start = localClock(new Date(startsAt), clinic.timezone);
  const end = localClock(new Date(endsAt), clinic.timezone);
  if (start.date !== end.date) {
    return false;
  }
  const weekday = isoWeekday(start.date);
  return state.workingShifts
    .filter((s) => s.clinic_id === clinic.id && s.practitioner_id === practitionerId && s.weekday === weekday)
    .some((s) => toMinutes(s.starts) <= start.minutes && end.minutes <= toMinutes(s.ends));
}

/** `2026-10-05T09:00:00+05:30`: a local time with the zone's offset, as the API sends slots. */
function localIso(date: string, minutes: number, timezone: string): string {
  const [year = 1970, month = 1, day = 1] = date.split("-").map((part) => Number.parseInt(part, 10));
  const offset = Math.round((Date.UTC(year, month - 1, day, 0, minutes) - atLocalTime(date, minutes, timezone).getTime()) / 60_000);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date}T${two(Math.floor(minutes / 60))}:${two(minutes % 60)}:00${sign}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

/** Every slot in working hours past the notice, split by what holds it: nothing (free), an appointment (requestable if the policy allows), or leave (neither). */
function slotLists(state: Fixtures, clinic: FakeClinic, practitionerId: string, date: string, now: Date): { free: string[]; held: string[] } {
  const settings = bookingSettings(clinic);
  const ahead = daysBetween(localClock(now, clinic.timezone).date, date);
  if (ahead < 0 || ahead >= settings.horizon_days) {
    return { free: [], held: [] };
  }
  const weekday = isoWeekday(date);
  const earliest = now.getTime() + settings.min_notice_minutes * 60_000;
  const buffer = settings.buffer_minutes * 60_000;
  const free: string[] = [];
  const held: string[] = [];
  for (const shift of state.workingShifts.filter((s) => s.clinic_id === clinic.id && s.practitioner_id === practitionerId && s.weekday === weekday)) {
    for (let at = toMinutes(shift.starts); at + settings.slot_minutes <= toMinutes(shift.ends); at += settings.slot_minutes) {
      const start = atLocalTime(date, at, clinic.timezone).getTime();
      const end = start + settings.slot_minutes * 60_000;
      if (start < earliest || state.leave.some((l) => l.clinic_id === clinic.id && l.practitioner_id === practitionerId && Date.parse(l.starts_at) < end && start < Date.parse(l.ends_at))) {
        continue;
      }
      const taken = state.appointments.some(
        (a) =>
          a.clinic_id === clinic.id &&
          a.practitioner_id === practitionerId &&
          a.status !== "cancelled" &&
          a.status !== "no_show" &&
          Date.parse(a.starts_at) < end + buffer &&
          start - buffer < Date.parse(a.ends_at),
      );
      (taken ? held : free).push(localIso(date, at, clinic.timezone));
    }
  }
  return { free: free.sort(), held: held.sort() };
}

/** The slots a patient may take: working hours minus leave minus active appointments (widened by the buffer). */
function freeSlots(state: Fixtures, clinic: FakeClinic, practitionerId: string, date: string, now: Date): string[] {
  return slotLists(state, clinic, practitionerId, date, now).free;
}

/** Slots another appointment holds that the patient may still ask for; none when the doctor's (or clinic's) policy is strict. */
function requestableSlots(state: Fixtures, clinic: FakeClinic, practitionerId: string, date: string, now: Date): string[] {
  const own = state.practitioners.find((p) => p.id === practitionerId)?.conflict_policy;
  const policy = own === "request" || own === "strict" ? own : bookingSettings(clinic).conflict_policy;
  return policy === "strict" ? [] : slotLists(state, clinic, practitionerId, date, now).held;
}

/** Whether another live appointment of the doctor overlaps `startsAt` for the length of `appointment`. */
function holdsTime(state: Fixtures, appointment: FakeAppointment, startsAt: string, practitionerId: string): boolean {
  const start = Date.parse(startsAt);
  const end = start + (Date.parse(appointment.ends_at) - Date.parse(appointment.starts_at));
  return state.appointments.some(
    (a) =>
      a.id !== appointment.id &&
      a.clinic_id === appointment.clinic_id &&
      a.practitioner_id === practitionerId &&
      a.status !== "requested" &&
      a.status !== "cancelled" &&
      a.status !== "no_show" &&
      Date.parse(a.starts_at) < end &&
      start < Date.parse(a.ends_at),
  );
}

/** Warnings for booking or moving an appointment: busy elsewhere or outside hours. Never blocks (a doctor on leave is refused before this). */
function bookingWarnings(
  state: Fixtures,
  clinic: FakeClinic,
  practitionerId: string,
  startsAt: string,
  endsAt: string,
  excludeAppointmentId: string | undefined,
): C.BookingWarning[] {
  const warnings: C.BookingWarning[] = [];
  const busy = state.appointments.some(
    (a) =>
      a.id !== excludeAppointmentId &&
      a.clinic_id === clinic.id &&
      a.practitioner_id === practitionerId &&
      a.status !== "cancelled" &&
      a.status !== "no_show" &&
      overlaps(a.starts_at, a.ends_at, startsAt, endsAt),
  );
  if (busy) {
    warnings.push({ code: "practitioner_busy", message: "This doctor is booked in another chair at this time." });
  }
  if (!withinWorkingHours(state, clinic, practitionerId, startsAt, endsAt)) {
    warnings.push({ code: "outside_working_hours", message: "This is outside the doctor's working hours." });
  }
  return warnings;
}

/** The patient's other active appointments overlapping a new time, with any doctor or chair (as the API's `patient_overlaps`). */
function patientOverlaps(state: Fixtures, clinicId: string, patientId: string, startsAt: string, endsAt: string, excludeId: string): C.PatientOverlap[] {
  return state.appointments
    .filter(
      (a) =>
        a.id !== excludeId &&
        a.clinic_id === clinicId &&
        a.patient_id === patientId &&
        a.status !== "cancelled" &&
        a.status !== "no_show" &&
        a.status !== "completed" &&
        overlaps(a.starts_at, a.ends_at, startsAt, endsAt),
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .map((a) => ({
      appointment_id: a.id,
      starts_at: a.starts_at,
      ends_at: a.ends_at,
      practitioner_name: state.practitioners.find((p) => p.id === a.practitioner_id)?.display_name ?? "",
      room_name: state.rooms.find((r) => r.id === a.room_id)?.name ?? null,
    }));
}

/** A small CSV parser: commas, quoted fields (with escaped `""`), and `\n` or `\r\n` line endings. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch ?? "";
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      pushField();
    } else if (ch === "\n") {
      pushRow();
    } else if (ch === "\r") {
      // Ignore; a following "\n" ends the row.
    } else {
      field += ch ?? "";
    }
  }
  if (field !== "" || row.length > 0) {
    pushRow();
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** Today's patients, each once: anyone with a token not left or an arrived, seated or completed appointment; and those done. */
function todayPatients(appointments: readonly { status: string; patient: { id: string } }[], tokens: readonly { status: string; patient_id: string }[]): { patients: number; patients_done: number } {
  const done = new Set([...appointments.filter((a) => a.status === "completed").map((a) => a.patient.id), ...tokens.filter((t) => t.status === "done").map((t) => t.patient_id)]);
  const seen = new Set([...done, ...appointments.filter((a) => a.status === "arrived" || a.status === "in_chair").map((a) => a.patient.id), ...tokens.filter((t) => t.status !== "left" && t.status !== "done").map((t) => t.patient_id)]);
  return { patients: seen.size, patients_done: done.size };
}

/**
 * Today at the clinic, from appointments and queue tokens whose status and timing were worked
 * out once when fixtures built (relative to the fixture's own clock), not recomputed per request.
 */
function buildToday(state: Fixtures, clinic: FakeClinic, now: Date, asked: string | undefined, canSeeMoney: boolean): C.TodayResponse {
  const clinicToday = localClock(now, clinic.timezone).date;
  const date = asked ?? clinicToday;
  const todaysAppointments = state.appointments.filter((a) => a.clinic_id === clinic.id && localClock(new Date(a.starts_at), clinic.timezone).date === date);
  const wired = todaysAppointments.flatMap((a) => {
    const w = wireAppointment(a, state, now);
    return w === undefined ? [] : [w];
  });
  const todaysTokens = state.queueTokens.filter((t) => t.clinic_id === clinic.id && t.day === date);

  const counts: C.TodayCounts = {
    total: wired.filter((a) => a.status !== "cancelled").length,
    booked: wired.filter((a) => a.status === "booked" || a.status === "confirmed").length,
    arrived: wired.filter((a) => a.status === "arrived").length,
    in_chair: wired.filter((a) => a.status === "in_chair").length,
    done: wired.filter((a) => a.status === "completed").length,
    cancelled: wired.filter((a) => a.status === "cancelled").length,
    no_shows: wired.filter((a) => a.status === "no_show").length,
    waiting: todaysTokens.filter((t) => t.status === "waiting").length,
    called: todaysTokens.filter((t) => t.status === "called").length,
    ready_to_bill: todaysTokens.filter((t) => t.status === "ready_to_bill").length,
    // As the server: walk-ins and appointments, each patient once; done = token done or appointment completed.
    ...todayPatients(wired, todaysTokens),
  };

  const byHour = new Map<number, { booked: number; completed: number }>();
  for (const a of wired) {
    if (a.status === "cancelled") continue;
    const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: clinic.timezone }).format(new Date(a.starts_at)));
    const bucket = byHour.get(hour) ?? { booked: 0, completed: 0 };
    bucket.booked += 1;
    if (a.status === "completed") bucket.completed += 1;
    byHour.set(hour, bucket);
  }
  const by_hour: C.HourBar[] = [...byHour.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, booked: v.booked, completed: v.completed }));

  const toChairAppointment = (a: C.Appointment): C.ChairAppointment => ({
    appointment_id: a.id,
    starts_at: a.starts_at,
    ends_at: a.ends_at,
    status: a.status,
    patient: a.patient,
    practitioner: a.practitioner,
  });
  const chairs: C.ChairStatus[] = state.rooms
    .filter((r) => r.clinic_id === clinic.id && r.active && r.kind === "chair")
    .map((r) => {
      const roomAppointments = wired
        .filter((a) => a.room_id === r.id && a.status !== "cancelled" && a.status !== "no_show")
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
      const current = roomAppointments.find((a) => a.status === "in_chair");
      const next = roomAppointments.find(
        (a) => a.id !== current?.id && (a.status === "booked" || a.status === "confirmed" || a.status === "arrived"),
      );
      return {
        room_id: r.id,
        name: r.name,
        kind: r.kind,
        status: current === undefined ? "free" : "in_use",
        current: current === undefined ? null : toChairAppointment(current),
        next: next === undefined ? null : toChairAppointment(next),
      } satisfies C.ChairStatus;
    });

  const attention: C.AttentionItem[] = [];
  for (const a of date === clinicToday ? wired : []) {
    if (a.status !== "booked" && a.status !== "confirmed") continue;
    const lateMinutes = Math.round((now.getTime() - Date.parse(a.starts_at)) / 60_000);
    if (lateMinutes >= 15) {
      attention.push({
        kind: "late_arrival",
        message: `${String(lateMinutes)} minutes late`,
        minutes: lateMinutes,
        patient: { id: a.patient.id, number: a.patient.number, full_name: a.patient.full_name },
        appointment_id: a.id,
        queue_token_id: null,
      });
    }
  }
  for (const t of date === clinicToday ? todaysTokens : []) {
    if (t.status !== "waiting") continue;
    const waitMinutes = Math.max(0, Math.round((now.getTime() - Date.parse(t.issued_at)) / 60_000));
    if (waitMinutes < 30) continue;
    const patient = state.patients.find((p) => p.id === t.patient_id);
    if (patient === undefined) continue;
    attention.push({
      kind: "long_wait",
      message: `Waiting ${String(waitMinutes)} minutes`,
      minutes: waitMinutes,
      patient: { id: patient.id, number: patient.number, full_name: patient.full_name },
      appointment_id: t.appointment_id ?? null,
      queue_token_id: t.id,
    });
  }
  attention.sort((a, b) => b.minutes - a.minutes);

  const recent_patients = todaysTokens
    .slice()
    .sort((a, b) => b.issued_at.localeCompare(a.issued_at))
    .flatMap((t) => {
      const w = wireQueueToken(t, state, now);
      return w === undefined ? [] : [w];
    })
    .slice(0, 10);

  const weekday = isoWeekday(date);
  const dayStart = atLocalTime(date, 0, clinic.timezone).toISOString();
  const dayEnd = atLocalTime(date, 1440, clinic.timezone).toISOString();
  const team: C.TeamMemberToday[] = state.practitioners
    .filter((p) => p.clinic_id === clinic.id && p.active)
    .map((p) => {
      const shifts = state.workingShifts
        .filter((s) => s.clinic_id === clinic.id && s.practitioner_id === p.id && s.weekday === weekday)
        .map((s): C.TodayShift => ({ starts: s.starts, ends: s.ends }));
      const onLeave = state.leave.some((l) => l.clinic_id === clinic.id && l.practitioner_id === p.id && overlaps(l.starts_at, l.ends_at, dayStart, dayEnd));
      const appointments = wired.filter((a) => a.practitioner.id === p.id && a.status !== "cancelled").length;
      return { practitioner: wirePractitionerBrief(p), member_id: p.membership_id ?? null, specialty: p.specialty ?? null, on_leave: onLeave, appointments, shifts } satisfies C.TeamMemberToday;
    })
    .filter((member) => member.shifts.length > 0);

  const completed_visits: C.CompletedVisit[] = state.visits
    .filter((v) => v.clinic_id === clinic.id && v.status === "closed" && v.ended_at != null && localClock(new Date(v.ended_at), clinic.timezone).date === date)
    .sort((a, b) => (a.ended_at ?? "").localeCompare(b.ended_at ?? ""))
    .flatMap((v) => {
      const patient = state.patients.find((p) => p.id === v.patient_id);
      if (patient === undefined || v.ended_at == null) return [];
      const invoices = state.invoices.filter((i) => i.clinic_id === clinic.id && i.status === "issued" && i.encounter_id === v.id);
      const billed = invoices.reduce((sum, i) => sum + computeInvoiceAmounts(i.items).total_paise, 0);
      const paid = state.payments
        .filter((p) => p.clinic_id === clinic.id && p.status === "received")
        .flatMap((p) => p.allocations)
        .filter((a) => invoices.some((i) => i.id === a.invoice_id))
        .reduce((sum, a) => sum + a.amount_paise, 0);
      return [
        {
          visit_id: v.id,
          number: v.number,
          appointment_id: v.appointment_id ?? null,
          patient: { id: patient.id, number: patient.number, full_name: patient.full_name },
          clinician_id: v.clinician_membership_id,
          clinician_name: memberRefOf(state, v.clinician_membership_id)?.name ?? null,
          started_at: v.started_at,
          ended_at: v.ended_at,
          ...(canSeeMoney ? { billed_paise: billed, paid_paise: paid } : {}),
        } satisfies C.CompletedVisit,
      ];
    });

  const result: C.TodayResponse = {
    date,
    as_of: now.toISOString(),
    counts,
    appointments: wired,
    by_hour,
    chairs,
    attention,
    recent_patients,
    team,
    completed_visits,
    sterilisation_cycles_today: (state.sterilisationCycles ?? []).filter((c) => c.clinic_id === clinic.id && localClock(new Date(c.run_at), clinic.timezone).date === date).length,
  };
  if (canSeeMoney) {
    const dayPayments = state.payments.filter((p) => p.clinic_id === clinic.id && p.status === "received" && localClock(new Date(p.received_at), clinic.timezone).date === date);
    const dayInvoices = state.invoices.filter(
      (i) => i.clinic_id === clinic.id && i.status === "issued" && i.issued_at != null && localClock(new Date(i.issued_at), clinic.timezone).date === date,
    );
    result.money = {
      collected_paise: dayPayments.reduce((sum, p) => sum + p.amount_paise, 0),
      payments: dayPayments.length,
      invoiced_paise: dayInvoices.reduce((sum, i) => sum + computeInvoiceAmounts(i.items).total_paise, 0),
      invoices: dayInvoices.length,
    };
  }
  return result;
}

// Onboarding: applications, clinic detail -------------------------------------------------------

/** A staff member's grants, newest end first: active until revoked or past `ends_at`. */
function supportGrantsOf(state: Fixtures, staffId: string | undefined, now: Date, memberName: (id: string) => string | null): C.StaffSupportGrant[] {
  return (state.supportGrants ?? [])
    .filter((g) => g.staff_user_id === staffId)
    .sort((a, b) => b.ends_at.localeCompare(a.ends_at))
    .flatMap((g) => {
      const clinic = state.clinics.find((c) => c.id === g.clinic_id);
      if (clinic === undefined) {
        return [];
      }
      const status = grantStatus(g, now);
      return [
        {
          id: g.id,
          access: "read",
          clinic_id: clinic.id,
          clinic_name: clinic.name,
          slug: clinic.slug,
          portal_host: clinic.host,
          reason: g.reason,
          starts_at: g.starts_at,
          ends_at: g.ends_at,
          status,
          granted_by: memberName(g.granted_by) ?? "A clinic member",
        },
      ];
    });
}

function wireApplication(a: FakeApplication): C.Application {
  return {
    id: a.id,
    clinic_name: a.clinic_name,
    city: a.city,
    specialty: a.specialty,
    contact_name: a.contact_name,
    email: a.email,
    phone: a.phone ?? null,
    message: a.message ?? null,
    status: a.status,
    submissions: a.submissions,
    clinic_id: a.clinic_id ?? null,
    decided_at: a.decided_at ?? null,
    decided_by: a.decided_by ?? null,
    decision_reason: a.decision_reason ?? null,
    created_at: a.created_at,
    updated_at: a.updated_at,
  };
}

/** A membership plus its person's name, email and status, for the console's clinic detail. */
function wireClinicMember(m: FakeMembership, state: Fixtures): C.ClinicMember {
  const user = state.users.find((u) => u.id === m.user_id);
  return {
    membership_id: m.id,
    display_name: user?.display_name ?? "Unknown",
    email: user?.email ?? null,
    role_key: m.role.key,
    role_name: m.role.name,
    status: m.status ?? "active",
    joined_at: m.joined_at ?? null,
  };
}

// Billing: price list, invoices, payments, reports -----------------------------------------------

function wireDrug(d: FakeDrug): C.Drug {
  return {
    id: d.id,
    generic_name: d.generic_name,
    brand_name: d.brand_name ?? null,
    form: d.form,
    strength: d.strength,
    default_dose: d.default_dose,
    default_frequency: d.default_frequency,
    default_timing: d.default_timing ?? null,
    default_duration_days: d.default_duration_days ?? null,
  };
}

function wireSupplier(s: FakeSupplier): C.Supplier {
  return { id: s.id, name: s.name, phone: s.phone ?? null, gstin: s.gstin ?? null, active: s.active };
}

function wireBatch(b: FakeStockBatch): C.StockBatch {
  return {
    id: b.id,
    supplier_id: b.supplier_id ?? null,
    batch_no: b.batch_no ?? null,
    expiry: b.expiry ?? null,
    received_quantity: b.received_quantity,
    quantity: b.quantity,
    unit_cost_paise: b.unit_cost_paise,
    received_on: b.received_on,
  };
}

function wireMovement(m: FakeStockMovement): C.StockMovement {
  return { id: m.id, batch_id: m.batch_id, kind: m.kind, quantity: m.quantity, reason: m.reason ?? null, at: m.at, by: m.by ?? null };
}

function wirePriceItem(p: FakePriceItem): C.PriceItem {
  return {
    id: p.id,
    name: p.name,
    code: p.code ?? null,
    category: p.category ?? null,
    treatment_code: p.treatment_code ?? null,
    price_paise: p.price_paise,
    taxable: p.taxable,
    gst_rate: p.gst_rate,
    sac_hsn: p.sac_hsn ?? null,
    active: p.active,
  };
}

function patientRefFor(state: Fixtures, patientId: string): C.PatientRef {
  const patient = state.patients.find((p) => p.id === patientId);
  return patient === undefined ? { id: patientId, name: "Unknown", number: "?" } : { id: patient.id, name: patient.full_name, number: patient.number };
}

/** Builds one bill line from a price list entry or free text, computing GST on the discounted base. */
function buildInvoiceLine(
  lineNo: number,
  input: C.InvoiceLineInput,
  priceItems: readonly FakePriceItem[],
): { line: FakeInvoiceLine } | { error: Outcome } {
  const priced = input.price_item_id == null ? undefined : priceItems.find((p) => p.id === input.price_item_id);
  if (input.price_item_id != null && priced === undefined) {
    return { error: invalid("items", "unknown price list entry") };
  }
  const description = input.description ?? priced?.name;
  if (description == null || description.trim() === "") {
    return { error: invalid("items", "description is required for a free-text line") };
  }
  const quantity = input.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1) {
    return { error: invalid("items", "quantity must be at least 1") };
  }
  const unitPrice = input.unit_price_paise ?? priced?.price_paise;
  if (unitPrice == null) {
    return { error: invalid("items", "unit_price_paise is required for a free-text line") };
  }
  const gstRate = input.gst_rate ?? priced?.gst_rate ?? 0;
  const taxable = priced?.taxable ?? gstRate > 0;
  const discount = input.discount_paise ?? 0;
  const grossTaxable = Math.max(0, quantity * unitPrice - discount);
  const taxablePaise = taxable ? grossTaxable : 0;
  const tax = Math.round(taxablePaise * (gstRate / 100));
  const cgst = Math.round(tax / 2);
  const sgst = tax - cgst;
  return {
    line: {
      line_no: lineNo,
      description,
      price_item_id: input.price_item_id ?? null,
      procedure_id: input.procedure_id ?? null,
      quantity,
      unit_price_paise: unitPrice,
      discount_paise: discount,
      gst_rate: gstRate,
      sac_hsn: input.sac_hsn ?? priced?.sac_hsn ?? null,
      taxable_paise: taxablePaise,
      cgst_paise: cgst,
      sgst_paise: sgst,
      igst_paise: 0,
      total_paise: grossTaxable + tax,
    },
  };
}

function wireInvoiceLine(l: FakeInvoiceLine): C.InvoiceLine {
  return {
    line_no: l.line_no,
    description: l.description,
    price_item_id: l.price_item_id ?? null,
    procedure_id: l.procedure_id ?? null,
    quantity: l.quantity,
    unit_price_paise: l.unit_price_paise,
    discount_paise: l.discount_paise,
    promo_discount_paise: 0,
    gst_rate: l.gst_rate,
    sac_hsn: l.sac_hsn ?? null,
    taxable_paise: l.taxable_paise,
    cgst_paise: l.cgst_paise,
    sgst_paise: l.sgst_paise,
    igst_paise: l.igst_paise,
    total_paise: l.total_paise,
  };
}

/** A bill's total and what is left on it; a draft owes its whole total, a void bill nothing. */
function invoiceMoney(inv: FakeInvoice, state: Fixtures): { total_paise: number; balance_paise: number } {
  const total = computeInvoiceAmounts(inv.items).total_paise;
  if (inv.status === "void") {
    return { total_paise: total, balance_paise: 0 };
  }
  const paid = paymentsFor(state, inv.id).reduce((sum, p) => sum + (p.allocations.find((a) => a.invoice_id === inv.id)?.amount_paise ?? 0), 0);
  return { total_paise: total, balance_paise: Math.max(0, total - paid) };
}

function computeInvoiceAmounts(items: readonly FakeInvoiceLine[]) {
  const subtotal_paise = items.reduce((sum, l) => sum + l.quantity * l.unit_price_paise, 0);
  const discount_paise = items.reduce((sum, l) => sum + l.discount_paise, 0);
  const taxable_paise = items.reduce((sum, l) => sum + l.taxable_paise, 0);
  const cgst_paise = items.reduce((sum, l) => sum + l.cgst_paise, 0);
  const sgst_paise = items.reduce((sum, l) => sum + l.sgst_paise, 0);
  const igst_paise = items.reduce((sum, l) => sum + l.igst_paise, 0);
  const rawTotal = items.reduce((sum, l) => sum + l.total_paise, 0);
  const rounded = Math.round(rawTotal / 100) * 100;
  return {
    subtotal_paise,
    discount_paise,
    taxable_paise,
    cgst_paise,
    sgst_paise,
    igst_paise,
    tax_paise: cgst_paise + sgst_paise + igst_paise,
    round_off_paise: rounded - rawTotal,
    total_paise: rounded,
  };
}

function paymentsFor(state: Fixtures, invoiceId: string): FakePayment[] {
  return state.payments.filter((p) => p.status === "received" && p.allocations.some((a) => a.invoice_id === invoiceId));
}

function visitOffersBody(state: Fixtures, clinicId: string, visitId: string, owner: boolean): C.VisitOffers {
  const live = (purpose: string) => (state.offerCodes ?? []).find((c) => c.clinic_id === clinicId && c.visit_id === visitId && c.purpose === purpose && !c.revoked);
  const offer = live("patient_offer");
  const referral = live("referral");
  return {
    ...(offer === undefined ? {} : { patient_offer: wireCode(offer) }),
    ...(referral === undefined ? {} : { referral: wireCode(referral) }),
    presets: presetsFor(state.offerSettings?.[clinicId] ?? DEFAULT_OFFER_SETTINGS, owner),
  };
}

function wireInvoice(inv: FakeInvoice, state: Fixtures, forList: boolean): C.Invoice {
  const clinic = state.clinics.find((c) => c.id === inv.clinic_id);
  const patient = state.patients.find((p) => p.id === inv.patient_id);
  const amounts = computeInvoiceAmounts(inv.items);
  const coveringPayments = paymentsFor(state, inv.id);
  const paidPaise = coveringPayments.reduce((sum, p) => sum + (p.allocations.find((a) => a.invoice_id === inv.id)?.amount_paise ?? 0), 0);
  const balance = inv.status === "issued" ? Math.max(0, amounts.total_paise - paidPaise) : 0;
  const paymentState: string | null = inv.status === "issued" ? (paidPaise <= 0 ? "unpaid" : balance > 0 ? "partial" : "paid") : null;
  return {
    id: inv.id,
    status: inv.status,
    number: inv.number ?? null,
    patient: patient === undefined ? { id: inv.patient_id, name: "Unknown", number: "?" } : { id: patient.id, name: patient.full_name, number: patient.number },
    encounter_id: inv.encounter_id ?? null,
    items: forList ? [] : inv.items.map(wireInvoiceLine),
    subtotal_paise: amounts.subtotal_paise,
    discount_paise: amounts.discount_paise,
    taxable_paise: amounts.taxable_paise,
    cgst_paise: amounts.cgst_paise,
    sgst_paise: amounts.sgst_paise,
    igst_paise: amounts.igst_paise,
    tax_paise: amounts.tax_paise,
    round_off_paise: amounts.round_off_paise,
    total_paise: amounts.total_paise,
    paid_paise: paidPaise,
    balance_paise: balance,
    payment_state: paymentState,
    methods: [...new Set(coveringPayments.map((p) => p.method))],
    notes: inv.notes ?? null,
    place_of_supply: inv.place_of_supply ?? null,
    doc_type: inv.status === "issued" ? "tax_invoice" : null,
    recipient: patient === undefined ? null : { name: patient.full_name, number: patient.number },
    supplier: clinic === undefined ? null : { name: clinic.name, legal_name: clinic.legal_name ?? null, gstin: clinic.gstin ?? null },
    replaces_invoice_id: inv.replaces_invoice_id ?? null,
    void_reason: inv.void_reason ?? null,
    voided_at: inv.voided_at ?? null,
    created_at: inv.created_at,
    issued_at: inv.issued_at ?? null,
    ...(inv.promo == null ? {} : { promo: { code_id: inv.promo.code_id, purpose: "patient_offer", status: "held", discount_paise: inv.promo.discount_paise } }),
  };
}

function wirePayment(p: FakePayment, state: Fixtures): C.Payment {
  const allocated = p.allocations.reduce((sum, a) => sum + a.amount_paise, 0);
  return {
    id: p.id,
    number: p.number,
    status: p.status,
    patient: patientRefFor(state, p.patient_id),
    method: p.method,
    amount_paise: p.amount_paise,
    allocated_paise: allocated,
    unallocated_paise: p.amount_paise - allocated,
    allocations: p.allocations.map((a) => ({ invoice_id: a.invoice_id, amount_paise: a.amount_paise })),
    reference: p.reference ?? null,
    received_at: p.received_at,
    void_reason: p.void_reason ?? null,
    attachment_id: p.attachment_id ?? null,
  };
}

function nextInvoiceNumber(state: Fixtures, clinic: FakeClinic): string {
  const count = state.invoices.filter((i) => i.clinic_id === clinic.id && i.number != null).length;
  return `${clinic.number_prefix}/26-27/${String(count + 1).padStart(6, "0")}`;
}

function nextReceiptNumber(state: Fixtures, clinic: FakeClinic): string {
  const count = state.payments.filter((p) => p.clinic_id === clinic.id).length;
  return `RC/26-27/${String(count + 1).padStart(6, "0")}`;
}

function nextPrescriptionNumber(state: Fixtures, clinic: FakeClinic): string {
  const count = state.prescriptions.filter((p) => p.clinic_id === clinic.id && p.number != null).length;
  return `RX-${String(count + 1)}`;
}

/** What a queue token may become next. */
const queueMoves: Record<C.QueueTokenStatus, C.QueueTokenStatus[]> = {
  waiting: ["called", "in_chair", "done", "left"],
  called: ["in_chair", "done", "left"],
  in_chair: ["ready_to_bill", "done"],
  ready_to_bill: ["done"],
  done: [],
  left: [],
};

/** The Monday on or before a `YYYY-MM-DD` day. */
function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return dateOnly(new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000));
}

function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function eachDate(from: string, to: string): string[] {
  const dates: string[] = [];
  let cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor.getTime() <= end.getTime()) {
    dates.push(dateOnly(cursor));
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return dates;
}

function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  return dateOnly(new Date(d.getTime() - diff * 86_400_000));
}

const METHODS = ["cash", "upi", "card", "bank"] as const;

/** Every method with what came in by it, zero when nothing did. */
function amountsByMethod(payments: readonly FakePayment[]): C.MethodAmountItem[] {
  return METHODS.map((method) => {
    const mine = payments.filter((p) => p.method === method);
    return { method, amount_paise: mine.reduce((sum, p) => sum + p.amount_paise, 0), payments: mine.length };
  });
}

function buildDayTotals(payments: readonly FakePayment[], from: string, to: string): C.DayTotal[] {
  return eachDate(from, to).map((date) => {
    const dayPayments = payments.filter((p) => p.received_at.slice(0, 10) === date);
    return { date, amount_paise: dayPayments.reduce((sum, p) => sum + p.amount_paise, 0), payments: dayPayments.length, by_method: amountsByMethod(dayPayments) };
  });
}

function buildWeekTotals(payments: readonly FakePayment[], from: string, to: string): C.DayTotal[] {
  const weeks = new Map<string, { amount: number; count: number; paid: FakePayment[] }>();
  for (const date of eachDate(from, to)) {
    const key = weekStart(date);
    if (!weeks.has(key)) {
      weeks.set(key, { amount: 0, count: 0, paid: [] });
    }
  }
  for (const p of payments) {
    const key = weekStart(p.received_at.slice(0, 10));
    const bucket = weeks.get(key) ?? { amount: 0, count: 0, paid: [] };
    bucket.amount += p.amount_paise;
    bucket.count += 1;
    bucket.paid.push(p);
    weeks.set(key, bucket);
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, amount_paise: v.amount, payments: v.count, by_method: amountsByMethod(v.paid) }));
}

function buildMethodTotals(payments: readonly FakePayment[]): C.MethodTotal[] {
  const total = payments.reduce((sum, p) => sum + p.amount_paise, 0);
  const byMethod = new Map<string, { amount: number; count: number }>();
  for (const p of payments) {
    const bucket = byMethod.get(p.method) ?? { amount: 0, count: 0 };
    bucket.amount += p.amount_paise;
    bucket.count += 1;
    byMethod.set(p.method, bucket);
  }
  return [...byMethod.entries()].map(([method, v]) => ({
    method,
    amount_paise: v.amount,
    payments: v.count,
    share_bps: total === 0 ? 0 : Math.round((v.amount / total) * 10_000),
  }));
}

function buildRevenueMix(invoices: readonly FakeInvoice[], priceItems: readonly FakePriceItem[]): C.MixItem[] {
  const total = invoices.reduce((sum, i) => sum + computeInvoiceAmounts(i.items).total_paise, 0);
  const byCategory = new Map<string, number>();
  for (const invoice of invoices) {
    for (const line of invoice.items) {
      const category = (line.price_item_id == null ? undefined : priceItems.find((p) => p.id === line.price_item_id)?.category) ?? "other";
      byCategory.set(category, (byCategory.get(category) ?? 0) + line.total_paise);
    }
  }
  return [...byCategory.entries()].map(([category, amount]) => ({
    category,
    amount_paise: amount,
    share_bps: total === 0 ? 0 : Math.round((amount / total) * 10_000),
  }));
}

function agingBucketFor(ageDays: number): "0_30" | "31_60" | "61_90" | "90_plus" {
  if (ageDays <= 30) return "0_30";
  if (ageDays <= 60) return "31_60";
  if (ageDays <= 90) return "61_90";
  return "90_plus";
}

/** Issued bills with a balance, for both the pending report and Today's money. */
function pendingItemsFor(state: Fixtures, clinicId: string, now: Date): (C.PendingItem & { ageDays: number; bucket: "0_30" | "31_60" | "61_90" | "90_plus" })[] {
  return state.invoices
    .filter((i) => i.clinic_id === clinicId && i.status === "issued")
    .map((invoice) => {
      const wired = wireInvoice(invoice, state, false);
      const issuedAt = invoice.issued_at ?? invoice.created_at;
      const ageDays = Math.max(0, Math.floor((now.getTime() - new Date(issuedAt).getTime()) / 86_400_000));
      const bucket = agingBucketFor(ageDays);
      return {
        invoice_id: invoice.id,
        number: invoice.number ?? null,
        patient: wired.patient,
        total_paise: wired.total_paise,
        paid_paise: wired.paid_paise,
        balance_paise: wired.balance_paise,
        issued_at: invoice.issued_at ?? null,
        age_days: ageDays,
        bucket,
        ageDays,
      };
    })
    .filter((item) => item.balance_paise > 0);
}

// Prescriptions -----------------------------------------------------------------------------------

function wireRxItem(i: FakeRxItem): C.RxItem {
  return {
    drug_id: i.drug_id ?? null,
    drug_name: i.drug_name ?? null,
    form: i.form ?? null,
    strength: i.strength ?? null,
    dose: i.dose ?? null,
    frequency: i.frequency ?? null,
    timing: i.timing ?? null,
    duration_days: i.duration_days ?? null,
    instructions: i.instructions ?? null,
  };
}

function wireAlert(a: FakeAlert): C.Alert {
  return {
    kind: a.kind,
    severity: a.severity,
    message: a.message,
    line_no: a.line_no ?? null,
    action: a.action ?? null,
    override_reason: a.override_reason ?? null,
  };
}

function buildRxItems(items: readonly C.RxItem[]): { items: FakeRxItem[] } | { error: Outcome } {
  const built: FakeRxItem[] = [];
  for (const item of items) {
    if ((item.drug_id == null || item.drug_id === "") && (item.drug_name == null || item.drug_name.trim() === "")) {
      return { error: invalid("items", "give a catalogue drug or a free-text name") };
    }
    built.push({
      drug_id: item.drug_id ?? null,
      drug_name: item.drug_name ?? null,
      form: item.form ?? null,
      strength: item.strength ?? null,
      dose: item.dose ?? null,
      frequency: item.frequency ?? null,
      timing: item.timing ?? null,
      duration_days: item.duration_days ?? null,
      instructions: item.instructions ?? null,
    });
  }
  return { items: built };
}

/** A few allergy classes and the medicines in them, so the fake meets a penicillin allergy in
 * "Amoxicillin + Clavulanic acid" as the API's catalogue does. */
const ALLERGY_CLASSES: Record<string, readonly string[]> = {
  penicillin: ["amoxicillin", "amoxycillin", "ampicillin", "augmentin", "cloxacillin"],
  nsaid: ["aceclofenac", "diclofenac", "ibuprofen", "ketorolac", "naproxen"],
};

/** Matches a prescription's medicines against the patient's active allergies, by substance text
 * or class. */
function findAllergyAlerts(
  state: Fixtures,
  patientId: string,
  clinicId: string,
  items: readonly FakeRxItem[],
  drugs: readonly FakeDrug[],
): FakeAlert[] {
  const allergies = state.allergies.filter((a) => a.patient_id === patientId && a.clinic_id === clinicId && a.status === "active");
  if (allergies.length === 0) {
    return [];
  }
  const alerts: FakeAlert[] = [];
  items.forEach((item, index) => {
    const catalog = item.drug_id == null ? undefined : drugs.find((d) => d.id === item.drug_id);
    const names = [item.drug_name, catalog?.generic_name, catalog?.brand_name]
      .filter((n): n is string => n != null && n !== "")
      .map((n) => n.toLowerCase());
    for (const allergy of allergies) {
      const substance = allergy.substance.toLowerCase();
      const members = ALLERGY_CLASSES[substance] ?? [];
      if (names.some((name) => name.includes(substance) || substance.includes(name) || members.some((m) => name.includes(m)))) {
        alerts.push({
          kind: "allergy",
          severity: allergy.severity === "severe" ? "serious" : allergy.severity === "moderate" ? "caution" : "info",
          message: `${item.drug_name ?? catalog?.generic_name ?? "This medicine"} may conflict with a recorded allergy to ${allergy.substance}.`,
          line_no: index + 1,
        });
      }
    }
  });
  return alerts;
}

function buildPrintData(rx: FakePrescription, state: Fixtures): C.PrintData {
  const clinic = state.clinics.find((c) => c.id === rx.clinic_id);
  const patient = state.patients.find((p) => p.id === rx.patient_id);
  const membership = rx.issued_by_membership_id == null ? undefined : state.memberships.find((m) => m.id === rx.issued_by_membership_id);
  const practitioner = membership === undefined ? undefined : state.practitioners.find((pr) => pr.membership_id === membership.id);
  const doctorUser = membership === undefined ? undefined : state.users.find((u) => u.id === membership.user_id);
  return {
    letterhead: {
      name: clinic?.name ?? "",
      legal_name: clinic?.legal_name ?? null,
      gstin: clinic?.gstin ?? null,
      address: { ...(clinic?.address ?? {}) },
      phone: clinic?.phone ?? null,
      brand: clinic?.branding.brand ?? "#14a89a",
    },
    doctor: { display_name: practitioner?.display_name ?? doctorUser?.display_name ?? null, registration_number: practitioner?.registration_number ?? null },
    patient:
      patient === undefined
        ? {}
        : { name: patient.full_name, number: patient.number, age_years: ageYears(patient.date_of_birth, new Date()), sex: patient.sex },
    footer: clinic?.prescription_footer ?? null,
    verify_path: `/verify/prescriptions/${rx.verify_token ?? ""}`,
    brand_line: "Prescribed with Aarogyam",
  };
}

function wirePrescription(rx: FakePrescription, state: Fixtures): C.Prescription {
  return {
    id: rx.id,
    status: rx.status,
    number: rx.number ?? null,
    patient: patientRefFor(state, rx.patient_id),
    encounter_id: rx.encounter_id ?? null,
    diagnosis_text: rx.diagnosis_text ?? null,
    items: rx.items.map(wireRxItem),
    advice: rx.advice ?? null,
    follow_up_on: rx.follow_up_on ?? null,
    language: rx.language,
    alerts: rx.alerts.map(wireAlert),
    override_reason: rx.override_reason ?? null,
    supersedes_id: rx.supersedes_id ?? null,
    superseded_by: rx.superseded_by ?? null,
    cancel_reason: rx.cancel_reason ?? null,
    cancelled_at: rx.cancelled_at ?? null,
    created_at: rx.created_at,
    issued_at: rx.issued_at ?? null,
    print: rx.status === "issued" ? buildPrintData(rx, state) : null,
  };
}

type FakeMessagePrefs = NonNullable<Fixtures["messagePrefs"]>[string];

/** Whether a name is one of the message's sections. */
const isSection = (name: string): boolean => S.MESSAGE_SECTIONS.some((section) => section === name);

/** The member's message ticks and hand-off count, made on first use (every section until saved). */
function memberPrefs(state: Fixtures, membershipId: string): FakeMessagePrefs {
  state.messagePrefs ??= {};
  return (state.messagePrefs[membershipId] ??= { sections: null, handoffs: 0, handoff_days: 0, last_handoff_on: null });
}

const UI_STYLES: readonly string[] = ["story", "painted", "xray", "smile3d", "face"];
const UI_VIEWS: readonly string[] = ["page", "popup", "story"];

/** The member's saved screen choices, defaults filled in (an unknown stored value reads as the default). */
function wireUiPrefs(row: { present_style: string | null; history_view: string | null } | undefined): C.UiPrefs {
  const pick = (options: readonly string[], value: string | null | undefined) => (value != null && options.includes(value) ? value : (options[0] ?? ""));
  return { present_style: pick(UI_STYLES, row?.present_style), history_view: pick(UI_VIEWS, row?.history_view) };
}

function wirePrefs(prefs: FakeMessagePrefs): C.MessagePrefs {
  return {
    sections: prefs.sections ?? [...S.MESSAGE_SECTIONS],
    handoffs: prefs.handoffs,
    handoff_days: prefs.handoff_days,
    last_handoff_on: prefs.last_handoff_on,
  };
}

/** The fake's visit summary: Done always, Care at home when ticked (no ticks = every section). */
function fakeSummaryText(clinic: string, visitNumber: string, url: string, pin: string, sections: readonly string[] | null | undefined): string {
  const has = (s: string) => sections == null || sections.includes(s);
  const blocks = [`Hello from ${clinic}! 😊`, `✅ *Done today*\n${has("done") ? `Visit ${visitNumber}` : "Visit today"}`];
  if (has("care")) {
    blocks.push("🏠 *Care at home*\n• Brush twice a day");
  }
  blocks.push(`Your visit summary: ${url}\nPIN: ${pin}\nThis link opens your health record. Please don't forward it.`);
  return blocks.join("\n\n");
}
