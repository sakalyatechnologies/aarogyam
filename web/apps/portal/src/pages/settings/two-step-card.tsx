import { useCallback, useEffect, useState } from "react";

import { useAuth, type EmailCodeAuthClient, type MfaEnrolment, type MfaStatus } from "@aarogyam/auth";
import { Button, Skeleton } from "@sakalya/ui";

import { CodeStep } from "../../layout/second-step.js";

type Phase = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; status: MfaStatus };
type Mode = "idle" | "enrol" | "disable";

/** "Two-step sign-in": the person's own authenticator app (TOTP), optional. Not shown with development sign-in. */
export function TwoStepCard() {
  const auth = useAuth();
  return auth.kind === "email_code" ? <Card auth={auth} /> : null;
}

function Card({ auth }: { auth: EmailCodeAuthClient }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [mode, setMode] = useState<Mode>("idle");
  const load = useCallback(() => {
    void auth.mfa.status().then((result) => {
      setPhase(result.ok ? { kind: "ready", status: result.status } : { kind: "error", message: result.message });
    });
  }, [auth]);
  useEffect(load, [load]);
  const finish = () => {
    setMode("idle");
    load();
  };

  const status = phase.kind === "ready" ? phase.status : undefined;
  const on = status !== undefined && status.step !== "enrol";
  const since = status !== undefined && status.step !== "enrol" && status.addedAt !== undefined ? new Date(status.addedAt) : undefined;
  const factorId = status !== undefined && "factorId" in status ? status.factorId : undefined;

  return (
    <section className="st-me-twostep" aria-label="Two-step sign-in" style={{ marginTop: 24 }}>
      <p className="mk-flabel">Two-step sign-in</p>
      {phase.kind === "loading" ? (
        <div role="status" aria-label="Checking two-step sign-in"><Skeleton shape="block" /></div>
      ) : phase.kind === "error" ? (
        <p role="alert" className="mk-hint">{phase.message}</p>
      ) : (
        <>
          <p className="mk-hint">
            {on
              ? `On${since === undefined || Number.isNaN(since.getTime()) ? "" : `, since ${since.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`}. After signing in you will be asked for a 6-digit code from your authenticator app.`
              : "Off. Add an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy) for extra protection of your account."}
          </p>
          {mode === "idle" ? (
            <Button
              variant="secondary"
              onClick={() => {
                setMode(on ? "disable" : "enrol");
              }}
            >
              {on ? "Turn off" : "Turn on"}
            </Button>
          ) : mode === "enrol" ? (
            <Enrol auth={auth} onDone={finish} onCancel={() => { setMode("idle"); }} />
          ) : factorId === undefined ? (
            <p role="alert" className="mk-hint">Couldn't find your authenticator. Reload this page and try again.</p>
          ) : (
            <div style={{ maxWidth: 320 }}>
              <CodeStep label="Enter a current code to turn off" action="Turn off" onSubmit={(code) => auth.mfa.disable(factorId, code)} onDone={finish} />
              <Button variant="ghost" onClick={() => { setMode("idle"); }}>Cancel</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Enrol({ auth, onDone, onCancel }: { auth: EmailCodeAuthClient; onDone: () => void; onCancel: () => void }) {
  const [enrolment, setEnrolment] = useState<MfaEnrolment | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void auth.mfa.enrol().then((result) => {
      if (live) {
        if (result.ok) {
          setEnrolment(result.enrolment);
        } else {
          setError(result.message);
        }
      }
    });
    return () => {
      live = false;
    };
  }, [auth]);
  return (
    <div style={{ maxWidth: 360 }}>
      {error === undefined ? null : <p role="alert" className="mk-hint">{error}</p>}
      {enrolment === undefined ? (
        error === undefined ? <div role="status" aria-label="Preparing your authenticator"><Skeleton shape="block" /></div> : null
      ) : (
        <>
          <p className="mk-hint">Scan this code with your authenticator app, or type the key by hand.</p>
          <img src={enrolment.qrCode} alt="QR code for your authenticator app" width={168} height={168} style={{ background: "#fff", padding: 8, borderRadius: 12 }} />
          <p className="mk-hint">Key: <code className="break-all font-mono">{enrolment.secret}</code></p>
          <CodeStep label="Enter the 6-digit code" action="Turn on" onSubmit={(code) => auth.mfa.verify(enrolment.factorId, code)} onDone={onDone} />
        </>
      )}
      <Button variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  );
}
