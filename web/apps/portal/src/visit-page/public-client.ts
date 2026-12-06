/**
 * The visit page's own API calls: plain `fetch` and hand-checked shapes, not the portal's API
 * client, which brings every schema and zod along. Patients open this page on slow phones, so
 * the whole entry stays small (see `scripts/check-shared-size.mjs`). Public routes only; the
 * token is the only credential (visit links have no PIN).
 */
import type { MouthSnapshot } from "@aarogyam/api-client";

import { parseChart } from "./chart.js";

/** What `GET /api/v1/shared/{token}` says about a link before it is opened. */
export interface LinkPreview {
  readonly resource: string;
  readonly state: string;
  readonly clinicName: string;
  readonly expiresAt: string;
}

/** One thing done today. */
export interface Treatment {
  readonly name: string;
  readonly tooth?: number | null;
}

/** One planned treatment, with the doctor's estimate when the clinic shows estimates. */
export interface PlanItem {
  readonly id: string;
  readonly name: string;
  readonly tooth?: number | null;
  readonly estimatePaise?: number | null;
}

/** One medicine line as prescribed. */
export interface Medicine {
  readonly name: string;
  readonly strength?: string | null;
  readonly form?: string | null;
  readonly dose?: string | null;
  readonly frequency?: string | null;
  readonly timing?: string | null;
  readonly durationDays?: number | null;
  readonly instructions?: string | null;
}

/** Public clinic branding from `GET /api/v1/shared/{token}/letterhead`. No PHI. */
export interface ClinicBrand {
  readonly logoUrl?: string | null;
  readonly brandColor?: string | null;
  readonly tagline?: string | null;
  readonly address?: string | null;
  readonly timings?: string | null;
  readonly doctors: readonly {
    readonly name: string;
    readonly qualifications?: string | null;
    readonly registrationNumber?: string | null;
    readonly specialty?: string | null;
  }[];
}

/** Care at home after one kind of treatment. */
export interface Aftercare {
  readonly key: string;
  readonly title: string;
  readonly steps: readonly string[];
  readonly callIf?: string | null;
}

/** One option the doctor ticked to send. A price only when the clinic shows prices. */
export interface DiscussedOption {
  readonly label: string;
  readonly summary: string;
  readonly looksLike: string;
  readonly comfort: string;
  readonly material?: string | null;
  readonly preferred: boolean;
  readonly fromPaise?: number | null;
}

/** A ticked "Options we discussed" row. */
export interface Discussed {
  readonly tooth?: number | null;
  readonly title: string;
  readonly options: readonly DiscussedOption[];
}

/** One of the patient's live offers or rewards. */
export interface Offer {
  readonly code: string;
  readonly words?: string | null;
  readonly target?: string | null;
  readonly validTo: string;
}

/** The patient's referral code and the text to share with a friend. */
export interface Referral {
  readonly code: string;
  readonly words?: string | null;
  readonly validTo: string;
  readonly shareText?: string | null;
}

/** The visit as the patient may see it. Fields after `expiresAt` arrive with newer servers. */
export interface Visit {
  readonly clinicName: string;
  readonly patientName: string;
  readonly visitNumber: string;
  readonly visitedOn: string;
  readonly doctorName?: string | null;
  readonly treatments: readonly Treatment[];
  readonly followUpOn?: string | null;
  readonly nextBookedAt?: string | null;
  readonly bookingHost?: string | null;
  readonly bookingPath?: string | null;
  readonly expiresAt: string;
  readonly chiefComplaint?: string | null;
  readonly plan: readonly PlanItem[];
  readonly medicines: readonly Medicine[];
  readonly aftercare: readonly Aftercare[];
  readonly clinicPhone?: string | null;
  readonly practitionerId?: string | null;
  /** The mouth snapshot (design §1.12); older servers leave it out. */
  readonly chart?: MouthSnapshot | undefined;
  /** Options the doctor ticked for the patient; older servers leave it out. */
  readonly discussed: readonly Discussed[];
  /** Live offers and rewards; older servers leave it out. */
  readonly offers: readonly Offer[];
  readonly referral?: Referral | undefined;
  /** Today's bill, line by line; left out when the visit has none, and by older servers. */
  readonly bill?: Bill | undefined;
}

export interface BillLine {
  readonly description: string;
  readonly tooth: number | null;
  readonly quantity: number;
  readonly amountPaise: number;
}

export interface Bill {
  /** `draft` while the clinic may still change it, else `issued`. */
  readonly status: string;
  readonly number: string | null;
  readonly lines: readonly BillLine[];
  readonly totalPaise: number;
  readonly subtotalPaise?: number | null;
  readonly discountPaise?: number | null;
  readonly taxPaise?: number | null;
  readonly paidPaise: number;
  readonly balancePaise: number;
}

