import { MonitorSmartphone, Sparkles } from "lucide-react";
import { useNavigate } from "react-router";
import { useCallback, useEffect, useState } from "react";

import { randomUuid, visitId as visitIdSchema, type Patient, type ToothSurface } from "@aarogyam/api-client";
import { ApiErrorNotice } from "@aarogyam/app-kit";
import { useToast } from "@sakalya/ui";

import { SkeletonRows } from "../../../../components/skeleton-rows.js";
import { useClinic } from "../../../../clinic.js";
import { useDentalChart, usePatient, useProcedures, useRecordProcedure, useStaff, useVisitMouth, useVisits } from "../../../../queries.js";
import { usePlans } from "../../../treatment-plans/queries.js";
import { Odontogram } from "../../../visits/odontogram/odontogram.js";
import { ExplainMode } from "../explain/explain-mode.js";
import { Bento, PillButton, Pills, PopoverPill } from "../kit.js";
import { useVisitSession } from "../visit-session.js";
import { useToothHealthSaver } from "./health-row.js";
import { MultiQuickPlan } from "./multi-quick-plan.js";
import { ProgressLine } from "./progress-line.js";
import { ChartKey, DENTITIONS, LOOKS, ToothChart, VIEWS } from "./tooth-chart.js";
import { ToothPanel } from "./tooth-panel.js";
import { useChartPrefs, type ChartDentition } from "./use-chart-prefs.js";

const NO_VISIT = visitIdSchema.parse("no-visit");

