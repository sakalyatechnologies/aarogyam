import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { apiErrorOf, unwrap, type Patient, type PatientId } from "@aarogyam/api-client";
import { Button, Dialog, Field, TextInput, useToast } from "@sakalya/ui";

import { Tag } from "../../../components/mk/index.js";
import { useClinic } from "../../../clinic.js";
import { usePatient } from "../../../queries.js";

const MAX_REASON = 300;

/** The hold the patient record carries (`null` when not held). */
function useLegalHold(patientId: PatientId): Patient["legal_hold"] {
  return usePatient(patientId).data?.legal_hold;
}

function useSetLegalHold(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { held: boolean; reason?: string }) => unwrap(api.setPatientLegalHold(patientId, input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["patient", access.org_id, patientId] }),
  });
}

/** A small neutral tag when held. Anyone who can read the patient sees the date; only `settings.manage` sees the reason (it may be sensitive). */
export function LegalHoldTag({ patientId }: { patientId: PatientId }) {
  const hold = useLegalHold(patientId);
  if (hold == null) return null;
  const since = new Date(hold.since).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const detail = `Since ${since}${hold.reason == null || hold.reason === "" ? "" : `: ${hold.reason}`}`;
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
          <Button disabled={set.isPending} onClick={() => { submit(hold == null); }}>
            {hold != null ? "Release hold" : "Place on hold"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>A patient on legal hold is never erased. Release it when the matter is closed.</p>
        {hold != null ? (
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
        {hold != null && error !== undefined ? <p role="alert">{error}</p> : null}
      </div>
    </Dialog>
  );
}
