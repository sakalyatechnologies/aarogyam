import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderConsole } from "../../test/render-console.js";

async function openClinic(user: ReturnType<typeof userEvent.setup>, name: string) {
  const table = await screen.findByRole("table", { name: "Clinics" });
  const [link] = await within(table).findAllByRole("link", { name });
  if (link === undefined) {
    throw new Error(`no ${name}`);
  }
  await user.click(link);
  return screen.findByRole("region", { name: "WhatsApp number" });
}

async function setNumber(user: ReturnType<typeof userEvent.setup>, card: HTMLElement, digits: string) {
  await user.click(within(card).getByRole("button", { name: "Edit" }));
  const input = within(card).getByLabelText("Phone number id");
  await user.clear(input);
  await user.type(input, digits);
  await user.click(within(card).getByRole("button", { name: "Save" }));
}

describe("WhatsApp number card", () => {
  it("sets, shows and clears the number, and keeps digits only", async () => {
    const user = userEvent.setup();
    renderConsole("/clinics");
    const card = await openClinic(user, "Sunrise Dental");
    expect(within(card).getByText("Shared Sakalya number")).toBeTruthy();

    await user.click(within(card).getByRole("button", { name: "Edit" }));
    await user.type(within(card).getByLabelText("Phone number id"), "10a98");
    expect(within(card).getByDisplayValue("1098")).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Save" }));
    expect(await within(card).findByText("1098")).toBeTruthy();

    await user.click(within(card).getByRole("button", { name: "Clear" }));
    expect(await within(card).findByText("Shared Sakalya number")).toBeTruthy();
  });

  it("shows the message when another clinic has the number", async () => {
    const user = userEvent.setup();
    renderConsole("/clinics", {
      override: (client) => ({
        ...client,
        setClinicWhatsappNumber: () =>
          Promise.resolve({ ok: false, error: { status: 409, code: "number_in_use", message: "Another clinic already has that WhatsApp number." } } as const),
      }),
    });
    const card = await openClinic(user, "Sunrise Dental");
    await setNumber(user, card, "555");
    expect((await within(card).findByRole("alert")).textContent).toMatch(/another clinic/i);
    expect(within(card).getByLabelText("Phone number id")).toBeTruthy();
  });
});
