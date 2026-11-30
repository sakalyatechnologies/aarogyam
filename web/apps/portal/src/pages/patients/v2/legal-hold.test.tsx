import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fakeTokenFor } from "@aarogyam/api-client/fake";
import { patientId } from "@aarogyam/api-client";

import { NEW_LOOK_KEY } from "../../../lib/new-look.js";
import { NOW, PEOPLE, fakeApi, renderPortal } from "../../../test/render.js";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(NEW_LOOK_KEY, "1");
});
afterEach(() => {
  localStorage.clear();
});

function seeded() {
  let path = "";
  const backend = fakeApi((fixtures) => {
    const sunrise = fixtures.clinics.find((c) => c.slug === "sunrise");
    const patient = fixtures.patients.find((p) => p.clinic_id === sunrise?.id);
    path = `/patients/${patient?.id ?? ""}`;
  });
  return { backend, path };
}

async function openMore(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "More" }));
}

describe("Legal hold on a patient", () => {
  it("lets the owner hold with a reason, shows the tag, then release it", async () => {
    const user = userEvent.setup();
    const { backend, path } = seeded();
    renderPortal(path, { as: PEOPLE.asha, backend });
    await openMore(user);
    await user.click(await screen.findByRole("menuitem", { name: "Legal hold…" }));
    await user.click(await screen.findByRole("button", { name: "Place on hold" }));
    expect(await screen.findByText("Give a reason of 3 to 300 characters.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Court order 12/2026");
    await user.click(screen.getByRole("button", { name: "Place on hold" }));
    expect(await screen.findByText("Patient placed on legal hold")).toBeTruthy();
    const tag = await screen.findByText("Legal hold");
    expect(tag.closest("span[title]")?.getAttribute("title")).toContain("Court order 12/2026");

    await openMore(user);
    await user.click(await screen.findByRole("menuitem", { name: "Legal hold…" }));
    await user.click(await screen.findByRole("button", { name: "Release hold" }));
    expect(await screen.findByText("Legal hold released")).toBeTruthy();
    await waitFor(() => { expect(screen.queryByText("Legal hold", { selector: ".mk-tag" })).toBeNull(); });
  });

  it("shows the tag from the record on load, without the reason for a role without settings.manage", async () => {
    const { backend, path } = seeded();
    const id = path.split("/").pop() ?? "";
    const owner = backend.client({ host: "sunrise.localtest.me", getToken: () => fakeTokenFor({ id: PEOPLE.asha }), now: () => NOW });
    const held = await owner.setPatientLegalHold(patientId.parse(id), { held: true, reason: "Court order 12/2026" });
    expect(held.ok).toBe(true);
    renderPortal(path, { as: PEOPLE.farah, backend });
    const tag = await screen.findByText("Legal hold");
    const title = tag.closest("span[title]")?.getAttribute("title") ?? "";
    expect(title).toContain("Since");
    expect(title).not.toContain("Court order");
  });

  it("shows a role without settings.manage no menu item", async () => {
    const user = userEvent.setup();
    const { backend, path } = seeded();
    renderPortal(path, { as: PEOPLE.farah, backend });
    await openMore(user);
    expect(await screen.findByRole("menuitem", { name: "Follow-up" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Legal hold…" })).toBeNull();
  });
});
