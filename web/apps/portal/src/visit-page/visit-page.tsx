/**
 * The patient's visit page at `/shared/{token}`: why they came, what was done, their plan with
 * estimates, care at home and medicines. It opens straight from the link, with no PIN (the long
 * random token is the secret). Patients open it from WhatsApp on
 * any phone, so it is its own small entry (`shared.html`), with no router, query library or UI
 * kit. Links of other kinds (prescriptions, records) go to the full portal page.
 */
import { useRef, useEffect, useState } from "react";

import { brushHighlight, brushingBand } from "@aarogyam/app-kit/mouth-view";

import { ClinicBadge, PoweredBy } from "../components/public-brand.js";
import { answerPlan, fetchClinicBrand, openVisit, previewLink, type Bill, type ClinicBrand, type Failure, type PlanChoice, type Visit } from "./public-client.js";
import { OffersSection } from "./offers-section.js";
import { BrushingBlock, MouthHero, ToothRow, foundRows } from "./mouth-sections.js";
import { CourseDots, MiniArch, SlotIcon, TreatmentJourney, carePhaseLabel } from "./visit-visuals.js";
import { dayWords, doses, firstName, rupees, timingWords, toothWords } from "./words.js";

type Stage =
  | { readonly kind: "loading" }
  | { readonly kind: "open"; readonly visit: Visit }
  | { readonly kind: "stopped"; readonly failure: Failure; readonly clinicName?: string };

