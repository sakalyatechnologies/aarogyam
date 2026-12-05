import { Armchair, ClipboardList, UserPlus, Users } from "lucide-react";
import { useReducedMotion } from "motion/react";

import type { Analytics } from "@aarogyam/api-client";
import { ApiErrorNotice, formatRupees } from "@aarogyam/app-kit";
import { BentoCard, Heatmap } from "@sakalya/ui";

import { Empty, Skeleton } from "../../../components/mk/index.js";
import { AGE_LABEL, CHAIR_TIME_LABEL, SEX_LABEL, SOURCE_LABEL, REFERRAL_LABEL, chairTimeSlices, VISIT_LABEL, WEEKDAY, busyGrid, hourLabel, isEmpty, periodRows, totals } from "../analytics-data.js";
import { DonutCard } from "../breakdown-charts.js";
import { ChairChart, PatientMixChart } from "../chair-charts.js";
import { useAnalytics } from "../queries.js";
import { OffersCard } from "./offers-card.js";
import type { RangeWindow } from "./range.js";
import { Tile } from "./tiles.js";

/** `endodontics` → `Endodontics`, `root_canal` → `Root canal`. */
export const prettyKey = (key: string) => {
  const spaced = key.replaceAll("_", " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/** Practice: who came, what was done, how the chairs were used and when it was busy. Nothing here is money. */
export function PracticeTab({ win }: { win: RangeWindow }) {
  const report = useAnalytics({ from: win.from, to: win.to, bucket: win.bucket });
  if (report.isError && report.data === undefined) {
    return <ApiErrorNotice title="Couldn't load analytics" error={report.error} onRetry={() => void report.refetch()} />;
  }
  if (report.data === undefined) return <Loading />;
  if (isEmpty(report.data)) {
    return <Empty art="chart" title="Nothing to show yet">Charts fill in once the clinic has visits in this range.</Empty>;
  }
  return <Practice report={report.data} updating={report.isPlaceholderData} win={win} />;
}

function Practice({ report, updating, win }: { report: Analytics; updating: boolean; win: RangeWindow }) {
  const animate = useReducedMotion() !== true;
  const rows = periodRows(report);
  const t = totals(report);
  const newPatients = rows.reduce((s, r) => s + r.newPatients, 0);
  const procedures = report.procedures_by_category.reduce((s, p) => s + p.count, 0);
  const use = t.chairUse === null ? null : Math.round(t.chairUse * 100);
  const procedureLabels = Object.fromEntries(report.procedures_by_category.map((p) => [p.key, prettyKey(p.key)]));
  // Rupees per kind only for those allowed to see money: the API sends null otherwise.
  const amounts = Object.fromEntries(report.procedures_by_category.flatMap((p) => (p.amount_paise == null ? [] : [[p.key, formatRupees(p.amount_paise)] as const])));
  const sources = [
    { key: "booked", count: report.visit_sources.booked },
    { key: "walk_in", count: report.visit_sources.walk_in },
  ];
  return (
    <div className="an2-stack" aria-busy={updating}>
      <ul className="an2-kpis" aria-label="Practice totals for the range">
        <Tile label="Patients seen" value={String(t.patients)} hint="New and returning" icon={<Users className="size-4" />} />
        <Tile label="New patients" value={String(newPatients)} hint={t.patients === 0 ? undefined : `${String(Math.round((newPatients / t.patients) * 100))}% of patients seen`} icon={<UserPlus className="size-4" />} />
        <Tile label="Procedures" value={String(procedures)} hint="Done in this range" icon={<ClipboardList className="size-4" />} />
        <Tile label="Avg chair use" value={use === null ? "—" : `${String(use)}%`} hint="Booked over open time" icon={<Armchair className="size-4" />} meter={use} />
      </ul>
      <div className="an2-grid">
        <div className="an2-cell an2-w6">
          <PatientMixChart rows={rows} animate={animate} />
        </div>
        <div className="an2-cell an2-w6">
          <DonutCard
            title="Procedures"
            hint="What was done, by kind"
            area="an-procedures"
            data={report.procedures_by_category}
            labels={procedureLabels}
            unit="done"
            animate={animate}
            amounts={amounts}
          />
        </div>
        <div className="an2-cell an2-w6">
          <ChairChart report={report} rows={rows} animate={animate} />
        </div>
        <div className="an2-cell an2-w6">
          <BusyHoursCard report={report} />
        </div>
        <div className="an2-cell an2-w12">
          <ChairHoursCard report={report} />
        </div>
        <div className="an2-cell an2-w12">
          <OffersCard win={win} />
        </div>
        <div className="an2-cell an2-w4">
          <DonutCard title="Age" hint="Patients seen, by age" area="an-age" data={report.patients.age_bands} labels={AGE_LABEL} unit="patients" animate={animate} />
        </div>
        <div className="an2-cell an2-w4">
          <DonutCard title="Visit kind" hint="Visits by appointment kind" area="an-visit" data={report.patients.visit_kinds} labels={VISIT_LABEL} unit="visits" animate={animate} />
        </div>
        <div className="an2-cell an2-w4">
          <DonutCard title="Sex" hint="Patients seen, by recorded sex" area="an-sex" data={report.patients.sex} labels={SEX_LABEL} unit="patients" animate={animate} />
        </div>
        <div className="an2-cell an2-w4">
          <DonutCard title="Chair time" hint="Booked minutes, by what they were for" area="an-chair-time" data={chairTimeSlices(report.chair_time)} labels={CHAIR_TIME_LABEL} unit="min" animate={animate} />
        </div>
        <div className="an2-cell an2-w4">
          <DonutCard title="Booked or walk-in" hint="Visits, by how they came" area="an-sources" data={sources} labels={SOURCE_LABEL} unit="visits" animate={animate} />
        </div>
        <div className="an2-cell an2-w4">
          <DonutCard title="Referral source" hint="New patients, by how they found you" area="an-referral" data={report.patients.referral_sources} labels={REFERRAL_LABEL} unit="new" animate={animate} />
        </div>
        <div className="an2-cell an2-w12">
          <BentoCard title="Lab turnaround" subtitle="Orders received back from dental labs in this range">
            {report.lab_turnaround.orders_received === 0 ? (
              <Empty art="calendar" title="No lab orders received yet">Average lab turnaround shows here once lab work comes back.</Empty>
            ) : (
              <div className="an2-rate">
                <span>{`${String(report.lab_turnaround.orders_received)} lab ${report.lab_turnaround.orders_received === 1 ? "order" : "orders"} received`}</span>
                <b>{report.lab_turnaround.average_days === null || report.lab_turnaround.average_days === undefined ? "—" : `${String(report.lab_turnaround.average_days)} days avg`}</b>
              </div>
            )}
          </BentoCard>
        </div>
      </div>
    </div>
  );
}

/** Visits by weekday and starting hour, drawn by the shared Heatmap. */
function BusyHoursCard({ report }: { report: Analytics }) {
  const grid = busyGrid(report);
  const max = Math.max(1, ...report.busy_hours.map((h) => h.visits));
  return (
    <BentoCard title="Busy hours" subtitle="Visits by weekday and starting hour">
      {report.busy_hours.length === 0 ? (
        <Empty art="calendar" title="No visits in this range">The busiest hours show here once patients are seen.</Empty>
      ) : (
        <div className="an2-heat">
          <Heatmap
            columns={grid.hours.map(hourLabel)}
            rows={grid.rows.map((r) => ({ id: String(r.weekday), label: WEEKDAY[r.weekday - 1] ?? "", values: r.cells.map((c) => c.visits) }))}
            max={max}
            describe={(value, row, column) => `${row.label} ${column}: ${String(value)} visits`}
            summary="Visits by weekday and hour"
            legend={{ low: "Quiet", high: "Busy" }}
            showValues={false}
          />
        </div>
      )}
    </BentoCard>
  );
}

/** Booked minutes per chair and hour (all days of the range added). Nothing when the report has no occupancy. */
function ChairHoursCard({ report }: { report: Analytics }) {
  const cells = report.occupancy.by_chair_hour;
  const hours = [...new Set(cells.map((c) => c.hour))].sort((a, b) => a - b);
  const chairs = report.chairs.filter((chair) => cells.some((c) => c.room_id === chair.id));
  return (
    <BentoCard title="Chair occupancy" subtitle="Booked minutes by chair and hour">
      {cells.length === 0 || chairs.length === 0 ? (
        <Empty art="calendar" title="No chair bookings in this range">Chair occupancy shows here once appointments are booked.</Empty>
      ) : (
        <div className="an2-heat">
          <Heatmap
            columns={hours.map(hourLabel)}
            rows={chairs.map((chair) => ({ id: chair.id, label: chair.name, values: hours.map((h) => cells.find((c) => c.room_id === chair.id && c.hour === h)?.booked_minutes ?? 0) }))}
            max={Math.max(1, ...cells.map((c) => c.booked_minutes))}
            describe={(value, row, column) => `${row.label} ${column}: ${String(value)} minutes booked`}
            summary="Booked minutes by chair and hour"
            legend={{ low: "Free", high: "Booked" }}
            showValues={false}
          />
        </div>
      )}
    </BentoCard>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading analytics">
      <div className="an2-kpis" aria-hidden="true">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} shape="stat" />
        ))}
      </div>
      <div className="an2-grid" aria-hidden="true">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} shape="block" className="an2-w6" style={{ height: 240 }} />
        ))}
      </div>
    </div>
  );
}
