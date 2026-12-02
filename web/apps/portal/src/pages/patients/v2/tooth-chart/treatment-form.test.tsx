import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import type { DentalTerm } from "@aarogyam/api-client";

import { TreatmentForm } from "./treatment-form.js";
import { blankDraft, buildEntries, type Draft } from "./model.js";

afterEach(cleanup);

const term = (id: string, label: string): DentalTerm => ({ id, kind: "procedure", label, own: false, retired: false });
const terms = [term("root_canal", "Root canal treatment"), term("rct_bmp", "RCT: BMP (cleaning and shaping)"), term("rct_obturation", "RCT: Obturation")];
const stages = { root_canal: ["rct_bmp", "rct_obturation"] };

const seen: { latest: Draft } = { latest: blankDraft() };
function Harness() {
  const [draft, setDraft] = useState(blankDraft());
  const change = (next: Draft) => {
    seen.latest = next;
    setDraft(next);
  };
  return <TreatmentForm tooth={36} draft={draft} onChange={change} terms={terms} stages={stages} editing={false} planned={false} busy={false} error={undefined} onAddMaterial={() => Promise.reject(new Error("no"))} onSave={() => undefined} onBack={() => undefined} onClose={() => undefined} />;
}

describe("treatment stages", () => {
  it("offers the stages of a root canal and records the chosen one in place of the treatment", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.queryByText("RCT: BMP (cleaning and shaping)")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Root canal" }));
    await user.click(screen.getByRole("button", { name: "RCT: BMP (cleaning and shaping)" }));
    expect(buildEntries(36, { ...seen.latest, status: "In progress" })[0]?.procedure).toBe("rct_bmp");
    await user.click(screen.getByRole("button", { name: "Crown" }));
    expect(screen.queryByText("RCT: Obturation")).toBeNull();
    expect(buildEntries(36, seen.latest)[0]?.procedure).toBe("crown");
  });
});
