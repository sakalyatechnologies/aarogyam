import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { fakeTokenFor } from "@aarogyam/api-client/fake";

import { fakeApi, NOW, PEOPLE, renderPortal } from "../../test/render.js";
import { paiseFromText } from "./collect-form.js";
import { parseQuantity, parseRupeesToPaise } from "./new-invoice-page.js";

const SUNRISE = "sunrise.localtest.me";

describe("invoice and payment amount parsing", () => {
  it("parses comma-formatted rupees strictly into paise without truncating at commas", () => {
    expect(parseRupeesToPaise("1,500")).toBe(150_000);
    expect(parseRupeesToPaise("1,23,456.50")).toBe(12_345_650);
    expect(parseRupeesToPaise("19.99")).toBe(1_999);
    expect(parseRupeesToPaise("0")).toBe(0);
    expect(parseRupeesToPaise("250.5")).toBe(25_050);
    for (const bad of ["", "   ", "-10", "1500abc", "12.345", "1.2.3", ".50", "abc"]) {
      expect(parseRupeesToPaise(bad), bad).toBeUndefined();
    }
  });

  it("parses positive whole-number quantities strictly", () => {
    expect(parseQuantity("1")).toBe(1);
    expect(parseQuantity("1,000")).toBe(1000);
    for (const bad of ["", "0", "-2", "1.5", "2abc", "abc"]) {
      expect(parseQuantity(bad), bad).toBeUndefined();
    }
  });

  it("parses payment amounts strictly and requires more than zero", () => {
    expect(paiseFromText("1,500")).toBe(150_000);
    expect(paiseFromText("1,500.75")).toBe(150_075);
    for (const bad of ["", "0", "0.00", "-100", "1500abc", "12.345"]) {
      expect(paiseFromText(bad), bad).toBeUndefined();
    }
  });
});

describe("NewInvoicePage validation", () => {
  it("saves a comma-formatted rupee price as the full amount and rejects a priced line with no description", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    const client = backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: PEOPLE.asha }), now: () => NOW });
    const patients = await client.listPatients();
    if (!patients.ok) throw new Error("expected patients");
    const patient = patients.value.items[0];
    if (patient === undefined) throw new Error("expected a patient");

    renderPortal(`/billing/invoices/new?patient=${patient.id}`, { as: PEOPLE.asha, backend });
    const priceInput = await screen.findByPlaceholderText("₹");

    // Price entered with no description must show an error rather than silently dropping the line.
    await user.type(priceInput, "1,500");
    await user.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Enter a description for every priced line.");

    // Adding a description saves ₹1,500 (150000 paise), never ₹1.
    await user.type(screen.getByPlaceholderText("Description"), "Composite restoration");
    await user.click(screen.getByRole("button", { name: "Save as draft" }));

    expect(await screen.findByText(/₹1,500/)).toBeTruthy();
  });
});
