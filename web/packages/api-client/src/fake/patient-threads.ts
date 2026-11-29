/**
 * The fake of patients' WhatsApp conversations (BK-8) with the real API's rules: unread first,
 * a free-form reply only within 24 hours of the patient's last message (`409 window_closed`) and
 * only when a patient is linked (`409 thread_unmatched`), a repeated `client_id` queues nothing
 * twice. Each clinic gets two demo threads on first look: one with a patient who wrote an hour
 * ago, and an unmatched number that wrote two days ago.
 */

import type * as C from "../contract.js";
import type { FakeMembership, FakePatient, FakeUser } from "./fixtures.js";
import { Refusal, type Who } from "./messaging.js";

export interface FakePatientThread {
  id: string;
  clinic_id: string;
  phone: string;
  patient_id: string | null;
  contact_name: string | null;
  last_inbound_at: string | null;
  last_message_at: string;
  unread_count: number;
  messages: (C.PatientThreadMessage & { client_id?: string })[];
}

export interface ThreadStore {
  patients: FakePatient[];
  memberships: FakeMembership[];
  users: FakeUser[];
  patientThreads?: FakePatientThread[];
  patientThreadsSeeded?: string[];
  chatSeq?: number;
}

const WINDOW_MS = 24 * 60 * 60 * 1000;
const missing = new Refusal(404, "not_found", "Not found.");
const iso = (at: number) => new Date(at).toISOString();

function nextId(state: ThreadStore, prefix: string): string {
  state.chatSeq = (state.chatSeq ?? 0) + 1;
  return `${prefix}-0000-7000-8000-${state.chatSeq.toString(16).padStart(12, "0")}`;
}

function seed(state: ThreadStore, who: Who, now: Date) {
  const seeded = (state.patientThreadsSeeded ??= []);
  if (seeded.includes(who.clinic_id)) return;
  seeded.push(who.clinic_id);
  const threads = (state.patientThreads ??= []);
  const patient = state.patients.find((p) => p.clinic_id === who.clinic_id && p.status === "active");
  const t = now.getTime();
  if (patient !== undefined) {
    threads.push({
      id: nextId(state, "0d000001"),
      clinic_id: who.clinic_id,
      phone: patient.phone ?? "+919876500001",
      patient_id: patient.id,
      contact_name: patient.full_name,
      last_inbound_at: iso(t - 60 * 60 * 1000),
      last_message_at: iso(t - 60 * 60 * 1000),
      unread_count: 2,
      messages: [
        { id: nextId(state, "0d100001"), direction: "inbound", content_kind: "text", body: "Hello, is the clinic open on Sunday?", sent_at: iso(t - 70 * 60 * 1000) },
        { id: nextId(state, "0d100001"), direction: "inbound", content_kind: "text", body: "I would like to come in the morning.", sent_at: iso(t - 60 * 60 * 1000) },
      ],
    });
  }
  threads.push({
    id: nextId(state, "0d000001"),
    clinic_id: who.clinic_id,
    phone: "+919000000042",
    patient_id: null,
    contact_name: "Ravi",
    last_inbound_at: iso(t - 2 * WINDOW_MS),
    last_message_at: iso(t - 2 * WINDOW_MS),
    unread_count: 0,
    messages: [{ id: nextId(state, "0d100001"), direction: "inbound", content_kind: "text", body: "Do you do braces?", sent_at: iso(t - 2 * WINDOW_MS) }],
  });
}

function wire(state: ThreadStore, thread: FakePatientThread, now: Date, list: boolean): C.PatientThread {
  const patient = thread.patient_id === null ? undefined : state.patients.find((p) => p.id === thread.patient_id);
  const until = thread.last_inbound_at === null ? null : Date.parse(thread.last_inbound_at) + WINDOW_MS;
  const last = thread.messages.at(-1);
  return {
    id: thread.id,
    phone: thread.phone,
    patient_id: thread.patient_id,
    patient_name: patient?.full_name ?? null,
    patient_number: patient?.number ?? null,
    contact_name: thread.contact_name,
    unread_count: thread.unread_count,
    last_message_at: thread.last_message_at,
    last_inbound_at: thread.last_inbound_at,
    reply_open_until: until === null ? null : iso(until),
    can_reply: thread.patient_id !== null && until !== null && now.getTime() < until,
    ...(list && last !== undefined ? { last_body: last.body?.slice(0, 120) ?? null, last_direction: last.direction, last_content_kind: last.content_kind } : {}),
  };
}