/** Why a call failed, in the terms the page shows. */
export type Failure =
  | { readonly kind: "locked" }
  | { readonly kind: "expired" }
  | { readonly kind: "missing" }
  | { readonly kind: "offline" };

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: Failure };

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const optText = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const optNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);

function failureFor(status: number): Failure {
  switch (status) {
    case 423:
      return { kind: "locked" };
    case 410:
      return { kind: "expired" };
    default:
      return { kind: "missing" };
  }
}

async function call(path: string, init?: RequestInit): Promise<Result<unknown>> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "omit", cache: "no-store", ...init });
  } catch {
    return { ok: false, failure: { kind: "offline" } };
  }
  const body: unknown = await response.json().catch(() => undefined);
  return response.ok ? { ok: true, value: body } : { ok: false, failure: failureFor(response.status) };
}

const linkPath = (token: string) => `/api/v1/shared/${encodeURIComponent(token)}`;

/** The link's kind and state, before it is opened. */
export async function previewLink(token: string): Promise<Result<LinkPreview>> {
  const result = await call(linkPath(token));
  if (!result.ok) return result;
  const body = result.value;
  const resource = isObject(body) ? text(body["resource"]) : undefined;
  if (!isObject(body) || resource === undefined) return { ok: false, failure: { kind: "missing" } };
  return {
    ok: true,
    value: {
      resource,
      state: text(body["state"]) ?? "active",
      clinicName: text(body["clinic_name"]) ?? "",
      expiresAt: text(body["expires_at"]) ?? "",
    },
  };
}

function billOf(body: unknown): { bill?: Bill } {
  if (!isObject(body)) return {};
  const status = text(body["status"]);
  const totalPaise = optNumber(body["total_paise"]);
  if (status === undefined || totalPaise === null) return {};
  return {
    bill: {
      status,
      number: optText(body["number"]),
      lines: list(body["lines"]).flatMap((line) => {
        const description = text(line["description"]);
        const amountPaise = optNumber(line["amount_paise"]);
        return description === undefined || amountPaise === null
          ? []
          : [{ description, tooth: optNumber(line["tooth"]), quantity: optNumber(line["quantity"]) ?? 1, amountPaise }];
      }),
      totalPaise,
      subtotalPaise: optNumber(body["subtotal_paise"]),
      discountPaise: optNumber(body["discount_paise"]),
      taxPaise: optNumber(body["tax_paise"]),
      paidPaise: optNumber(body["paid_paise"]) ?? 0,
      balancePaise: optNumber(body["balance_paise"]) ?? 0,
    },
  };
}

function chartOf(body: unknown): { chart?: MouthSnapshot } {
  const chart = parseChart(body);
  return chart === undefined ? {} : { chart };
}

function referralOf(value: unknown): { referral: Referral } | Record<string, never> {
  if (!isObject(value)) return {};
  const code = text(value["code"]);
  const validTo = text(value["valid_to"]);
  if (code === undefined || validTo === undefined) return {};
  return { referral: { code, validTo, words: optText(value["words"]), shareText: optText(value["share_text"]) } };
}

/** Reads a visit summary response; unknown or missing optional parts become empty. */
export function parseVisit(body: unknown): Visit | undefined {
  if (!isObject(body)) return undefined;
  const clinicName = text(body["clinic_name"]);
  const patientName = text(body["patient_name"]);
  const visitNumber = text(body["visit_number"]);
  const visitedOn = text(body["visited_on"]);
  const expiresAt = text(body["expires_at"]);
  if (clinicName === undefined || patientName === undefined || visitNumber === undefined || visitedOn === undefined || expiresAt === undefined) {
    return undefined;
  }
  return {
    clinicName,
    patientName,
    visitNumber,
    visitedOn,
    expiresAt,
    doctorName: optText(body["doctor_name"]),
    followUpOn: optText(body["follow_up_on"]),
    nextBookedAt: optText(body["next_booked_at"]),
    bookingHost: optText(body["booking_host"]),
    bookingPath: optText(body["booking_path"]),
    chiefComplaint: optText(body["chief_complaint"]),
    clinicPhone: optText(body["clinic_phone"]),
    practitionerId: optText(body["practitioner_id"]),
    ...chartOf(body["chart"]),
    ...billOf(body["bill"]),
    offers: list(body["offer"]).flatMap((row) => {
      const code = text(row["code"]);
      const validTo = text(row["valid_to"]);
      return code === undefined || validTo === undefined ? [] : [{ code, validTo, words: optText(row["words"]), target: optText(row["target"]) }];
    }),
    ...referralOf(body["referral"]),
    discussed: list(body["discussed"]).flatMap((row) => {
      const title = text(row["title"]);
      const options = list(row["options"]).flatMap((o) => {
        const label = text(o["label"]);
        if (label === undefined) return [];
        return [
          {
            label,
            summary: text(o["summary"]) ?? "",
            looksLike: text(o["looks_like"]) ?? "",
            comfort: text(o["comfort"]) ?? "",
            material: optText(o["material"]),
            preferred: o["preferred"] === true,
            fromPaise: optNumber(o["from_paise"]),
          },
        ];
      });
      return title === undefined || options.length === 0 ? [] : [{ tooth: optNumber(row["tooth"]), title, options }];
    }),
    treatments: list(body["treatments"]).flatMap((item) => {
      const name = text(item["name"]);
      return name === undefined ? [] : [{ name, tooth: optNumber(item["tooth"]) }];
    }),
    plan: list(body["plan"]).flatMap((item) => {
      const id = text(item["id"]);
      const name = text(item["name"]);
      return id === undefined || name === undefined ? [] : [{ id, name, tooth: optNumber(item["tooth"]), estimatePaise: optNumber(item["estimate_paise"]) }];
    }),
    medicines: list(body["medicines"]).flatMap((item) => {
      const name = text(item["generic"]) ?? text(item["name"]);
      return name === undefined
        ? []
        : [
            {
              name,
              strength: optText(item["strength"]),
              form: optText(item["form"]),
              dose: optText(item["dose"]),
              frequency: optText(item["frequency"]),
              timing: optText(item["timing"]),
              durationDays: optNumber(item["duration_days"]),
              instructions: optText(item["instructions"]),
            },
          ];
    }),
    aftercare: list(body["aftercare"]).flatMap((item) => {
      const key = text(item["key"]);
      const title = text(item["title"]);
      const steps = Array.isArray(item["steps"]) ? item["steps"].filter((step): step is string => typeof step === "string") : [];
      return key === undefined || title === undefined ? [] : [{ key, title, steps, callIf: optText(item["call_if"]) }];
    }),
  };
}