/** The token in `/shared/{token}`, or empty. */
export function tokenFromPath(pathname: string): string {
  const match = /^\/shared\/([^/?#]+)/.exec(pathname);
  if (match?.[1] === undefined) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

/** The full portal page for a link this page doesn't show. */
export const fullPageUrl = (token: string) => `/shared/${encodeURIComponent(token)}?full=1`;

const leavePage = (url: string) => {
  window.location.replace(url);
};

export function VisitPage({ token, leave = leavePage }: { token: string; leave?: (url: string) => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void previewLink(token).then((result) => {
      if (!live) return;
      if (!result.ok) {
        setStage({ kind: "stopped", failure: result.failure });
      } else if (result.value.resource !== "visit") {
        leave(fullPageUrl(token));
      } else if (result.value.state === "expired" || result.value.state === "revoked") {
        setStage({ kind: "stopped", failure: { kind: "expired" }, clinicName: result.value.clinicName });
      } else if (result.value.state === "locked") {
        setStage({ kind: "stopped", failure: { kind: "locked" }, clinicName: result.value.clinicName });
      } else {
        // The preview holds no data; the visit itself comes only from this POST.
        const clinicName = result.value.clinicName;
        void openVisit(token).then((opened) => {
          if (!live) return;
          setStage(opened.ok ? { kind: "open", visit: opened.value } : { kind: "stopped", failure: opened.failure, clinicName });
        });
      }
    });
    return () => {
      live = false;
    };
  }, [token, leave, attempt]);

  useEffect(() => {
    document.title = stage.kind === "open" ? `Your visit · ${stage.visit.clinicName}` : "Your visit";
  }, [stage]);

  switch (stage.kind) {
    case "loading":
      return (
        <main className="vp">
          <p className="vp-status" role="status">
            Opening your visit…
          </p>
        </main>
      );
    case "stopped":
      return <Stopped failure={stage.failure} clinicName={stage.clinicName} onRetry={() => { setStage({ kind: "loading" }); setAttempt((n) => n + 1); }} />;
    case "open":
      return <VisitStory visit={stage.visit} token={token} />;
  }
}

const STOPPED: Readonly<Record<Failure["kind"], { title: string; body: string }>> = {
  locked: { title: "This link is locked", body: "Please ask the clinic to send a new link." },
  expired: { title: "This link has expired", body: "For your privacy, links work for a few days. Please ask the clinic for a new one." },
  missing: { title: "We couldn't find this link", body: "Please check the link in your message, or ask the clinic to send it again." },
  offline: { title: "No connection", body: "Check your internet and open the link again." },
};

function Stopped({ failure, clinicName, onRetry }: { failure: Failure; clinicName?: string | undefined; onRetry: () => void }) {
  const words = STOPPED[failure.kind];
  return (
    <main className="vp">
      <section className="vp-card vp-gate" role="alert">
        {clinicName === undefined || clinicName === "" ? null : <p className="vp-eyebrow">{clinicName}</p>}
        <h1 className="vp-title">{words.title}</h1>
        <p className="vp-muted">{words.body}</p>
        {failure.kind === "offline" ? (
          <button type="button" className="vp-button vp-button-wide" onClick={onRetry}>
            Try again
          </button>
        ) : null}
      </section>
    </main>
  );
}

/** Normalizes phone digits for wa.me links (prepends India country code 91 for 10-digit numbers). */
const waDigits = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return d.length === 10 ? `91${d}` : d;
};

/** The booking page on this host, with the visit's doctor chosen; never carries the token. */
export function bookingUrl(visit: Visit): string | undefined {
  if (visit.bookingPath === null || visit.bookingPath === undefined) return undefined;
  const raw = visit.bookingPath;
  const path = raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : "/book";
  if (visit.practitionerId === null || visit.practitionerId === undefined) {
    return path;
  }
  const [beforeHash = "/book", hash] = path.split("#", 2);
  const [base = "/book", existingQuery = ""] = beforeHash.split("?", 2);
  const params = new URLSearchParams(existingQuery);
  params.set("practitioner", visit.practitionerId);
  return `${base}?${params.toString()}${hash === undefined ? "" : `#${hash}`}`;
}

const SLOTS_2 = ["Morning", "Night"];
const SLOTS_3 = ["Morning", "Afternoon", "Night"];
const SLOTS_4 = ["Morning", "Afternoon", "Evening", "Night"];

function slotLabels(len: number): readonly string[] | undefined {
  if (len === 2) return SLOTS_2;
  if (len === 3) return SLOTS_3;
  if (len === 4) return SLOTS_4;
  return undefined;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return dayWords(iso);
  try {
    return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
  } catch {
    return dayWords(iso);
  }
}

/** Downloads a client-side .ics reminder for the next visit (zero PHI, clinic name & date only). */
function downloadCalendarInvite(clinicName: string, address: string | null | undefined, dateIso: string, isTimestamp: boolean) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  let dtStart: string;
  let dtEnd: string;
  if (isTimestamp) {
    const start = new Date(dateIso);
    const end = new Date(start.getTime() + 30 * 60_000);
    dtStart = `DTSTART:${start.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
    dtEnd = `DTEND:${end.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  } else {
    const base = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
    const next = Number.isNaN(base.getTime()) ? undefined : new Date(base.getTime() + 86_400_000);
    const ymd = dateIso.slice(0, 10).replace(/-/g, "");
    const endYmd = next === undefined ? ymd : next.toISOString().slice(0, 10).replace(/-/g, "");
    dtStart = `DTSTART;VALUE=DATE:${ymd}`;
    dtEnd = `DTEND;VALUE=DATE:${endYmd}`;
  }
  const clean = (s: string) => s.replace(/[\r\n,;\\]/g, " ").trim();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Aarogyam//Visit//EN",
    "BEGIN:VEVENT",
    `UID:${stamp}@aarogyam`,
    `DTSTAMP:${stamp}`,
    dtStart,
    dtEnd,
    `SUMMARY:Dental visit at ${clean(clinicName)}`,
    ...(address !== null && address !== undefined && address !== "" ? [`LOCATION:${clean(address)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "dental-visit.ics";
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
}

function VisitStory({ visit, token }: { visit: Visit; token: string }) {
  const [brand, setBrand] = useState<ClinicBrand | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void fetchClinicBrand(token).then((loaded) => {
      if (live && loaded !== undefined) setBrand(loaded);
    });
    return () => { live = false; };
  }, [token]);
  const book = bookingUrl(visit);
  const total = visit.plan.reduce((sum, item) => sum + (item.estimatePaise ?? 0), 0);
  const phone = visit.clinicPhone === null || visit.clinicPhone === undefined ? undefined : visit.clinicPhone;
  const name = firstName(visit.patientName);
  const chart = visit.chart;
  const hero = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ tooth: number; nonce: number } | undefined>(undefined);
  const openTooth = (tooth: number) => {
    setOpen((before) => ({ tooth, nonce: (before?.nonce ?? 0) + 1 }));
  };
  const showHero = () => {
    const box = hero.current?.getBoundingClientRect();
    if (box === undefined || (box.top >= 0 && box.top < window.innerHeight * 0.5)) return;
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    hero.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  };
  const found = foundRows(chart);
  const canOpen = chart !== undefined;
  const careSteps = visit.aftercare.flatMap((care) => care.steps);
  const band = brushingBand(chart, visit.aftercare.map((care) => care.key));
  const matchedDoctor =
    visit.doctorName === null || visit.doctorName === undefined
      ? undefined
      : brand?.doctors.find((d) => d.name.toLowerCase() === visit.doctorName?.toLowerCase());
  const doctorCreds = [
    matchedDoctor?.specialty,
    matchedDoctor?.qualifications,
    matchedDoctor?.registrationNumber === null || matchedDoctor?.registrationNumber === undefined ? undefined : `Reg. ${matchedDoctor.registrationNumber}`,
  ]
    .filter((v): v is string => v !== null && v !== undefined && v.trim() !== "")
    .join(" · ");
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = mainRef.current;
    if (el === null) return;
    if (brand?.brandColor !== null && brand?.brandColor !== undefined) {
      el.style.setProperty("--vp-brand", brand.brandColor);
      el.style.setProperty("--vp-brand-soft", `color-mix(in srgb, ${brand.brandColor} 12%, var(--vp-card))`);
    } else {
      el.style.removeProperty("--vp-brand");
      el.style.removeProperty("--vp-brand-soft");
    }
  }, [brand?.brandColor]);
  const nextBooked = visit.nextBookedAt !== null && visit.nextBookedAt !== undefined ? visit.nextBookedAt : undefined;
  const followUp = visit.followUpOn !== null && visit.followUpOn !== undefined ? visit.followUpOn : undefined;
  const mapsUrl =
    brand?.address !== null && brand?.address !== undefined && brand.address !== ""
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${visit.clinicName}, ${brand.address}`)}`
      : undefined;
  const summaryPills: { label: string; href: string }[] = [];
  if (visit.treatments.length > 0) summaryPills.push({ label: `${String(visit.treatments.length)} ${visit.treatments.length === 1 ? "treatment" : "treatments"}`, href: "#done-today" });
  if (visit.medicines.length > 0) summaryPills.push({ label: `${String(visit.medicines.length)} ${visit.medicines.length === 1 ? "medicine" : "medicines"}`, href: "#medicines" });
  if (visit.bill !== undefined && visit.bill.lines.length > 0) {
    summaryPills.push({ label: visit.bill.balancePaise <= 0 ? "Bill paid ✓" : `Balance ${rupees(visit.bill.balancePaise)}`, href: "#bill" });
  }
  if (nextBooked !== undefined) summaryPills.push({ label: `Next visit ${dayWords(nextBooked)}`, href: "#next-visit" });
  else if (followUp !== undefined) summaryPills.push({ label: `Follow-up ${dayWords(followUp)}`, href: visit.plan.length > 0 ? "#your-plan" : "#next-visit" });
  const treatedTeeth = new Set(visit.treatments.map((t) => t.tooth).filter((n): n is number => typeof n === "number"));
  const plannedTeeth = new Set(visit.plan.map((p) => p.tooth).filter((n): n is number => typeof n === "number"));
  const discussedTeeth = new Set(visit.discussed.map((d) => d.tooth).filter((n): n is number => typeof n === "number"));

  return (
    <main ref={mainRef} className={chart === undefined ? "vp" : "vp vp-has-chart"}>
      <header className="vp-hero vp-reveal">
        <div className="vp-hero-top">
          <ClinicBadge name={visit.clinicName} logoUrl={brand?.logoUrl} size={48} />
          <div className="vp-hero-brand">
            <p className="vp-eyebrow">{visit.clinicName}</p>
            {brand?.tagline === null || brand?.tagline === undefined ? null : <p className="vp-tagline">{brand.tagline}</p>}
          </div>
          <button
            type="button"
            className="vp-chip-btn vp-no-print"
            onClick={() => { window.print(); }}
          >
            Save / Print
          </button>
        </div>
        <h1 className="vp-title">Hi {firstName(visit.patientName)}, here's your visit</h1>
        <p className="vp-muted">
          {dayWords(visit.visitedOn)}
          {visit.doctorName === null || visit.doctorName === undefined ? "" : ` · ${visit.doctorName}`}
          {doctorCreds === "" ? "" : ` (${doctorCreds})`} · {visit.visitNumber}
        </p>
        {summaryPills.length === 0 ? null : (
          <div className="vp-chips" aria-label="Visit highlights">
            {summaryPills.map((pill) => (
              <a key={pill.label} className="vp-chip vp-chip-link" href={pill.href}>{pill.label}</a>
            ))}
          </div>
        )}
        <TreatmentJourney doneCount={visit.treatments.length} planCount={visit.plan.length} planTotalPaise={total} nextDate={nextBooked ?? followUp} />
      </header>

      {chart === undefined ? (
        <MiniArch treated={treatedTeeth} planned={plannedTeeth} discussed={discussedTeeth} />
      ) : (
        <div ref={hero} className="vp-hero-mouth vp-reveal">
          <MouthHero chart={chart} name={name} open={open} onScreen={showHero} />
        </div>
      )}

      {visit.chiefComplaint === null || visit.chiefComplaint === undefined ? null : (
        <Section title="Why you came">
          <p className="vp-quote">{visit.chiefComplaint}</p>
        </Section>
      )}

      {visit.treatments.length === 0 ? null : (
        <Section id="done-today" title="Done today">
          <ul className="vp-list">
            {visit.treatments.map((treatment, index) => (
              <ToothRow key={index} tooth={treatment.tooth} canOpen={canOpen} onOpen={openTooth} dot="vp-dot vp-dot-done">
                <span className="vp-row-head">
                  <strong>{treatment.name}</strong>
                  {treatment.tooth === null || treatment.tooth === undefined ? null : <span className="vp-tooth-pill">Tooth {treatment.tooth}</span>}
                </span>
                {toothWords(treatment.tooth) === undefined ? null : <span className="vp-muted"> · {toothWords(treatment.tooth)}</span>}
              </ToothRow>
            ))}
          </ul>
        </Section>
      )}

      {nextBooked !== undefined || (followUp !== undefined && visit.plan.length === 0) ? (
        <Section id="next-visit" title="Your next visit">
          <div className="vp-next-card">
            <div>
              <strong>{nextBooked !== undefined ? `Booked for ${formatDateTime(nextBooked)}` : `Follow-up due by ${dayWords(followUp ?? "")}`}</strong>
              {visit.doctorName === null || visit.doctorName === undefined ? null : <p className="vp-muted">With {visit.doctorName}</p>}
            </div>
            <div className="vp-next-actions vp-no-print">
              <button
                type="button"
                className="vp-chip-btn"
                onClick={() => { downloadCalendarInvite(visit.clinicName, brand?.address, nextBooked ?? followUp ?? "", nextBooked !== undefined); }}
              >
                Add to calendar
              </button>
              {book === undefined ? null : (
                <a className="vp-chip-btn" href={book}>
                  {nextBooked === undefined ? "Book slot" : "Reschedule"}
                </a>
              )}
            </div>
          </div>
        </Section>
      ) : null}

      {visit.bill === undefined || visit.bill.lines.length === 0 ? null : <BillSection bill={visit.bill} />}

      {found.length === 0 ? null : (
        <Section title="What we found">
          <ul className="vp-list">
            {found.map((row) => (
              <ToothRow key={row.tooth} tooth={row.tooth} canOpen={canOpen} onOpen={openTooth} dot="vp-dot vp-dot-found">
                <span className="vp-row-head">
                  <strong>{row.words}</strong>
                  <span className="vp-tooth-pill vp-tooth-pill-found">Tooth {row.tooth}</span>
                </span>
                <span className="vp-muted"> · {row.where}</span>
              </ToothRow>
            ))}
          </ul>
        </Section>
      )}

      {visit.plan.length === 0 ? null : (
        <Section id="your-plan" title="Your plan">
          <ol className="vp-list vp-plan">
            {visit.plan.map((item) => (
              <ToothRow
                key={item.id}
                tooth={item.tooth}
                canOpen={canOpen}
                onOpen={openTooth}
                dot="vp-dot"
                end={item.estimatePaise === null || item.estimatePaise === undefined || item.estimatePaise <= 0 ? undefined : <span className="vp-price">{rupees(item.estimatePaise)}</span>}
              >
                <span className="vp-row-head">
                  <strong>{item.name}</strong>
                  {item.tooth === null || item.tooth === undefined ? null : <span className="vp-tooth-pill">Tooth {item.tooth}</span>}
                </span>
                {toothWords(item.tooth) === undefined ? null : <span className="vp-muted"> · {toothWords(item.tooth)}</span>}
              </ToothRow>
            ))}
          </ol>
          {total > 0 ? <p className="vp-fine">Estimate {rupees(total)} in all; the final cost is confirmed after examination.</p> : null}
          {followUp === undefined ? null : (
            <div className="vp-next vp-next-row">
              <span>Next visit due by {dayWords(followUp)}</span>
              <button
                type="button"
                className="vp-chip-btn vp-no-print"
                onClick={() => { downloadCalendarInvite(visit.clinicName, brand?.address, followUp, false); }}
              >
                Add to calendar
              </button>
            </div>
          )}
          <PlanReply token={token} phone={phone} />
          {book === undefined ? null : (
            <a className="vp-button vp-button-wide vp-no-print" href={book}>
              Book my next visit
            </a>
          )}
        </Section>
      )}

      <OffersSection visit={visit} />

      {visit.discussed.map((row, index) => (
        <Section key={index} title={row.tooth === null || row.tooth === undefined ? row.title : `${row.title} (tooth ${String(row.tooth)})`}>
          <ul className="vp-opt-cards">
            {row.options.map((option) => (
              <li key={option.label} className={option.preferred ? "vp-opt-card vp-opt-card-pref" : "vp-opt-card"}>
                <div className="vp-opt-card-top">
                  <strong>{option.label}</strong>
                  {option.material === null || option.material === undefined ? null : <span className="vp-tooth-pill">{option.material}</span>}
                  {option.preferred ? <span className="vp-pref-badge">You prefer this</span> : null}
                </div>
                <dl className="vp-opt-rows">
                  {option.summary === "" ? null : <div><dt>What it is</dt><dd>{option.summary}</dd></div>}
                  {option.looksLike === "" ? null : <div><dt>How it looks</dt><dd>{option.looksLike}</dd></div>}
                  {option.comfort === "" ? null : <div><dt>Comfort</dt><dd>{option.comfort}</dd></div>}
                </dl>
                {option.fromPaise === null || option.fromPaise === undefined ? null : <p className="vp-price" style={{ marginTop: 6 }}>From {rupees(option.fromPaise)}</p>}
              </li>
            ))}
          </ul>
        </Section>
      ))}

      {visit.aftercare.length === 0 && chart === undefined ? null : (
        <Section title="Care at home">
          {chart === undefined ? null : <BrushingBlock band={band} highlight={brushHighlight(chart, careSteps)} name={name} />}
          {visit.aftercare.map((care) => (
            <div key={care.key} className="vp-care">
              <h3 className="vp-care-title">{care.title}</h3>
              <ol className="vp-timeline">
                {care.steps.map((step, index) => {
                  const phase = carePhaseLabel(step);
                  return (
                    <li key={index} className="vp-tl-item">
                      <span className="vp-tl-num" aria-hidden="true">{index + 1}</span>
                      <div>
                        {phase === undefined ? null : <span className="vp-tl-phase">{phase}</span>}
                        <span>{step}</span>
                      </div>
                    </li>
                  );
                })}
              </ol>
              {care.callIf === null || care.callIf === undefined ? null : (
                <div className="vp-alert-box">
                  <p className="vp-call-if"><strong>When to call us:</strong> {care.callIf}</p>
                  {phone === undefined ? null : (
                    <a className="vp-chip-btn vp-no-print" href={`tel:${phone}`}>Call clinic</a>
                  )}
                </div>
              )}
            </div>
          ))}
        </Section>
      )}

      {visit.medicines.length === 0 ? null : (
        <Section id="medicines" title="Your medicines">
          <ul className="vp-meds">
            {visit.medicines.map((medicine, index) => {
              const plan = doses(medicine.frequency);
              const labels = plan === undefined ? undefined : slotLabels(plan.length);
              const timing = timingWords(medicine.timing);
              const days = medicine.durationDays === null || medicine.durationDays === undefined ? undefined : `for ${String(medicine.durationDays)} ${medicine.durationDays === 1 ? "day" : "days"}`;
              return (
                <li key={index} className="vp-med">
                  <div className="vp-med-head">
                    <strong>{medicine.name}</strong>
                    {medicine.strength === null || medicine.strength === undefined ? null : <span className="vp-muted"> {medicine.strength}</span>}
                    {medicine.form === null || medicine.form === undefined ? null : <span className="vp-tooth-pill">{medicine.form}</span>}
                  </div>
                  {plan === undefined || labels === undefined ? (
                    <p className="vp-muted" style={{ marginTop: 4 }}>{[medicine.dose, medicine.frequency].filter(Boolean).join(" · ")}</p>
                  ) : (
                    <div className="vp-slots" style={{ gridTemplateColumns: `repeat(${String(plan.length)}, 1fr)` }} role="list">
                      {plan.map((count, slot) => {
                        const slotLabel = labels[slot] ?? "";
                        return (
                          <span key={slot} role="listitem" className={count > 0 ? "vp-slot vp-slot-on" : "vp-slot"}>
                            <SlotIcon label={slotLabel} />
                            <span>{slotLabel}</span>
                            <b>{count > 0 ? count : "–"}</b>
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <div className="vp-med-meta">
                    {timing === undefined ? null : <span className="vp-med-tag vp-med-tag-time">{timing}</span>}
                    {days === undefined ? null : (
                      <span className="vp-med-tag">
                        {days}
                        {medicine.durationDays !== null && medicine.durationDays !== undefined ? <CourseDots days={medicine.durationDays} /> : null}
                      </span>
                    )}
                    {medicine.dose === null || medicine.dose === undefined ? null : <span className="vp-med-tag">{medicine.dose}</span>}
                  </div>
                  {medicine.instructions === null || medicine.instructions === undefined || medicine.instructions.trim() === "" ? null : (
                    <p className="vp-fine">{medicine.instructions}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {phone === undefined && book === undefined && brand?.address === undefined && brand?.timings === undefined ? null : (
        <Section title="Talk to us">
          {brand?.address === null || brand?.address === undefined ? null : <p className="vp-muted" style={{ marginBottom: 6 }}>{brand.address}</p>}
          {brand?.timings === null || brand?.timings === undefined ? null : <p className="vp-fine" style={{ marginTop: 0, marginBottom: 12 }}>Hours: {brand.timings}</p>}
          <div className="vp-actions vp-no-print">
            {phone === undefined ? null : (
              <>
                <a className="vp-button vp-button-soft" href={`tel:${phone}`}>
                  Call the clinic
                </a>
                <a className="vp-button vp-button-soft" href={`https://wa.me/${waDigits(phone)}`} rel="noreferrer">
                  WhatsApp the clinic
                </a>
              </>
            )}
            {mapsUrl === undefined ? null : (
              <a className="vp-button vp-button-soft" href={mapsUrl} target="_blank" rel="noopener noreferrer">
                Get directions
              </a>
            )}
            {book === undefined || visit.plan.length > 0 ? null : (
              <a className="vp-button" href={book}>
                Book a visit
              </a>
            )}
          </div>
        </Section>
      )}

      {chart === undefined ? null : <MiniArch treated={treatedTeeth} planned={plannedTeeth} discussed={discussedTeeth} printOnly />}

      <footer className="vp-foot">
        <p>This link works until {dayWords(visit.expiresAt)}. It opens your health record, so please don't forward it.</p>
      </footer>
      <PoweredBy />
    </main>
  );
}

