import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { NEW_LOOK_KEY } from "../../../lib/new-look.js";
import { PEOPLE, fakeApi, renderPortal } from "../../../test/render.js";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(NEW_LOOK_KEY, "1");
});
afterEach(() => {
  localStorage.clear();
});

describe("Patient tags", () => {
  it("adds a tag lowercased with Enter, shows it as a chip, and removes it with ×", async () => {
    const user = userEvent.setup();
    let path = "";
    const backend = fakeApi((fixtures) => {
      const sunrise = fixtures.clinics.find((c) => c.slug === "sunrise");
      path = `/patients/${fixtures.patients.find((p) => p.clinic_id === sunrise?.id)?.id ?? ""}`;
    });
    renderPortal(path, { as: PEOPLE.asha, backend });
    await user.click(await screen.findByRole("button", { name: "+ Tag" }));
    await user.type(screen.getByLabelText("New tag"), "VIP{Enter}");
    expect(await screen.findByText("vip")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Remove tag vip" }));
    await screen.findByRole("button", { name: "+ Tag" });
    expect(screen.queryByText("vip")).toBeNull();
  });

  it("keeps both tags when two are added one right after the other", async () => {
    const user = userEvent.setup();
    let path = "";
    const backend = fakeApi((fixtures) => {
      const sunrise = fixtures.clinics.find((c) => c.slug === "sunrise");
      path = `/patients/${fixtures.patients.find((p) => p.clinic_id === sunrise?.id)?.id ?? ""}`;
    });
    renderPortal(path, { as: PEOPLE.asha, backend });
    await user.click(await screen.findByRole("button", { name: "+ Tag" }));
    await user.type(screen.getByLabelText("New tag"), "alpha{Enter}");
    const again = await screen.findByRole("button", { name: "+ Tag" });
    await waitFor(() => { expect(again).toHaveProperty("disabled", false); });
    await user.click(again);
    await user.type(screen.getByLabelText("New tag"), "beta{Enter}");
    await waitFor(() => {
      expect(screen.getByText("alpha")).toBeTruthy();
      expect(screen.getByText("beta")).toBeTruthy();
    });
  });
});
