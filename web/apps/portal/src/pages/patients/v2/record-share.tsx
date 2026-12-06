import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { apiErrorOf, unwrap, type Patient, type RecordShare } from "@aarogyam/api-client";
import { Button, Dialog, useToast } from "@sakalya/ui";

import { useClinic } from "../../../clinic.js";

type Kind = "chart" | "xrays" | "bills";
type Life = "1h" | "24h" | "7d";

const KINDS: { kind: Kind; label: string; permission: "clinical.read" | "billing.read" }[] = [
  { kind: "chart", label: "Chart", permission: "clinical.read" },
  { kind: "xrays", label: "X-rays", permission: "clinical.read" },
  { kind: "bills", label: "Bills", permission: "billing.read" },
];
const LIVES: { life: Life; label: string }[] = [
  { life: "1h", label: "1 hour" },
  { life: "24h", label: "24 hours" },
  { life: "7d", label: "7 days" },
];
const LABEL: Record<string, string> = { chart: "Chart", xrays: "X-rays", bills: "Bills" };
const STATE: Record<string, string> = { usable: "Active", expired: "Expired", locked: "Locked" };

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The patient's phone as digits for wa.me (a 10-digit number gets 91). */
function waDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

/** Staff share the chart, X-rays or bills as a link that expires; below it, the links made before. */
export function RecordShareDialog({ patient, open, onClose }: { patient: Patient; open: boolean; onClose: () => void }) {
  const { api, access, can } = useClinic();
  const queryClient = useQueryClient();
  const toast = useToast();
  const allowed = KINDS.filter((k) => can(k.permission));
  const [picked, setPicked] = useState<Kind[]>([]);
  const [life, setLife] = useState<Life>("24h");
  const [error, setError] = useState<string | undefined>(undefined);
  const [made, setMade] = useState<RecordShare | undefined>(undefined);

  const earlier = useQuery({
    queryKey: ["record-shares", access.org_id, patient.id],
    queryFn: () => unwrap(api.listRecordShares(patient.id)),
    enabled: open,
  });
  const create = useMutation({
    mutationFn: () => unwrap(api.createRecordShare(patient.id, { expires_in: life, record_types: picked })),
    onSuccess: (share) => {
      setMade(share);
      void queryClient.invalidateQueries({ queryKey: ["record-shares", access.org_id, patient.id] });
    },
    onError: (thrown: unknown) => {
      setError(apiErrorOf(thrown)?.message ?? "Couldn't make the link. Please try again.");
    },
  });

  const close = () => {
    setMade(undefined);
    setPicked([]);
    setError(undefined);
    onClose();
  };
  const link = made === undefined ? undefined : `${window.location.origin}/shared/${made.token}`;
  const phone = patient.phone ?? "";
  const message = link === undefined ? "" : `${access.name}: your records are here, the link works until ${when(made?.expires_at ?? "")}. ${link}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Share records"
      footer={
        link === undefined ? (
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={create.isPending}
              onClick={() => {
                setError(undefined);
                if (picked.length === 0) {
                  setError("Pick at least one thing to share.");
                  return;
                }
                create.mutate();
              }}
            >
              Create
            </Button>
          </>
        ) : (
          <Button onClick={close}>Done</Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {link === undefined ? (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-semibold">What to share</legend>
              {allowed.map((k) => (
                <label key={k.kind} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={picked.includes(k.kind)}
                    onChange={(event) => {
                      const on = event.currentTarget.checked;
                      setPicked((now) => (on ? [...now, k.kind] : now.filter((x) => x !== k.kind)));
                    }}
                  />
                  {k.label}
                </label>
              ))}
            </fieldset>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-semibold">Link works for</legend>
              {LIVES.map((l) => (
                <label key={l.life} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="record-share-life"
                    checked={life === l.life}
                    onChange={() => {
                      setLife(l.life);
                    }}
                  />
                  {l.label}
                </label>
              ))}
            </fieldset>
            {error === undefined ? null : <p role="alert">{error}</p>}
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="mono" style={{ wordBreak: "break-all" }}>{link}</p>
            <p>Works until {when(made?.expires_at ?? "")}. Anyone with the link can see it, so send it only to the patient.</p>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard.writeText(link).then(
                    () => toast.show({ title: "Link copied", tone: "success" }),
                    () => toast.show({ title: "Couldn't copy; select the link and copy it", tone: "warning" }),
                  );
                }}
              >
                Copy
              </Button>
              {phone.replace(/\D/g, "") === "" ? null : (
                <a
                  className="mk-btn mk-btn-ghost font-semibold"
                  href={`https://wa.me/${waDigits(phone)}?text=${encodeURIComponent(message)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Send on WhatsApp
                </a>
              )}
            </div>
          </div>
        )}

        <section aria-label="Earlier links">
          <h3 className="mb-1 font-semibold">Earlier links</h3>
          {earlier.data === undefined || earlier.data.items.length === 0 ? (
            <p className="mk-hint">{earlier.isPending ? "Loading…" : "No links yet."}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {earlier.data.items.map((item) => (
                <li key={item.id}>
                  <b>{item.record_types.map((t) => LABEL[t] ?? t).join(", ")}</b> · {STATE[item.state] ?? item.state}
                  <br />
                  <span className="mk-hint">
                    Made {when(item.created_at)} · expires {when(item.expires_at)} · opened {String(item.open_count)} {item.open_count === 1 ? "time" : "times"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  );
}