const ANSWER_FAILED: Readonly<Record<Failure["kind"], string>> = {
  locked: "This link is locked. Please ask the clinic for a new link.",
  expired: "This link has expired. Please ask the clinic for a new one.",
  missing: "We couldn't send your answer. Please call the clinic.",
  offline: "No connection. Check your internet and try again.",
};

/** "Go ahead" or "I have a question" about the plan. */
function PlanReply({ token, phone }: { token: string; phone: string | undefined }) {
  const [busy, setBusy] = useState<PlanChoice>();
  const [answered, setAnswered] = useState<PlanChoice>();
  const [error, setError] = useState<string>();

  const send = (choice: PlanChoice) => {
    if (busy !== undefined) return;
    setBusy(choice);
    setError(undefined);
    void answerPlan(token, choice).then((result) => {
      setBusy(undefined);
      if (result.ok) {
        setAnswered(result.value.choice);
      } else {
        setError(ANSWER_FAILED[result.failure.kind]);
      }
    });
  };

  if (answered !== undefined) {
    return (
      <div className="vp-reply">
        <p className="vp-thanks" role="status">
          {answered === "go_ahead" ? "Thanks, the clinic will call you to book." : "Thanks, the clinic will get back to you."}
        </p>
        {answered === "question" && phone !== undefined ? (
          <a className="vp-button vp-button-wide" href={`https://wa.me/${waDigits(phone)}`} rel="noreferrer">
            WhatsApp the clinic
          </a>
        ) : null}
      </div>
    );
  }
  return (
    <div className="vp-reply">
      <div className="vp-actions">
        <button
          className="vp-button"
          type="button"
          disabled={busy !== undefined}
          onClick={() => {
            send("go_ahead");
          }}
        >
          {busy === "go_ahead" ? "Sending…" : "Yes, I want to go ahead"}
        </button>
        <button
          className="vp-button vp-button-soft"
          type="button"
          disabled={busy !== undefined}
          onClick={() => {
            send("question");
          }}
        >
          {busy === "question" ? "Sending…" : "I have a question"}
        </button>
      </div>
      {error === undefined ? null : (
        <p className="vp-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Today's bill, line by line like the clinic's, with visual payment & savings bars. */
export function BillSection({ bill }: { bill: Bill }) {
  const paid = bill.balancePaise <= 0;
  const paidPct = bill.totalPaise > 0 ? Math.min(100, Math.round((bill.paidPaise / bill.totalPaise) * 100)) : paid ? 100 : 0;
  const discount = bill.discountPaise !== null && bill.discountPaise !== undefined && bill.discountPaise > 0 ? bill.discountPaise : undefined;
  return (
    <section id="bill" className="vp-card vp-reveal" aria-label="Today's bill">
      <div className="vp-card-head">
        <h2 className="vp-h2" style={{ margin: 0 }}>Today's bill</h2>
        <span className={paid ? "vp-badge vp-badge-paid" : bill.status === "draft" ? "vp-badge" : "vp-badge vp-badge-due"}>
          {paid ? "Paid ✓" : bill.status === "draft" ? "Draft" : `${rupees(bill.balancePaise)} due`}
        </span>
      </div>
      {bill.totalPaise > 0 ? (
        <div className="vp-pay-bar-wrap" aria-hidden="true">
          <div className="vp-progress-track">
            <div className="vp-progress-fill" style={{ width: `${String(paidPct)}%` }} />
          </div>
          {discount === undefined ? null : <span className="vp-save-pill">You saved {rupees(discount)}</span>}
        </div>
      ) : null}
      <ul className="vp-list vp-bill">
        {bill.lines.map((line, index) => {
          const share = bill.totalPaise > 0 ? Math.max(4, Math.min(100, Math.round((line.amountPaise / bill.totalPaise) * 100))) : 0;
          return (
            <li key={index} className="vp-bill-item">
              <div className="vp-bill-line">
                <span>
                  {line.description}
                  {line.tooth === null ? null : <span className="vp-muted"> · tooth {line.tooth}</span>}
                  {line.quantity > 1 ? <span className="vp-muted"> × {line.quantity}</span> : null}
                </span>
                <span className="vp-price">{rupees(line.amountPaise)}</span>
              </div>
              {share > 0 ? (
                <div className="vp-bill-bar" aria-hidden="true">
                  <span style={{ width: `${String(share)}%` }} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="vp-bill-total">
        <strong>Total</strong> <strong className="vp-price">{rupees(bill.totalPaise)}</strong>
      </p>
      <p className="vp-fine">
        {paid
          ? "Paid. Thank you."
          : bill.paidPaise > 0
            ? `${rupees(bill.paidPaise)} paid, ${rupees(bill.balancePaise)} to pay.`
            : `${rupees(bill.balancePaise)} to pay.`}
        {bill.status === "draft" ? " The clinic may still adjust this bill." : bill.number === null ? null : ` Bill ${bill.number}.`}
      </p>
    </section>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="vp-card vp-reveal" aria-label={title}>
      <h2 className="vp-h2">{title}</h2>
      {children}
    </section>
  );
}
