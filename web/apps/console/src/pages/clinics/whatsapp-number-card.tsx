import { MessageCircle } from "lucide-react";
import { useState } from "react";

import { apiErrorOf, type ClinicId } from "@aarogyam/api-client";
import { Button, Card, Field, TextInput, useToast } from "@sakalya/ui";

import { useSetClinicWhatsappNumber } from "../../api.js";

/**
 * The clinic's own WhatsApp number (Meta's phone number id). It routes the clinic's inbound patient
 * messages, so only Sakalya staff set it here, and no two clinics share one.
 */
export function WhatsappNumberCard({ clinicId, current }: { clinicId: ClinicId; current: string | null }) {
  const save = useSetClinicWhatsappNumber(clinicId);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();

  const run = (next: string | null, done: string) => {
    setError(undefined);
    save.mutate(next, {
      onSuccess: () => {
        setEditing(false);
        toast.show({ title: done, tone: "success" });
      },
      onError: (thrown) => {
        setError(apiErrorOf(thrown)?.message ?? "Couldn't save the number. Please try again.");
      },
    });
  };

  return (
    <section aria-label="WhatsApp number">
      <Card title="WhatsApp number" action={<MessageCircle aria-hidden="true" className="size-5 text-muted" />}>
        {editing ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              run(value, "WhatsApp number saved");
            }}
          >
            <Field label="Phone number id">
              <TextInput
                inputMode="numeric"
                maxLength={30}
                value={value}
                onChange={(event) => {
                  setValue(event.target.value.replace(/\D/g, ""));
                }}
              />
            </Field>
            {error === undefined ? null : (
              <p role="alert" className="text-sm font-medium text-danger-text">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={save.isPending || value === ""}>
                {save.isPending ? "Saving…" : "Save"}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(false);
                  setError(undefined);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <p className="m-0">
              {current === null ? <span className="text-muted">Shared Sakalya number</span> : <span className="font-mono">{current}</span>}
            </p>
            <p className="m-0 text-muted">Patient messages to this number go to this clinic, so no two clinics can share one.</p>
            {error === undefined ? null : (
              <p role="alert" className="font-medium text-danger-text">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setValue(current ?? "");
                  setError(undefined);
                  setEditing(true);
                }}
              >
                Edit
              </Button>
              {current === null ? null : (
                <Button variant="secondary" disabled={save.isPending} onClick={() => { run(null, "WhatsApp number cleared"); }}>
                  Clear
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>
    </section>
  );
}
