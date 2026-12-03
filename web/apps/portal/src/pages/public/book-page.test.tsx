import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { appointmentId } from "@aarogyam/api-client";
import { fakeTokenFor } from "@aarogyam/api-client/fake";

import { NOW, PEOPLE, fakeApi, renderPortal } from "../../test/render.js";

const SUNRISE = "sunrise.localtest.me";
const BOOK = `/book?clinic=${SUNRISE}`;

function staff(backend: ReturnType<typeof fakeApi>) {
  return backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: PEOPLE.farah }), now: () => NOW });
}

describe("Book an appointment (public)", () => {
  it("takes a patient from a free slot, through email verification, to a request", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    renderPortal(BOOK, { backend });

    expect(await screen.findByRole("heading", { name: "Sunrise Dental" })).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Mon 5 Oct" }));
    const times = await screen.findByRole("group", { name: "Free times" });
    await user.click(within(times).getByRole("button", { name: "9:00 am" }));

    // Not signed in: the next step is verifying an email, not asking for details.
    expect(screen.queryByLabelText(/full name/i)).toBeNull();
    await user.type(await screen.findByLabelText(/your email/i), "priya@example.test");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await user.type(await screen.findByLabelText(/full name/i), "Priya Nair");
    await user.type(screen.getByLabelText(/^phone/i), "98765 43210");
    await user.type(screen.getByLabelText(/reason for the visit/i), "Toothache");
    await user.click(screen.getByRole("button", { name: "Request appointment" }));

    expect(await screen.findByText("Request received")).toBeTruthy();
    expect(screen.getByText(/will confirm your appointment/i)).toBeTruthy();

    // The front desk sees it as requested, from the website.
    const calendar = await staff(backend).listAppointments({ from: "2026-10-05", to: "2026-10-05" });
    if (!calendar.ok) throw new Error("expected the calendar");
    const requested = calendar.value.items.find((a) => a.patient.full_name === "Priya Nair");
    expect(requested?.status).toBe("requested");
    expect(requested?.source).toBe("website");
  });

  it("drops a slot that was taken meanwhile and says so", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    renderPortal(BOOK, { backend });
    await user.click(await screen.findByRole("button", { name: "Mon 5 Oct" }));
    const times = await screen.findByRole("group", { name: "Free times" });
    await user.click(within(times).getByRole("button", { name: "9:00 am" }));
    await user.type(await screen.findByLabelText(/your email/i), "late@example.test");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(await screen.findByLabelText(/full name/i), "Late Comer");
    await user.type(screen.getByLabelText(/^phone/i), "9876543211");

    // This clinic doesn't take requests for a taken time.
    await backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: PEOPLE.asha }), now: () => NOW }).updateClinicSettings({ online_booking: { conflict_policy: "strict" } });
    // Someone else takes 9:00 with the first doctor first.
    const doctors = await backend.client({ host: SUNRISE, now: () => NOW }).getBookingOptions();
    if (!doctors.ok) throw new Error("expected options");
    const rival = backend.client({
      host: SUNRISE,
      getToken: () => fakeTokenFor({ id: "d0d0d0d0-0000-4000-8000-000000000009", email: "rival@example.test" }),
      now: () => NOW,
    });
    const slots = await rival.getAvailability("2026-10-05", doctors.value.doctors[0]?.id ?? "");
    if (!slots.ok) throw new Error("expected slots");
    const taken = await rival.createOnlineBooking({
      starts_at: slots.value.slots[0] ?? "",
      practitioner_id: doctors.value.doctors[0]?.id ?? "",
      full_name: "Rival",
      phone: "9876543212",
    });
    expect(taken.ok).toBe(true);

    await user.click(screen.getByRole("button", { name: "Request appointment" }));
    expect(await screen.findByText(/someone just took that time/i)).toBeTruthy();
    expect(screen.queryByLabelText(/full name/i)).toBeNull();
  });

  it("offers a taken time as Request this time, and only that, with its own confirmation copy", async () => {
    const user = userEvent.setup();
    const backend = fakeApi();
    const owner = backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: PEOPLE.asha }), now: () => NOW });
    const rival = backend.client({ host: SUNRISE, getToken: () => fakeTokenFor({ id: "d0d0d0d0-0000-4000-8000-000000000009", email: "rival@example.test" }), now: () => NOW });
    const options = await rival.getBookingOptions();
    if (!options.ok) throw new Error("expected options");
    const doctor = options.value.doctors[0]?.id ?? "";
    const free = await rival.getAvailability("2026-10-05", doctor);
    if (!free.ok) throw new Error("expected slots");
    const first = await rival.createOnlineBooking({ starts_at: free.value.slots[0] ?? "", practitioner_id: doctor, full_name: "Rival", phone: "9876543212" });
    if (!first.ok) throw new Error("expected a booking");
    await owner.setAppointmentStatus(appointmentId.parse(first.value.id), { status: "confirmed" });

    renderPortal(BOOK, { backend });
    await user.click(await screen.findByRole("button", { name: "Mon 5 Oct" }));
    const times = await screen.findByRole("group", { name: "Free times" });
    expect(within(times).queryByRole("button", { name: "9:00 am" })).toBeNull();
    const requestable = await screen.findByRole("group", { name: "Request this time" });
    expect(within(requestable).getAllByRole("button")).toHaveLength(1);
    await user.click(within(requestable).getByRole("button", { name: "Request 9:00 am" }));

    await user.type(await screen.findByLabelText(/your email/i), "late@example.test");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(await screen.findByLabelText(/full name/i), "Late Comer");
    await user.type(screen.getByLabelText(/^phone/i), "9876543211");
    await user.click(screen.getByRole("button", { name: "Request appointment" }));
    expect(await screen.findByText("Request received")).toBeTruthy();
    expect(screen.getByText(/already booked, so .* will check and confirm it/i)).toBeTruthy();
  });

  it("shows no request group when no time is taken", async () => {
    const user = userEvent.setup();
    renderPortal(BOOK, { backend: fakeApi() });
    await user.click(await screen.findByRole("button", { name: "Mon 5 Oct" }));
    await screen.findByRole("group", { name: "Free times" });
    expect(screen.queryByRole("group", { name: "Request this time" })).toBeNull();
  });

  it("says online booking isn't available when the clinic has switched it off", async () => {
    const backend = fakeApi((fixtures) => {
      const clinic = fixtures.clinics.find((c) => c.host === SUNRISE);
      if (clinic !== undefined) clinic.online_booking = { enabled: false };
    });
    renderPortal(BOOK, { backend });
    expect(await screen.findByText("Online booking isn't available")).toBeTruthy();
  });

  it("is a not-available page on a host that isn't a clinic", async () => {
    renderPortal("/book?clinic=nowhere.localtest.me");
    expect(await screen.findByText("Online booking isn't available")).toBeTruthy();
  });

  it("preselects the doctor named by ?practitioner= when available", async () => {
    const backend = fakeApi();
    const options = await backend.client({ host: SUNRISE, now: () => NOW }).getBookingOptions();
    if (!options.ok) throw new Error("expected options");
    const second = options.value.doctors[1];
    if (second === undefined) throw new Error("expected at least two doctors");

    renderPortal(`${BOOK}&practitioner=${encodeURIComponent(second.id)}`, { backend });
    expect(await screen.findByRole("heading", { name: "Sunrise Dental" })).toBeTruthy();
    const select = await screen.findByLabelText("Doctor");
    expect(select.textContent).toContain(second.name);
  });
});
