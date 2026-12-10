import { useQuery } from "@tanstack/react-query";
import { CircleCheck, QrCode } from "lucide-react";
import { useState, type ReactNode, type SubmitEvent } from "react";
import { useSearchParams } from "react-router";

import { apiErrorOf, unwrap, type ArrivePage } from "@aarogyam/api-client";
import { useDocumentTitle, tidyNameCase } from "@aarogyam/app-kit";
import { Button, Checkbox, EmptyState, Field, PhoneInput, Skeleton, TextInput, ThemeScope } from "@sakalya/ui";

import { useServices } from "../../clinic.js";
import { MOCKUP_BRAND, mockupTheme } from "../../layout/mockup-theme.js";
import { Chip, IntakeSections } from "../../components/intake/intake-sections.js";
import { ClinicBadge, PoweredBy } from "../../components/public-brand.js";
import { PinCodeFields } from "../../components/pin-code-fields.js";
import { arriveBody, arriveProblems, EMPTY_ARRIVE, type ArriveField, type ArriveProblems, type ArriveValues } from "./arrive-form.js";

/** The patient's own phone sets "today" for a date of birth, in ISO form. */
const todayIso = (): string => new Date().toISOString().slice(0, 10);

/** Allows only http:, https:, or same-origin root-relative paths (blocks javascript: and //). */
function safeNoticeUrl(raw: string | null | undefined): string | null {
  if (raw == null) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.startsWith("/\\")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * `/arrive?k=<key>`: what a patient sees after scanning the clinic's QR code. No sign-in. The clinic comes from
 * the host name (with fake data `?clinic=<host>` names it); the key says the QR is the clinic's own, current one.
 * It sends a request to the desk, never a patient record.
 */
export function ArrivePageRoute() {
  useDocumentTitle("Check in", "Aarogyam");
  const services = useServices();
  const [params] = useSearchParams();
  const host = params.get("clinic") ?? window.location.hostname;
  const key = params.get("k") ?? "";
  const api = services.clinic(host);
  const page = useQuery({
    queryKey: ["arrive-page", host, key],
    queryFn: ({ signal }) => unwrap(api.getArrivePage(key, { signal })),
    enabled: key !== "",
    retry: false,
    staleTime: 5 * 60_000,
  });
  const [firstName, setFirstName] = useState<string>();

  let body: ReactNode;
  if (key === "" || (page.isError && apiErrorOf(page.error)?.status === 404)) {
    body = <EmptyState icon={<QrCode className="size-7" />} title="This QR code isn't active" description="Please ask the front desk to check you in." />;
  } else if (page.isPending) {
    body = <Skeleton shape="block" />;
  } else if (page.isError) {
    body = <EmptyState icon={<QrCode className="size-7" />} title="We couldn't reach the clinic" description="Please try again, or ask the front desk." />;
  } else if (firstName !== undefined) {
    body = <Done firstName={firstName} onAnother={() => { setFirstName(undefined); }} />;
  } else {
    body = (
      <ArriveForm
        page={page.data}
        send={(values, honeypot) => api.sendArrival(arriveBody(key, values, todayIso(), honeypot))}
        lookup={(pin) => api.lookupPincode(pin)}
        onSent={setFirstName}
      />
    );
  }

  return (
    <ThemeScope theme={mockupTheme(MOCKUP_BRAND, "light")} className="min-h-full">
      <div className="mk-app min-h-full">
        <main className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-6">
          <div className="flex items-center gap-3">
            <ClinicBadge name={page.data?.clinic_name ?? "Clinic"} size={48} />
            <h1 className="text-xl leading-tight font-extrabold tracking-tight text-text">{page.data === undefined ? "Check in" : `Welcome to ${page.data.clinic_name}`}</h1>
          </div>
          {body}
          <PoweredBy />
        </main>
      </div>
    </ThemeScope>
  );
}

function Done({ firstName, onAnother }: { firstName: string; onAnother: () => void }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-5 py-10 text-center">
      <CircleCheck aria-hidden="true" className="size-12 text-primary" />
      <h2 className="text-2xl font-bold text-text">Please take a seat</h2>
      <p className="text-base text-muted">{`Thanks, ${firstName}. The front desk will call you.`}</p>
      <Button variant="secondary" className="mt-2" onClick={onAnother}>
        Check in another person
      </Button>
    </div>
  );
}

