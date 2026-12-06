/**
 * The blocks of the new Patient 360. Each one composes what the portal already has (the chart and tooth panel, quick
 * picks, voice recorder, prescription editor, plans, consent, files, notes) and none re-implements it. The three
 * layouts arrange the same blocks, so they always show the same data.
 */
import { FileText, Mic, Pause, Play, Share2, Square } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { addressLine } from "./patient-facts.js";
import { useShowMoney } from "../../today/v2/money.js";

import { apiErrorOf, type Patient } from "@aarogyam/api-client";
import { ApiErrorNotice, formatDate, formatDateTime, formatRupees } from "@aarogyam/app-kit";
import { Button, Field, Select, TextArea, TextInput, useToast } from "@sakalya/ui";

import { Empty, Tag, statusTone } from "../../../components/mk/index.js";
import { SkeletonRows } from "../../../components/skeleton-rows.js";
import { useClinic } from "../../../clinic.js";
import { languageLabel, formatPhone, maskEmail, maskPhone } from "../../../lib/patients.js";
import { DraftEditor, SentNotice, ShareDialog } from "../../prescriptions/prescription-page.js";
import { MedicineSets } from "../../prescriptions/medicine-sets.js";
import { usePrescriptions } from "../../prescriptions/queries.js";
import { TreatmentPlansCard } from "../../treatment-plans/treatment-plans-card.js";
import { ProceduresCard } from "../../visits/visit-page.js";
import { QuickPickBar } from "../../visits/quick-pick-bar.js";
import { DICTATION_LANGUAGES, NO_VOICE_TYPING, clock, type DictationLanguage } from "../../visits/voice/dictation.js";
import { ClinicalFlagsPanel } from "../clinical-flags-panel.js";
import { ConsentPanel } from "../consent-panel.js";
import { FilesPanel } from "../files-panel.js";
import { LabWorkPanel } from "../lab-work-panel.js";
import { NotesPanel } from "../notes-panel.js";
import { PatientAppCard } from "../patient-app-card.js";
import { CarePlan, Contact, Kv } from "../patient-page.js";
import { BillsPanel } from "../records-panels.js";
import { FOLLOW_UPS } from "./finish-visit.js";
import { FamilyBlock } from "./family-block.js";
import { GalleryBlock } from "./images.js";
import { Bento, CardTabs, Chip, Fold, type PillOption } from "./kit.js";
import { ToothChartBlock } from "./tooth-chart/tooth-block.js";
import { VitalsBlock } from "./vitals-block.js";
import { splitNote } from "./note-lines.js";
import { TranscriptLines, TypeNote } from "./visit-notes.js";
import { NOTE_SECTIONS, useVisitSession } from "./visit-session.js";
import { Phone, Mail } from "lucide-react";

/** Shown in place of a block that needs an open visit. The one Start visit button is in the bar at the top. */
export function StartVisitPrompt({ what }: { what: string }) {
  const session = useVisitSession();
  if (session.visitLoading) {
    return <SkeletonRows count={1} label="Loading the visit" />;
  }
  return (
    <p className="mk-hint" style={{ margin: 0 }}>
      {session.ended !== undefined || session.finishedVisit !== undefined ? "The visit has ended." : session.canWrite ? `Start a visit to ${what}.` : "There is no open visit."}
    </p>
  );
}

/** The odontogram with its tooth panel and record dialog. Append-only: a correction is a new entry that supersedes the old one. */
export function ToothBlock({ patientId }: { patientId: Patient["id"] }) {
  return <ToothChartBlock patientId={patientId} />;
}

/** Quick picks that add one-line complaints, findings and advice to the visit note. */
export function SaysBlock({ flat = false }: { flat?: boolean }) {
  const session = useVisitSession();
  return (
    <Bento flat={flat} title="What the patient says">
      {session.visit === undefined ? (
        <StartVisitPrompt what="take notes" />
      ) : !session.canWrite ? (
        <p className="mk-hint">You can read this visit's note but not change it.</p>
      ) : (
        <>
          <QuickPickBar patientId={session.patientId} visitId={session.visit.id} onPick={session.note.pick} />
          {session.error === undefined ? null : (
            <p role="alert" className="mk-hint" style={{ color: "var(--red)" }}>
              {session.error}
            </p>
          )}
        </>
      )}
    </Bento>
  );
}

