import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { fakeTokenFor } from "@aarogyam/api-client/fake";

import { NOW, PEOPLE, fakeApi, renderPortal } from "../../test/render.js";
import { arriveBody, arriveProblems, canSubmitArrive, EMPTY_ARRIVE, parseAgeOrBirth } from "./arrive-form.js";

const SUNRISE = "sunrise.localtest.me";
const TODAY = "2026-10-03";

const VALID_ARRIVE = {
  ...EMPTY_ARRIVE,
  firstName: "Asha",
  phone: "9876543210",
  email: "asha@example.com",
  ageOrBirth: "34",
  sex: "female",
  reasonText: "Toothache",
  consentCare: true,
};

async function turnOn(backend: ReturnType<typeof fakeApi>): Promise<string> {
  const owner = backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: PEOPLE.asha }), now: () => NOW });
  const result = await owner.setSelfCheckIn(true);
  if (!result.ok) throw new Error("expected the QR to turn on");
  return new URL(result.value.url ?? "").searchParams.get("k") ?? "";
}

describe("QR check-in form rules", () => {
  it("needs first name, mobile number, email, age or DOB, sex, reason and consent", () => {
    const problems = arriveProblems(EMPTY_ARRIVE, TODAY);
    expect(Object.keys(problems).sort()).toEqual(["ageOrBirth", "consentCare", "email", "firstName", "phone", "reasons", "sex"]);
    expect(canSubmitArrive(EMPTY_ARRIVE, TODAY)).toBe(false);
    expect(arriveProblems(VALID_ARRIVE, TODAY)).toEqual({});
    expect(canSubmitArrive(VALID_ARRIVE, TODAY)).toBe(true);
  });

  it("rejects an invalid email format", () => {
    expect(arriveProblems({ ...VALID_ARRIVE, email: "not-an-email" }, TODAY)).toMatchObject({ email: "Enter a valid email address." });
    expect(canSubmitArrive({ ...VALID_ARRIVE, email: "not-an-email" }, TODAY)).toBe(false);
  });

  it("asks for the contact and the relation when it is for someone else, and keeps the last name optional", () => {
    const base = { ...VALID_ARRIVE, firstName: "Mira", reasons: ["tooth_pain"], reasonText: "", forSelf: false };
    expect(Object.keys(arriveProblems(base, TODAY)).sort()).toEqual(["contactName", "relation"]);
    expect(arriveProblems({ ...base, contactName: "Ravi", relation: "parent" }, TODAY)).toEqual({});
  });

  it("reads one field as an age or a date of birth", () => {
    expect(parseAgeOrBirth("34", TODAY)).toEqual({ kind: "age", years: 34 });
    expect(parseAgeOrBirth("12/05/1990", TODAY)).toEqual({ kind: "birth", date: "1990-05-12" });
    expect(parseAgeOrBirth("1990-5-2", TODAY)).toEqual({ kind: "birth", date: "1990-05-02" });
    expect(parseAgeOrBirth("", TODAY)).toEqual({ kind: "none" });
    for (const bad of ["200", "31/02/1990", "01/01/2030", "abc"]) expect(parseAgeOrBirth(bad, TODAY).kind).toBe("bad");
  });

  it("builds the request without a family link and with the PIN's place", () => {
    const body = arriveBody(
      "k1",
      {
        ...VALID_ARRIVE,
        firstName: " Asha ",
        reasons: ["checkup"],
        reasonText: "",
        pin: { pincode: "411001", city: "Pune", state: "Maharashtra" },
      },
      TODAY,
      "",
    );
    expect(body).toMatchObject({
      k: "k1",
      first_name: "Asha",
      email: "asha@example.com",
      sex: "female",
      for_self: true,
      age_years: 34,
      date_of_birth: null,
      consent_care: true,
      address: { pincode: "411001", city: "Pune", district: "Pune", state: "Maharashtra" },
    });
  });
});

