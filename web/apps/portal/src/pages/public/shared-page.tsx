import { useQuery } from "@tanstack/react-query";
import { Printer, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams } from "react-router";

import type { Prescription, SharedRecords } from "@aarogyam/api-client";
import { useDocumentTitle } from "@aarogyam/app-kit";
import { Button, EmptyState, Skeleton } from "@sakalya/ui";

import { useServices } from "../../clinic.js";
import { PoweredBy } from "../../components/public-brand.js";
import { LetterheadSheet } from "../../components/letterhead/letterhead.js";
import { plainLetterhead } from "../../components/letterhead/sample.js";
import { RecordsBody } from "./shared-records.js";
import { VisitPage } from "../../visit-page/visit-page.js";
import "../../visit-page/visit-page.css";
import "./shared-page.css";

const TIMING_LABEL: Readonly<Record<string, string>> = {
  before_food: "Before food",
  after_food: "After food",
  empty_stomach: "Empty stomach",
  bedtime: "Bedtime",
  sos: "As needed",
  as_directed: "As directed",
};

function doctorLine(print: Prescription["print"]): string | undefined {
  const doctor = print?.doctor;
  if (doctor === undefined) {
    return undefined;
  }
  const name = doctor["display_name"];
  const registration = doctor["registration_number"];
  if (typeof name !== "string" || name === "") {
    return undefined;
  }
  return typeof registration === "string" && registration !== ""
    ? `${name} · Reg. no. ${registration}`
    : name;
}

const formatDay = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

/**
 * The public, patient-facing page for a shared prescription (`/shared/:token`): a full page of its
 * own, not a dialog over the portal. No sign-in and no PIN: the long random link is the secret, it
 * works for seven days, and the prescription comes only from a POST after the preview. The
 * clinic's letterhead sits on top, the sheet is A4-like on a desktop and reflows on a phone, and
 * Print / Save as PDF uses the browser.
 */
const stayHere = () => undefined;

export function SharedPage() {
  useDocumentTitle("Your prescription", "Aarogyam");
  const params = useParams();
  const token = params.token ?? "";
  return <SharedPageView key={token} token={token} />;
}

function SharedPageView({ token }: { token: string }) {
  const services = useServices();
  const preview = useQuery({
    queryKey: ["shared-preview", token],
    queryFn: () => services.neutral.getSharedPreview(token),
  });
  const letterhead = useQuery({
    queryKey: ["shared-letterhead", token],
    queryFn: () => services.neutral.getSharedLetterhead(token),
  });
  const [locked, setLocked] = useState(false);
  const [prescription, setPrescription] = useState<Prescription>();
  const [records, setRecords] = useState<SharedRecords>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const usable =
    preview.data?.ok === true &&
    preview.data.value.state === "usable" &&
    preview.data.value.resource !== "visit";
  const isRecords = preview.data?.ok === true && preview.data.value.resource === "records";

  // The preview holds no data; the prescription itself comes only from this POST, once per link.
  useEffect(() => {
    if (!usable) {
      return;
    }
    let live = true;
    const open = isRecords
      ? services.neutral.openSharedRecords(token).then((r) => (r.ok ? ({ ok: true, records: r.value } as const) : r))
      : services.neutral.openShared(token).then((r) => (r.ok ? ({ ok: true, prescription: r.value } as const) : r));
    void open.then((opened) => {
      if (!live) {
        return;
      }
      if (opened.ok) {
        if ("records" in opened) {
          setRecords(opened.records);
        } else {
          setPrescription(opened.prescription);
        }
      } else if (opened.error.status === 423) {
        setLocked(true);
      } else {
        setFailed(true);
      }
    });
    return () => {
      live = false;
    };
  }, [usable, isRecords, token, services, attempt]);

  if (preview.data === undefined || letterhead.data === undefined) {
    return (
      <main className="shp">
        <div
          className="shp-page"
          role="status"
          aria-label="Loading your prescription"
        >
          <Skeleton shape="block" />
        </div>
      </main>
    );
  }
  const result = preview.data;
  // A visit link opened through the portal (local dev, or an old cached page): the patient page.
  if (result.ok && result.value.resource === "visit") {
    return <VisitPage token={token} leave={stayHere} />;
  }
  const clinicName = result.ok ? result.value.clinic_name : undefined;
  const document = letterhead.data.ok
    ? letterhead.data.value
    : plainLetterhead(clinicName ?? "Aarogyam");
  const state = locked
    ? "locked"
    : failed
      ? "missing"
      : result.ok
        ? result.value.state
        : "missing";

  const Toolbar =
    prescription === undefined && records === undefined ? null : (
      <div className="shp-bar">
        <span>{records === undefined ? "Your prescription" : "Your records"}</span>
        <Button
          icon={<Printer aria-hidden="true" className="size-4" />}
          onClick={() => {
            window.print();
          }}
        >
          Print / Save as PDF
        </Button>
      </div>
    );

  return (
    <main className="shp">
      {Toolbar}
      <div className="shp-page">
        <LetterheadSheet document={document}>
          {records !== undefined ? (
            <RecordsBody records={records} />
          ) : prescription === undefined ? (
            <Unavailable
              state={state}
              isRecords={isRecords}
              onRetry={failed ? () => { setFailed(false); setAttempt((n) => n + 1); } : undefined}
            />
          ) : (
            <PrescriptionBody prescription={prescription} />
          )}
        </LetterheadSheet>
      </div>
      <PoweredBy />
    </main>
  );
}

