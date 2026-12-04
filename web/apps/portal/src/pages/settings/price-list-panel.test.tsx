import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { PEOPLE, fakeApi, renderPortal } from "../../test/render.js";

afterEach(cleanup);

describe("Settings → Price list (Bills as)", () => {
  it("maps a custom-coded price entry to a chart treatment stage and clears it on edit", async () => {
    const user = userEvent.setup();
    renderPortal("/settings?tab=price-list", { as: PEOPLE.asha });

    const table = await screen.findByRole("table", { name: "Price list" });
    expect(within(table).getByRole("columnheader", { name: "Bills as" })).toBeTruthy();

    // Add a custom-coded RCT stage entry mapped via "Bills as".
    await user.click(screen.getByRole("button", { name: "Add entry" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a price list entry" });
    await user.type(within(dialog).getByLabelText(/^Name/), "Endo Sitting 1");
    await user.type(within(dialog).getByLabelText(/^Code/), "RCT-S1");
    await user.selectOptions(within(dialog).getByLabelText(/^Bills as/), "rct_access_opening");
    await user.type(within(dialog).getByLabelText(/^Price/), "1500");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    const rowButton = await within(table).findByRole("button", { name: "Endo Sitting 1" });
    expect(rowButton.closest("tr")?.textContent).toContain("RCT: Access opening");

    // Edit the entry to clear "Bills as".
    await user.click(rowButton);
    const editDialog = await screen.findByRole("dialog", { name: "Edit price list entry" });
    expect(within(editDialog).getByLabelText<HTMLSelectElement>(/^Bills as/).value).toBe("rct_access_opening");
    await user.selectOptions(within(editDialog).getByLabelText(/^Bills as/), "");
    await user.click(within(editDialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    const updatedRow = within(table).getByRole("button", { name: "Endo Sitting 1" }).closest("tr");
    expect(updatedRow?.textContent).not.toContain("RCT: Access opening");
  });

  it("offers clinic-added procedures in Bills as and flags duplicate active mappings", async () => {
    const user = userEvent.setup();
    const backend = fakeApi((fixtures) => {
      const clinic = fixtures.clinics.find((c) => c.host === "sunrise.localtest.me") ?? fixtures.clinics[0];
      if (clinic === undefined) return;
      fixtures.dentalTerms = [
        ...(fixtures.dentalTerms ?? []),
        {
          id: "01940000-0000-7000-8000-000000000123",
          clinic_id: clinic.id,
          kind: "procedure",
          label: "Laser whitening",
          added_at: "2026-01-01T00:00:00Z",
        },
      ];
      fixtures.priceItems.push({
        id: "01940000-0000-7000-8000-000000000456",
        clinic_id: clinic.id,
        name: "Smile Veneer Standard",
        code: "VEN-1",
        treatment_code: "veneer",
        price_paise: 850_000,
        taxable: false,
        gst_rate: 0,
        active: true,
      });
    });

    renderPortal("/settings?tab=price-list", { as: PEOPLE.asha, backend });
    const table = await screen.findByRole("table", { name: "Price list" });
    const existingRow = (await within(table).findByRole("button", { name: "Smile Veneer Standard" })).closest("tr");
    expect(existingRow?.textContent).toContain("Veneer");

    await user.click(screen.getByRole("button", { name: "Add entry" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a price list entry" });
    const billsAs = within(dialog).getByLabelText(/^Bills as/);
    expect(within(billsAs).getByRole("option", { name: "Laser whitening (clinic term)" })).toBeTruthy();

    await user.selectOptions(billsAs, "veneer");
    expect(within(dialog).getByText(/"Smile Veneer Standard" already bills as this treatment/)).toBeTruthy();
  });

  it("filters entries by search query, category and chart-mapping status", async () => {
    const user = userEvent.setup();
    const backend = fakeApi((fixtures) => {
      const clinic = fixtures.clinics.find((c) => c.host === "sunrise.localtest.me") ?? fixtures.clinics[0];
      if (clinic === undefined) return;
      fixtures.priceItems.push({
        id: "01940000-0000-7000-8000-000000000777",
        clinic_id: clinic.id,
        name: "Ceramic Laminate",
        code: "VEN-9",
        category: "restorative",
        treatment_code: "veneer",
        price_paise: 900_000,
        taxable: false,
        gst_rate: 0,
        active: true,
      });
    });

    renderPortal("/settings?tab=price-list", { as: PEOPLE.asha, backend });
    const table = await screen.findByRole("table", { name: "Price list" });
    await within(table).findByRole("button", { name: "Ceramic Laminate" });

    // Filter to mapped items only.
    await user.click(screen.getByRole("button", { name: /^Mapped \(1\)/ }));
    expect(within(table).getByRole("button", { name: "Ceramic Laminate" })).toBeTruthy();
    expect(within(table).queryByRole("button", { name: "Consultation" })).toBeNull();

    // Filter to unmapped items hides Ceramic Laminate.
    await user.click(screen.getByRole("button", { name: /^Unmapped/ }));
    expect(within(table).queryByRole("button", { name: "Ceramic Laminate" })).toBeNull();

    // Search matches by mapped treatment label ("veneer") too.
    await user.click(screen.getByRole("button", { name: /^All \(/ }));
    await user.type(screen.getByLabelText("Search price list"), "veneer");
    expect(within(table).getByRole("button", { name: "Ceramic Laminate" })).toBeTruthy();
    expect(within(table).queryByRole("button", { name: "Consultation" })).toBeNull();
  });
});
