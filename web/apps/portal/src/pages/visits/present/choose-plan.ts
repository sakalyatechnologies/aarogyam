// "Go with this": the plan changes, loaded only when the doctor taps it (it pulls in the chart's treatment model).
import type { DentalTerm, NewPlan, PlanItem, Plan, PresentStudio, VisitId } from "@aarogyam/api-client";

import { blankDraft, buildPlan, defaultMaterial, treatmentOf, type TreatmentKey } from "../../patients/v2/tooth-chart/model.js";
import { planned } from "../../patients/v2/tooth-chart/quick-plan.js";
import { OPTION_TREATMENTS, treatmentsForOption } from "./option-map.js";

export interface Ctx {
  create: (input: NewPlan) => Promise<Plan>;
  cancel: (item: PlanItem) => Promise<unknown>;
  visitId: VisitId;
  terms: readonly DentalTerm[];
  planItems: readonly PlanItem[];
}
export interface Chosen { made: readonly PlanItem[]; old: readonly PlanItem[]; label: string }

async function planSteps(ctx: Ctx, tooth: number, keys: readonly TreatmentKey[]): Promise<readonly PlanItem[]> {
  const firstKey = keys[0];
  if (firstKey === undefined) return [];
  const items = keys.flatMap((key, i) => {
    const draft = { ...blankDraft(), tx: key, status: "Planned" as const, material: defaultMaterial(treatmentOf(key), ctx.terms) };
    const material = ctx.terms.find((t) => t.id === draft.material)?.label;
    return buildPlan(tooth, draft, material).items.map((item) => ({ ...item, phase: i + 1 }));
  });
  const title = keys.length === 1
    ? `${treatmentOf(firstKey).label} · tooth ${String(tooth)}`
    : `${keys.map((k) => treatmentOf(k).label).join(" + ")} · tooth ${String(tooth)}`;
  const saved = await ctx.create({ title, items, visit_id: ctx.visitId });
  const before = new Set(ctx.planItems.map((i) => i.id));
  const fresh = saved.items.filter((i) => !before.has(i.id));
  return fresh.length > 0 ? fresh : saved.items;
}

/** Cancels the proposed item(s) of the old suggestion on the tooth, then plans every step of the chosen option as one phased plan. */
export async function chooseOption(ctx: Ctx, studio: PresentStudio | undefined, tooth: number, situation: string, option: string): Promise<Chosen | undefined> {
  const keys = treatmentsForOption(option);
  if (keys.length === 0) return undefined;
  const suggested = studio?.situations.find((s) => s.tooth === tooth && s.key === situation)?.options.find((o) => o.suggested === true);
  const oldKeys = suggested === undefined ? [] : (OPTION_TREATMENTS[suggested.key] ?? []);
  const old = ctx.planItems.filter((i) => i.tooth === tooth && i.status === "proposed" && oldKeys.some((k) => planned(i, k)));
  for (const item of old) await ctx.cancel(item);
  const made = await planSteps(ctx, tooth, keys);
  const label = keys.map((k) => treatmentOf(k).label).join(" + ");
  return made.length === 0 ? undefined : { made, old, label };
}

/** Cancels what was just planned and plans the old suggestion again. */
export async function undoChoice(ctx: Ctx, tooth: number, chosen: Chosen): Promise<void> {
  for (const item of chosen.made) await ctx.cancel(item);
  const oldKeys = chosen.old
    .map((item) => Object.values(OPTION_TREATMENTS).flat().find((k) => planned({ ...item, status: "proposed" }, k)))
    .filter((k): k is TreatmentKey => k !== undefined);
  if (oldKeys.length > 0) await planSteps(ctx, tooth, oldKeys);
}
