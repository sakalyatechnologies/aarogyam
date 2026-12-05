import { ArrowLeft } from "lucide-react";
import { useState } from "react";

import type { DentalTerm, ToothSurface } from "@aarogyam/api-client";
import { Button, Field, Select, Switch, TextInput } from "@sakalya/ui";

import { SURFACES, surfaceLabel } from "../../../visits/odontogram/model.js";
import { Chip } from "../kit.js";
import { TREATMENTS, allowsElsewhere, allowsSurfaces, defaultMaterial, canalOptions, lengthProblem, materialChoices, statusesFor, treatmentOf, type Draft, type TreatmentKey, type TxStatus } from "./model.js";

const NO_MATERIAL = "none";
const NO_STAGES: Readonly<Record<string, readonly string[]>> = {};
const COMPLETING_STAGES = new Set(["rct_obturation", "crown_cementation"]);
/** Left to right: where the work stands, from not started to finished. */
const STATUS_ORDER: readonly TxStatus[] = ["Planned", "In progress", "Completed", "Watch"];

/** The Add / Edit treatment form: treatment, surfaces, material (only those that suit the treatment), status, root canal details and a note. */
export function TreatmentForm({
  tooth,
  draft,
  onChange,
  terms,
  stages = NO_STAGES,
  editing,
  planned,
  busy,
  error,
  onAddMaterial,
  onSave,
  onBack,
  onClose,
}: {
  tooth: number;
  draft: Draft;
  onChange: (next: Draft) => void;
  terms: readonly DentalTerm[];
  /** Stages of a treatment's procedure (root canal, crown), from the chart. */
  stages?: Readonly<Record<string, readonly string[]>>;
  /** Editing a recorded row: Planned is not offered, since the work already happened. */
  editing: boolean;
  /** Editing a planned row: saving records the work. */
  planned: boolean;
  busy: boolean;
  error: string | undefined;
  onAddMaterial: (label: string) => Promise<DentalTerm>;
  onSave: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const tx = treatmentOf(draft.tx);
  // A new treatment starts with none chosen, so the doctor picks one; an existing one is already chosen.
  const [chosen, setChosen] = useState(editing || planned);
  const materials = materialChoices(tx, terms);
  const [newMaterial, setNewMaterial] = useState("");
  const [addError, setAddError] = useState<string | undefined>(undefined);
  const stageIds = stages[tx.procedure] ?? [];
  const rct = draft.tx === "root_canal";
  const lengthError = rct ? lengthProblem(draft.length) : undefined;
  const surfaces = allowsSurfaces(tx, draft.status);
  const hasMore = draft.surfaces.length > 0 || draft.material !== "" || draft.note !== "" || draft.elsewhere;
  const toggle = <T extends string>(list: readonly T[], value: T): T[] => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const pickTreatment = (key: TreatmentKey) => {
    setChosen(true);
    const next = treatmentOf(key);
    const keep = materialChoices(next, terms).some((m) => m.id === draft.material);
    onChange({
      ...draft,
      tx: key,
      material: keep ? draft.material : defaultMaterial(next, terms),
      canals: [],
      stage: undefined,
      surfaces: allowsSurfaces(next, draft.status) ? draft.surfaces : [],
      status: statusesFor(key).includes(draft.status) ? draft.status : "Completed",
    });
  };
  const statuses = [...statusesFor(draft.tx)]
    .sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b))
    .filter((s) => !(editing && s === "Planned") && (s !== "Watch" || draft.status === "Watch"));

  const addMaterial = () => {
    const label = newMaterial.trim();
    if (label === "") return;
    setAddError(undefined);
    onAddMaterial(label).then(
      (term) => {
        setNewMaterial("");
        onChange({ ...draft, material: term.id });
      },
      () => {
        setAddError("Couldn't add that material. Please try again.");
      },
    );
  };

  return (
    <form
      className="tc-form"
      aria-label={`${editing ? "Edit" : "Add"} treatment for tooth ${String(tooth)}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (lengthError === undefined && chosen) onSave();
      }}
    >
      <p className="tc-label" id="tc-tx-label">
        Treatment
      </p>
      <div className="tc-chips" role="group" aria-labelledby="tc-tx-label">
        {TREATMENTS.map((t) => (
          <Chip
            key={t.key}
            pressed={chosen && draft.tx === t.key}
            onClick={() => {
              pickTreatment(t.key);
            }}
          >
            {t.label}
          </Chip>
        ))}
      </div>

      {chosen && stageIds.length > 0 ? (
        <>
          <p className="tc-label" id="tc-stage-label">
            Stage
          </p>
          <div className="tc-chips" role="group" aria-labelledby="tc-stage-label">
            {stageIds.map((id) => (
              <Chip
                key={id}
                pressed={draft.stage === id}
                onClick={() => {
                  const nextStage = draft.stage === id ? undefined : id;
                  const inferredStatus: TxStatus =
                    nextStage === undefined
                      ? draft.status
                      : COMPLETING_STAGES.has(nextStage)
                        ? "Completed"
                        : "In progress";
                  onChange({
                    ...draft,
                    stage: nextStage,
                    status: statuses.includes(inferredStatus) ? inferredStatus : draft.status,
                  });
                }}
              >
                {terms.find((t) => t.id === id)?.label ?? id}
              </Chip>
            ))}
          </div>
        </>
      ) : null}

      {rct ? (
        <div className="tc-rct">
          <p className="tc-label" style={{ margin: 0 }} id="tc-canals-label">
            Root canal details
          </p>
          <div className="tc-chips" role="group" aria-labelledby="tc-canals-label">
            {canalOptions(tooth).map((name) => (
              <Chip
                key={name}
                pressed={draft.canals.includes(name)}
                onClick={() => {
                  onChange({ ...draft, canals: toggle(draft.canals, name) });
                }}
              >
                {name}
              </Chip>
            ))}
          </div>
          <div className="tc-two">
            <Field label="Sitting">
              <Select
                options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `Sitting ${String(n)}` }))}
                value={String(draft.sitting)}
                onValueChange={(value) => {
                  onChange({ ...draft, sitting: Number(value) });
                }}
              />
            </Field>
            {/* The hint sits under the input, so both inputs start on the same line. */}
            <Field label="Working length (mm)" error={lengthError}>
              <TextInput
                value={draft.length}
                placeholder="21"
                inputMode="decimal"
                aria-describedby={lengthError === undefined ? "tc-length-hint" : undefined}
                onChange={(event) => {
                  onChange({ ...draft, length: event.target.value });
                }}
              />
              {lengthError === undefined ? (
                <p id="tc-length-hint" className="tc-hint">
                  For every canal chosen
                </p>
              ) : null}
            </Field>
          </div>
        </div>
      ) : null}

      <p className="tc-label" id="tc-status-label">
        Status
      </p>
      <div className="tc-chips" role="group" aria-labelledby="tc-status-label">
        {statuses.map((s: TxStatus) => (
          <Chip
            key={s}
            pressed={draft.status === s}
            onClick={() => {
              onChange({ ...draft, status: s, surfaces: allowsSurfaces(tx, s) ? draft.surfaces : [] });
            }}
          >
            {s === "Completed" ? "Done" : s}
          </Chip>
        ))}
      </div>
      {draft.status === "Planned" ? <p className="tc-meta">Adds the treatment to the patient's plan with no estimate yet.</p> : null}
      {planned ? <p className="tc-meta">Saving records this planned treatment as work on the tooth.</p> : null}

      {surfaces ? (
        <>
          <p className="tc-label" id="tc-surf-label">
            Surfaces
          </p>
          <div className="tc-chips" role="group" aria-labelledby="tc-surf-label">
            {SURFACES.map((s: ToothSurface) => (
              <Chip
                key={s}
                pressed={draft.surfaces.includes(s)}
                onClick={() => {
                  onChange({ ...draft, surfaces: toggle(draft.surfaces, s) });
                }}
              >
                {surfaceLabel(tooth, s)}
              </Chip>
            ))}
          </div>
        </>
      ) : null}
      {tx.materials.length === 0 ? null : (
        <>
          <div className="tc-chips" role="group" aria-label="Quick material">
            {materials.slice(0, 4).map((m) => (
              <Chip
                key={m.id}
                pressed={draft.material === m.id}
                onClick={() => {
                  onChange({ ...draft, material: draft.material === m.id ? "" : m.id });
                }}
              >
                {m.label}
              </Chip>
            ))}
          </div>
          <Field label="Material">
            <Select
              options={[{ value: NO_MATERIAL, label: "None" }, ...materials.map((m) => ({ value: m.id, label: m.label }))]}
              value={draft.material === "" ? NO_MATERIAL : draft.material}
              onValueChange={(value) => {
                onChange({ ...draft, material: value === NO_MATERIAL ? "" : value });
              }}
            />
          </Field>
        </>
      )}

      <details className="tc-more" open={hasMore || undefined}>
        <summary>More details</summary>
      {tx.materials.length === 0 ? null : (
        <div className="tc-add">
          <div>
            <Field label="New material" error={addError}>
              <TextInput
                value={newMaterial}
                placeholder="Add a material the clinic uses"
                onChange={(event) => {
                  setNewMaterial(event.target.value);
                }}
              />
            </Field>
          </div>
          <Button variant="secondary" type="button" onClick={addMaterial} disabled={newMaterial.trim() === ""}>
            Add
          </Button>
        </div>
      )}

      {allowsElsewhere(draft) ? (
        <Switch
          label="Done elsewhere"
          checked={draft.elsewhere}
          onCheckedChange={(checked) => {
            onChange({ ...draft, elsewhere: checked });
          }}
        />
      ) : null}
      <Field label="Treatment note">
        <TextInput
          value={draft.note}
          placeholder={rct ? "e.g. BMP done, CaOH placed" : "e.g. Class II, shade A2"}
          onChange={(event) => {
            onChange({ ...draft, note: event.target.value });
          }}
        />
      </Field>

      </details>

      {error === undefined ? null : (
        <p role="alert" className="tc-error">
          {error}
        </p>
      )}
      <div className="tc-actions" style={{ marginTop: 12 }}>
        <Button type="submit" disabled={busy || lengthError !== undefined || !chosen}>
          {busy ? "Saving…" : editing ? "Update treatment" : "Save treatment"}
        </Button>
        <Button variant="secondary" type="button" icon={<ArrowLeft aria-hidden="true" className="size-4" />} onClick={onBack}>
          Back
        </Button>
        <Button variant="secondary" type="button" onClick={onClose}>
          Close
        </Button>
      </div>
    </form>
  );
}
