import { apiErrorOf, type ConflictPolicyValue, type NotificationSettings, type NotificationSettingsChanges, type OnlineBookingChanges, type PractitionerId } from "@aarogyam/api-client";
import { ApiErrorNotice } from "@aarogyam/app-kit";
import { useId, useState } from "react";

import { Field, Select, TextInput, useToast } from "@sakalya/ui";

import { MkCard, Toggle } from "../../components/mk/index.js";
import { useClinic } from "../../clinic.js";
import { useClinicSettings, useConflictPolicy, useNotificationSettings, useUpdateNotificationSettings, usePractitioners, useSetConflictPolicy, useUpdateClinicSettings } from "../../queries.js";
import { SkeletonRows } from "../../components/skeleton-rows.js";

/** Settings, "Booking & notifications": online booking (owner only) beside the patient-message switches. */
export function BookingPanel() {
  const { can, session } = useClinic();
  return (
    <div className="st-two">
      {can("settings.manage") ? (
        <OnlineBookingCard />
      ) : can("clinical.write") ? (
        <MkCard title="Online booking" hint="Patients book from your clinic's /book page">
          <p className="mk-hint">Only the clinic owner can change online booking.</p>
          <DoctorPolicies ownMembershipId={session.membership.id} />
        </MkCard>
      ) : (
        <MkCard title="Online booking" hint="Patients book from your clinic's /book page">
          <p className="mk-hint">Only the clinic owner can change online booking.</p>
        </MkCard>
      )}
      <NotificationsCard />
    </div>
  );
}

type Switch = Exclude<keyof NotificationSettings, "quiet_hours" | "promo_per_patient_per_week" | "promo_daily_cap">;

const PATIENT_SWITCHES: [Switch, string, string][] = [
  ["welcome", "Welcome message", "Sent when a new patient registers, with the wait time"],
  ["reminder_24h", "Reminder a day before", "Before each appointment · needs reminders consent"],
  ["reminder_2h", "Reminder two hours before", "On the day, in place of the day-before one when booked late"],
  ["visit_summary", "Visit summary link", "Sent when a visit closes, then the PIN a moment later"],
  ["follow_up_booking", "Follow-up booking link", "Two days before a planned follow-up · needs reminders consent"],
  ["receipts", "Payment receipt by email", "Sent when a payment is recorded and the patient has an email"],
  ["thanks", "Thank-you after payment", "Sent once, when a visit's bill is paid in full, with your booking link"],
  ["lab_updates", "Tell patients about lab work", "Sent when lab work comes back, asking them to call to book the fitting · needs reminders consent"],
];

const STAFF_SWITCHES: [Switch, string, string][] = [
  ["recall", "Follow-ups due", "Tell staff when a patient's follow-up falls due"],
  ["lab_due", "Lab work overdue", "Show overdue lab orders on Today"],
  ["low_stock", "Low stock", "Show items below their reorder level on Today"],
];