/** The New look tooth chart: rows or 3D arch, with the tooth's history and the Add treatment form beside it. */
export function ToothChartBlock({ patientId }: { patientId: Patient["id"] }) {
  const { can, session } = useClinic();
  const toast = useToast();
  const visit = useVisitSession();
  const recordProcedure = useRecordProcedure(visit.visit?.id ?? NO_VISIT, patientId);
  const chart = useDentalChart(patientId);
  const plans = usePlans(patientId);
  const procedures = useProcedures(can("clinical.read") ? patientId : undefined);
  // Doctors' names come from the team list, which only people who manage staff may read; others see no name on a row.
  const staff = useStaff(can("staff.manage"));
  const [selected, setSelected] = useState<number | undefined>(undefined);
  const [surface, setSurface] = useState<ToothSurface | null>(null);
  const [prefs, setPrefs] = useChartPrefs(session.user.id);
  // Adult (32 teeth) unless this patient is a child (under 12, or only milk teeth charted); a choice lasts for this patient's page only.
  const patientRecord = usePatient(patientId);
  const [chosenDentition, setChosenDentition] = useState<ChartDentition | undefined>(undefined);
  const age = patientRecord.data?.age_years;
  const milkOnly = chart.data !== undefined && chart.data.current.length > 0 && chart.data.current.every((e) => e.tooth >= 51);
  const dentition: ChartDentition = chosenDentition ?? (milkOnly || (age != null && age < 12) ? "child" : "adult");
  const visits = useVisits(can("clinical.read") ? patientId : undefined);
  const saver = useToothHealthSaver(patientId);
  // The tooth a long press picked: its panel starts dictating the note once.
  const [dictate, setDictate] = useState<number | undefined>(undefined);
  const dictated = useCallback(() => {
    setDictate(undefined);
  }, []);
  // Select several teeth: the teeth picked so far (in order), or none when the mode is off.
  const [multi, setMulti] = useState<readonly number[] | undefined>(undefined);
  const startMulti = useCallback((tooth: number) => {
    setMulti((now) => (now === undefined ? [tooth] : now.includes(tooth) ? now : [...now, tooth]));
    setSelected(undefined);
    setSurface(null);
  }, []);
  const multiOn = multi !== undefined;
  useEffect(() => {
    if (!multiOn) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMulti(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [multiOn]);
  const [explaining, setExplaining] = useState(false);
  const navigate = useNavigate();
  // Show patient opens on the open visit, or else on the patient's latest visit, so it works from any patient page.
  const latestVisit = visits.data?.items.reduce<(typeof visits.data.items)[number] | undefined>((a, v) => (a === undefined || v.started_at > a.started_at ? v : a), undefined);
  const presentId = can("clinical.read") ? (visit.visit?.id ?? latestVisit?.id) : undefined;
  // warm Show patient: the mouth snapshot, then its route chunk and art, while the doctor charts (§1.12 speed)
  const mouth = useVisitMouth(presentId);
  useEffect(() => {
    const snapshot = mouth.data;
    if (snapshot !== undefined) void import("../../../visits/present/prefetch.js").then((m) => { m.prefetchPresent(snapshot); });
  }, [mouth.data]);

  if (chart.isPending) {
    return (
      <Bento level={2} title="Dental chart">
        <SkeletonRows count={2} tall label="Loading the dental chart" />
      </Bento>
    );
  }
  if (chart.isError) {
    return (
      <Bento level={2} title="Dental chart">
        <ApiErrorNotice title="Couldn't load the dental chart" error={chart.error} onRetry={() => void chart.refetch()} />
      </Bento>
    );
  }
  const planItems = plans.data?.items.flatMap((plan) => plan.items) ?? [];
  const members = staff.data?.members ?? [];
  const planned = planItems.filter((item) => item.tooth != null && (item.status === "proposed" || item.status === "accepted")).length;
  const done = new Set(chart.data.current.filter((e) => e.finding !== "sound").map((e) => e.tooth)).size;
  const statuses = chart.data.statuses ?? [];
  const noted = new Set((chart.data.tooth_notes ?? []).map((n) => n.tooth));
  const canWrite = can("clinical.write");
  // Nothing is open until a tooth is picked, so the chart keeps the full width.
  const panel =
    selected === undefined ? null : (
    <ToothPanel
      patientId={patientId}
      tooth={selected}
      surface={surface}
      visitId={visit.visit?.id}
      startVisit={visit.canWrite ? visit.startVisit : undefined}
      canWrite={visit.canWrite}
      presentVisitId={presentId}
      terms={chart.data.terms}
      stages={chart.data.stages}
      planItems={planItems}
      procedures={procedures.data?.items ?? []}
      who={(id) => (id == null ? undefined : members.find((m) => m.id === id)?.display_name)}
      onClose={() => {
        setSelected(undefined);
      }}
      entries={chart.data.current.filter((e) => e.tooth === selected)}
      status={statuses.find((s) => s.tooth === selected)}
      condition={chart.data.conditions?.find((c) => c.tooth === selected)}
      eruption={chart.data.eruptions?.find((e) => e.tooth === selected)}
      dictate={dictate === selected}
      onDictateStarted={dictated}
    />
  );
  const multiOpen = canWrite && visit.canWrite && visit.visit !== undefined;
  const multiPanel =
    multi === undefined ? null : (
      <aside className="tc-panel" aria-label="Selected teeth panel">
        {multiOpen && visit.visit !== undefined ? (
          <MultiQuickPlan key={multi.join(",")} patientId={patientId} teeth={multi} visitId={visit.visit.id} terms={chart.data.terms} planItems={planItems} entries={chart.data.current} />
        ) : (
          <p className="tc-empty">Open a visit to plan treatment on these teeth.</p>
        )}
      </aside>
    );
  return (
    <Bento
      level={2}
      title="Dental chart"
      sub={`${String(planned)} planned · ${String(done)} treated`}
      action={
        <div className="p360-tools">
          {prefs.look === "classic" ? null : (
            <Pills label="Chart view" size="sm" options={VIEWS} value={prefs.view} onChange={(view) => { setPrefs({ view }); }} />
          )}
          {/* The look, the dentition and the key are set once, so they share one menu. */}
          <PopoverPill label="View" title="Chart view options">
            <div className="p360-viewmenu">
              <p className="mk-flabel">Style</p>
              <Pills label="Chart look" size="sm" options={LOOKS} value={prefs.look} onChange={(look) => { setPrefs({ look }); }} />
              {prefs.look === "classic" ? null : (
                <>
                  <p className="mk-flabel">Teeth</p>
                  <Pills label="Dentition" size="sm" options={DENTITIONS} value={dentition} onChange={setChosenDentition} />
                </>
              )}
              <p className="mk-flabel">Key</p>
              <ChartKey view={prefs.look === "classic" ? "treatment" : prefs.view} />
            </div>
          </PopoverPill>
          {multiOpen && visit.visit !== undefined ? (
            <PillButton
              variant="ghost"
              disabled={recordProcedure.isPending}
              icon={<Sparkles aria-hidden="true" />}
              onClick={() => {
                recordProcedure.mutate(
                  { name: "Scaling", surfaces: [], status: "done", code: { system: "aarogyam", code: "scaling" }, client_id: randomUuid() },
                  {
                    onSuccess: () => { toast.show({ title: "Full-mouth scaling recorded", tone: "success" }); },
                    onError: () => { toast.show({ title: "Couldn't record scaling. Please try again.", tone: "danger" }); },
                  },
                );
              }}
            >
              Scaling
            </PillButton>
          ) : null}
          {/* one mode (§1.12): Show patient opens Present with Teeth and X-rays tabs; without a visit, the X-rays alone */}
          <PillButton
            variant="ghost"
            className="xp-open"
            icon={<MonitorSmartphone aria-hidden="true" />}
            onClick={() => {
              if (presentId === undefined) setExplaining(true);
              else void navigate(`/visits/${presentId}/mouth`);
            }}
          >
            Show patient
          </PillButton>
        </div>
      }
    >
      {explaining ? (
        <ExplainMode
          patientId={patientId}
          onExit={() => {
            setExplaining(false);
          }}
        />
      ) : null}
      <div className="tc-wrap">
        <div className="tc-multibar" role="status">
          {multi === undefined ? null : (
            <>
              <span>{`${String(multi.length)} ${multi.length === 1 ? "tooth" : "teeth"} selected`}</span>
              <button type="button" className="tc-chip" onClick={() => { setMulti(undefined); }}>
                Clear
              </button>
            </>
          )}
        </div>
        <ProgressLine history={chart.data.current} procedures={procedures.data?.items ?? []} since={visits.data?.items.map((v) => v.started_at).sort()[0]} />
        {prefs.look === "classic" ? (
          // The existing odontogram with its five surfaces; a tooth opens the same panel as the other views.
          <Odontogram
            patientId={patientId}
            chart={chart.data}
            planItems={planItems}
            onRecord={undefined}
            panel={panel ?? <></>}
            compact
            shownTooth={selected}
            onPick={(tooth, picked) => {
              setSelected(tooth);
              setSurface(picked);
            }}
            onLongPress={(tooth) => {
              setSelected(tooth);
              setSurface(null);
              setDictate(tooth);
            }}
          />
        ) : (
          <div className="tc-split" data-open={selected === undefined && multi === undefined ? undefined : ""}>
            <ToothChart
              look={prefs.look}
              dentition={dentition}
              view={prefs.view}
              current={chart.data.current}
              statuses={statuses}
              noted={noted}
              planItems={planItems}
              selected={multi === undefined ? selected : undefined}
              multi={multi === undefined ? undefined : new Set(multi)}
              onSelect={(tooth, how) => {
                if (multi !== undefined) {
                  const rest = multi.filter((t) => t !== tooth);
                  setMulti(rest.length === multi.length ? [...multi, tooth] : rest.length === 0 ? undefined : rest);
                } else if (how?.shift === true) startMulti(tooth);
                else {
                  setSelected(tooth);
                  setSurface(null);
                }
              }}
              onLongPress={startMulti}
              onHealthKey={
                canWrite
                  ? (tooth, health) => {
                      const before = statuses.find((s) => s.tooth === tooth);
                      setSelected(tooth);
                      setSurface(null);
                      saver.save(tooth, { health, note: before?.note ?? "", months: before?.treat_within_months ?? undefined });
                    }
                  : undefined
              }
            />
            {multi === undefined ? panel : multiPanel}
          </div>
        )}
      </div>
    </Bento>
  );
}
