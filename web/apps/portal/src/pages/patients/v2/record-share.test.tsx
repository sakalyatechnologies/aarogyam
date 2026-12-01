import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { NEW_LOOK_KEY } from "../../../lib/new-look.js";
import { PEOPLE, fakeApi, renderPortal } from "../../../test/render.js";
import type { Fixtures } from "@aarogyam/api-client/fake";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(NEW_LOOK_KEY, "1");
});
afterEach(() => {
  localStorage.clear();
});

function seeded(change: (fixtures: Fixtures) => void = () => undefined) {
  let path = "";
  const backend = fakeApi((fixtures) => {
    const sunrise = fixtures.clinics.find((c) => c.slug === "sunrise");
    const patient = fixtures.patients.find((p) => p.clinic_id === sunrise?.id);
    path = `/patients/${patient?.id ?? ""}`;
    change(fixtures);
  });
  return { backend, path };
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "More" }));
  await user.click(await screen.findByRole("menuitem", { name: "Share records…" }));
  return screen.findByRole("dialog", { name: "Share records" });
}

describe("Share records from Patient 360", () => {
  it("makes a 7-day chart and bills link and lists it under earlier links", async () => {
    const user = userEvent.setup();
    const { backend, path } = seeded();
    renderPortal(path, { as: PEOPLE.asha, backend });
    const dialog = await openDialog(user);
    expect(within(dialog).getByText("No links yet.")).toBeTruthy();
    await user.click(within(dialog).getByRole("checkbox", { name: "Chart" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Bills" }));
    await user.click(within(dialog).getByRole("radio", { name: "7 days" }));
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => {
      expect(within(dialog).getByText(new RegExp(`${window.location.origin}/shared/\\w+`))).toBeTruthy();
    });
    expect(within(dialog).getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/PIN/);
    const earlier = within(dialog).getByRole("region", { name: "Earlier links" });
    await waitFor(() => {
      expect(earlier.textContent).toMatch(/Chart, Bills/);
    });
    expect(earlier.textContent).toMatch(/Active/);
    expect(earlier.textContent).toMatch(/opened 0 times/);
  });

  it("does not offer Bills without billing.read", async () => {
    const user = userEvent.setup();
    const { backend, path } = seeded((fixtures) => {
      const membership = fixtures.memberships.find((m) => m.user_id === PEOPLE.farah);
      if (membership !== undefined) membership.role = { key: "assistant", name: "Assistant", permissions: ["patients.read", "clinical.read", "appointments.read"] };
    });
    renderPortal(path, { as: PEOPLE.farah, backend });
    const dialog = await openDialog(user);
    expect(within(dialog).getByRole("checkbox", { name: "Chart" })).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "X-rays" })).toBeTruthy();
    expect(within(dialog).queryByRole("checkbox", { name: "Bills" })).toBeNull();
  });

  it("shows earlier links once more than one was made, newest first", async () => {
    const user = userEvent.setup();
    const { backend, path } = seeded();
    renderPortal(path, { as: PEOPLE.asha, backend });
    let dialog = await openDialog(user);
    for (const kind of ["X-rays", "Chart"]) {
      await user.click(within(dialog).getByRole("checkbox", { name: kind }));
      await user.click(within(dialog).getByRole("button", { name: "Create" }));
      await within(dialog).findByRole("button", { name: "Done" });
      await user.click(within(dialog).getByRole("button", { name: "Done" }));
      dialog = await openDialog(user);
    }
    const items = within(within(dialog).getByRole("region", { name: "Earlier links" })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toMatch(/^Chart/);
    expect(items[1]?.textContent).toMatch(/^X-rays/);
  });
});