/** The clinic's automatic patient messages, staff alerts and quiet hours. Owners change them; others read. */
function NotificationsCard() {
  const { can } = useClinic();
  const manage = can("settings.manage");
  const settings = useNotificationSettings(manage);
  const update = useUpdateNotificationSettings();
  const toast = useToast();
  const prefs = settings.data;
  const save = (changes: NotificationSettingsChanges) => {
    update.mutate(changes, {
      onSuccess: () => {
        toast.show({ title: "Notifications updated", tone: "success" });
      },
      onError: (thrown) => {
        toast.show({ title: apiErrorOf(thrown)?.message ?? "Couldn't save that. Please try again.", tone: "danger" });
      },
    });
  };
  const quiet = prefs?.quiet_hours;
  const hint = quiet === undefined ? undefined : quiet.enabled ? `Quiet hours ${quiet.start} – ${quiet.end}` : "No quiet hours";
  const row = ([key, title, text]: [Switch, string, string]) => (
    <div key={key} className="mk-setrow">
      <div>
        <b>{title}</b>
        <p>{text}</p>
      </div>
      <Toggle
        checked={prefs?.[key] ?? false}
        disabled={!manage || prefs === undefined || update.isPending}
        label={title}
        onChange={(next) => {
          save({ [key]: next });
        }}
      />
    </div>
  );
  return (
    <MkCard title="Notifications" hint={hint}>
      {!manage ? <p className="mk-hint">Only the clinic owner can change notifications.</p> : null}
      {settings.isError ? <ApiErrorNotice title="Couldn't load notifications" error={settings.error} onRetry={() => void settings.refetch()} /> : null}
      <h4 className="mk-subhead">Messages to patients</h4>
      {PATIENT_SWITCHES.map(row)}
      <h4 className="mk-subhead">Alerts for staff</h4>
      {STAFF_SWITCHES.map(row)}
      <h4 className="mk-subhead">Quiet hours</h4>
      <div className="mk-setrow">
        <div>
          <b>Hold reminders and offers overnight</b>
          <p>Messages due in these hours wait until they end. Visit summaries and receipts still go at once.</p>
        </div>
        <Toggle
          checked={quiet?.enabled ?? false}
          disabled={!manage || quiet === undefined || update.isPending}
          label="Quiet hours"
          onChange={(next) => {
            save({ quiet_hours: { enabled: next } });
          }}
        />
      </div>
      {quiet?.enabled === true ? (
        <div className="mk-setrow">
          <QuietTime label="From" value={quiet.start} disabled={!manage || update.isPending} onSave={(start) => { save({ quiet_hours: { start } }); }} />
          <QuietTime label="Until" value={quiet.end} disabled={!manage || update.isPending} onSave={(end) => { save({ quiet_hours: { end } }); }} />
        </div>
      ) : null}
    </MkCard>
  );
}

