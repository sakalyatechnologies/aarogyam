import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { unwrap, type PatientId } from "@aarogyam/api-client";
import { useToast } from "@sakalya/ui";

import { Tag } from "../../../components/mk/index.js";
import { useClinic } from "../../../clinic.js";
import { usePatient } from "../../../queries.js";

const MAX_TAGS = 10;

/** The clinic's tags in use, most used first: suggestions when tagging or building an audience. */
export function usePatientTagSuggestions(enabled = true) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["patient-tags", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listPatientTags({ signal })),
    enabled,
    staleTime: 60_000,
  });
}

function useSaveTags(patientId: PatientId) {
  const { api, access } = useClinic();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (tags: readonly string[]) => unwrap(api.setPatientTags(patientId, tags)),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["patient", access.org_id, patientId] }),
        queryClient.invalidateQueries({ queryKey: ["patient-tags", access.org_id] }),
      ]);
    },
  });
}

/** The patient's tags as chips; with `patients.write`, "+ Tag" adds one (Enter) and × removes one, each saving at once. Tags can be sensitive, so they are never put in a URL or log. */
export function PatientTags({ patientId }: { patientId: PatientId }) {
  const { can } = useClinic();
  const writable = can("patients.write");
  const recordTags = usePatient(patientId).data?.tags;
  const recordKey = JSON.stringify(recordTags ?? []);
  // The latest tags we know: from the record, then from each save's reply, so two quick adds both stick.
  const [saved, setSaved] = useState<{ key: string; tags: readonly string[] }>();
  const tags = saved?.key === recordKey ? saved.tags : (recordTags ?? []);
  const suggestions = usePatientTagSuggestions(writable);
  const save = useSaveTags(patientId);
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const listId = useId();

  const put = (next: readonly string[]) => {
    save.mutate(next, { onSuccess: (reply) => { setSaved({ key: recordKey, tags: reply.tags }); }, onError: () => { toast.show({ tone: "danger", title: "Couldn't save the tags" }); } });
  };
  const add = () => {
    const tag = text.trim().toLowerCase();
    setText("");
    setAdding(false);
    if (tag === "" || tags.includes(tag)) return;
    put([...tags, tag]);
  };

  return (
    <>
      {tags.map((tag) => (
        <span key={tag} className="p360-tagchip">
          <Tag>{tag}</Tag>
          {writable ? (
            <button type="button" aria-label={`Remove tag ${tag}`} disabled={save.isPending} onClick={() => { put(tags.filter((t) => t !== tag)); }}>
              ×
            </button>
          ) : null}
        </span>
      ))}
      {writable && tags.length < MAX_TAGS ? (
        adding ? (
          <>
            <input
              className="p360-taginput"
              aria-label="New tag"
              list={listId}
              maxLength={40}
              autoFocus
              disabled={save.isPending}
              value={text}
              onChange={(e) => { setText(e.target.value); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); add(); }
                if (e.key === "Escape") { setText(""); setAdding(false); }
              }}
              onBlur={add}
            />
            <datalist id={listId}>
              {(suggestions.data?.items ?? []).filter((s) => !tags.includes(s.tag)).map((s) => (
                <option key={s.tag} value={s.tag} />
              ))}
            </datalist>
          </>
        ) : (
          <button type="button" className="p360-tagadd" disabled={save.isPending} onClick={() => { setAdding(true); }}>
            + Tag
          </button>
        )
      ) : null}
    </>
  );
}
