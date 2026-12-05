/** Photos of a tooth in Show patient: today's photo, or a real Before / After pair when prior-visit photos exist. */
import { useQuery } from "@tanstack/react-query";

import { unwrap, type Attachment, type PatientId } from "@aarogyam/api-client";
import { formatDate } from "@aarogyam/app-kit";

import { useClinic } from "../../../clinic.js";
import { useAttachments } from "../../../queries.js";

const sameDay = (iso: string): boolean => new Date(iso).toDateString() === new Date().toDateString();

/** Today's photos taken for a tooth, newest first. */
export function photosOf(files: readonly Attachment[], tooth: number): Attachment[] {
  return files
    .filter((f) => f.kind === "photo" && f.tooth === tooth && f.mime_type.startsWith("image/") && sameDay(f.taken_at ?? f.created_at))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** All image photos of a tooth across visits, oldest first (for real Before / After comparison). */
export function allToothPhotos(files: readonly Attachment[], tooth: number): Attachment[] {
  return files
    .filter((f) => f.kind === "photo" && f.tooth === tooth && f.mime_type.startsWith("image/"))
    .sort((a, b) => (a.taken_at ?? a.created_at).localeCompare(b.taken_at ?? b.created_at));
}

/** The photo, through a five-minute signed link (never a bucket address). Loads only when it scrolls near. */
function SignedPhoto({ file, tooth, caption, alt }: { file: Attachment; tooth: number; caption: string; alt?: string }) {
  const { api, access } = useClinic();
  const link = useQuery({
    queryKey: ["attachment-link", access.org_id, file.id],
    queryFn: () => unwrap(api.getDownloadLink(file.id)),
    staleTime: 4 * 60_000,
  });
  if (link.data === undefined) return null;
  return (
    <figure className="ps-photo" data-tooth-photo={tooth}>
      <img src={link.data.url} alt={alt ?? `Photo of tooth ${String(tooth)}`} loading="lazy" />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

const dayOf = (file: Attachment) => new Date(file.taken_at ?? file.created_at).toDateString();

export function ToothPhoto({ patientId, tooth }: { patientId: PatientId; tooth: number }) {
  const files = useAttachments(patientId);
  const items = files.data?.items ?? [];
  const today = photosOf(items, tooth)[0];
  const all = allToothPhotos(items, tooth);
  const earliest = all[0];
  const latest = all[all.length - 1];
  if (earliest !== undefined && latest !== undefined && dayOf(earliest) !== dayOf(latest)) {
    const beforeDate = formatDate(earliest.taken_at ?? earliest.created_at);
    const afterDate = sameDay(latest.taken_at ?? latest.created_at) ? "Today" : formatDate(latest.taken_at ?? latest.created_at);
    return (
      <div className="ps-photo-pair" aria-label={`Before and after photos of tooth ${String(tooth)}`}>
        <SignedPhoto file={earliest} tooth={tooth} caption={`Before · ${beforeDate}`} alt={`Before photo of tooth ${String(tooth)}`} />
        <SignedPhoto file={latest} tooth={tooth} caption={`After · ${afterDate}`} alt={`After photo of tooth ${String(tooth)}`} />
      </div>
    );
  }
  return today === undefined ? null : <SignedPhoto file={today} tooth={tooth} caption="Your photo, today" />;
}
