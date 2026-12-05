/**
 * Chairside conversion actions at the bottom of Story mode's "Your plan" card (lazy-loaded):
 * - Accept the proposed treatment plan (or Visit 1 / Phase 1) right in the chair
 * - Generate a live scannable QR code for the patient/spouse to take the interactive Visit Report home
 */
import qrcode from "qrcode-generator";
import { useState } from "react";

import { unwrap, type PatientId, type Plan, type VisitId } from "@aarogyam/api-client";
import { useToast } from "@sakalya/ui";

import { useClinic } from "../../../clinic.js";
import { useAcceptPlan } from "../../treatment-plans/queries.js";

interface Props {
  patientId: PatientId;
  visitId: VisitId;
  plans: readonly Plan[];
}

function qrSvg(url: string): string {
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

export function PresentConversion({ patientId, visitId, plans }: Props) {
  const { api } = useClinic();
  const accept = useAcceptPlan(patientId);
  const toast = useToast();
  const [accepted, setAccepted] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | undefined>(undefined);
  const [sharing, setSharing] = useState(false);

  const proposedPlan = plans.find((p) => p.status === "proposed" && p.items.some((i) => i.status === "proposed"));
  const proposedItems = proposedPlan?.items.filter((i) => i.status === "proposed") ?? [];
  const phases = [...new Set(proposedItems.map((i) => i.phase))].sort((a, b) => a - b);
  const firstPhase = phases[0];
  const firstPhaseItems = firstPhase === undefined ? [] : proposedItems.filter((i) => i.phase === firstPhase);

  const acceptItems = (itemIds?: readonly string[]) => {
    if (proposedPlan === undefined) return;
    accept.mutate(
      {
        id: proposedPlan.id,
        input: itemIds === undefined ? {} : { item_ids: [...itemIds] },
      },
      {
        onSuccess: () => {
          setAccepted(true);
          toast.show({ title: itemIds === undefined ? "Treatment plan accepted" : "Visit 1 accepted", tone: "success" });
        },
        onError: () => {
          toast.show({ title: "Couldn't accept the plan right now. Please try again.", tone: "danger" });
        },
      },
    );
  };

  const openQr = async () => {
    if (shareUrl !== undefined) {
      setShareUrl(undefined);
      return;
    }
    setSharing(true);
    try {
      const made = await unwrap(api.shareVisit(visitId, { channel: "qr" }));
      const url = `${window.location.origin}/shared/${made.token}`;
      setShareUrl(url);
    } catch {
      toast.show({ title: "Couldn't create the take-home QR right now.", tone: "danger" });
    } finally {
      setSharing(false);
    }
  };

  return (
    <div>
      <div className="ps-conv-bar" role="group" aria-label="Next steps">
        {proposedPlan !== undefined && !accepted ? (
          <>
            <button type="button" className="ps-conv-primary" disabled={accept.isPending} onClick={() => { acceptItems(); }}>
              {accept.isPending ? "Saving…" : "Go ahead with this plan"}
            </button>
            {phases.length > 1 && firstPhaseItems.length > 0 ? (
              <button
                type="button"
                className="ps-conv-secondary"
                disabled={accept.isPending}
                onClick={() => { acceptItems(firstPhaseItems.map((i) => i.id)); }}
              >
                Start with Visit 1 only
              </button>
            ) : null}
          </>
        ) : accepted ? (
          <span className="ps-conv-ok" role="status">✓ Plan confirmed</span>
        ) : null}
        <button type="button" className="ps-conv-secondary" disabled={sharing} onClick={() => void openQr()}>
          {sharing ? "Making QR…" : shareUrl === undefined ? "Take home (QR)" : "Hide QR"}
        </button>
      </div>
      {shareUrl === undefined ? null : (
        <div className="ps-qr-box" role="region" aria-label="Take-home visit report QR code">
          <div dangerouslySetInnerHTML={{ __html: qrSvg(shareUrl) }} />
          <b>Scan to open your visit report</b>
          <p>Review today's chart, options and care guide on your phone or with family.</p>
          <button
            type="button"
            className="ps-conv-secondary"
            onClick={() => {
              void navigator.clipboard.writeText(shareUrl).then(() => {
                toast.show({ title: "Visit report link copied", tone: "success" });
              });
            }}
          >
            Copy link
          </button>
        </div>
      )}
    </div>
  );
}
