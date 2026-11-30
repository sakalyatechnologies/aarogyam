import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, type ReactNode } from "react";

import {
  unwrap,
  type ApplicationId,
  type ApplicationStatus,
  type ApproveApplication,
  type ClinicId,
  type MetricsRange,
  type NewClinic,
  type NewClinicInvitation,
  type RejectApplication,
  type SlugQuery,
  type ApiClient,
} from "@aarogyam/api-client";

const ApiContext = createContext<ApiClient | null>(null);

export function ApiProvider({ client, children }: { client: ApiClient; children: ReactNode }) {
  return <ApiContext value={client}>{children}</ApiContext>;
}

export function useApi(): ApiClient {
  const client = useContext(ApiContext);
  if (client === null) {
    throw new Error("useApi must be used inside an ApiProvider");
  }
  return client;
}

/** Service metrics for a range, refreshed every minute without flashing. */
export function useMetrics(range: MetricsRange) {
  const api = useApi();
  return useQuery({
    queryKey: ["metrics", range],
    queryFn: ({ signal }) => unwrap(api.getMetrics(range, { signal })),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

/** API routes from every instance's flushed counters, refreshed every minute. */
export function useRouteInsights(range: MetricsRange) {
  const api = useApi();
  return useQuery({
    queryKey: ["insights", "routes", range],
    queryFn: ({ signal }) => unwrap(api.getRouteInsights(range, { signal })),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

/** Page speed and front-end error classes; daily counters, so refreshed every 5 minutes. */
export function useFrontEndInsights(range: MetricsRange) {
  const api = useApi();
  return useQuery({
    queryKey: ["insights", "frontend", range],
    queryFn: ({ signal }) => unwrap(api.getFrontEndInsights(range, { signal })),
    placeholderData: keepPreviousData,
    refetchInterval: 300_000,
  });
}

/** Pages per app, roles across clinics and clinic totals; daily counters. */
export function usePageInsights(range: MetricsRange) {
  const api = useApi();
  return useQuery({
    queryKey: ["insights", "pages", range],
    queryFn: ({ signal }) => unwrap(api.getPageInsights(range, { signal })),
    placeholderData: keepPreviousData,
    refetchInterval: 300_000,
  });
}

/** The database over a range; the drain job samples it at most every 5 minutes. */
export function useDbInsights(range: MetricsRange) {
  const api = useApi();
  return useQuery({
    queryKey: ["insights", "db", range],
    queryFn: ({ signal }) => unwrap(api.getDbInsights(range, { signal })),
    placeholderData: keepPreviousData,
    refetchInterval: 300_000,
  });
}

/** Clinic usage and onboarding over a range; written once a day per clinic. */
export function useUsageInsights(range: MetricsRange) {
  const api = useApi();
  return useQuery({
    queryKey: ["insights", "usage", range],
    queryFn: ({ signal }) => unwrap(api.getUsageInsights(range, { signal })),
    placeholderData: keepPreviousData,
    refetchInterval: 600_000,
  });
}

/** This month's estimated cost; the API reads Cloud Run usage at most every 15 minutes. */
export function useCostInsights() {
  const api = useApi();
  return useQuery({
    queryKey: ["insights", "cost"],
    queryFn: ({ signal }) => unwrap(api.getCostInsights({ signal })),
    staleTime: 300_000,
    refetchInterval: 900_000,
  });
}

export function useClinics() {
  const api = useApi();
  return useQuery({
    queryKey: ["clinics"],
    queryFn: ({ signal }) => unwrap(api.listClinics({ signal })),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((c) => c.address_status === "pending") ? 10_000 : false;
    },
  });
}

/** Creates a clinic and refreshes the list. Failures reject with an ApiFailure for field mapping. */
export function useCreateClinic() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewClinic) => unwrap(api.createClinic(input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clinics"] }),
  });
}

export function useClinicDetail(id: ClinicId | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ["clinic", id],
    queryFn: ({ signal }) => (id === undefined ? Promise.reject(new Error("no clinic")) : unwrap(api.getClinicDetail(id, { signal }))),
    enabled: id !== undefined,
    refetchInterval: (query) => (query.state.data?.address_status === "pending" ? 10_000 : false),
  });
}

/** Invites a doctor or other staff member to a clinic and refreshes its detail. */
export function useInviteToClinic(id: ClinicId | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewClinicInvitation) => (id === undefined ? Promise.reject(new Error("no clinic")) : unwrap(api.inviteToClinic(id, input))),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clinic", id] }),
  });
}

/** How the owner's invitation email went. */
export function useOwnerInvitationDelivery(id: ClinicId | undefined, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: ["clinic", id, "owner-invitation-delivery"],
    enabled: enabled && id !== undefined,
    queryFn: ({ signal }) => (id === undefined ? Promise.reject(new Error("no clinic")) : unwrap(api.getOwnerInvitationDelivery(id, { signal }))),
  });
}

/** Sends a clinic's owner invitation again and refreshes its detail. */
export function useResendOwnerInvitation(id: ClinicId | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => (id === undefined ? Promise.reject(new Error("no clinic")) : unwrap(api.resendOwnerInvitation(id))),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clinic", id] }),
  });
}

/** Sets or clears a clinic's WhatsApp number and refreshes its detail. Failures reject with an ApiFailure. */
export function useSetClinicWhatsappNumber(id: ClinicId | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (phoneNumberId: string | null) =>
      id === undefined ? Promise.reject(new Error("no clinic")) : unwrap(api.setClinicWhatsappNumber(id, { phone_number_id: phoneNumberId })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clinic", id] }),
  });
}

export function useApplications(status?: ApplicationStatus) {
  const api = useApi();
  return useQuery({
    queryKey: ["applications", status ?? "all"],
    queryFn: ({ signal }) => unwrap(api.listApplications(status, { signal })),
  });
}

/** Approves an application, creating the clinic and the owner's invitation. Refreshes applications and clinics. */
/** Checks a clinic address as it is typed; idle until there is something to check. */
export function useSlugCheck(query: SlugQuery | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ["slug-check", query],
    queryFn: ({ signal }) => unwrap(api.checkSlug(query ?? { name: "" }, { signal })),
    enabled: query !== undefined,
    placeholderData: keepPreviousData,
  });
}

export function useApproveApplication() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: ApplicationId; input: ApproveApplication }) => unwrap(api.approveApplication(id, input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["applications"] });
      void queryClient.invalidateQueries({ queryKey: ["clinics"] });
    },
  });
}

export function useRejectApplication() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: ApplicationId; input: RejectApplication }) => unwrap(api.rejectApplication(id, input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["applications"] }),
  });
}

/** The clinic access grants this staff member holds, refreshed every minute so a revoked one disappears. */
export function useSupportGrants() {
  const api = useApi();
  return useQuery({
    queryKey: ["support-grants"],
    queryFn: ({ signal }) => unwrap(api.listMySupportGrants({ signal })),
    refetchInterval: 60_000,
  });
}

/** The 30 most recent quality runs, refreshed every minute: a run completes every so often, not
 * on every keystroke. */
export function useQuality() {
  const api = useApi();
  return useQuery({
    queryKey: ["quality"],
    queryFn: ({ signal }) => unwrap(api.getQuality(30, { signal })),
    refetchInterval: 60_000,
  });
}
