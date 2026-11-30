import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { fakeTokenFor } from "@aarogyam/api-client/fake";

import { NOW, PEOPLE, fakeApi, renderPortal } from "../../test/render.js";

const asha = (backend: ReturnType<typeof fakeApi>) => backend.client({ host: "sunrise.localtest.me", getToken: () => fakeTokenFor({ id: PEOPLE.asha }), now: () => NOW });

describe("Settings: opening hours", () => {
  it("shows the week and saves it", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    renderPortal("/settings?tab=hours", { as: PEOPLE.asha, backend });
    expect(await screen.findByText(/Analytics measures chair utilisation/)).toBeTruthy();
    const monday = await screen.findByRole("group", { name: "Monday" });
    const start = within(monday).getByLabelText("Monday start");
    await user.clear(start);
    await user.type(start, "08:30");
    await user.click(screen.getByRole("button", { name: "Save opening hours" }));
    expect(await screen.findByText("Opening hours saved")).toBeTruthy();
    await waitFor(async () => {
      const hours = await asha(backend).getClinicHours();
      if (!hours.ok) throw new Error("expected hours");
      expect(hours.value.shifts.find((s) => s.weekday === 1)?.starts).toBe("08:30");
    });
  });

  it("is hidden from the front desk", async () => {
    renderPortal("/settings?tab=hours", { as: PEOPLE.farah });
    await screen.findByRole("tablist", { name: /Settings/ }).catch(() => undefined);
    await screen.findAllByText(/Booking & notifications|Your account/);
    expect(screen.queryByText("Save opening hours")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Opening hours" })).toBeNull();
  });
});

describe("Settings: privacy notice", () => {
  it("publishes a new version and lists the earlier one", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    renderPortal("/settings?tab=privacy", { as: PEOPLE.asha, backend });
    expect(await screen.findByText(/No version published yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Publish new version" }));
    await user.type(await screen.findByLabelText("Label"), "v1 2026-11");
    await user.type(screen.getByLabelText("Notice text"), "We keep your records safe.");
    expect(screen.getByText(/Patients who consent from now on agree to this version/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText("New privacy notice published")).toBeTruthy();
    expect(await screen.findByText("We keep your records safe.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Publish new version" }));
    const label = await screen.findByLabelText("Label");
    expect(label).toHaveProperty("value", "v1 2026-11");
    await user.clear(label);
    await user.type(label, "v2 2026-12");
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText(/Earlier versions \(1\)/)).toBeTruthy();
    const list = await asha(backend).listConsentNotices();
    if (!list.ok) throw new Error("expected notices");
    expect(list.value.items.map((n) => n.version)).toEqual([2, 1]);
  });

  it("is hidden from the front desk", async () => {
    renderPortal("/settings?tab=privacy", { as: PEOPLE.farah });
    await screen.findAllByText(/Booking & notifications|Your account/);
    expect(screen.queryByRole("tab", { name: "Privacy notice" })).toBeNull();
    expect(screen.queryByText("Publish new version")).toBeNull();
  });
});