function Unavailable({ state, isRecords, onRetry }: { state: string; isRecords: boolean; onRetry?: (() => void) | undefined }) {
  if (state === "usable") {
    return (
      <p className="shp-muted" role="status">
        {isRecords ? "Opening your records…" : "Opening your prescription…"}
      </p>
    );
  }
  return (
    <EmptyState
      icon={<ShieldAlert className="size-7" />}
      title={
        state === "locked" ? "This link is locked" : "This link isn't available"
      }
      action={onRetry === undefined ? undefined : <Button variant="secondary" onClick={onRetry}>Try again</Button>}
      description={
        state === "locked"
          ? "Please ask the clinic to send a new link."
          : "It may have expired, or doesn't exist. Ask the clinic for a new link."
      }
    />
  );
}

function PrescriptionBody({ prescription }: { prescription: Prescription }) {
  const doctor = doctorLine(prescription.print);
  return (
    <div className="shp-rx">
      <div className="shp-meta">
        <div>
          <b>{prescription.patient.name}</b>
          <div className="shp-muted">{prescription.patient.number}</div>
        </div>
        <div className="shp-right">
          {prescription.number == null ? null : (
            <b className="shp-mono">{prescription.number}</b>
          )}
          {prescription.issued_at == null ? null : (
            <div className="shp-muted">{formatDay(prescription.issued_at)}</div>
          )}
        </div>
      </div>
      {prescription.diagnosis_text == null ? null : (
        <p className="shp-line">Diagnosis: {prescription.diagnosis_text}</p>
      )}
      <h1 className="shp-title">Rx</h1>
      <ol className="shp-items">
        {prescription.items.map((item, index) => (
          <li key={index}>
            <b>
              {item.drug_name} {item.strength}
            </b>
            <div className="shp-muted">
              {item.dose} · {item.frequency}
              {item.timing == null
                ? ""
                : ` · ${TIMING_LABEL[item.timing] ?? item.timing}`}
              {item.duration_days == null
                ? ""
                : ` · ${String(item.duration_days)} days`}
            </div>
            {item.instructions == null || item.instructions === "" ? null : (
              <div className="shp-muted">{item.instructions}</div>
            )}
          </li>
        ))}
      </ol>
      {prescription.advice == null ? null : (
        <p className="shp-line">Advice: {prescription.advice}</p>
      )}
      {prescription.follow_up_on == null ? null : (
        <p className="shp-line">
          Follow up: {formatDay(prescription.follow_up_on)}
        </p>
      )}
      {doctor === undefined ? null : (
        <p className="shp-doctor">Prescribed by {doctor}</p>
      )}
    </div>
  );
}
