import { useEffect, useState, type ReactNode } from "react";

import { AuthHeading, CodeInput, signOutToSite, useAuth, type EmailCodeAuthClient, type MfaStatus } from "@aarogyam/auth";
import { Button, Field, Skeleton } from "@sakalya/ui";

import { centralSignInSetting } from "../env.js";
import { PortalAuthShell } from "../pages/brand.js";

type Phase = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; status: MfaStatus };

/**
 * Optional second step: someone who turned on an authenticator app in My profile enters its current
 * code after signing in. Everyone else, and development sign-in, passes straight through.
 */
export function SecondStepGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  if (auth.kind !== "email_code") {
    return <>{children}</>;
  }
  return <Check auth={auth}>{children}</Check>;
}

function Check({ auth, children }: { auth: EmailCodeAuthClient; children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void auth.mfa.status().then((result) => {
      if (live) {
        setPhase(result.ok ? { kind: "ready", status: result.status } : { kind: "error", message: result.message });
      }
    });
    return () => {
      live = false;
    };
  }, [auth, round]);

  if (phase.kind === "loading") {
    return (
      <div className="p-6" role="status" aria-label="Checking your second step">
        <Skeleton shape="block" />
      </div>
    );
  }
  if (phase.kind === "error") {
    // Fail closed: if the check itself failed we can't tell whether a second step is needed.
    return (
      <PortalAuthShell>
        <AuthHeading title="Couldn't check your sign-in" subtitle="Check your connection and try again." />
        <div className="mt-4 flex flex-col gap-3">
          <Button
            onClick={() => {
              setPhase({ kind: "loading" });
              setRound(round + 1);
            }}
          >
            Retry
          </Button>
        </div>
        <p className="mt-6 text-sm text-muted">
          <button type="button" className="font-semibold text-primary-text underline-offset-2 hover:underline" onClick={() => void signOutToSite(auth, centralSignInSetting())}>
            Sign out
          </button>
        </p>
      </PortalAuthShell>
    );
  }
  const { status } = phase;
  if (status.step !== "verify") {
    return <>{children}</>;
  }
  return (
    <PortalAuthShell>
      <AuthHeading title="Enter your authenticator code" subtitle="Open your authenticator app and enter the 6-digit code for Aarogyam." />
      <CodeStep
        onSubmit={(code) => auth.mfa.verify(status.factorId, code)}
        onDone={() => {
          setRound(round + 1);
        }}
        label="6-digit code"
        action="Continue"
      />
      <p className="mt-6 text-sm text-muted">
        <button type="button" className="font-semibold text-primary-text underline-offset-2 hover:underline" onClick={() => void signOutToSite(auth, centralSignInSetting())}>
          Sign out
        </button>
      </p>
    </PortalAuthShell>
  );
}

/** A 6-digit code box with its button and message, shared by the sign-in prompt and My profile. */
export function CodeStep({ onSubmit, onDone, label, action }: { onSubmit: (code: string) => Promise<{ ok: true } | { ok: false; message: string }>; onDone: () => void; label: string; action: string }) {
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-4 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || code.length !== 6) return;
        setBusy(true);
        setProblem(undefined);
        void onSubmit(code).then((outcome) => {
          setBusy(false);
          if (outcome.ok) {
            onDone();
          } else {
            setCode("");
            setProblem(outcome.message);
          }
        });
      }}
    >
      <Field label={label}>
        <CodeInput value={code} onValueChange={setCode} disabled={busy} />
      </Field>
      {problem === undefined ? null : (
        <p role="alert" className="text-sm font-medium text-danger-text">
          {problem}
        </p>
      )}
      <Button type="submit" disabled={busy || code.length !== 6}>
        {busy ? "Checking…" : action}
      </Button>
    </form>
  );
}
