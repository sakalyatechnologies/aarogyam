import { Link } from "react-router";

import type { PatientId } from "@aarogyam/api-client";

import { useClinic } from "../../clinic.js";
import { patientPath } from "../../lib/patients.js";
import { usePatientIntake } from "../../intake-queries.js";
import { IntakeSummary } from "./intake-summary.js";

/** The registration (case-paper) details on a patient's profile, with Edit. Nothing shows until some were recorded. */
export function PatientIntakeCard({ patientId }: { patientId: PatientId }) {
  const { can } = useClinic();
  const intake = usePatientIntake(patientId);
  if (intake.data === undefined || Object.keys(intake.data).length === 0) return null;
  return (
    <details aria-label="Registration details" className="mt-3 w-full basis-full rounded-2xl border border-border bg-surface px-4 py-2.5">
      <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3">
        <span className="text-sm font-semibold text-text">Registration details</span>
        <span className="flex items-center gap-3">
          {can("patients.write") ? (
            <Link className="text-sm font-medium text-primary-text underline" to={`${patientPath({ id: patientId })}/edit`}>
              Edit
            </Link>
          ) : null}
          <span className="text-xs text-muted">Show / hide</span>
        </span>
      </summary>
      <div className="mt-2">
        <IntakeSummary intake={intake.data} label="Registration details list" />
      </div>
    </details>
  );
}
