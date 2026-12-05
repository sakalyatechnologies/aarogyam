// Which chart treatments each Show patient option means (the studio's `plan_models`). Kept tiny: the Present route reads it
// before anything else loads. Single- and multi-step options (e.g. root canal + crown) can be chosen with "Go with this".
import type { TreatmentKey } from "../../patients/v2/tooth-chart/model.js";

export const OPTION_TREATMENTS: Readonly<Record<string, readonly TreatmentKey[]>> = {
  rct_crown: ["root_canal", "crown"],
  extract_implant: ["extraction", "implant"],
  extract_bridge: ["extraction", "bridge"],
  extract: ["extraction"],
  implant: ["implant"],
  bridge: ["bridge"],
  remove: ["extraction"],
  filling: ["filling"],
  crown: ["crown"],
  veneer: ["veneer"],
  scaling: ["scaling"],
};

export const treatmentsForOption = (option: string): readonly TreatmentKey[] => OPTION_TREATMENTS[option] ?? [];

export const singleTreatment = (option: string): TreatmentKey | undefined => {
  const keys = OPTION_TREATMENTS[option];
  return keys?.length === 1 ? keys[0] : undefined;
};
