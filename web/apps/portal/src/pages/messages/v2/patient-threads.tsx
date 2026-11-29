import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";

import { randomUuid, unwrap, type PatientThread, type PatientThreadMessage } from "@aarogyam/api-client";
import { Button, ChatThread, Composer, Dialog, useToast, type ChatMessage as ThreadMessage } from "@sakalya/ui";

import { Empty, MkCard } from "../../../components/mk/index.js";
import { useClinic } from "../../../clinic.js";
import { PatientPicker } from "../../../components/patient-picker.js";
import { POLL_MS, usePatientThreads, why } from "./queries.js";

/** "99+" above 99. */
const badge = (n: number): string => (n > 99 ? "99+" : String(n));

/** Who the thread is with: the patient, else the WhatsApp profile name, else the number. */
export function threadTitle(t: PatientThread): string {
  return t.patient_name ?? t.contact_name ?? t.phone;
}

const KIND_LABEL: Record<string, string> = {
  image: "Photo",
  audio: "Voice note",
  video: "Video",
  document: "File",
  sticker: "Sticker",
  location: "Location",
  contacts: "Contact card",
  reaction: "Reaction",
};

function messageText(m: PatientThreadMessage): string {
  const kind = KIND_LABEL[m.content_kind];
  const body = m.body ?? "";
  const text = kind === undefined ? body || "Message" : body === "" ? `[${kind}]` : `[${kind}] ${body}`;
  if (m.direction !== "outbound") return text;
  const state =
    m.status === "skipped" ? `not sent${m.skip_reason == null ? "" : ` (${m.skip_reason.replaceAll("_", " ")})`}` : m.status === "failed" ? "failed" : m.delivery === "read" ? "read" : m.delivery === "delivered" ? "delivered" : m.status === "sent" ? "sent" : "queued";
  return `${text}\n(${state})`;
}

function timeLabel(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(d);
  return day(at) === day(new Date())
    ? new Intl.DateTimeFormat("en-IN", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(at)
    : new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "short" }).format(at);
}

