import type { SharedRecords } from "@aarogyam/api-client";

import { rupeesText } from "../../lib/money.js";

const formatDay = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

const words = (value: string) => value.replace(/_/g, " ");

/** The records a clinic chose to share: the chart, X-rays and bills, plain and printable. */
export function RecordsBody({ records }: { records: SharedRecords }) {
  const { chart, xrays, bills } = records;
  return (
    <div className="shp-rx">
      <div className="shp-meta">
        <div>
          <b>{records.patient_name}</b>
          <div className="shp-muted">Your records</div>
        </div>
        <div className="shp-right shp-muted">Link works until {formatDay(records.expires_at)}</div>
      </div>
      {chart == null ? null : (
        <section aria-labelledby="shp-chart">
          <h2 id="shp-chart" className="shp-title">Chart</h2>
          {chart.length === 0 ? (
            <p className="shp-muted">Nothing on the chart yet.</p>
          ) : (
            <ul className="shp-items">
              {chart.map((entry, index) => (
                <li key={index}>
                  <b>
                    {entry.tooth == null ? "Mouth" : `Tooth ${String(entry.tooth)}`}
                    {entry.surface == null || entry.surface === "" ? "" : ` (${entry.surface})`}
                    {entry.finding == null ? "" : `: ${words(entry.finding)}`}
                  </b>
                  <div className="shp-muted">
                    {formatDay(entry.effective_at)}
                    {entry.elsewhere === true ? " · done elsewhere" : ""}
                  </div>
                  {entry.note == null || entry.note === "" ? null : <div className="shp-muted">{entry.note}</div>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {xrays == null ? null : (
        <section aria-labelledby="shp-xrays">
          <h2 id="shp-xrays" className="shp-title">X-rays</h2>
          {xrays.length === 0 ? (
            <p className="shp-muted">No X-rays.</p>
          ) : (
            <ul className="shp-items">
              {xrays.map((xray) => {
                const name = xray.label ?? xray.caption ?? "X-ray";
                return (
                  <li key={xray.id}>
                    {xray.mime_type.startsWith("image/") ? (
                      <a href={xray.url} target="_blank" rel="noreferrer">
                        <img src={xray.url} alt={name} loading="lazy" style={{ maxWidth: "100%", maxHeight: 220 }} />
                      </a>
                    ) : null}
                    <div>
                      <a href={xray.url} target="_blank" rel="noreferrer">
                        <b>{name}</b>
                      </a>
                    </div>
                    <div className="shp-muted">
                      {formatDay(xray.taken_at)}
                      {xray.tooth == null ? "" : ` · Tooth ${String(xray.tooth)}`}
                      {xray.caption == null || xray.caption === "" || xray.caption === name ? "" : ` · ${xray.caption}`}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {bills == null ? null : (
        <section aria-labelledby="shp-bills">
          <h2 id="shp-bills" className="shp-title">Bills</h2>
          {bills.length === 0 ? (
            <p className="shp-muted">No bills.</p>
          ) : (
            <ul className="shp-items">
              {bills.map((bill) => (
                <li key={bill.id}>
                  <b className="shp-mono">{bill.number ?? "Bill"}</b>
                  {bill.issued_at == null ? null : <span className="shp-muted"> · {formatDay(bill.issued_at)}</span>}
                  <div className="shp-muted">
                    Total {rupeesText(bill.total_paise)} · Paid {rupeesText(bill.paid_paise)} · Balance{" "}
                    {rupeesText(Math.max(0, bill.total_paise - bill.paid_paise))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