/** The patient's answer to their plan. */
export type PlanChoice = "go_ahead" | "question";

/** The answer as the clinic saved it. */
export interface PlanAnswer {
  readonly choice: PlanChoice;
  readonly respondedAt: string;
}

/** Sends the answer to the plan. */
export async function answerPlan(token: string, choice: PlanChoice): Promise<Result<PlanAnswer>> {
  const result = await call(`${linkPath(token)}/plan-response`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ choice }),
  });
  if (!result.ok) return result;
  const body = result.value;
  const saved = isObject(body) ? text(body["choice"]) : undefined;
  return {
    ok: true,
    value: {
      choice: saved === "go_ahead" || saved === "question" ? saved : choice,
      respondedAt: isObject(body) ? (text(body["responded_at"]) ?? "") : "",
    },
  };
}

/** Opens the visit: a POST with no body and no PIN (the preview GET holds no data). */
export async function openVisit(token: string): Promise<Result<Visit>> {
  const result = await call(`${linkPath(token)}/visit`, { method: "POST" });
  if (!result.ok) return result;
  const visit = parseVisit(result.value);
  return visit === undefined ? { ok: false, failure: { kind: "missing" } } : { ok: true, value: visit };
}

/** Optional clinic branding (logo, colour, address, timings, doctor credentials); never blocks the page if absent. */
export async function fetchClinicBrand(token: string): Promise<ClinicBrand | undefined> {
  const result = await call(`${linkPath(token)}/letterhead`, { method: "GET" });
  if (!result.ok || !isObject(result.value)) return undefined;
  const body = result.value;
  const lh = isObject(body["letterhead"]) ? body["letterhead"] : undefined;
  const clinic = isObject(body["clinic"]) ? body["clinic"] : undefined;
  const addr = clinic !== undefined && isObject(clinic["address"]) ? clinic["address"] : undefined;
  const addressParts = addr === undefined
    ? []
    : [optText(addr["line1"]), optText(addr["line2"]), optText(addr["city"]), optText(addr["state"]), optText(addr["pincode"]) ?? optText(addr["postal_code"])].filter(
        (p): p is string => p !== null && p.trim() !== "",
      );
  const rawColor = (lh !== undefined ? optText(lh["accent"]) : null) ?? optText(body["brand"]);
  const safeColor = rawColor !== null && /^#[0-9a-f]{3,8}$/i.test(rawColor.trim()) ? rawColor.trim() : null;
  const doctors = list(body["doctors"]).flatMap((d) => {
    const name = text(d["name"]);
    return name === undefined
      ? []
      : [{ name, qualifications: optText(d["qualifications"]), registrationNumber: optText(d["registration_number"]), specialty: optText(d["specialty"]) }];
  });
  return {
    logoUrl: optText(body["logo_url"]),
    brandColor: safeColor,
    tagline: lh !== undefined ? optText(lh["tagline"]) : null,
    address: addressParts.length > 0 ? addressParts.join(", ") : null,
    timings: lh !== undefined ? optText(lh["timings"]) : null,
    doctors,
  };
}