/** Patients' WhatsApp conversations: the list (unread first), the open thread and a reply box. Needs `messages.send`. */
export function PatientThreadsCard() {
  const { access } = useClinic();
  const queryClient = useQueryClient();
  const threads = usePatientThreads(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const items = threads.data?.items ?? [];
  const open = items.find((t) => t.id === openId) ?? null;
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: ["messages", access.org_id, "patient-threads"] }), [queryClient, access.org_id]);

  return (
    <div className="ms-chat">
      <MkCard title="Patient conversations" hint="WhatsApp messages from patients">
        {threads.isPending ? <p className="mk-hint">Loading conversations…</p> : null}
        {threads.isError ? (
          <p role="alert" className="ms-error">
            Couldn't load patient conversations. {why(threads.error)}{" "}
            <button type="button" className="ms-link" onClick={() => { void threads.refetch(); }}>
              Try again
            </button>
          </p>
        ) : null}
        {threads.isSuccess && items.length === 0 ? <Empty title="No patient messages yet">When a patient writes to the clinic on WhatsApp, the conversation shows here.</Empty> : null}
        <ul className="ms-convs" aria-label="Patient conversations">
          {items.map((t) => (
            <li key={t.id}>
              <button type="button" className="ms-conv" aria-current={t.id === openId ? "true" : undefined} onClick={() => { setOpenId(t.id); }}>
                <span className="ms-thread-text">
                  <span className="ms-conv-title">{threadTitle(t)}</span>
                  <span className="ms-thread-sub">{t.patient_id == null ? "Not linked to a patient" : (t.last_body ?? t.patient_number ?? "")}</span>
                </span>
                {t.unread_count > 0 ? (
                  <span className="ms-unread" aria-label={`${String(t.unread_count)} unread`}>
                    {badge(t.unread_count)}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      </MkCard>

      {open === null ? (
        <MkCard title="Patient messages">
          <Empty title="Pick a conversation">Choose one on the left to read it and reply.</Empty>
        </MkCard>
      ) : (
        <Thread key={open.id} thread={open} onChange={refresh} />
      )}
    </div>
  );
}

function Thread({ thread, onChange }: { thread: PatientThread; onChange: () => Promise<unknown> }) {
  const { api, access, session } = useClinic();
  const queryClient = useQueryClient();
  const [sendError, setSendError] = useState<string | null>(null);
  const key = useMemo(() => ["messages", access.org_id, "patient-thread", thread.id], [access.org_id, thread.id]);
  const detail = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => unwrap(api.getPatientThread(thread.id, { signal })),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: POLL_MS,
  });

  // Opening a thread with unread messages reads it for the desk.
  const unread = thread.unread_count;
  useEffect(() => {
    if (unread === 0) return;
    void api.readPatientThread(thread.id).then(() => onChange());
  }, [api, thread.id, unread, onChange]);

  const send = useMutation({
    mutationFn: (body: string) => unwrap(api.replyPatientThread(thread.id, { body, client_id: randomUuid() })),
    onSuccess: (sent) => {
      setSendError(null);
      queryClient.setQueryData(key, sent);
      void onChange();
    },
    onError: (thrown) => {
      setSendError(why(thrown));
      void detail.refetch();
    },
  });

  const toast = useToast();
  const [linking, setLinking] = useState(false);
  const link = useMutation({
    mutationFn: (patientId: string) => unwrap(api.linkPatientThread(thread.id, { patient_id: patientId })),
    onSuccess: (linked) => {
      setLinking(false);
      setSendError(null);
      queryClient.setQueryData(key, linked);
      void onChange();
      toast.show({ title: "Conversation linked to the patient", tone: "success" });
    },
    onError: (thrown) => {
      setLinking(false);
      setSendError(why(thrown));
      void detail.refetch();
      void onChange();
    },
  });

  const { timezone } = session.clinic;
  const title = threadTitle(thread);
  const current = detail.data?.thread ?? thread;
  const shown = useMemo<ThreadMessage[]>(
    () =>
      (detail.data?.messages ?? []).map((m) => ({
        id: m.id,
        author: m.direction === "outbound" ? (m.sent_by_name ?? "Clinic") : title,
        text: messageText(m),
        time: timeLabel(m.sent_at, timezone),
        mine: m.direction === "outbound",
      })),
    [detail.data, title, timezone],
  );
  const hint = [thread.patient_number, thread.phone].filter((part) => part != null && part !== "").join(" · ");

  return (
    <MkCard title={title} hint={hint}>
      {detail.isPending ? <p className="mk-hint">Loading messages…</p> : null}
      {detail.isError ? (
        <p role="alert" className="ms-error">
          Couldn't load this conversation. {why(detail.error)}{" "}
          <button type="button" className="ms-link" onClick={() => { void detail.refetch(); }}>
            Try again
          </button>
        </p>
      ) : null}
      {detail.isSuccess ? <ChatThread label={`Messages with ${title}`} messages={shown} emptyText="No messages yet." height={360} labels={{ you: "Clinic" }} /> : null}
      {current.patient_id == null ? (
        <>
          <Button variant="secondary" onClick={() => { setLinking(true); }}>
            Link to patient
          </Button>
          <Dialog
            open={linking}
            onOpenChange={(next) => { if (!next) setLinking(false); }}
            title="Link to patient"
            description="Messages from this number will show on the patient. The number isn't copied to their record."
            footer={<Button variant="secondary" onClick={() => { setLinking(false); }}>Cancel</Button>}
          >
            <PatientPicker onChoose={(p) => { link.mutate(p.id); }} />
          </Dialog>
        </>
      ) : null}
      {sendError !== null ? <p role="alert" className="ms-error">{sendError}</p> : null}
      {current.can_reply ? (
        <Composer
          onSend={(text) => { send.mutate(text); }}
          disabled={!detail.isSuccess || send.isPending}
          maxLength={4096}
          placeholder={`Reply to ${title}`}
          labels={{ message: `Reply to ${title}`, send: "Send reply" }}
          className="ms-composer"
        />
      ) : (
        <p role="note" className="ms-note">
          {current.patient_id == null
            ? "This number isn't linked to a patient. Link it to a patient to reply here."
            : "The patient last wrote over 24 hours ago, so WhatsApp allows only an approved template. Send one from the Patients tab."}
        </p>
      )}
    </MkCard>
  );
}