const find = (state: ThreadStore, who: Who, id: string) => (state.patientThreads ?? []).find((t) => t.id === id && t.clinic_id === who.clinic_id);
const strip = (message: C.PatientThreadMessage & { client_id?: string }): C.PatientThreadMessage => {
  const shown = { ...message };
  delete shown.client_id;
  return shown;
};
const detail = (state: ThreadStore, thread: FakePatientThread, now: Date): C.PatientThreadDetail => ({
  thread: wire(state, thread, now, false),
  messages: thread.messages.slice(-200).map(strip),
});

export function listPatientThreads(state: ThreadStore, who: Who, now: Date): C.PatientThreadList {
  seed(state, who, now);
  const items = (state.patientThreads ?? [])
    .filter((t) => t.clinic_id === who.clinic_id)
    .sort((a, b) => Number(b.unread_count > 0) - Number(a.unread_count > 0) || b.last_message_at.localeCompare(a.last_message_at))
    .slice(0, 100)
    .map((t) => wire(state, t, now, true));
  return { items, unread_threads: items.filter((t) => t.unread_count > 0).length };
}

export function getPatientThread(state: ThreadStore, who: Who, id: string, now: Date): C.PatientThreadDetail | Refusal {
  seed(state, who, now);
  const thread = find(state, who, id);
  return thread === undefined ? missing : detail(state, thread, now);
}

export function linkPatientThread(state: ThreadStore, who: Who, id: string, input: C.LinkPatientThread, now: Date): C.PatientThreadDetail | Refusal {
  seed(state, who, now);
  const thread = find(state, who, id);
  if (thread === undefined) return missing;
  if (thread.patient_id !== null) return new Refusal(409, "already_linked", "this conversation is already linked to a patient");
  if (!state.patients.some((p) => p.id === input.patient_id && p.clinic_id === who.clinic_id)) return missing;
  thread.patient_id = input.patient_id;
  return detail(state, thread, now);
}

export function readPatientThread(state: ThreadStore, who: Who, id: string, now: Date): null | Refusal {
  seed(state, who, now);
  const thread = find(state, who, id);
  if (thread === undefined) return missing;
  thread.unread_count = 0;
  return null;
}

export function replyPatientThread(state: ThreadStore, who: Who, id: string, input: C.NewPatientThreadReply, now: Date): C.PatientThreadDetail | Refusal {
  seed(state, who, now);
  const thread = find(state, who, id);
  if (thread === undefined) return missing;
  const body = input.body.trim();
  if (body === "" || Array.from(body).length > 4096) return new Refusal(400, "invalid_request", "body: must be 1 to 4096 characters");
  if (thread.messages.some((m) => m.client_id === input.client_id)) return detail(state, thread, now);
  if (thread.patient_id === null) return new Refusal(409, "thread_unmatched", "this conversation isn't linked to a patient: register the patient with this number first");
  const until = thread.last_inbound_at === null ? 0 : Date.parse(thread.last_inbound_at) + WINDOW_MS;
  if (now.getTime() >= until) return new Refusal(409, "window_closed", "the patient last wrote over 24 hours ago: send an approved template instead");
  const membership = state.memberships.find((m) => m.id === who.membership_id);
  const name = state.users.find((u) => u.id === membership?.user_id)?.display_name ?? null;
  thread.messages.push({ id: nextId(state, "0d100001"), direction: "outbound", content_kind: "text", body, sent_at: now.toISOString(), sent_by_name: name, status: "queued", client_id: input.client_id });
  thread.last_message_at = now.toISOString();
  thread.unread_count = 0;
  return detail(state, thread, now);
}