/** Procedures done in this visit: record one, mark a planned one done. */
export function DoneTodayBlock() {
  const session = useVisitSession();
  if (session.visit === undefined || session.visitLoading) return null;
  return (
    <Bento flat title={session.procedures.length === 0 ? "Done today" : `Done today · ${String(session.procedures.length)}`}>
      <ProceduresCard visitId={session.visit.id} patientId={session.patientId} procedures={session.procedures} canWrite={session.canWrite} />
    </Bento>
  );
}

export { splitNote } from "./note-lines.js";

/** Throws away the note being recorded, after a second tap, so one slip doesn't lose it. */
function DiscardVoice({ disabled, onDiscard }: { disabled: boolean; onDiscard: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button
        variant="secondary"
        disabled={disabled}
        onClick={() => {
          setAsking(true);
        }}
      >
        Discard
      </Button>
    );
  }
  return (
    <span role="group" aria-label="Discard this voice note?" className="flex items-center gap-2">
      <span className="text-sm">Discard this voice note?</span>
      <Button
        variant="secondary"
        onClick={() => {
          setAsking(false);
          onDiscard();
        }}
      >
        Yes, discard
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          setAsking(false);
        }}
      >
        Keep
      </Button>
    </span>
  );
}

/** Today's notes: record voice notes (several per visit, each stamped with its start time) and see them together, in order. */
export function VoiceBlock({ flat = false, withPicks = false }: { flat?: boolean; /** Add the quick picks (complaints, findings, advice) below the recorder and today's note, so one section takes the whole note. */ withPicks?: boolean }) {
  const session = useVisitSession();
  const { visit, note, voice } = session;
  const parts = splitNote(note.values);
  const active = voice.phase === "recording" || voice.phase === "paused";
  return (
    <Bento flat={flat} title={flat ? "Notes" : "Today's notes"}>
      {visit === undefined ? (
        <StartVisitPrompt what="take notes" />
      ) : !session.canWrite ? (
        <p className="mk-hint">You can read this visit's note but not change it.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <section aria-label="Voice recorder" className="p360-voice">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Language" className="w-40">
                <Select
                  options={DICTATION_LANGUAGES.map((language) => ({ value: language.value, label: language.label }))}
                  value={voice.language}
                  disabled={voice.phase !== "idle"}
                  onValueChange={(next: DictationLanguage) => {
                    voice.setLanguage(next);
                  }}
                />
              </Field>
              {active ? (
                <>
                  {voice.phase === "recording" ? (
                    <Button variant="secondary" icon={<Pause aria-hidden="true" className="size-4" />} onClick={voice.pause}>
                      Pause
                    </Button>
                  ) : (
                    <Button variant="secondary" icon={<Play aria-hidden="true" className="size-4" />} onClick={voice.resume}>
                      Resume
                    </Button>
                  )}
                  <Button icon={<Square aria-hidden="true" className="size-4" />} disabled={voice.saving} onClick={voice.save}>
                    {voice.saving ? "Saving…" : "Save"}
                  </Button>
                  <DiscardVoice disabled={voice.saving} onDiscard={voice.discard} />
                </>
              ) : (
                <Button
                  icon={<Mic aria-hidden="true" className="size-4" />}
                  disabled={voice.phase === "starting" || voice.saving}
                  onClick={() => {
                    voice.start();
                  }}
                >
                  {voice.phase === "starting" ? "Opening the microphone…" : voice.saving ? "Saving…" : "Start speaking"}
                </Button>
              )}
            </div>
            {active || voice.saving ? (
              <p className="p360-voice-time" role="timer" aria-label="Recording time">
                {voice.phase === "paused" ? "Paused · " : "Recording · "}
                {clock(voice.seconds)}
              </p>
            ) : null}
            {voice.phase === "paused" ? (
              <Field label="Transcript" hint="Fix any words before you save. Resume adds to the end.">
                <TextArea
                  rows={4}
                  value={voice.transcript}
                  placeholder="Nothing dictated yet. Type the note, or resume speaking."
                  onChange={(event) => {
                    voice.editTranscript(event.target.value);
                  }}
                />
              </Field>
            ) : active || voice.transcript !== "" ? (
              <p className="p360-transcript" aria-label="Live transcript" aria-live="polite">
                {voice.transcript}
                {voice.interim === "" ? null : <span className="p360-interim"> {voice.interim}</span>}
                {voice.transcript === "" && voice.interim === "" ? (
                  <span className="mk-hint" style={{ margin: 0 }}>
                    {voice.dictationSupported ? "Listening…" : "Recording the audio only."}
                  </span>
                ) : null}
              </p>
            ) : null}
            {voice.error === undefined ? null : (
              <p role="alert" className="mk-hint" style={{ color: "var(--red)", margin: 0 }}>
                {voice.error}
              </p>
            )}
            {!voice.dictationSupported ? (
              <p className="mk-hint" style={{ margin: 0 }}>
                {NO_VOICE_TYPING}
              </p>
            ) : voice.dictationNote === undefined || voice.phase === "idle" ? null : (
              <p role="status" className="mk-hint" style={{ margin: 0 }}>
                {voice.dictationNote}
              </p>
            )}
            <TypeNote />
          </section>
          {parts.voice.length === 0 && parts.other.length === 0 ? (
            <p className="mk-hint" style={{ margin: 0 }}>
              Nothing in today's note yet.
            </p>
          ) : (
            <div aria-label="In today's note" role="group" className="flex flex-col gap-2">
              {parts.voice.length === 0 ? null : <TranscriptLines lines={parts.voice} />}
              {parts.other.map(({ label, text }) => (
                <p key={label} className="m-0 text-sm">
                  <span className="mk-hint" style={{ margin: 0 }}>
                    {label}:{" "}
                  </span>
                  {text}
                </p>
              ))}
            </div>
          )}
          {withPicks ? (
            <>
              <QuickPickBar patientId={session.patientId} visitId={visit.id} onPick={session.note.pick} />
              {session.error === undefined ? null : (
                <p role="alert" className="mk-hint" style={{ color: "var(--red)" }}>
                  {session.error}
                </p>
              )}
            </>
          ) : null}
          <Fold title="Edit the note" quiet>
            <NoteEditor />
          </Fold>
        </div>
      )}
    </Bento>
  );
}

