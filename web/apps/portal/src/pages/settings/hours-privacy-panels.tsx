import { apiErrorOf, type ConsentNotice } from "@aarogyam/api-client";
import { ApiErrorNotice } from "@aarogyam/app-kit";
import { useState } from "react";

import { Button, Field, TextArea, TextInput, useToast } from "@sakalya/ui";

import { MkCard } from "../../components/mk/index.js";
import { SkeletonRows } from "../../components/skeleton-rows.js";
import { useClinicHours, useConsentNotices, usePublishConsentNotice, useSetClinicHours } from "../../queries.js";
import { WeekHours, defaultWeek, hoursFromWeek, weekFromHours, weekProblem, type WeekHoursValue } from "../setup/week-hours.js";

/** Settings, "Opening hours": the clinic's week, shown on the clinic website and used by the Analytics chair figures. Owner only. */
export function ClinicHoursPanel() {
  const hours = useClinicHours();
  return (
    <MkCard title="Opening hours" hint="Shown on your clinic website; Analytics measures chair utilisation against them. Doctors' own hours set their booking slots.">
      {hours.isError ? <ApiErrorNotice title="Couldn't load opening hours" error={hours.error} onRetry={() => void hours.refetch()} /> : null}
      {hours.data === undefined ? hours.isError ? null : <SkeletonRows count={4} /> : <HoursForm shifts={hours.data.shifts} />}
    </MkCard>
  );
}

function HoursForm({ shifts }: { shifts: { branch_id: string; weekday: number; starts: string; ends: string }[] }) {
  const save = useSetClinicHours();
  const toast = useToast();
  const branch = shifts[0]?.branch_id;
  const [week, setWeek] = useState<WeekHoursValue>(() => (shifts.length > 0 ? weekFromHours({ shifts }) : defaultWeek()));
  const [error, setError] = useState<string | undefined>(undefined);
  const submit = () => {
    const problem = weekProblem(week);
    setError(problem);
    if (problem !== undefined) {
      return;
    }
    save.mutate(
      { ...(branch === undefined ? {} : { branch_id: branch }), shifts: hoursFromWeek(week).shifts },
      {
        onSuccess: () => {
          toast.show({ title: "Opening hours saved", tone: "success" });
        },
        onError: (thrown) => {
          const message = apiErrorOf(thrown)?.message ?? "Couldn't save that. Please try again.";
          setError(message);
          toast.show({ title: message, tone: "danger" });
        },
      },
    );
  };
  return (
    <>
      {shifts.length === 0 ? <p className="mk-hint">No hours are set yet; Analytics assumes nine hours a day until you save some.</p> : null}
      <WeekHours value={week} onChange={setWeek} idPrefix="clinic-hours" />
      {error === undefined ? null : <p role="alert" className="mk-hint">{error}</p>}
      <Button onClick={submit} disabled={save.isPending}>
        Save opening hours
      </Button>
    </>
  );
}

const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Settings, "Privacy notice": the current version, earlier ones, and a form to publish the next. Owner only. */
export function PrivacyNoticePanel() {
  const notices = useConsentNotices();
  const [publishing, setPublishing] = useState(false);
  const [current, ...earlier] = notices.data?.items ?? [];
  return (
    <MkCard
      title="Privacy notice"
      hint="The text patients agree to when they consent. Each version is kept as published."
      action={
        notices.data !== undefined && !publishing ? (
          <Button
            onClick={() => {
              setPublishing(true);
            }}
          >
            Publish new version
          </Button>
        ) : undefined
      }
    >
      {notices.isError ? <ApiErrorNotice title="Couldn't load the privacy notice" error={notices.error} onRetry={() => void notices.refetch()} /> : null}
      {notices.data === undefined ? notices.isError ? null : <SkeletonRows count={4} /> : null}
      {notices.data !== undefined && current === undefined ? <p className="mk-hint">No version published yet. Consents record the standard notice until you publish one.</p> : null}
      {current === undefined ? null : <NoticeView notice={current} heading="Current version" />}
      {publishing ? (
        <PublishForm
          current={current}
          onDone={() => {
            setPublishing(false);
          }}
        />
      ) : null}
      {earlier.length === 0 ? null : (
        <details className="mk-hint">
          <summary>Earlier versions ({earlier.length})</summary>
          {earlier.map((n) => (
            <NoticeView key={n.id} notice={n} />
          ))}
        </details>
      )}
    </MkCard>
  );
}

function NoticeView({ notice, heading }: { notice: ConsentNotice; heading?: string }) {
  return (
    <div className="mk-setrow">
      <div>
        {heading === undefined ? null : <h4 className="mk-subhead">{heading}</h4>}
        <b>
          {notice.label} · version {notice.version}
        </b>
        <p>
          Published {when(notice.published_at)}
        </p>
        <p style={{ whiteSpace: "pre-line" }}>{notice.body}</p>
      </div>
    </div>
  );
}

function PublishForm({ current, onDone }: { current: ConsentNotice | undefined; onDone: () => void }) {
  const publish = usePublishConsentNotice();
  const toast = useToast();
  const [label, setLabel] = useState(current?.label ?? "");
  const [body, setBody] = useState(current?.body ?? "");
  const [error, setError] = useState<string | undefined>(undefined);
  const submit = () => {
    setError(undefined);
    publish.mutate(
      { label: label.trim(), body },
      {
        onSuccess: () => {
          toast.show({ title: "New privacy notice published", tone: "success" });
          onDone();
        },
        onError: (thrown) => {
          const message = apiErrorOf(thrown)?.message ?? "Couldn't publish that. Please try again.";
          setError(message);
          toast.show({ title: message, tone: "danger" });
        },
      },
    );
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field label="Label" hint="A short name such as v2 2026-11">
        <TextInput
          value={label}
          maxLength={40}
          onChange={(event) => {
            setLabel(event.target.value);
          }}
        />
      </Field>
      <Field label="Notice text">
        <TextArea
          rows={10}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
          }}
        />
      </Field>
      <p className="mk-hint">Patients who consent from now on agree to this version. Earlier consents keep their version.</p>
      {error === undefined ? null : <p role="alert" className="mk-hint">{error}</p>}
      <Button type="submit" disabled={publish.isPending || label.trim() === "" || body.trim() === ""}>
        Publish
      </Button>
      <Button type="button" variant="ghost" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}