/** One end of the quiet hours, saved when the time is complete and has changed. */
function QuietTime({ label, value, disabled, onSave }: { label: string; value: string; disabled: boolean; onSave: (next: string) => void }) {
  const id = useId();
  return (
    <label htmlFor={id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span>{label}</span>
      <input
        id={id}
        type="time"
        className="h-10 rounded-xl border border-border bg-surface px-3 tabular-nums"
        defaultValue={value}
        disabled={disabled}
        onBlur={(event) => {
          const next = event.currentTarget.value;
          if (/^\d{2}:\d{2}$/.test(next) && next !== value) onSave(next);
        }}
      />
    </label>
  );
}

/** Online booking: on or off, who confirms, and how long a visit slot is. The page itself is `/book`. */
function OnlineBookingCard() {
  const settings = useClinicSettings();
  const update = useUpdateClinicSettings();
  const toast = useToast();
  const booking = settings.data?.online_booking;
  const save = (changes: OnlineBookingChanges) => {
    update.mutate(
      { online_booking: changes },
      {
        onSuccess: () => {
          toast.show({ title: "Online booking updated", tone: "success" });
        },
        onError: (thrown) => {
          toast.show({ title: apiErrorOf(thrown)?.message ?? "Couldn't save that. Please try again.", tone: "danger" });
        },
      },
    );
  };
  return (
    <MkCard title="Online booking" hint="Patients book from your clinic's /book page">
      {booking === undefined ? (
        settings.isError ? (
          <ApiErrorNotice title="Couldn't load online booking" error={settings.error} onRetry={() => void settings.refetch()} />
        ) : (
          <SkeletonRows count={3} label="Loading online booking" />
        )
      ) : (
        <>
          <div className="mk-setrow">
            <div>
              <b>Accept online bookings</b>
              <p>Patients pick a free time and verify their email</p>
            </div>
            <Toggle
              checked={booking.enabled}
              disabled={update.isPending}
              label="Accept online bookings"
              onChange={(next) => {
                save({ enabled: next });
              }}
            />
          </div>
          <div className="mk-setrow">
            <div>
              <b>Confirm bookings automatically</b>
              <p>{booking.auto_confirm ? "Bookings are confirmed at once" : "The front desk confirms each request"}</p>
            </div>
            <Toggle
              checked={booking.auto_confirm}
              disabled={update.isPending}
              label="Confirm bookings automatically"
              onChange={(next) => {
                save({ auto_confirm: next });
              }}
            />
          </div>
          <div className="mk-setrow">
            <div>
              <b>Mark no-shows automatically</b>
              <p>{booking.no_show_auto ? "Missed visits are marked once the grace has passed" : "Staff mark missed visits by hand"}</p>
            </div>
            <Toggle
              checked={booking.no_show_auto}
              disabled={update.isPending}
              label="Mark no-shows automatically"
              onChange={(next) => {
                save({ no_show_auto: next });
              }}
            />
          </div>
          <GraceField key={booking.no_show_grace_minutes} value={booking.no_show_grace_minutes} disabled={update.isPending} onSave={(minutes) => { save({ no_show_grace_minutes: minutes }); }} />
          <Field label="When a time is already booked" hint="What a patient asking online for a taken time gets.">
            <Select
              options={CLINIC_POLICY_OPTIONS}
              value={booking.conflict_policy === "strict" ? "strict" : "request"}
              onValueChange={(value) => {
                save({ conflict_policy: value });
              }}
            />
          </Field>
          <DoctorPolicies ownMembershipId={undefined} />
          <Field label="Visit length">
            <Select
              options={[10, 15, 20, 30, 45, 60].map((minutes) => ({ value: String(minutes), label: `${String(minutes)} minutes` }))}
              value={String(booking.slot_minutes)}
              onValueChange={(value) => {
                save({ slot_minutes: Number(value) });
              }}
            />
          </Field>
        </>
      )}
    </MkCard>
  );
}

/** Minutes after the slot before a missed visit is marked, 0 to 240; saved when the field is left. */
function GraceField({ value, disabled, onSave }: { value: number; disabled: boolean; onSave: (minutes: number) => void }) {
  const [text, setText] = useState(String(value));
  const minutes = Number(text);
  const valid = text.trim() !== "" && Number.isInteger(minutes) && minutes >= 0 && minutes <= 240;
  return (
    <Field label="Grace after the slot (minutes)" hint="0 to 240" {...(valid ? {} : { error: "Enter a whole number from 0 to 240" })}>
      <TextInput
        type="number"
        inputMode="numeric"
        min={0}
        max={240}
        value={text}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onBlur={() => {
          if (valid && minutes !== value) onSave(minutes);
        }}
      />
    </Field>
  );
}

const CLINIC_POLICY_OPTIONS = [
  { value: "request", label: "Ask the desk" },
  { value: "strict", label: "Don't allow" },
];
const DOCTOR_POLICY_OPTIONS = [{ value: "default", label: "Clinic default" }, ...CLINIC_POLICY_OPTIONS];

/** Each doctor's own answer to a taken time. The owner sees every doctor; a doctor only their own row. */
function DoctorPolicies({ ownMembershipId }: { ownMembershipId: string | undefined }) {
  const doctors = usePractitioners();
  const rows = (doctors.data?.items ?? []).filter((p) => p.active && (ownMembershipId === undefined || p.membership_id === ownMembershipId));
  if (rows.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Each doctor's answer to a taken time">
      <p className="mk-hint" style={{ margin: 0 }}>{ownMembershipId === undefined ? "For each doctor, when a time is already booked" : "When a time is already booked"}</p>
      {rows.map((doctor) => (
        <DoctorPolicyRow key={doctor.id} id={doctor.id} name={doctor.display_name} />
      ))}
    </div>
  );
}

function DoctorPolicyRow({ id, name }: { id: PractitionerId; name: string }) {
  const policy = useConflictPolicy(id);
  const set = useSetConflictPolicy();
  const toast = useToast();
  return (
    <Field label={name}>
      <Select
        options={DOCTOR_POLICY_OPTIONS}
        value={policy.data?.policy ?? "default"}
        disabled={policy.data === undefined || set.isPending}
        onValueChange={(value) => {
          const next: ConflictPolicyValue | null = value === "request" || value === "strict" ? value : null;
          set.mutate(
            { id, policy: { policy: next } },
            {
              onSuccess: () => { toast.show({ title: `${name}: saved`, tone: "success" }); },
              onError: (thrown) => { toast.show({ title: apiErrorOf(thrown)?.message ?? "Couldn't save that. Please try again.", tone: "danger" }); },
            },
          );
        }}
      />
    </Field>
  );
}
