import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { apiErrorOf, unwrap, type LegalHold, type PatientId } from "@aarogyam/api-client";
import { Button, Dialog, Field, TextInput, useToast } from "@sakalya/ui";

import { Tag } from "../../../components/mk/index.js";
import { useClinic } from "../../../clinic.js";

const MAX_REASON = 300;

/**
 * The patient's legal hold as this session last learned it. The patient record does not carry the hold,
 * so it is only known once someone sets or releases it here; it is kept in the query cache for the session.
 */
function useLegalHold(patientId: PatientId): LegalHold | undefined {
  const { access } = useClinic();
  const query = useQuery<LegalHold | undefined>({ queryKey: ["legal-hold", access.org_id, patientId], queryFn: () => undefined, enabled: false });
  return query.data;
}

function useSetLegalHold(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { held: boolean; reason?: string }) => unwrap(api.setPatientLegalHold(patientId, input)),
    onSuccess: (hold) => {
      queryClient.setQueryData(["legal-hold", access.org_id, patientId], hold);
      return queryClient.invalidateQueries({ queryKey: ["patient", access.org_id, patientId] });
    },
  });
}

/** A small neutral tag when held. Only `settings.manage` sees the date and the reason (it may be sensitive). */
export function LegalHoldTag({ patientId }: { patientId: PatientId }) {
  const { can } = useClinic();
  const hold = useLegalHold(patientId);
  if (hold?.held !== true) return null;
  const since = hold.since == null ? "" : new Date(hold.since).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const detail = can("settings.manage") ? `Since ${since}${hold.reason == null || hold.reason === "" ? "" : `: ${hold.reason}`}` : undefined;
  return (
    <span title={detail}>
      <Tag>Legal hold</Tag>
    </span>
  );
}

/** Hold with a reason, or release; for `settings.manage`. */
export function LegalHoldDialog({ patientId, open, onClose }: { patientId: PatientId; open: boolean; onClose: () => void }) {
  const hold = useLegalHold(patientId);
  const set = useSetLegalHold(patientId);
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);

  const close = () => {
    setReason("");
    setError(undefined);
    onClose();
  };
  const submit = (held: boolean) => {
    setError(undefined);
    const trimmed = reason.trim();
    if (held && (trimmed.length < 3 || trimmed.length > MAX_REASON)) {
      setError(`Give a reason of 3 to ${String(MAX_REASON)} characters.`);
      return;
    }
    set.mutate(held ? { held, reason: trimmed } : { held }, {
      onSuccess: () => {
        toast.show({ title: held ? "Patient placed on legal hold" : "Legal hold released", tone: "success" });
        close();
      },
      onError: (thrown: unknown) => {
        setError(apiErrorOf(thrown)?.message ?? "Couldn't change the legal hold. Please try again.");
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Legal hold"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          {hold?.held === true ? null : (
            <Button variant="secondary" disabled={set.isPending} onClick={() => { submit(false); }}>
              Release hold
            </Button>
          )}
          <Button disabled={set.isPending} onClick={() => { submit(hold?.held !== true); }}>
            {hold?.held === true ? "Release hold" : "Place on hold"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>A patient on legal hold is never erased. Release it when the matter is closed.</p>
        {hold?.held === true ? (
          <p>Held{hold.reason == null || hold.reason === "" ? "" : `: ${hold.reason}`}. Release this hold?</p>
        ) : (
          <Field label="Reason" hint="No clinical detail" error={error} required>
            <TextInput
              value={reason}
              maxLength={MAX_REASON}
              onChange={(event) => {
                setReason(event.currentTarget.value);
              }}
            />
          </Field>
        )}
        {hold?.held === true && error !== undefined ? <p role="alert">{error}</p> : null}
      </div>
    </Dialog>
  );
}
