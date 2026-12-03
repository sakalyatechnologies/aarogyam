import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";

import { createQueryClient, installPageTelemetry, watchRouteTemplate } from "@aarogyam/app-kit";
import { AuthProvider } from "@aarogyam/auth";
import { createTheme, preset } from "@sakalya/tokens";
import { ThemeScope, ToastProvider } from "@sakalya/ui";

import { ServicesProvider } from "./clinic.js";
import { routes } from "./routes.js";
import type { PortalServices } from "./services.js";

const MINT = preset("mint");
/** Aarogyam's own look, until a clinic's theme takes over after sign-in. */
const DEFAULT_THEME = createTheme({ brand: MINT.brand, mode: "light", radius: MINT.radius, surface: MINT.surface });

export function Providers({ services, queryClient, children }: { services: PortalServices; queryClient: QueryClient; children: ReactNode }) {
  return (
    <AuthProvider client={services.auth}>
      <ServicesProvider services={services}>
        <QueryClientProvider client={queryClient}>
          <ThemeScope theme={DEFAULT_THEME} className="min-h-full">
            <ToastProvider appearance="pill">{children}</ToastProvider>
          </ThemeScope>
        </QueryClientProvider>
      </ServicesProvider>
    </AuthProvider>
  );
}

export function App({ services }: { services: PortalServices }) {
  const [queryClient] = useState(() =>
    createQueryClient({
      onUnauthenticated: () => {
        // The API refused this session; other devices stay signed in.
        void services.auth.forget();
      },
    }),
  );
  const [router] = useState(() => createBrowserRouter(routes));
  // Error reports and page counters name the route template, never the address.
  useEffect(() => watchRouteTemplate(router), [router]);
  // Page counters for the console's Insights: signed-in staff, against the real API only.
  useEffect(
    () => (services.mode === "http" ? installPageTelemetry({ router, getToken: services.auth.getAccessToken }) : undefined),
    [router, services],
  );
  // Patient data fetched for one person never survives their sign-out or user switch on a shared PC.
  useEffect(() => {
    const initial = services.auth.getState();
    let previousUserId: string | null = initial.status === "signed_in" ? initial.user.id : null;
    return services.auth.subscribe(() => {
      const state = services.auth.getState();
      if (state.status === "signed_out") {
        previousUserId = null;
        queryClient.clear();
        return;
      }
      if (state.status === "signed_in") {
        if (previousUserId !== null && previousUserId !== state.user.id) {
          queryClient.clear();
        }
        previousUserId = state.user.id;
      }
    });
  }, [services.auth, queryClient]);
  return (
    <Providers services={services} queryClient={queryClient}>
      <RouterProvider router={router} />
    </Providers>
  );
}
