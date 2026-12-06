/**
 * Pure inline-SVG and CSS visualizations for the patient visit report (`shared.html`).
 * Zero external dependencies so the whole standalone bundle stays well under 120 KB gzipped.
 */
import { dayWords, rupees } from "./words.js";

const UPPER_FDI = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER_FDI = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

/** Visual 3-stage care journey bar: Done today -> Next visit -> Remaining plan. */
export function TreatmentJourney({
  doneCount,
  planCount,
  planTotalPaise,
  nextDate,
}: {
  doneCount: number;
  planCount: number;
  planTotalPaise: number;
  nextDate?: string | undefined;
}) {
  const totalSteps = doneCount + planCount;
  if (totalSteps === 0 && nextDate === undefined) return null;
  const pct = totalSteps > 0 ? Math.round((doneCount / totalSteps) * 100) : 100;
  return (
    <div className="vp-journey-wrap" aria-label="Treatment progress">
      <div className="vp-card-head" style={{ marginBottom: 6 }}>
        <span className="vp-j-title">Your care journey</span>
        {totalSteps > 0 ? <span className="vp-badge vp-badge-paid">{pct}% complete</span> : null}
      </div>
      <div className="vp-progress-track" aria-hidden="true">
        <div className="vp-progress-fill" style={{ width: `${String(Math.max(pct, doneCount > 0 ? 12 : 4))}%` }} />
      </div>
      <ol className="vp-journey">
        <li className={doneCount > 0 ? "vp-j-step vp-j-done" : "vp-j-step"}>
          <span className="vp-j-dot" aria-hidden="true">{doneCount > 0 ? "✓" : "1"}</span>
          <strong>Done today</strong>
          <span>{doneCount === 0 ? "Check-up" : `${String(doneCount)} ${doneCount === 1 ? "step" : "steps"}`}</span>
        </li>
        <li className={nextDate !== undefined ? "vp-j-step vp-j-active" : "vp-j-step"}>
          <span className="vp-j-dot" aria-hidden="true">2</span>
          <strong>Next visit</strong>
          <span>{nextDate === undefined ? "When ready" : dayWords(nextDate)}</span>
        </li>
        <li className="vp-j-step">
          <span className="vp-j-dot" aria-hidden="true">3</span>
          <strong>Remaining plan</strong>
          <span>
            {planCount === 0
              ? "All done"
              : `${String(planCount)} ${planCount === 1 ? "step" : "steps"}${planTotalPaise > 0 ? ` · ${rupees(planTotalPaise)}` : ""}`}
          </span>
        </li>
      </ol>
    </div>
  );
}

/** Compact 32-tooth FDI SVG arch highlighting treated, planned, and discussed teeth. */
export function MiniArch({
  treated,
  planned,
  discussed,
  printOnly = false,
}: {
  treated: ReadonlySet<number>;
  planned: ReadonlySet<number>;
  discussed: ReadonlySet<number>;
  printOnly?: boolean;
}) {
  if (treated.size === 0 && planned.size === 0 && discussed.size === 0) return null;
  const toneOf = (n: number) => (treated.has(n) ? "done" : planned.has(n) ? "plan" : discussed.has(n) ? "disc" : "idle");
  const renderRow = (teeth: readonly number[], y: number) =>
    teeth.map((n, i) => {
      const x = 10 + i * 22 + (i >= 8 ? 8 : 0);
      const tone = toneOf(n);
      const active = tone !== "idle";
      return (
        <g key={n} className={`vp-arch-t vp-arch-${tone}`}>
          <rect x={x} y={y} width={18} height={24} rx={5} />
          <text x={x + 9} y={y + 15.5} textAnchor="middle" fontWeight={active ? "700" : "500"}>{n}</text>
        </g>
      );
    });
  return (
    <section className={printOnly ? "vp-card vp-print-only" : "vp-card vp-reveal"} aria-label="Teeth overview">
      <h2 className="vp-h2" style={{ marginBottom: 8 }}>Teeth overview</h2>
      <svg className="vp-mini-arch" viewBox="0 0 380 78" role="img" aria-label="Upper and lower teeth map">
        <text x="190" y="9" textAnchor="middle" className="vp-arch-lbl">Upper</text>
        {renderRow(UPPER_FDI, 13)}
        {renderRow(LOWER_FDI, 42)}
        <text x="190" y="75" textAnchor="middle" className="vp-arch-lbl">Lower</text>
      </svg>
      <div className="vp-arch-legend">
        {treated.size > 0 ? <span><i className="vp-lg vp-lg-done" />Done today</span> : null}
        {planned.size > 0 ? <span><i className="vp-lg vp-lg-plan" />Planned</span> : null}
        {discussed.size > 0 ? <span><i className="vp-lg vp-lg-disc" />Discussed</span> : null}
      </div>
    </section>
  );
}

/** Lightweight 14px SVG icon for Morning / Afternoon / Evening / Night medicine slots. */
export function SlotIcon({ label }: { label: string }) {
  const key = label.toLowerCase();
  if (key.includes("night")) {
    return (
      <svg className="vp-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M12.5 9.8A5.2 5.2 0 0 1 6.2 3.5a5.2 5.2 0 1 0 6.3 6.3Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  if (key.includes("evening")) {
    return (
      <svg className="vp-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3 11h10M5 11a3 3 0 0 1 6 0M8 4v2M4.2 6.2l1.2 1.2M11.8 6.2l-1.2 1.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (key.includes("afternoon")) {
    return (
      <svg className="vp-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="2.8" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className="vp-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 11.5h11M4.5 11.5a3.5 3.5 0 0 1 7 0M8 4.5v2M4.3 6.8l1.2 1M11.7 6.8l-1.2 1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** Compact visual course-length dots for short medicine courses (up to 10 days). */
export function CourseDots({ days }: { days: number }) {
  if (days <= 0 || days > 10) return null;
  return (
    <span className="vp-course-dots" aria-hidden="true">
      {Array.from({ length: days }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

/** Tags an aftercare instruction with a subtle recovery-window phase label when wording matches. */
export function carePhaseLabel(step: string): string | undefined {
  const s = step.toLowerCase();
  if (/\b(30\s*min|45\s*min|1\s*hour|2\s*hour|gauze|bite|numb|spit)\b/.test(s)) return "First 1–2 hrs";
  if (/\b(24\s*hour|first\s*day|tonight|today|cold\s*compress|ice\s*pack)\b/.test(s)) return "First 24 hrs";
  if (/\b(day\s*2|days|warm\s*salt|rinse|next\s*few|week)\b/.test(s)) return "Days 2–7";
  if (/\b(brush|floss|avoid\s*hard|sticky|chew\s*on\s*the\s*other)\b/.test(s)) return "Daily care";
  return undefined;
}