/** The four sections of the draft note, to fix a word. Voice notes and quick picks land here as lines. */
function NoteEditor() {
  const session = useVisitSession();
  const { note } = session;
  const toast = useToast();
  if (!note.hasDraft) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="mk-hint" style={{ margin: 0 }}>
          No draft note yet for this visit.
        </p>
        <Button disabled={note.starting} onClick={note.start}>
          {note.starting ? "Starting…" : "Start a note"}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="p360-note">
        {NOTE_SECTIONS.map(({ key, label }) => (
          <Field key={key} label={label}>
            <TextArea
              rows={4}
              value={note.values[key]}
              onChange={(event) => {
                note.set(key, event.target.value);
              }}
            />
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="mk-hint" style={{ margin: 0 }} aria-live="polite">
          {note.saving ? "Saving…" : note.dirty ? "Not saved yet" : "Draft in step with the server"}
        </span>
        <Button
          variant="secondary"
          disabled={!note.dirty || note.saving}
          onClick={() => {
            note.save().then(
              () => {
                toast.show({ title: "Draft saved", tone: "success" });
              },
              (thrown: unknown) => {
                toast.show({ title: apiErrorOf(thrown)?.message ?? "Couldn't save the draft.", tone: "danger" });
              },
            );
          }}
        >
          Save draft
        </Button>
      </div>
    </div>
  );
}

/** The prescription for this visit: medicine sets, search, the server's allergy check with an override reason, and the patient's link. */
export function RxBlock({ flat = false }: { flat?: boolean }) {
  const session = useVisitSession();
  const { rx } = session;
  const [sharing, setSharing] = useState(false);
  if (!session.canRx) return null;
  return (
    <Bento flat={flat} title="Prescription">
      {rx.issued !== undefined && rx.draft === undefined ? (
        <div className="flex flex-col gap-3">
          <SentNotice message={rx.issued.message} />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={<Share2 aria-hidden="true" className="size-4" />}
              onClick={() => {
                setSharing(true);
              }}
            >
              Share with patient
            </Button>
            <Button variant="secondary" onClick={rx.dismissIssued}>
              Start another
            </Button>
          </div>
          <ShareDialog
            open={sharing}
            rxId={rx.issued.rx.id}
            onClose={() => {
              setSharing(false);
            }}
          />
        </div>
      ) : rx.draft === undefined ? (
        <div className="flex flex-col gap-3">
          <MedicineSets
            onAdd={(items) => {
              void rx.addItems(items);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button icon={<FileText aria-hidden="true" className="size-4" />} disabled={rx.busy} onClick={rx.start}>
              New prescription
            </Button>
            {rx.quick === undefined ? null : (
              <Button variant="secondary" disabled={rx.busy} onClick={rx.quick}>
                Quick Rx
              </Button>
            )}
          </div>
          {session.error === undefined ? null : (
            <p role="alert" className="mk-hint" style={{ color: "var(--red)" }}>
              {session.error}
            </p>
          )}
        </div>
      ) : (
        <DraftEditor
          key={`${rx.draft.id}:${String(rx.version)}`}
          rx={rx.draft}
          handle={rx.handle}
          onIssued={(message) => {
            if (rx.draft !== undefined) rx.noteIssued(rx.draft, message);
          }}
        />
      )}
    </Bento>
  );
}

/** Follow-up and the fee. */
export function WrapBlock() {
  const session = useVisitSession();
  const { can } = useClinic();
  const canFollowUp = session.canWrite && can("patients.write");
  return (
    <div className="p360-wrap">
      {canFollowUp ? (
        <>
          <p className="p360-label">Follow-up</p>
          <div className="p360-chips" role="group" aria-label="Follow-up">
            {FOLLOW_UPS.map((option) => (
              <Chip
                key={option.label}
                pressed={session.follow?.label === option.label}
                disabled={!canFollowUp}
                onClick={() => {
                  session.setFollow(session.follow?.label === option.label ? null : option);
                }}
              >
                {option.label}
              </Chip>
            ))}
          </div>
        </>
      ) : null}
      {can("billing.write") || can("clinical.write") ? (
        <Field label="Fee (₹)" hint="Leave blank to bill later." className="mt-3">
          <TextInput
            inputMode="decimal"
            value={session.fee}
            onChange={(event) => {
              session.setFee(event.currentTarget.value);
            }}
          />
        </Field>
      ) : null}
    </div>
  );
}

/** Earlier prescriptions, with the allergy override each was issued under. */
export function PastRxBlock() {
  const session = useVisitSession();
  const prescriptions = usePrescriptions(session.patientId);
  if (prescriptions.isPending) return <SkeletonRows count={2} label="Loading prescriptions" />;
  if (prescriptions.isError) {
    return <ApiErrorNotice title="Couldn't load prescriptions" error={prescriptions.error} onRetry={() => void prescriptions.refetch()} />;
  }
  const items = [...prescriptions.data.items].sort((a, b) => (b.issued_at ?? b.created_at).localeCompare(a.issued_at ?? a.created_at));
  if (items.length === 0) {
    return (
      <Empty art="rx" title="No prescriptions yet">
        Drafts and issued prescriptions will appear here.
      </Empty>
    );
  }
  return (
    <ul aria-label="Past prescriptions" className="m-0 flex list-none flex-col gap-2 p-0">
      {items.map((item) => (
        <li key={item.id} className="p360-histrow" style={{ display: "block" }}>
          <div className="flex flex-wrap items-center gap-2">
            <Link className="mk-link mk-mono" to={`/prescriptions/${item.id}`}>
              {item.number ?? "Draft"}
            </Link>
            <Tag tone={statusTone(item.status === "issued" ? "success" : item.status === "cancelled" ? "danger" : "neutral")}>{item.status}</Tag>
            {item.alerts.length === 0 ? null : <Tag tone="wait">Allergy override</Tag>}
            <span className="when" style={{ marginLeft: "auto" }}>
              {formatDate(item.issued_at ?? item.created_at)}
            </span>
          </div>
          <p className="mk-hint" style={{ margin: "6px 0 0" }}>
            {item.items.map((line) => `${line.drug_name ?? ""} ${line.strength ?? ""}`.trim()).join(" · ") || "No medicines"}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function ConsentBlock({ patientId }: { patientId: Patient["id"] }) {
  return (
    <div className="p360-bento">
      <ConsentPanel patientId={patientId} />
    </div>
  );
}

/** The treatment plan: editable inside an open visit, read-only progress otherwise. */
export function PlanPane() {
  const session = useVisitSession();
  return session.visit === undefined ? (
    <CarePlan patientId={session.patientId} />
  ) : (
    <TreatmentPlansCard patientId={session.patientId} visitId={session.visit.id} canWrite={session.canWrite} />
  );
}

export function FlagsBlock({ patientId }: { patientId: Patient["id"] }) {
  return (
    <Bento title="Clinical flags">
      <ClinicalFlagsPanel patientId={patientId} />
    </Bento>
  );
}

export function FilesBlock({ patientId }: { patientId: Patient["id"] }) {
  return (
    <Bento title="Files">
      <FilesPanel patientId={patientId} />
    </Bento>
  );
}

/** X-rays and photos: add one with a tag, and see them all. */
export function ImagesBlock({ patientId }: { patientId: Patient["id"] }) {
  const session = useVisitSession();
  const { can } = useClinic();
  return (
    <Bento title="X-rays and photos">
      <GalleryBlock patientId={patientId} canUpload={can("clinical.write")} visitId={session.visit?.id} />
    </Bento>
  );
}

export function NotesBlock({ patientId }: { patientId: Patient["id"] }) {
  return (
    <Bento title="Notes">
      <NotesPanel patientId={patientId} />
    </Bento>
  );
}

export function BillingBlock({ patientId }: { patientId: Patient["id"] }) {
  const { can } = useClinic();
  if (!can("billing.read")) return null;
  return (
    <Bento title="Billing">
      <BillsPanel patientId={patientId} />
    </Bento>
  );
}

/** Who the patient is: dates, language, contact (masked unless the role may see it), and the patient app. Money only with billing.read. */
export function DetailsBlock({ patient }: { patient: Patient }) {
  const { can } = useClinic();
  const [moneyShown] = useShowMoney();
  const age = patient.age_years ?? null;
  const revealable = can("patients.contact");
  const moneyText = (paise: number | null | undefined): string => (!moneyShown ? "₹ ••••" : paise == null ? "—" : formatRupees(paise));
  return (
    <Bento title="Details">
      <dl className="p360-dl">
        <Kv
          label="Date of birth"
          value={
            patient.date_of_birth == null
              ? "Not recorded"
              : patient.birth_date_estimated
                ? `Estimated (about ${String(age)} years)`
                : formatDate(`${patient.date_of_birth}T00:00:00Z`, "UTC")
          }
        />
        <Kv label="Preferred language" value={languageLabel(patient.preferred_language)} />
        <Kv label="Registered" value={formatDate(patient.created_at)} />
        <Kv label="Last visit" value={patient.last_visit_at == null ? "—" : formatDate(patient.last_visit_at)} />
        <Kv
          label="Next appointment"
          value={patient.next_appointment == null ? "—" : `${formatDateTime(patient.next_appointment.starts_at)} · ${patient.next_appointment.practitioner}`}
        />
        {can("billing.read") ? (
          <>
            <Kv label="Lifetime value" value={moneyText(patient.lifetime_paid_paise)} />
            <Kv label="Outstanding" value={moneyText(patient.balance_paise)} />
          </>
        ) : null}
      </dl>
      <div style={{ marginTop: 6 }}>
        {patient.phone == null ? (
          <p className="mk-hint">No phone recorded</p>
        ) : (
          <Contact icon={<Phone size={15} />} label="Phone" value={formatPhone(patient.phone)} masked={maskPhone(patient.phone)} revealable={revealable} />
        )}
        {patient.email == null ? null : <Contact icon={<Mail size={15} />} label="Email" value={patient.email} masked={maskEmail(patient.email)} revealable={revealable} />}
        {addressLine(patient) === undefined ? null : <p className="mk-hint">{addressLine(patient)}</p>}
      </div>
      <div style={{ marginTop: 12 }}>
        <PatientAppCard patientId={patient.id} />
      </div>
      <div style={{ marginTop: 12 }}>
        <FamilyBlock patientId={patient.id} />
      </div>
    </Bento>
  );
}

/**
 * Today: everything for the visit in front of the doctor in one card. Notes (quick picks and the voice recorder), the
 * prescription and what was done today. `columns` puts the notes beside the prescription where the card is wide.
 */
export function TodayBlock({ columns = false }: { columns?: boolean }) {
  const session = useVisitSession();
  const notes = <VoiceBlock flat withPicks />;
  const rx = session.canRx ? <RxBlock flat /> : null;
  return (
    <Bento level={2} title="Today" sub={session.visit === undefined ? undefined : "Visit open"}>
      <div className="p360-today">
        {columns && rx !== null ? (
          <div className="p360-grid2">
            {notes}
            {rx}
          </div>
        ) : (
          <>
            {notes}
            {rx}
          </>
        )}
        <VitalsBlock />
        <DoneTodayBlock />
      </div>
    </Bento>
  );
}

/** Stage's page body: the quick picks and what was done today (the recorder and the prescription have their own drawers). */
export function TodayStageBlock() {
  return (
    <Bento level={2} title="Today">
      <div className="p360-today">
        <SaysBlock flat />
        <VitalsBlock />
        <DoneTodayBlock />
      </div>
    </Bento>
  );
}

/** Follow-up and the fee, only while a visit is open. */
export function WrapCard() {
  const session = useVisitSession();
  if (session.visit === undefined || !session.canWrite) return null;
  return (
    <Bento level={2} title="Wrap up">
      <WrapBlock />
    </Bento>
  );
}

export type RecordTab = "plans" | "prescriptions" | "images" | "labs" | "consent";

const RECORD_TABS: readonly PillOption<RecordTab>[] = [
  { value: "plans", label: "Plans" },
  { value: "prescriptions", label: "Prescriptions" },
  { value: "images", label: "Images" },
  { value: "labs", label: "Lab work" },
  { value: "consent", label: "Consent" },
];

/** The patient's records in ONE card with small tabs. Only the chosen tab is mounted and fetched. The history has its own page (the History button in the header). */
export function RecordsCard({ canClinical, initial = "plans" }: { canClinical: boolean; initial?: RecordTab }) {
  const { can } = useClinic();
  const session = useVisitSession();
  const options = canClinical ? RECORD_TABS.filter((tab) => tab.value !== "labs" || can("labs.read")) : RECORD_TABS.filter((tab) => tab.value === "consent");
  const [tab, setTab] = useState<RecordTab>(canClinical ? initial : "consent");
  return (
    <Bento level={2} title="Records">
      <CardTabs label="Records" options={options} value={tab} onChange={setTab}>
        {tab === "plans" ? <PlanPane /> : null}
        {tab === "prescriptions" ? <PastRxBlock /> : null}
        {tab === "images" ? <GalleryBlock patientId={session.patientId} canUpload={can("clinical.write")} visitId={session.visit?.id} /> : null}
        {tab === "labs" ? <LabWorkPanel patientId={session.patientId} /> : null}
        {tab === "consent" ? <ConsentPanel patientId={session.patientId} /> : null}
      </CardTabs>
    </Bento>
  );
}
