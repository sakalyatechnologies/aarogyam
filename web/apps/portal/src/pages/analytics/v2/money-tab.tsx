import { Download, Eye, EyeOff, HandCoins, Hourglass, Scale, Wallet } from "lucide-react";
import { useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router";

import { EXPENSE_CATEGORIES, type Analytics, type Collections, type PendingReport } from "@aarogyam/api-client";
import { ApiErrorNotice, formatRupees } from "@aarogyam/app-kit";
import { BentoCard, Link, Tag } from "@sakalya/ui";

import { Skeleton } from "../../../components/mk/index.js";
import { CATEGORY_LABEL } from "../../../lib/expenses.js";
import { compactRupees } from "../../../lib/money.js";
import { useExpenses, usePendingReport, useTodayMoney } from "../../billing/queries.js";
import { MoneyEye, useShowMoney } from "../../today/v2/money.js";
import { Body, Empty } from "../../today/v2/widget-parts.js";
import { SERIES_LABEL, bucketLabel, isEmpty, parseSeries, periodRows, totals, type MoneySeries } from "../analytics-data.js";
import { series, swatch } from "../chart-tooltip.js";
import { IncomeVsExpensesChart, MethodStackChart, WeeklyCollectionsChart } from "../money-charts.js";
import { useAnalytics, useRangeCollections } from "../queries.js";
import { expenseWindow, windowLabel, type RangeWindow } from "./range.js";
import { Tile } from "./tiles.js";

const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const METHOD_LABEL: Readonly<Record<string, string>> = { cash: "Cash", upi: "UPI", card: "Card", bank: "Bank transfer", cheque: "Cheque", insurance: "Insurance" };
const methodName = (method: string) => METHOD_LABEL[method] ?? method.charAt(0).toUpperCase() + method.slice(1).replaceAll("_", " ");

/** A money card: the title, the eye, and the body only while the eye is open. Nothing inside is fetched or drawn until then. */
function MoneyCard({ title, subtitle, wide, eye, children }: { title: string; subtitle: string; wide: string; eye?: string; children: ReactNode }) {
  const [shown] = useShowMoney();
  return (
    <div className={`an2-cell ${wide}`}>
      <BentoCard title={title} subtitle={subtitle} action={<MoneyEye what={eye ?? title.toLowerCase()} className="an2-eye" />}>
        {shown ? children : <p className="an2-veil">Hidden. Press the eye to show the amounts.</p>}
      </BentoCard>
    </div>
  );
}

/** Money: income and expenses, what was collected and how, what is still owed, and the expense log. Needs `finance.view`. */
export function MoneyTab({ win }: { win: RangeWindow }) {
  const [shown] = useShowMoney();
  const report = useAnalytics({ from: win.from, to: win.to, bucket: win.bucket });
  const pending = usePendingReport(shown);
  if (report.isError && report.data === undefined) {
    return <ApiErrorNotice title="Couldn't load money figures" error={report.error} onRetry={() => void report.refetch()} />;
  }
  if (report.data === undefined) return <Loading />;
  return <Money report={report.data} win={win} pending={pending} />;
}

const csvSafe = (raw: string): string => {
  const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${s.replaceAll('"', '""')}"`;
};

const rupeesPlain = (paise: number): string => (paise / 100).toFixed(2);

function exportMoneyCsv(report: Analytics, win: RangeWindow) {
  const lines: string[] = [];
  lines.push(["Section", "Period / Name", "Metric 1", "Metric 2", "Metric 3", "Metric 4"].map(csvSafe).join(","));
  for (const row of periodRows(report)) {
    const income = typeof row.income === "number" ? row.income : 0;
    const expenses = typeof row.expenses === "number" ? row.expenses : 0;
    const net = income - expenses;
    lines.push([
      "Period P&L",
      row.label,
      `Income ₹${rupeesPlain(Math.round(income * 100))}`,
      `Expenses ₹${rupeesPlain(Math.round(expenses * 100))}`,
      `Net ₹${rupeesPlain(Math.round(net * 100))}`,
      "",
    ].map(csvSafe).join(","));
  }
  for (const proc of report.procedures_by_category) {
    if ((proc.amount_paise ?? 0) <= 0 && proc.count === 0) continue;
    lines.push([
      "Treatment revenue",
      proc.key.replaceAll("_", " "),
      `${String(proc.count)} procedures`,
      `₹${rupeesPlain(proc.amount_paise ?? 0)}`,
      "",
      "",
    ].map(csvSafe).join(","));
  }
  for (const doc of report.doctors ?? []) {
    lines.push([
      "Doctor performance",
      doc.name,
      `${String(doc.patients_seen)} patients`,
      `${String(doc.procedures_done)} procedures`,
      `Billed ₹${rupeesPlain(doc.billed_paise ?? 0)}`,
      `Collected ₹${rupeesPlain(doc.collected_paise ?? 0)}`,
    ].map(csvSafe).join(","));
  }
  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `aarogyam-finance-${win.from}-to-${win.to}.csv`;
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
}

const PROC_LABEL = (key: string) =>
  key === "uncategorised" ? "Other / uncategorised" : key.charAt(0).toUpperCase() + key.slice(1).replaceAll("_", " ");

function Money({ report, win, pending }: { report: Analytics; win: RangeWindow; pending: ReturnType<typeof usePendingReport> }) {
  const byDay = win.bucket === "day";
  const [shown, toggleMoney] = useShowMoney();
  const todayMoney = useTodayMoney(shown);
  const t = totals(report);
  const owed = pending.data;
  // The Income, Expenses and Net tiles pick what the chart shows; kept in the URL as `?series=`, like the range and tab.
  const [params, setParams] = useSearchParams();
  const only = parseSeries(params.get("series"));
  const choose = (next: MoneySeries | undefined) => {
    setParams(
      (current) => {
        const url = new URLSearchParams(current);
        if (next === undefined) url.delete("series");
        else url.set("series", next);
        return url;
      },
      { replace: true },
    );
  };
  const toggle = (key: MoneySeries) => ({
    pressed: only === key,
    pressHint: only === key ? "Show income, expenses and net together" : `Show only ${SERIES_LABEL[key].toLowerCase()} in the chart`,
    onPress: () => {
      choose(only === key ? undefined : key);
    },
  });
  const monthTarget = todayMoney.data?.month_target_paise ?? 0;
  const monthCollected = todayMoney.data?.collected_this_month_paise ?? 0;
  const targetPct = monthTarget > 0 ? Math.min(100, Math.round((monthCollected / monthTarget) * 100)) : 0;
  return (
    <div className="an2-stack">
      <div className="an2-toolbar" role="region" aria-label="Financial controls">
        <p className="an2-toolbar-note">
          {shown ? `Showing financial summary for ${windowLabel(win)}.` : "Amounts are hidden for front-desk privacy."}
        </p>
        <div className="an2-toolbar-actions">
          <button type="button" className="an2-all" onClick={() => { toggleMoney(!shown); }}>
            {shown ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
            <span>{shown ? "Hide amounts" : "Show amounts"}</span>
          </button>
          {shown ? (
            <button
              type="button"
              className="an2-all"
              onClick={() => { exportMoneyCsv(report, win); }}
            >
              <Download className="size-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
          ) : null}
        </div>
      </div>
      {shown && monthTarget > 0 ? (
        <div className="an2-goal" role="region" aria-label="Monthly revenue target">
          <div className="an2-row">
            <span>This month's collection goal</span>
            <b>{`${formatRupees(monthCollected)} of ${formatRupees(monthTarget)} (${String(targetPct)}%)`}</b>
          </div>
          <div className="an2-track" aria-hidden="true">
            <span style={{ width: `${String(Math.max(2, targetPct))}%`, background: series(1) }} />
          </div>
        </div>
      ) : null}
      <ul className="an2-kpis" aria-label="Money totals for the range">
        <Tile money label="Income" value={compactRupees(t.incomePaise)} hint="Payments received" icon={<Wallet className="size-4" />} {...toggle("income")} />
        <Tile money label="Expenses" value={compactRupees(t.expensesPaise)} hint="Including stock received" icon={<HandCoins className="size-4" />} {...toggle("expenses")} />
        <Tile
          money
          label="Net"
          value={`${t.netPaise < 0 ? "−" : ""}${compactRupees(Math.abs(t.netPaise))}`}
          hint={t.incomePaise > 0 ? `${String(Math.round((t.netPaise / t.incomePaise) * 100))}% profit margin` : "No income yet"}
          icon={<Scale className="size-4" />}
          {...toggle("net")}
        />
        <Tile
          money
          label="Outstanding"
          value={owed === undefined ? "—" : compactRupees(owed.outstanding_paise)}
          hint={owed === undefined ? (pending.isError ? "Couldn't load" : "Loading") : `${String(owed.patients)} ${owed.patients === 1 ? "patient owes" : "patients owe"}`}
          icon={<Hourglass className="size-4" />}
        />
      </ul>
      <div className="an2-grid">
        <MoneyCard title={only === undefined ? "Income vs expenses" : SERIES_LABEL[only]} subtitle={SUBTITLE[only ?? "all"]} wide="an2-w8" eye="income vs expenses">
          <IncomeBody
            report={report}
            only={only}
            onShowAll={() => {
              choose(undefined);
            }}
          />
        </MoneyCard>
        <MoneyCard title="Billed vs collected" subtitle={`Where the money went, ${windowLabel(win)}`} wide="an2-w4">
          <BilledBody win={win} pending={pending} />
        </MoneyCard>
        <MoneyCard title="Top treatments by revenue" subtitle="Highest-earning procedure categories" wide="an2-w6">
          <TopTreatmentsBody report={report} />
        </MoneyCard>
        <MoneyCard title="Doctor performance" subtitle="Patients seen, procedures and collections by doctor" wide="an2-w6">
          <DoctorPerformanceBody report={report} />
        </MoneyCard>
        <MoneyCard title="Who owes money" subtitle="Oldest unpaid bills — follow up or open to collect" wide="an2-w12">
          <PendingFollowUpBody pending={pending} />
        </MoneyCard>
        <MoneyCard title={byDay ? "Collections by day" : "Collections by week"} subtitle={byDay ? "Payments received each day" : "Payments received each week"} wide="an2-w8">
          <CollectionsBody win={win} />
        </MoneyCard>
        <MoneyCard title="Collections by method" subtitle="How patients paid" wide="an2-w4">
          <MethodBody win={win} />
        </MoneyCard>
        <MoneyCard title="Expenses by category" subtitle="Share of everything spent" wide="an2-w4">
          <CategoryBody report={report} />
        </MoneyCard>
        <MoneyCard title="Expense log" subtitle={win.days > 42 ? "The last six weeks of the range, newest first" : "Newest first"} wide="an2-w8">
          <ExpenseLog win={win} enabled={shown} />
        </MoneyCard>
      </div>
    </div>
  );
}

const SUBTITLE: Readonly<Record<MoneySeries | "all", string>> = {
  all: "Received and spent in each period; the latest is so far",
  income: "Received in each period; the latest is so far",
  expenses: "Spent in each period; the latest is so far",
  net: "Received less spent in each period; the latest is so far",
};

function IncomeBody({ report, only, onShowAll }: { report: Analytics; only: MoneySeries | undefined; onShowAll: () => void }) {
  const animate = useReducedMotion() !== true;
  if (isEmpty(report) || periodRows(report).every((r) => (r.income ?? 0) === 0 && (r.expenses ?? 0) === 0)) {
    return <Empty title="No income or expenses in this range" description="Payments and expenses you record show here." />;
  }
  const chart = <IncomeVsExpensesChart rows={periodRows(report)} animate={animate} only={only} />;
  if (only === undefined) return chart;
  return (
    <div className="an2-series">
      <button type="button" className="an2-all" onClick={onShowAll}>
        Show all
      </button>
      {chart}
    </div>
  );
}

function BilledBody({ win, pending }: { win: RangeWindow; pending: ReturnType<typeof usePendingReport> }) {
  const collections = useRangeCollections(win, true, "prev");
  return (
    <Body query={collections} label="billed and collected" rows={4} isEmpty={(c) => c.invoiced_paise === 0 && c.collected_paise === 0} empty={<Empty title="Nothing billed yet" description="Invoices and payments show here." />}>
      {(c) => <BilledFlow c={c} pending={pending} />}
    </Body>
  );
}

function BilledFlow({ c, pending }: { c: Collections; pending: ReturnType<typeof usePendingReport> }) {
  const rate = c.invoiced_paise > 0 ? Math.round((c.collected_paise / c.invoiced_paise) * 100) : null;
  const top = Math.max(c.invoiced_paise, c.collected_paise, 1);
  const lines = [
    { key: "billed", label: "Billed", paise: c.invoiced_paise, color: series(4) },
    { key: "collected", label: "Collected", paise: c.collected_paise, color: series(1) },
    { key: "outstanding", label: "Still to collect", paise: c.outstanding_paise, color: series(2) },
  ];
  // Summed from the bills: the report's own buckets are not amounts in every build.
  const ages = pending.data === undefined ? undefined : Object.fromEntries(["0_30", "31_60", "61_90", "90_plus"].map((k) => [k, pending.data.items.filter((i) => i.bucket === k).reduce((sum, i) => sum + i.balance_paise, 0)]));
  const before = c.previous?.collected_paise;
  const change = before === undefined || before <= 0 ? null : Math.round(((c.collected_paise - before) / before) * 100);
  return (
    <div className="an2-flow">
      {lines.map((l) => (
        <div key={l.key}>
          <div className="an2-row">
            <span>{l.label}</span>
            <b>{formatRupees(l.paise)}</b>
          </div>
          {l.key === "collected" && change !== null ? (
            <p className="an2-delta" data-dir={change < 0 ? "down" : "up"}>{`${change < 0 ? "−" : "+"}${String(Math.abs(change))}% vs previous period`}</p>
          ) : null}
          <div className="an2-track" aria-hidden="true">
            <span style={{ width: `${String(Math.max(2, (l.paise / top) * 100))}%`, background: l.color }} />
          </div>
        </div>
      ))}
      {c.discount_paise <= 0 ? null : (
        <div className="an2-row">
          <span>Discount given</span>
          <b>{formatRupees(c.discount_paise)}</b>
        </div>
      )}
      <div className="an2-rate">
        <span>Collection rate</span>
        <b>{rate === null ? "—" : `${String(rate)}%`}</b>
      </div>
      {ages === undefined ? null : (
        <ul className="an2-ages" aria-label="Owed by age of the bill">
          {(
            [
              ["0_30", "Up to 30 days"],
              ["31_60", "31 to 60"],
              ["61_90", "61 to 90"],
              ["90_plus", "Over 90"],
            ] as const
          ).map(([key, label]) => (
            <li key={key}>
              <span>{label}</span>
              <b>{formatRupees(ages[key] ?? 0)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Collections over the range: by day up to a month, else by week, with the split by method. */
function CollectionsBody({ win }: { win: RangeWindow }) {
  const animate = useReducedMotion() !== true;
  const collections = useRangeCollections(win, true);
  const byDay = win.bucket === "day";
  const points = (c: Collections) => (byDay ? c.by_day : c.by_week);
  return (
    <Body
      query={collections}
      label={byDay ? "collections by day" : "collections by week"}
      isEmpty={(c) => points(c).length === 0 || points(c).every((w) => w.amount_paise === 0)}
      empty={<Empty title="Nothing collected yet" description={byDay ? "Payments you record show here day by day." : "Payments you record show here week by week."} />}
    >
      {(c) => (
        <>
          <WeeklyCollectionsChart
            animate={animate}
            rows={points(c).map((w) => ({
              label: byDay ? dayLabel(w.date) : bucketLabel(w.date, "week"),
              tip: `${byDay ? dayLabel(w.date) : `Week of ${dayLabel(w.date)}`} (${String(w.payments)} payments)`,
              value: w.amount_paise / 100,
            }))}
          />
          <MethodSplit c={c} byDay={byDay} animate={animate} />
        </>
      )}
    </Body>
  );
}

/** The same weeks split by how patients paid. Absent when the report carries no per-method split. */
function MethodSplit({ c, byDay, animate }: { c: Collections; byDay: boolean; animate: boolean }) {
  const points = byDay ? c.by_day : c.by_week;
  const keys = [...new Set(points.flatMap((w) => w.by_method.filter((m) => m.amount_paise > 0).map((m) => m.method)))];
  if (keys.length === 0) return null;
  const methods = keys.map((key, i) => ({ key, name: methodName(key), color: series(i + 1) }));
  const rows = points.map((w) => ({
    label: byDay ? dayLabel(w.date) : bucketLabel(w.date, "week"),
    tip: byDay ? dayLabel(w.date) : `Week of ${dayLabel(w.date)}`,
    ...Object.fromEntries(keys.map((k) => [k, (w.by_method.find((m) => m.method === k)?.amount_paise ?? 0) / 100])),
  }));
  return (
    <div className="an2-split">
      <h3 className="an2-sub">By payment method</h3>
      <MethodStackChart rows={rows} methods={methods} animate={animate} />
      <ul className="an-legend" aria-label="Payment methods">
        {methods.map((m) => (
          <li key={m.key}>
            <span className="an-sw" style={swatch(m.color)} aria-hidden="true" />
            <span>{m.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MethodBody({ win }: { win: RangeWindow }) {
  const collections = useRangeCollections(win, true);
  return (
    <Body query={collections} label="collections by method" rows={4} isEmpty={(c) => c.by_method.length === 0} empty={<Empty title="No payments yet" />}>
      {(c) => (
        <ul className="an2-bars" aria-label="Collections by method">
          {c.by_method.map((m, i) => (
            <li key={m.method}>
              <div className="an2-row">
                <span>{methodName(m.method)}</span>
                <b>{`${formatRupees(m.amount_paise)} (${String(Math.round(m.share_bps / 100))}%)`}</b>
              </div>
              <div className="an2-track" aria-hidden="true">
                <span style={{ width: `${String(Math.max(2, m.share_bps / 100))}%`, background: series(i + 1) }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Body>
  );
}

function CategoryBody({ report }: { report: Analytics }) {
  const sums = EXPENSE_CATEGORIES.map((category, i) => ({
    category,
    color: series(i + 1),
    paise: report.buckets.reduce((s, b) => s + (b.expenses?.find((e) => e.category === category)?.amount_paise ?? 0), 0),
  })).filter((c) => c.paise > 0);
  const total = sums.reduce((s, c) => s + c.paise, 0);
  if (total === 0) return <Empty title="No expenses in this range" description="Add expenses under Billing, Expenses." />;
  return (
    <ul className="an2-bars" aria-label="Expenses by category">
      {sums
        .sort((a, b) => b.paise - a.paise)
        .map((c) => (
          <li key={c.category}>
            <div className="an2-row">
              <span>{CATEGORY_LABEL[c.category]}</span>
              <b>{`${formatRupees(c.paise)} (${String(Math.round((c.paise / total) * 100))}%)`}</b>
            </div>
            <div className="an2-track" aria-hidden="true">
              <span style={{ width: `${String(Math.max(2, (c.paise / total) * 100))}%`, background: c.color }} />
            </div>
          </li>
        ))}
    </ul>
  );
}

function ExpenseLog({ win, enabled }: { win: RangeWindow; enabled: boolean }) {
  const expenses = useExpenses(expenseWindow(win), enabled);
  return (
    <Body query={expenses} label="expenses" rows={4} isEmpty={(d) => d.items.length === 0} empty={<Empty title="No expenses in this range" description="Add them under Billing, Expenses." />}>
      {(d) => (
        <div className="an2-scroll">
          <table className="an2-table">
            <caption className="mk-sr">Expenses in the last six weeks</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Type</th>
                <th scope="col">Note</th>
                <th scope="col" className="num">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {d.items.map((e) => (
                <tr key={e.id} data-void={e.status === "void" ? "1" : undefined}>
                  <td>{dayLabel(e.spent_on)}</td>
                  <td>
                    <Tag>{e.category_name}</Tag>
                  </td>
                  <td>{e.note ?? ""}</td>
                  <td className="num">
                    {e.status === "void" ? <span className="mk-sr">Void </span> : null}
                    {formatRupees(e.amount_paise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Body>
  );
}

function TopTreatmentsBody({ report }: { report: Analytics }) {
  const rows = [...report.procedures_by_category]
    .filter((p) => (p.amount_paise ?? 0) > 0)
    .sort((a, b) => (b.amount_paise ?? 0) - (a.amount_paise ?? 0))
    .slice(0, 6);
  const total = rows.reduce((s, r) => s + (r.amount_paise ?? 0), 0);
  if (rows.length === 0 || total === 0) {
    return <Empty title="No billed treatments in this range" description="Issued bills with procedure items show here." />;
  }
  return (
    <ul className="an2-bars" aria-label="Top treatments by revenue">
      {rows.map((r, i) => {
        const paise = r.amount_paise ?? 0;
        const pct = Math.round((paise / total) * 100);
        return (
          <li key={r.key}>
            <div className="an2-row">
              <span>{`${PROC_LABEL(r.key)} · ${String(r.count)}`}</span>
              <b>{`${formatRupees(paise)} (${String(pct)}%)`}</b>
            </div>
            <div className="an2-track" aria-hidden="true">
              <span style={{ width: `${String(Math.max(2, pct))}%`, background: series((i % 6) + 1) }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function DoctorPerformanceBody({ report }: { report: Analytics }) {
  const doctors = report.doctors ?? [];
  if (doctors.length === 0) {
    return <Empty title="No doctor activity in this range" description="Visits, procedures and collections by doctor show here." />;
  }
  const topCollected = Math.max(1, ...doctors.map((d) => d.collected_paise ?? 0));
  return (
    <ul className="an2-bars" aria-label="Doctor performance">
      {doctors.map((d, i) => {
        const collected = d.collected_paise ?? 0;
        const billed = d.billed_paise ?? 0;
        const pct = Math.round((collected / topCollected) * 100);
        return (
          <li key={d.practitioner_id}>
            <div className="an2-row">
              <span>{`${d.name} · ${String(d.patients_seen)} pts · ${String(d.procedures_done)} procs`}</span>
              <b>{`${formatRupees(collected)}${billed > collected ? ` / ${formatRupees(billed)} billed` : ""}`}</b>
            </div>
            <div className="an2-track" aria-hidden="true">
              <span style={{ width: `${String(Math.max(2, pct))}%`, background: series((i % 6) + 1) }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PendingFollowUpBody({ pending }: { pending: ReturnType<typeof usePendingReport> }) {
  return (
    <Body
      query={pending}
      label="pending dues"
      rows={4}
      isEmpty={(p: PendingReport) => p.items.length === 0}
      empty={<Empty title="All bills are paid" description="Patients with unpaid balances show here oldest-first." />}
    >
      {(p: PendingReport) => (
        <div className="an2-stack">
          <div className="an2-scroll">
            <table className="an2-table">
              <caption className="mk-sr">Oldest pending patient bills</caption>
              <thead>
                <tr>
                  <th scope="col">Patient</th>
                  <th scope="col">Bill</th>
                  <th scope="col">Overdue</th>
                  <th scope="col" className="num">Balance</th>
                  <th scope="col" className="num">Action</th>
                </tr>
              </thead>
              <tbody>
                {p.items.slice(0, 6).map((item) => (
                  <tr key={item.invoice_id}>
                    <td>{`${item.patient.name} · ${item.patient.number}`}</td>
                    <td>{item.number ?? "—"}</td>
                    <td>
                      <Tag tone={item.age_days > 60 ? "danger" : item.age_days > 30 ? "warning" : "neutral"}>
                        {`${String(item.age_days)}d`}
                      </Tag>
                    </td>
                    <td className="num">{formatRupees(item.balance_paise)}</td>
                    <td className="num">
                      <Link href={`/billing/invoices/${item.invoice_id}`} className="text-xs font-semibold text-primary-text hover:underline">
                        Open bill
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {p.items.length > 6 ? (
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Link href="/billing/pending" className="text-xs font-semibold text-primary-text hover:underline">
                {`View all ${String(p.items.length)} unpaid bills →`}
              </Link>
            </div>
          ) : null}
        </div>
      )}
    </Body>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading money figures">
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

