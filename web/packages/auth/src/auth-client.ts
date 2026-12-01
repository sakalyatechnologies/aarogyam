/**
 * The sign-in boundary. Apps talk only to an `AuthClient`; which one they get (development
 * picker or Supabase email codes) is decided once at start-up.
 */

export interface AuthUser {
  id: string;
  email?: string | undefined;
  displayName?: string | undefined;
}

export type AuthState =
  | { status: "loading" }
  | { status: "signed_out" }
  | { status: "signed_in"; user: AuthUser };

export type AuthErrorCode = "invalid_email" | "invalid_code" | "invalid_credentials" | "weak_password" | "rejected" | "rate_limited" | "network";

/**
 * The result of asking for or checking a code. Messages never say whether an account exists,
 * so the sign-in form cannot be used to discover who is registered.
 */
export type AuthOutcome = { ok: true } | { ok: false; code: AuthErrorCode; message: string };

/** Function properties rather than methods, so they can be passed around unbound. */
interface AuthClientBase {
  getState: () => AuthState;
  /** Calls `listener` after every state change; returns the unsubscribe function. */
  subscribe: (listener: () => void) => () => void;
  /** The bearer token for API calls, or `null` when signed out. */
  getAccessToken: () => Promise<string | null>;
  /** Ends the session everywhere (every device and app signed in as this person), then clears it here. */
  signOut: () => Promise<void>;
  /**
   * Clears the session in this browser only, leaving the person's other devices signed in: for when the API has
   * already refused this session (it ended after being idle, or was revoked), so there is nothing to end elsewhere.
   */
  forget: () => Promise<void>;
  /**
   * Asks the auth server whether the stored session is still good (not revoked, not expired).
   * A session the server refuses is cleared here and gives false.
   */
  verifySession: () => Promise<boolean>;
}

/** A person to sign in as without a network, for local development. */
export interface DevPerson {
  id: string;
  displayName: string;
  email?: string | undefined;
  /** What signing in as this person shows. */
  description?: string | undefined;
}

export interface DevAuthClient extends AuthClientBase {
  kind: "dev";
  people: readonly DevPerson[];
  signInAs: (personId: string) => void;
  /** Signs in as someone not in the seed, with a fresh random ID, for example to accept an invitation. */
  signInAsNew: (person: { displayName: string; email: string }) => void;
  /** Signs in as the person a development access token names: the local end of a central sign-in handoff. False when it names no one. */
  signInWithToken: (accessToken: string) => boolean;
}

/**
 * Sign-in with a one-time code sent by email, or optionally a password. Passwords are handed
 * straight to the auth service; nothing here stores or logs them.
 */
export interface EmailCodeAuthClient extends AuthClientBase {
  kind: "email_code";
  requestCode: (email: string) => Promise<AuthOutcome>;
  verifyCode: (email: string, code: string) => Promise<AuthOutcome>;
  /**
   * Finishes a sign-in that arrived as a link rather than a typed code: a PKCE `?code=` query
   * parameter, or a `#access_token`/`#refresh_token` fragment. For the `/auth/callback` route.
   */
  completeRedirect: (url: string) => Promise<AuthOutcome>;
  /** A wrong password and an unknown email both fail with `invalid_credentials` and one message. */
  signInWithPassword: (email: string, password: string) => Promise<AuthOutcome>;
  /** Sets or changes the signed-in person's password. */
  setPassword: (password: string) => Promise<AuthOutcome>;
  /** Finishes a central sign-in handoff: trades the one-time magic-link token hash the API gave this host for a session here. */
  verifyTokenHash: (tokenHash: string) => Promise<AuthOutcome>;
  /** The authenticator-app second step. */
  mfa: MfaClient;
  /** Which social sign-ins the auth service has switched on. Resolves to [] when none, or when it can't be asked. */
  oauthProviders?: () => Promise<readonly OAuthProvider[]>;
  /** Sends the browser to the provider; the person returns to `/auth/callback`, which `completeRedirect` finishes. */
  signInWithOAuth?: (provider: OAuthProvider) => Promise<AuthOutcome>;
}

export type OAuthProvider = "google" | "apple";

/** Where a person stands with the authenticator-app (TOTP) second step. */
export type MfaStatus =
  /** The session already passed the second step. */
  | { step: "done"; factorId?: string; addedAt?: string }
  /** An authenticator is enrolled: ask for its code. */
  | { step: "verify"; factorId: string; addedAt?: string }
  /** None enrolled yet: show the QR code. */
  | { step: "enrol" };

/** A new authenticator to add: the QR code (an SVG data address) and the secret to type by hand. */
export interface MfaEnrolment {
  factorId: string;
  qrCode: string;
  secret: string;
}

export type MfaResult<T> = ({ ok: true } & T) | { ok: false; message: string };

/** TOTP second step (Supabase Auth MFA). Required for Sakalya staff in the console. */
export interface MfaClient {
  status: () => Promise<MfaResult<{ status: MfaStatus }>>;
  /** Starts enrolling; an earlier unfinished enrolment is discarded. */
  enrol: () => Promise<MfaResult<{ enrolment: MfaEnrolment }>>;
  /** Checks a 6-digit code for the factor. On success the session is upgraded and its token carries `aal2`. */
  verify: (factorId: string, code: string) => Promise<AuthOutcome>;
  /** Turns the second step off: checks a current code, then removes the factor. */
  disable: (factorId: string, code: string) => Promise<AuthOutcome>;
}

export type AuthClient = DevAuthClient | EmailCodeAuthClient;

export const AUTH_MESSAGES = {
  network: "Can't reach the sign-in service. Check your connection and try again.",
  rateLimited: "Too many attempts. Wait a minute, then try again.",
  invalidEmail: "Enter a valid email address, like name@clinic.in.",
  invalidCode: "That code is wrong or has expired. Check the email, or send a new code.",
  invalidCredentials: "That email or password is wrong. Check them, or email yourself a code instead.",
  weakPassword: "Choose a longer or less guessable password.",
  socialRejected: "We couldn't start that sign-in. Try again, or use an email code instead.",
  passwordRejected: "We couldn't save that password. Sign in again with an email code, then try once more.",
} as const;

/** A small store for auth state that React reads with `useSyncExternalStore`. */
export function createAuthStore(initial: AuthState) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: (): AuthState => state,
    set: (next: AuthState): void => {
      state = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