describe("/arrive (public, no sign-in)", () => {
  it("disables Continue until every required field and consent is complete, then sends the arrival", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    const key = await turnOn(backend);
    renderPortal(`/arrive?k=${key}&clinic=${SUNRISE}`, { backend });

    expect(await screen.findByRole("heading", { name: "Welcome to Sunrise Dental" })).toBeTruthy();
    const submitBtn = screen.getByRole("button", { name: "Continue" });
    expect(submitBtn).toHaveProperty("disabled", true);

    await user.type(screen.getByLabelText(/first name/i), "Asha");
    await user.type(screen.getByLabelText(/mobile number/i), "9876543210");
    await user.type(screen.getByLabelText(/email/i), "asha@example.com");
    await user.type(screen.getByLabelText(/age or date of birth/i), "34");
    await user.click(screen.getByRole("button", { name: "Female" }));
    await user.click(screen.getByRole("button", { name: "Tooth pain" }));
    // Still disabled until risk & conditions consent is accepted.
    expect(submitBtn).toHaveProperty("disabled", true);

    await user.click(screen.getByRole("checkbox", { name: /i agree to sunrise dental/i }));
    expect(submitBtn).toHaveProperty("disabled", false);
    await user.click(submitBtn);

    expect(await screen.findByText("Please take a seat")).toBeTruthy();
    const desk = backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: PEOPLE.farah }), now: () => NOW });
    const waiting = await desk.listArrivals();
    if (!waiting.ok) throw new Error("expected the list");
    expect(waiting.value.items).toHaveLength(1);
    expect(waiting.value.items[0]?.first_name).toBe("Asha");
    expect(waiting.value.items[0]?.email).toBe("asha@example.com");
    expect(waiting.value.items[0]?.sex).toBe("female");
    expect(waiting.value.items[0]?.age_years).toBe(34);
  });

  it("shows the clinic's initials tile and the Powered by Aarogyam footer", async () => {
    const backend = fakeApi();
    const key = await turnOn(backend);
    renderPortal(`/arrive?k=${key}&clinic=${SUNRISE}`, { backend });
    expect((await screen.findByTestId("powered-by")).textContent).toContain("Aarogyam");
    expect(screen.getByTestId("clinic-badge")).toBeTruthy();
  });

  it("fills city and state from the PIN code", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    const key = await turnOn(backend);
    renderPortal(`/arrive?k=${key}&clinic=${SUNRISE}`, { backend });
    await user.click(await screen.findByText("A few more details (optional)"));
    await user.type(screen.getByLabelText("PIN code"), "411001");
    expect((await screen.findByTestId("pin-filled")).textContent).toContain("Pune, Maharashtra");
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByLabelText("State")).toHaveProperty("value", "Maharashtra");
  });

  it("offers the case-paper sections, sends them, and never looks anyone up by phone", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    const key = await turnOn(backend);
    const desk = backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: PEOPLE.farah }), now: () => NOW });
    await desk.createPatient({ full_name: "Ravi Joshi", sex: "male", age_years: 40, phone: "+919876543210" });
    renderPortal(`/arrive?k=${key}&clinic=${SUNRISE}`, { backend });

    await user.click(await screen.findByText("A few more details (optional)"));
    for (const name of ["Personal details", "Contact", "How they found us", "Medical history"]) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.queryByText("For women")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Female" }));
    expect(await screen.findByText("For women")).toBeTruthy();

    await user.type(screen.getByLabelText(/first name/i), "Asha");
    await user.type(screen.getByLabelText(/mobile number/i), "9876543210");
    await user.type(screen.getByLabelText(/email/i), "asha@example.com");
    await user.type(screen.getByLabelText(/age or date of birth/i), "34");
    // A known number: nothing about who owns it is shown to the patient.
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByText(/already registered/i)).toBeNull();
    expect(document.body.textContent).not.toContain("Ravi");

    await user.click(screen.getByText("Personal details"));
    await user.type(screen.getByLabelText("Occupation"), "Teacher");
    await user.click(screen.getByRole("button", { name: "Tooth pain" }));
    await user.click(screen.getByRole("checkbox", { name: /i agree to sunrise dental/i }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Please take a seat")).toBeTruthy();
    const waiting = await desk.listArrivals();
    if (!waiting.ok) throw new Error("expected the list");
    expect(waiting.value.items[0]?.intake).toMatchObject({ occupation: "Teacher" });
  });

  it("says the QR isn't active for a wrong key", async () => {
    renderPortal(`/arrive?k=wrong&clinic=${SUNRISE}`);
    expect(await screen.findByText("This QR code isn't active")).toBeTruthy();
  });
});
