/**
 * Email one-time-code (and optional password) sign-in through Supabase Auth. Imported on its own path so builds that
 * use development sign-in never include the Supabase library.
 */

import { createClient } from "@supabase/supabase-js";

import { AUTH_MESSAGES, createAuthStore, type AuthOutcome, type AuthState, type EmailCodeAuthClient } from "./auth-client.js";

interface SupabaseError {
  name: string;
  message: string;
  status?: number | undefined;
  code?: string | undefined;
}

interface SupabaseSession {
  access_token: string;
  user: { id: string; email?: string | undefined };
}

/** The parts of Supabase's auth client this adapter uses. `createClient(...).auth` satisfies it. */
export interface SupabaseAuthApi {
  signInWithOtp(credentials: {
    email: string;
    options: { shouldCreateUser: boolean; emailRedirectTo?: string };
  }): Promise<{ error: SupabaseError | null }>;
  verifyOtp(params: { email: string; token: string; type: "email" } | { token_hash: string; type: "magiclink" }): Promise<{
    data: { session: SupabaseSession | null };
    error: SupabaseError | null;
  }>;
  signInWithPassword(credentials: { email: string; password: string }): Promise<{
    data: { session: SupabaseSession | null };
    error: SupabaseError | null;
  }>;
  updateUser(attributes: { password: string }): Promise<{ error: SupabaseError | null }>;
  /** PKCE: trades the `?code=` query parameter of a magic-link email for a session. */
  exchangeCodeForSession(code: string): Promise<{ data: { session: SupabaseSession | null }; error: SupabaseError | null }>;
  /** The older implicit flow: a `#access_token`/`#refresh_token` fragment straight from the email. */
  setSession(params: { access_token: string; refresh_token: string }): Promise<{
    data: { session: SupabaseSession | null };
    error: SupabaseError | null;
  }>;
  signInWithOAuth(credentials: {
    provider: "google" | "apple";
    options: { redirectTo?: string };
  }): Promise<{ error: SupabaseError | null }>;
  getSession(): Promise<{ data: { session: SupabaseSession | null } }>;
  onAuthStateChange(callback: (event: string, session: SupabaseSession | null) => void): {
    data: { subscription: { unsubscribe(): void } };
  };
  /** Asks the auth server about the stored session's user. */
  getUser(): Promise<{ data: { user: { id: string } | null }; error: SupabaseError | null }>;
  mfa: {
    getAuthenticatorAssuranceLevel(): Promise<{
      data: { currentLevel: string | null; nextLevel: string | null } | null;
      error: SupabaseError | null;
    }>;
    listFactors(): Promise<{
      data: { all: { id: string; factor_type: string; status: string; created_at?: string }[] } | null;
      error: SupabaseError | null;
    }>;
    enroll(params: { factorType: "totp"; friendlyName: string }): Promise<{
      data: { id: string; totp: { qr_code: string; secret: string } } | null;
      error: SupabaseError | null;
    }>;
    challengeAndVerify(params: { factorId: string; code: string }): Promise<{ data: unknown; error: SupabaseError | null }>;
    unenroll(params: { factorId: string }): Promise<{ data: unknown; error: SupabaseError | null }>;
  };
  /** `global` ends every session of this person, not just this browser's. */
  signOut(options?: { scope: "global" | "local" }): Promise<{ error: SupabaseError | null }>;
}

const RATE_LIMIT_CODES = new Set(["over_email_send_rate_limit", "over_request_rate_limit"]);

function isRateLimited(error: SupabaseError): boolean {
  return error.status === 429 || (error.code !== undefined && RATE_LIMIT_CODES.has(error.code));
}

function isNetworkFailure(error: SupabaseError): boolean {
  return error.name === "AuthRetryableFetchError" || error.status === undefined || error.status === 0;
}

const failed = (code: Exclude<AuthOutcome, { ok: true }>["code"], message: string): AuthOutcome => ({ ok: false, code, message });

function fromSession(session: SupabaseSession | null): AuthState {
  return session === null
    ? { status: "signed_out" }
    : { status: "signed_in", user: { id: session.user.id, email: session.user.email } };
}