function toggled(list: readonly string[], code: string): string[] {
  return list.includes(code) ? list.filter((c) => c !== code) : [...list, code];
}

function ArriveForm({
  page,
  send,
  lookup,
  onSent,
}: {
  page: ArrivePage;
  send: (values: ArriveValues, honeypot: string) => ReturnType<ReturnType<typeof useServices>["neutral"]["sendArrival"]>;
  lookup: Parameters<typeof PinCodeFields>[0]["lookup"];
  onSent: (firstName: string) => void;
}) {
  const [values, setValues] = useState<ArriveValues>(EMPTY_ARRIVE);
  const [honeypot, setHoneypot] = useState("");
  const [touched, setTouched] = useState<Partial<Record<ArriveField, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  const set = (patch: Partial<ArriveValues>) => {
    setValues((now) => ({ ...now, ...patch }));
  };
  const touch = (field: ArriveField) => {
    setTouched((now) => (now[field] ? now : { ...now, [field]: true }));
  };

  const allProblems = arriveProblems(values, todayIso());
  const canSubmit = Object.keys(allProblems).length === 0;
  const shownError = (field: ArriveField): string | undefined => (submitted || touched[field] ? allProblems[field] : undefined);
  const optionalProblems: ArriveProblems = submitted
    ? allProblems
    : {
        ...(allProblems.pincode === undefined ? {} : { pincode: allProblems.pincode }),
        ...(allProblems.altPhone === undefined ? {} : { altPhone: allProblems.altPhone }),
        ...(allProblems.emergencyPhone === undefined ? {} : { emergencyPhone: allProblems.emergencyPhone }),
      };

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    setFailure(undefined);
    if (!canSubmit) {
      if (
        allProblems.pincode !== undefined ||
        Object.keys(allProblems).some(
          (k) => !["contactName", "relation", "firstName", "phone", "email", "ageOrBirth", "sex", "reasons", "consentCare"].includes(k),
        )
      ) {
        setMoreOpen(true);
      }
      setFailure("Please complete the highlighted fields above.");
      return;
    }
    setBusy(true);
    void send(values, honeypot).then((result) => {
      setBusy(false);
      if (result.ok) {
        onSent(values.firstName.trim());
      } else if (result.error.status === 404) {
        setFailure("This QR code isn't active any more. Please ask the front desk to check you in.");
      } else if (result.error.status === 429) {
        setFailure("The desk is very busy right now. Please go to the front desk.");
      } else {
        setFailure(result.error.message);
      }
    });
  };

  const contactNameError = shownError("contactName");
  const relationError = shownError("relation");
  const firstNameError = shownError("firstName");
  const phoneError = shownError("phone");
  const emailError = shownError("email");
  const ageOrBirthError = shownError("ageOrBirth");
  const sexError = shownError("sex");
  const reasonsError = shownError("reasons");
  const consentCareError = shownError("consentCare");

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5 rounded-card border border-border bg-surface p-5">
      <div className="flex flex-col gap-2" role="group" aria-label="Who is this for">
        <div className="flex flex-wrap gap-2">
          <Chip large label="Me" on={values.forSelf} onToggle={() => { set({ forSelf: true }); }} />
          <Chip large label="My child / family member" on={!values.forSelf} onToggle={() => { set({ forSelf: false }); }} />
        </div>
      </div>
      {values.forSelf ? null : (
        <>
          <Field label="Your name" {...(contactNameError === undefined ? {} : { error: contactNameError })} required>
            <TextInput
              className="h-12 text-base"
              autoComplete="name"
              value={values.contactName}
              onChange={(event) => { set({ contactName: event.currentTarget.value }); }}
              onBlur={() => { touch("contactName"); }}
            />
          </Field>
          <div className="flex flex-col gap-2" role="group" aria-label="You are the patient's">
            <p className="text-sm font-medium text-text">
              You are the patient&apos;s… <span aria-hidden="true" className="text-danger-text">*</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {page.relations.map((relation) => (
                <Chip
                  large
                  key={relation.code}
                  label={relation.label}
                  on={values.relation === relation.code}
                  onToggle={() => {
                    touch("relation");
                    set({ relation: relation.code });
                  }}
                />
              ))}
            </div>
            {relationError === undefined ? null : <p role="alert" className="text-sm text-danger-text">{relationError}</p>}
          </div>
        </>
      )}
      <Field label={values.forSelf ? "First name" : "Patient's first name"} {...(firstNameError === undefined ? {} : { error: firstNameError })} required>
        <TextInput
          className="h-12 text-base"
          autoComplete={values.forSelf ? "given-name" : "off"}
          value={values.firstName}
          onChange={(event) => { set({ firstName: event.currentTarget.value }); }}
          onBlur={() => {
            touch("firstName");
            set({ firstName: tidyNameCase(values.firstName) });
          }}
        />
      </Field>
      <Field label="Last name" hint="Optional.">
        <TextInput
          className="h-12 text-base"
          autoComplete={values.forSelf ? "family-name" : "off"}
          value={values.lastName}
          onChange={(event) => { set({ lastName: event.currentTarget.value }); }}
          onBlur={() => { set({ lastName: tidyNameCase(values.lastName) }); }}
        />
      </Field>
      <Field label="Mobile number" hint="The clinic calls this number if needed." {...(phoneError === undefined ? {} : { error: phoneError })} required>
        <PhoneInput
          className="h-12 text-base"
          autoComplete="tel-national"
          value={values.phone}
          onValueChange={(digits) => {
            set({ phone: digits });
            if (digits.length >= 10) touch("phone");
          }}
          onBlur={() => { touch("phone"); }}
        />
      </Field>
      <Field label="Email" hint="For visit summaries and receipts." {...(emailError === undefined ? {} : { error: emailError })} required>
        <TextInput
          className="h-12 text-base"
          type="email"
          autoComplete="email"
          placeholder="name@example.com"
          value={values.email}
          onChange={(event) => { set({ email: event.currentTarget.value }); }}
          onBlur={() => { touch("email"); }}
        />
      </Field>
      <Field label="Age or date of birth" hint="Like 34, or 12/05/1990." {...(ageOrBirthError === undefined ? {} : { error: ageOrBirthError })} required>
        <TextInput
          className="h-12 text-base"
          inputMode="text"
          autoComplete="off"
          value={values.ageOrBirth}
          onChange={(event) => { set({ ageOrBirth: event.currentTarget.value }); }}
          onBlur={() => { touch("ageOrBirth"); }}
        />
      </Field>
      <div className="flex flex-col gap-2" role="group" aria-label="Sex">
        <p className="text-sm font-medium text-text">
          Sex <span aria-hidden="true" className="text-danger-text">*</span>
        </p>
        <div className="flex flex-wrap gap-2">
          {[
            ["female", "Female"],
            ["male", "Male"],
            ["other", "Other"],
          ].map(([code, label]) => (
            <Chip
              large
              key={code}
              label={label ?? ""}
              on={values.sex === code}
              onToggle={() => {
                touch("sex");
                set({ sex: code ?? "" });
              }}
            />
          ))}
        </div>
        {sexError === undefined ? null : <p role="alert" className="text-sm text-danger-text">{sexError}</p>}
      </div>
      <div className="flex flex-col gap-2" role="group" aria-label="What brings you in">
        <p className="text-sm font-medium text-text">
          What brings you in? <span aria-hidden="true" className="text-danger-text">*</span>
        </p>
        <div className="flex flex-wrap gap-2">
          {page.reasons.map((reason) => (
            <Chip
              large
              key={reason.code}
              label={reason.label}
              on={values.reasons.includes(reason.code)}
              onToggle={() => {
                touch("reasons");
                set({ reasons: toggled(values.reasons, reason.code) });
              }}
            />
          ))}
        </div>
        <TextInput
          className="h-12 text-base"
          aria-label="Anything else, in a few words"
          placeholder="Anything else, in a few words"
          maxLength={200}
          value={values.reasonText}
          onChange={(event) => { set({ reasonText: event.currentTarget.value }); }}
          onBlur={() => { touch("reasons"); }}
        />
        {reasonsError === undefined ? null : <p role="alert" className="text-sm text-danger-text">{reasonsError}</p>}
      </div>

      <details
        open={moreOpen}
        onToggle={(event) => { setMoreOpen(event.currentTarget.open); }}
        className="rounded-xl border border-border px-4 py-3"
      >
        <summary className="min-h-10 cursor-pointer text-base font-medium text-text">A few more details (optional)</summary>
        <div className="mt-3 flex flex-col gap-5">
          <PinCodeFields
            large
            compact
            value={values.pin}
            onChange={(pin) => { set({ pin }); }}
            lookup={lookup}
            {...(optionalProblems.pincode === undefined ? {} : { pinError: optionalProblems.pincode })}
          />
          <Field label="Address">
            <TextInput className="h-12 text-base" autoComplete="street-address" placeholder="House, building and street" value={values.line1} onChange={(event) => { set({ line1: event.currentTarget.value }); }} />
          </Field>
          <IntakeSections
            large
            value={values.intake}
            onChange={(intake) => {
              set({ intake });
            }}
            choices={page}
            female={values.sex === "female"}
            mobile={values.phone}
            problems={optionalProblems}
          />
          <Checkbox label="Send me appointment reminders on WhatsApp or SMS" checked={values.reminders} onChange={(event) => { set({ reminders: event.currentTarget.checked }); }} />
        </div>
      </details>

      {/* A trap for bots: people never see it, so never fill it. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" name="website" value={honeypot} onChange={(event) => { setHoneypot(event.currentTarget.value); }} />
        </label>
      </div>

      <Checkbox
        label={
          <>
            {`I agree to ${page.clinic_name} keeping my health record to treat me and accept the clinic's terms, risks and conditions. `}
            <span aria-hidden="true" className="text-danger-text">*</span>
            {safeNoticeUrl(page.notice_url) === null ? null : (
              <>
                {" "}
                <a href={safeNoticeUrl(page.notice_url) ?? undefined} target="_blank" rel="noopener noreferrer" className="font-medium text-primary-text underline">
                  Privacy notice
                </a>
              </>
            )}
          </>
        }
        checked={values.consentCare}
        error={consentCareError}
        onChange={(event) => {
          touch("consentCare");
          set({ consentCare: event.currentTarget.checked });
        }}
      />
      {page.notice_text == null || page.notice_text === "" ? null : (
        <details className="text-sm text-muted">
          <summary className="cursor-pointer">Read the notice</summary>
          <p className="mt-2 whitespace-pre-line">{page.notice_text}</p>
        </details>
      )}
      {failure === undefined ? null : (
        <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm font-medium text-danger-text">
          {failure}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Button type="submit" className="h-14 text-base" disabled={busy || !canSubmit}>
          {busy ? "Sending…" : "Continue"}
        </Button>
        {!busy && !canSubmit ? (
          <p className="text-center text-xs text-muted">Fill in all required fields and accept the terms, risks and conditions to continue.</p>
        ) : null}
      </div>
    </form>
  );
}
