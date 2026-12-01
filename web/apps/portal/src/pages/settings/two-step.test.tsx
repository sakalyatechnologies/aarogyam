import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AuthProvider, type EmailCodeAuthClient, type MfaClient, type MfaStatus } from "@aarogyam/auth";

import { SecondStepGate } from "../../layout/second-step.js";
import { TwoStepCard } from "./two-step-card.js";

function client(initial: MfaStatus) {
  let status = initial;
  const verify = vi.fn<MfaClient["verify"]>(() => {
    status = { step: "done", factorId: "f1", addedAt: "2026-11-01T12:00:00Z" };
    return Promise.resolve({ ok: true as const });
  });
  const disable = vi.fn<MfaClient["disable"]>(() => {
    status = { step: "enrol" };
    return Promise.resolve({ ok: true as const });
  });
  const mfa: MfaClient = {
    status: () => Promise.resolve({ ok: true, status }),
    enrol: () => Promise.resolve({ ok: true, enrolment: { factorId: "f1", qrCode: "data:image/svg+xml;utf8,<svg/>", secret: "SECRETKEY" } }),
    verify,
    disable,
  };
  const auth: EmailCodeAuthClient = {
    kind: "email_code",
    getState: () => ({ status: "signed_in", user: { id: "u1" } }),
    subscribe: () => () => undefined,
    getAccessToken: () => Promise.resolve("t"),
    signOut: () => Promise.resolve(),
    forget: () => Promise.resolve(),
    verifySession: () => Promise.resolve(true),
    requestCode: () => Promise.resolve({ ok: true }),
    verifyCode: () => Promise.resolve({ ok: true }),
    completeRedirect: () => Promise.resolve({ ok: true }),
    signInWithPassword: () => Promise.resolve({ ok: true }),
    setPassword: () => Promise.resolve({ ok: true }),
    verifyTokenHash: () => Promise.resolve({ ok: true }),
    mfa,
  };
  return { auth, verify, disable };
}

const withAuth = (auth: EmailCodeAuthClient, ui: React.ReactNode) => render(<AuthProvider client={auth}>{ui}</AuthProvider>);

describe("Two-step sign-in in My profile", () => {
  it("turns on: enrol, enter the code, shown as on", async () => {
    const { auth, verify } = client({ step: "enrol" });
    withAuth(auth, <TwoStepCard />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(await screen.findByRole("img", { name: "QR code for your authenticator app" })).toBeTruthy();
    expect(screen.getByText("SECRETKEY")).toBeTruthy();
    await user.type(screen.getByRole("textbox"), "123456");
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => { expect(verify).toHaveBeenCalledWith("f1", "123456"); });
    expect(await screen.findByText(/^On, since 1 Nov 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
  });

  it("turns off after a current code", async () => {
    const { auth, disable } = client({ step: "done", factorId: "f1" });
    withAuth(auth, <TwoStepCard />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Turn off" }));
    await user.type(screen.getByRole("textbox"), "654321");
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => { expect(disable).toHaveBeenCalledWith("f1", "654321"); });
    expect(await screen.findByText(/^Off\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeTruthy();
  });
});

describe("Portal second step", () => {
  it("asks a user with a factor for the code, then lets them in", async () => {
    const { auth, verify } = client({ step: "verify", factorId: "f9" });
    withAuth(auth, <SecondStepGate><p>Portal content</p></SecondStepGate>);
    expect(await screen.findByRole("heading", { name: "Enter your authenticator code" })).toBeTruthy();
    expect(screen.queryByText("Portal content")).toBeNull();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "123456");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => { expect(verify).toHaveBeenCalledWith("f9", "123456"); });
    expect(await screen.findByText("Portal content")).toBeTruthy();
  });

  it("lets a user without a factor straight in", async () => {
    withAuth(client({ step: "enrol" }).auth, <SecondStepGate><p>Portal content</p></SecondStepGate>);
    expect(await screen.findByText("Portal content")).toBeTruthy();
  });
});