export interface SupabaseAuthOptions {
  /**
   * Where the email's sign-in link sends the browser back to (`/auth/callback`). Omit for a
   * code-only flow, such as in tests.
   */
  redirectTo?: string;
  /** Where to ask which social sign-ins are on (`/auth/v1/settings`). Omit and none are offered. */
  settings?: { url: string; anonKey: string; fetch?: typeof fetch };
}

const OAUTH_PROVIDERS = ["google", "apple"] as const;

/** Wraps Supabase's auth client in the `EmailCodeAuthClient` boundary. */
export function createSupabaseAuth(api: SupabaseAuthApi, options: SupabaseAuthOptions = {}): EmailCodeAuthClient {
  const store = createAuthStore({ status: "loading" });
  api.onAuthStateChange((_event, session) => {
    store.set(fromSession(session));
  });
  void api.getSession().then(
    ({ data }) => {
      if (store.get().status === "loading") {
        store.set(fromSession(data.session));
      }
    },
    () => {
      store.set({ status: "signed_out" });
    },
  );

  let providers: Promise<readonly ("google" | "apple")[]> | undefined;
  const loadProviders = async (): Promise<readonly ("google" | "apple")[]> => {
    const settings = options.settings;
    if (settings === undefined) {
      return [];
    }
    try {
      const response = await (settings.fetch ?? fetch)(`${settings.url.replace(/\/+$/, "")}/auth/v1/settings`, {
        headers: { apikey: settings.anonKey },
      });
      if (!response.ok) {
        providers = undefined;
        return [];
      }
      const body: unknown = await response.json();
      const external: unknown = typeof body === "object" && body !== null && "external" in body ? body.external : undefined;
      if (typeof external !== "object" || external === null) {
        return [];
      }
      return OAUTH_PROVIDERS.filter((name) => name in external && Reflect.get(external, name) === true);
    } catch {
      providers = undefined;
      return [];
    }
  };

  return {
    kind: "email_code",
    getState: store.get,
    oauthProviders: () => (providers ??= loadProviders()),
    signInWithOAuth: async (provider) => {
      try {
        const { error } = await api.signInWithOAuth({
          provider,
          options: options.redirectTo === undefined ? {} : { redirectTo: options.redirectTo },
        });
        if (error === null) {
          return { ok: true };
        }
        if (isRateLimited(error)) {
          return failed("rate_limited", AUTH_MESSAGES.rateLimited);
        }
        return isNetworkFailure(error) ? failed("network", AUTH_MESSAGES.network) : failed("rejected", AUTH_MESSAGES.socialRejected);
      } catch {
        return failed("network", AUTH_MESSAGES.network);
      }
    },
    subscribe: store.subscribe,
    getAccessToken: async () => {
      try {
        const { data } = await api.getSession();
        return data.session?.access_token ?? null;
      } catch {
        return null;
      }
    },
    requestCode: async (email) => {
      try {
        // Existing accounts only: the console and portal never sign people up.
        const { error } = await api.signInWithOtp({
          email,
          options:
            options.redirectTo === undefined
              ? { shouldCreateUser: false }
              : { shouldCreateUser: false, emailRedirectTo: options.redirectTo },
        });
        if (error === null) {
          return { ok: true };
        }
        if (isRateLimited(error)) {
          return failed("rate_limited", AUTH_MESSAGES.rateLimited);
        }
        if (isNetworkFailure(error)) {
          return failed("network", AUTH_MESSAGES.network);
        }
        if (error.code === "email_address_invalid" || error.code === "validation_failed") {
          return failed("invalid_email", AUTH_MESSAGES.invalidEmail);
        }
        // Unknown or disabled accounts look exactly like success, so nobody can probe who is registered.
        return { ok: true };
      } catch {
        return failed("network", AUTH_MESSAGES.network);
      }
    },
    verifyCode: async (email, code) => {
      try {
        const { data, error } = await api.verifyOtp({ email, token: code, type: "email" });
        if (error === null) {
          store.set(fromSession(data.session));
          return { ok: true };
        }
        if (isRateLimited(error)) {
          return failed("rate_limited", AUTH_MESSAGES.rateLimited);
        }
        if (isNetworkFailure(error)) {
          return failed("network", AUTH_MESSAGES.network);
        }
        return failed("invalid_code", AUTH_MESSAGES.invalidCode);
      } catch {
        return failed("network", AUTH_MESSAGES.network);
      }
    },
    signInWithPassword: async (email, password) => {
      try {
        const { data, error } = await api.signInWithPassword({ email, password });
        if (error === null) {
          store.set(fromSession(data.session));
          return { ok: true };
        }
        if (isRateLimited(error)) {
          return failed("rate_limited", AUTH_MESSAGES.rateLimited);
        }
        if (isNetworkFailure(error)) {
          return failed("network", AUTH_MESSAGES.network);
        }
        // Wrong password, unknown email, unconfirmed or disabled account: one answer for all.
        return failed("invalid_credentials", AUTH_MESSAGES.invalidCredentials);
      } catch {
        return failed("network", AUTH_MESSAGES.network);
      }
    },
    setPassword: async (password) => {
      try {
        const { error } = await api.updateUser({ password });
        if (error === null) {
          return { ok: true };
        }
        if (isRateLimited(error)) {
          return failed("rate_limited", AUTH_MESSAGES.rateLimited);
        }
        if (isNetworkFailure(error)) {
          return failed("network", AUTH_MESSAGES.network);
        }
        if (error.code === "weak_password") {
          return failed("weak_password", AUTH_MESSAGES.weakPassword);
        }
        if (error.code === "same_password") {
          return failed("weak_password", "That is already your password. Choose a different one.");
        }
        return failed("rejected", AUTH_MESSAGES.passwordRejected);
      } catch {
        return failed("network", AUTH_MESSAGES.network);
      }
    },
    verifyTokenHash: async (tokenHash) => {
      try {
        const { data, error } = await api.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
        if (error === null) {
          store.set(fromSession(data.session));
          return { ok: true };
        }
        if (isRateLimited(error)) {
          return failed("rate_limited", AUTH_MESSAGES.rateLimited);
        }
        return isNetworkFailure(error) ? failed("network", AUTH_MESSAGES.network) : failed("invalid_code", EXPIRED_LINK);
      } catch {
        return failed("network", AUTH_MESSAGES.network);
      }
    },
    completeRedirect: async (url) => {
      try {
        const parsed = new URL(url);
        const code = parsed.searchParams.get("code");
        if (code !== null) {
          const { data, error } = await api.exchangeCodeForSession(code);
          if (error !== null) {
            return isNetworkFailure(error) ? failed("network", AUTH_MESSAGES.network) : failed("invalid_code", EXPIRED_LINK);
          }
          store.set(fromSession(data.session));
          return { ok: true };
        }
        const hash = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
        const hashParams = new URLSearchParams(hash);
        if (hashParams.get("error_description") !== null || hashParams.get("error") !== null) {
          return failed("invalid_code", EXPIRED_LINK);
        }
        const accessToken = hashParams.get("access_token");
        const refreshToken = hashParams.get("refresh_token");
        if (accessToken !== null && refreshToken !== null) {
          const { data, error } = await api.setSession({ access_token: accessToken, refresh_token: refreshToken });
          if (error !== null) {
            return isNetworkFailure(error) ? failed("network", AUTH_MESSAGES.network) : failed("invalid_code", EXPIRED_LINK);
          }
          store.set(fromSession(data.session));
          return { ok: true };
        }
        return failed("invalid_code", "This sign-in link is incomplete. Request a new code or link.");
      } catch {
        return failed("network", AUTH_MESSAGES.network);
      }
    },
    mfa: {
      status: async () => {
        try {
          const level = await api.mfa.getAuthenticatorAssuranceLevel();
          if (level.error !== null || level.data === null) {
            return { ok: false, message: MFA_UNAVAILABLE };
          }
          const factors = await api.mfa.listFactors();
          if (factors.error !== null || factors.data === null) {
            return { ok: false, message: MFA_UNAVAILABLE };
          }
          const verified = factors.data.all.find((f) => f.factor_type === "totp" && f.status === "verified");
          const added = verified?.created_at === undefined ? {} : { addedAt: verified.created_at };
          if (level.data.currentLevel === "aal2") {
            return { ok: true, status: { step: "done", ...(verified === undefined ? {} : { factorId: verified.id }), ...added } };
          }
          return { ok: true, status: verified === undefined ? { step: "enrol" } : { step: "verify", factorId: verified.id, ...added } };
        } catch {
          return { ok: false, message: AUTH_MESSAGES.network };
        }
      },
      enrol: async () => {
        try {
          // A half-finished enrolment would block a new one with the same name.
          const factors = await api.mfa.listFactors();
          for (const factor of factors.data?.all ?? []) {
            if (factor.factor_type === "totp" && factor.status !== "verified") {
              await api.mfa.unenroll({ factorId: factor.id });
            }
          }
          const { data, error } = await api.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app" });
          if (error !== null || data === null) {
            return { ok: false, message: MFA_UNAVAILABLE };
          }
          return { ok: true, enrolment: { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret } };
        } catch {
          return { ok: false, message: AUTH_MESSAGES.network };
        }
      },
      verify: async (factorId, code) => {
        try {
          const { error } = await api.mfa.challengeAndVerify({ factorId, code });
          if (error === null) {
            return { ok: true };
          }
          if (isRateLimited(error)) {
            return failed("rate_limited", AUTH_MESSAGES.rateLimited);
          }
          return isNetworkFailure(error) ? failed("network", AUTH_MESSAGES.network) : failed("invalid_code", MFA_WRONG_CODE);
        } catch {
          return failed("network", AUTH_MESSAGES.network);
        }
      },
      disable: async (factorId, code) => {
        try {
          const checked = await api.mfa.challengeAndVerify({ factorId, code });
          if (checked.error !== null) {
            if (isRateLimited(checked.error)) {
              return failed("rate_limited", AUTH_MESSAGES.rateLimited);
            }
            return isNetworkFailure(checked.error) ? failed("network", AUTH_MESSAGES.network) : failed("invalid_code", MFA_WRONG_CODE);
          }
          const removed = await api.mfa.unenroll({ factorId });
          return removed.error === null ? { ok: true } : failed("network", MFA_UNAVAILABLE);
        } catch {
          return failed("network", AUTH_MESSAGES.network);
        }
      },
    },
    signOut: async () => {
      // Everywhere first; if the server can't be reached or already refuses the token, still clear this browser.
      try {
        const { error } = await api.signOut({ scope: "global" });
        if (error !== null) {
          await api.signOut({ scope: "local" });
        }
      } catch {
        await api.signOut({ scope: "local" }).catch(() => undefined);
      }
      store.set({ status: "signed_out" });
    },
    forget: async () => {
      await api.signOut({ scope: "local" }).catch(() => undefined);
      store.set({ status: "signed_out" });
    },
    verifySession: async () => {
      try {
        const { data, error } = await api.getUser();
        if (error === null && data.user !== null) {
          return true;
        }
        // The server refused (or knows no one): forget what this browser holds. A dropped connection keeps it.
        if (error === null || !isNetworkFailure(error)) {
          await api.signOut({ scope: "local" });
          store.set({ status: "signed_out" });
        }
        return false;
      } catch {
        return false;
      }
    },
  };
}

const MFA_UNAVAILABLE = "Couldn't reach the second-step service. Try again in a moment.";
const MFA_WRONG_CODE = "That code is wrong or has expired. Open your authenticator app and enter the current 6-digit code.";
const EXPIRED_LINK = "This sign-in link is invalid or has expired. Request a new code or link.";

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  /** Keeps each app's session separate in storage. */
  storageKey: string;
}

/** The real thing: a Supabase client for `config`, wrapped in the boundary. */
export function createSupabaseAuthClient(config: SupabaseConfig): EmailCodeAuthClient {
  const supabase = createClient(config.url, config.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: config.storageKey, flowType: "pkce" },
  });
  // `completeRedirect` reads the callback URL itself, so Supabase's own listener never races it.
  const redirectTo = typeof window === "undefined" ? undefined : `${window.location.origin}/auth/callback`;
  const settings = { url: config.url, anonKey: config.anonKey };
  return createSupabaseAuth(supabase.auth, redirectTo === undefined ? { settings } : { redirectTo, settings });
}
