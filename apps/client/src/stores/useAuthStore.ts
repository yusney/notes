import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { User, AuthTokens } from "../types";
import { clearDrafts } from "../lib/noteDrafts";
import { ApiClientError, createApiClient, fetchWithTimeout, getApiBaseUrl, loadRuntimeConfig } from "../api/client";
import { clearOfflineCache, loadOfflineCache } from "../lib/offlineCache";

// ─── OS Keychain access via Tauri commands ────────────────────────────────────
// The refresh token is stored in the OS keychain (Keychain on macOS,
// Credential Manager on Windows, Secret Service on Linux).
// It never touches localStorage or any file on disk in plaintext.
// The access token always lives in memory only — never persisted.

// Vault commands run in parallel natively: token operations go one at a
// time, in the order they were asked, so a slow save can never land after
// the delete of a logout that came later.
let tokenQueue: Promise<unknown> = Promise.resolve();

function inTokenOrder<T>(operation: () => Promise<T>): Promise<T> {
  const run = tokenQueue.then(operation, operation);
  tokenQueue = run.catch(() => undefined);
  return run;
}

async function persistToken(refreshToken: string): Promise<void> {
  await inTokenOrder(() => invoke("save_token", { token: refreshToken }));
}

async function restoreToken(): Promise<string | null> {
  return inTokenOrder(() => invoke<string | null>("load_token"));
}

async function clearToken(): Promise<void> {
  await inTokenOrder(() => invoke("delete_token"));
}

// ─── Raw refresh — plain fetch, bypasses the API client interceptor ──────────
// This prevents the 401-retry loop that would happen if we used apiClient here.
const REJECTED_STATUSES = new Set([400, 401, 403]);

// "offline": no answer, or the server failed (5xx, 429). Only an answer that
// refuses the token is "rejected": a missing network must never delete the
// session saved on the device.
async function rawRefresh(refreshToken: string): Promise<AuthTokens | "rejected" | "offline"> {
  try {
    const res = await fetchWithTimeout(`${getApiBaseUrl()}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: refreshToken }),
    });
    if (res.ok) return (await res.json()) as AuthTokens;
    // Only the API refusing the token ends the session. Anything else (5xx,
    // 429, a proxy or captive portal answering 407/408) means "not reachable".
    return REJECTED_STATUSES.has(res.status) ? "rejected" : "offline";
  } catch {
    return "offline";
  }
}

// ─── Single-flight session refresh ───────────────────────────────────────────
// Refresh tokens are single-use: every /api/auth/refresh rotates them. When
// several requests hit 401 at once (or a 401 races the startup restore), each
// one used to refresh on its own; the first rotated the token and the rest
// presented an already-used token, were rejected and logged the user out.
// All callers now share one in-flight refresh: read token → refresh → persist.
type RefreshOutcome =
  | { status: "no-token" }
  | { status: "superseded" }
  | { status: "unavailable" }
  | { status: "rejected" }
  | { status: "offline" }
  | { status: "refreshed"; tokens: AuthTokens };

let refreshInFlight: Promise<RefreshOutcome> | null = null;

// Bumped whenever a session ends (logout, account deletion) or a new one
// starts (login, register, OAuth). A refresh that started under an older
// generation must not persist its rotated token or touch the store: otherwise
// a logout during the refresh would write the token back to disk (the user
// is signed in again on next launch), and a login as another user would get
// the previous user's access token.
let sessionGeneration = 0;

function startNewSessionGeneration(): void {
  sessionGeneration += 1;
  refreshInFlight = null;
}

function refreshSession(
  loadRefreshToken: () => Promise<string | null> = restoreToken,
): Promise<RefreshOutcome> {
  refreshInFlight ??= (async (): Promise<RefreshOutcome> => {
    const generation = sessionGeneration;
    let refreshToken: string | null;
    try {
      refreshToken = await loadRefreshToken();
    } catch {
      // invoke("load_token") throws when __TAURI_INTERNALS__ is undefined
      // (plain browser dev, vitest jsdom). Treat as no stored session.
      return { status: "unavailable" };
    }
    if (!refreshToken) return { status: "no-token" };

    const result = await rawRefresh(refreshToken);
    if (generation !== sessionGeneration) return { status: "superseded" };
    if (result === "offline") return { status: "offline" };
    if (result === "rejected" || !result?.accessToken) return { status: "rejected" };
    const tokens = result;

    // Rotate refresh token if the server issued a new one. If the vault is
    // unavailable (e.g. no OS secure store), keep the session in memory: the
    // fresh access token is valid, only the next launch will ask to sign in.
    if (tokens.refreshToken && tokens.refreshToken !== refreshToken) {
      try {
        await persistToken(tokens.refreshToken);
      } catch {
        // ignore — session lives in memory only
      }
    }
    return { status: "refreshed", tokens };
  })();
  const flight = refreshInFlight;
  flight.finally(() => {
    if (refreshInFlight === flight) refreshInFlight = null;
  }).catch(() => {});
  return flight;
}

// ─── Raw profile fetch ────────────────────────────────────────────────────────
// "offline" when there was no answer or the server failed; null when the
// server refused the token.
async function fetchProfileResult(accessToken: string): Promise<User | null | "offline"> {
  try {
    const res = await fetchWithTimeout(`${getApiBaseUrl()}/api/user/profile`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return REJECTED_STATUSES.has(res.status) || res.status === 404 ? null : "offline";
    const data = await res.json();
    return { ...data, name: data.displayName ?? data.name ?? data.email } as User;
  } catch {
    return "offline";
  }
}

async function fetchProfile(accessToken: string): Promise<User | null> {
  const user = await fetchProfileResult(accessToken);
  return user === "offline" ? null : user;
}

// ─── Store interface ──────────────────────────────────────────────────────────

/**
 * Outcome of `deleteAccount`:
 * - `"deleted"`: the server deleted the account and the local session was cleared.
 * - `"signed-out"`: the session expired (401 and the refresh failed), so
 *   `refreshAccessToken` already logged out; nothing was deleted and the user
 *   must sign in again.
 */
export type DeleteAccountResult = "deleted" | "signed-out";

interface AuthState {
  user: User | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isInitialized: boolean;
  /**
   * A saved session could not be checked (no answer, or the server failed)
   * and there is no offline copy to open: wait for the server instead of
   * asking to sign in again.
   */
  isSessionPending: boolean;
  isLoading: boolean;
  error: string | null;

  initialize: () => Promise<void>;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  register: (name: string, email: string, password: string, rememberMe?: boolean) => Promise<void>;
  loginWithOAuth: (accessToken: string, refreshToken: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Local-only sign-out: deletes the keychain token and resets auth state without calling the backend. */
  clearSession: () => Promise<void>;
  /**
   * Permanently deletes the current account (`DELETE /api/user`). Local
   * accounts must pass their current password; OAuth accounts pass none.
   * On success the session is cleared locally (the server already revoked it).
   * Resolves `"signed-out"` instead of rejecting when the session expired
   * during the call; rejects only with a delete error the user can act on.
   */
  deleteAccount: (password?: string) => Promise<DeleteAccountResult>;
  refreshAccessToken: () => Promise<void>;
  /**
   * Tries again to reach the API after starting or running offline: restores
   * the session (fresh access token, profile) or, if the server rejects it,
   * ends it. Does nothing while the session is already live.
   */
  retryConnection: () => Promise<void>;
  clearError: () => void;
}

// Lazy URL resolution via `getBaseUrl` — ensures login/register hit the
// runtime URL after `loadRuntimeConfig()` resolves. REQ-PERF-01.
const authApiClient = createApiClient({ getBaseUrl: getApiBaseUrl });

// The API answers in English; the UI is Spanish.
const DELETE_ACCOUNT_ERRORS: Record<string, string> = {
  "Invalid password.": "La contraseña no es correcta.",
  "Account deletion conflicted with another change. Try again.":
    "No se pudo eliminar la cuenta porque cambió al mismo tiempo. Intentá de nuevo.",
};

export const useAuthStore = create<AuthState>((set, get) => {
  /**
   * Applies the result of restoring the saved session. Without network the
   * session stays on the device: the app opens with the saved copy's user
   * (no access token until the network returns) or, with no copy, waits on
   * the "Sin conexión" screen.
   */
  async function applyRestore(outcome: RefreshOutcome): Promise<void> {
    // A logout or a new sign-in while this restore awaits must win.
    const generation = sessionGeneration;
    const current = () => generation === sessionGeneration;
    if (outcome.status === "superseded") return;
    if (outcome.status === "offline") {
      const cache = await loadOfflineCache();
      if (!current()) return;
      if (cache) set({ user: cache.user, isAuthenticated: true, isSessionPending: false, isInitialized: true });
      else set({ isSessionPending: true, isInitialized: true });
      return;
    }
    if (outcome.status === "rejected") {
      // The server refused the token: clear it and the offline copy, show login.
      await clearToken();
      await clearOfflineCache().catch(() => undefined);
      if (!current()) return;
      set({ user: null, accessToken: null, isAuthenticated: false, isSessionPending: false, isInitialized: true });
      return;
    }
    if (outcome.status !== "refreshed") {
      set({ isSessionPending: false, isInitialized: true });
      return;
    }
    const { tokens } = outcome;
    // The fresh token is usable at once: requests made while the profile
    // loads must not start a second refresh.
    set({ accessToken: tokens.accessToken });
    const user = await fetchProfileResult(tokens.accessToken);
    if (!current()) return;
    if (user === "offline") {
      // The session is valid; only the profile could not be read.
      const cache = await loadOfflineCache();
      if (!current()) return;
      set(cache
        ? { user: cache.user, isAuthenticated: true, isSessionPending: false, isInitialized: true }
        : { isSessionPending: true, isInitialized: true });
      return;
    }
    if (!user) {
      await clearToken();
      if (!current()) return;
      set({ user: null, accessToken: null, isAuthenticated: false, isSessionPending: false, isInitialized: true });
      return;
    }
    set({ user, accessToken: tokens.accessToken, isAuthenticated: true, isSessionPending: false, isInitialized: true });
  }

  /**
   * Enters the app as the user of the saved copy while the saved session is
   * still being checked. Does nothing once the check has settled the start
   * (it then decides what to show) or the session changed meanwhile. If the
   * server later rejects the session, `applyRestore` signs out as usual.
   */
  async function openFromCopy(generation: number): Promise<void> {
    const cache = await loadOfflineCache();
    if (!cache || generation !== sessionGeneration || get().isInitialized) return;
    set({ user: cache.user, isAuthenticated: true, isSessionPending: false, isInitialized: true });
  }

  return {
  user: null,
  accessToken: null,
  isAuthenticated: false,
  isInitialized: false,
  isSessionPending: false,
  isLoading: false,
  error: null,

  // Called once on app start. Tries to restore the session silently.
  // REQ-PERF-01: parallelize loadRuntimeConfig + restoreToken via Promise.all
  // so the login route can paint before token resolution completes.
  initialize: async () => {
    // Parallel init: loadRuntimeConfig (HTTP) and restoreToken (IPC) are
    // independent — kick them off together. rawRefresh + fetchProfile stay
    // sequential because both depend on the resolved refresh token (and on
    // the runtime config for the API base URL).
    const configReady = loadRuntimeConfig();
    // If another caller's refresh is already in flight, our loader below is
    // never invoked; keep a config failure from becoming an unhandled rejection.
    configReady.catch(() => {});
    const generation = sessionGeneration;
    const outcome = await refreshSession(async () => {
      const [, token] = await Promise.all([
        configReady,
        restoreToken().catch(() => null),
      ]);
      // A saved session with a saved copy opens at once; the server check
      // below runs in the background (a connected but silent network takes
      // the full request timeout to fail).
      if (token) void openFromCopy(generation);
      return token;
    });

    await applyRestore(outcome);
  },

  login: async (email, password, rememberMe = false) => {
    set({ isLoading: true, error: null });
    try {
      const data = await authApiClient.post<AuthTokens>(
        "/api/auth/login",
        { email, password, rememberMe }
      );

      const user = await fetchProfile(data.accessToken);
      if (!user) throw new Error("No se pudo obtener el perfil del usuario");
      startNewSessionGeneration();

      // Token persistence is a wide viewport/mobile-only feature (Tauri stronghold
      // vault). On plain browser dev the invoke() throws — we swallow it so
      // login still succeeds in memory; the session won't survive a reload
      // in browser, which is acceptable for dev.
      try {
        if (rememberMe && data.refreshToken) {
          await persistToken(data.refreshToken);
        } else {
          await clearToken();
        }
      } catch {
        // ignore — session lives in memory only
      }

      set({
        user,
        accessToken: data.accessToken,
        isAuthenticated: true,
        isInitialized: true,
        isLoading: false,
      });
    } catch (err) {
      const message = err instanceof ApiClientError ? err.message : "Error al iniciar sesión";
      set({ isLoading: false, error: message });
      throw err;
    }
  },

  register: async (name, email, password, rememberMe = true) => {
    set({ isLoading: true, error: null });
    try {
      const data = await authApiClient.post<AuthTokens>(
        "/api/auth/register",
        { displayName: name, email, password }
      );

      const user = await fetchProfile(data.accessToken);
      if (!user) throw new Error("No se pudo obtener el perfil del usuario");
      startNewSessionGeneration();

      try {
        if (rememberMe && data.refreshToken) {
          await persistToken(data.refreshToken);
        } else {
          await clearToken();
        }
      } catch {
        // ignore — same browser-dev caveat as in login()
      }

      set({
        user,
        accessToken: data.accessToken,
        isAuthenticated: true,
        isInitialized: true,
        isLoading: false,
      });
    } catch (err) {
      const message = err instanceof ApiClientError ? err.message : "Error al registrarse";
      set({ isLoading: false, error: message });
      throw err;
    }
  },

  // Called after the OAuth deep link callback delivers tokens.
  // Always persists the refresh token (OAuth = "remember me" by nature).
  loginWithOAuth: async (accessToken: string, refreshToken: string) => {
    set({ isLoading: true, error: null });
    try {
      const user = await fetchProfile(accessToken);
      if (!user) throw new Error("No se pudo obtener el perfil del usuario");
      startNewSessionGeneration();

      try {
        await persistToken(refreshToken);
      } catch {
        // ignore — same browser-dev caveat as in login()
      }

      set({
        user,
        accessToken,
        isAuthenticated: true,
        isInitialized: true,
        isLoading: false,
      });
    } catch (err) {
      const message = err instanceof ApiClientError ? err.message : "Error al iniciar sesión con OAuth";
      set({ isLoading: false, error: message });
      throw err;
    }
  },

  logout: async () => {
    let refreshToken: string | null;
    try {
      refreshToken = await restoreToken();
    } catch {
      refreshToken = null;
    }
    if (refreshToken) {
      // Fire-and-forget — revoke on backend but don't block logout.
      // Spec REQ-AUTH-02 (amended): AuthController.cs uses [Authorize] on
      // POST /api/auth/logout, so the access token must travel in the
      // Authorization header (not just the body).
      const { accessToken } = get();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (accessToken) {
        headers["Authorization"] = `Bearer ${accessToken}`;
      }
      fetch(`${getApiBaseUrl()}/api/auth/logout`, {
        method: "POST",
        headers,
        body: JSON.stringify({ token: refreshToken }),
      }).catch(() => {});
    }
    // Drafts are wiped only on an explicit logout, not when the session
    // expires: unsynced text must survive a re-login.
    await clearDrafts().catch(() => undefined);
    // Signed out first, so a pending save of the offline copy is skipped
    // instead of writing it back after it is deleted.
    await get().clearSession();
    await clearOfflineCache().catch(() => undefined);
  },

  clearSession: async () => {
    startNewSessionGeneration();
    await clearToken();
    set({
      user: null,
      accessToken: null,
      isAuthenticated: false,
      isInitialized: true,
      isSessionPending: false,
      error: null,
    });
  },

  // Raw fetch (like logout) because apiClient.delete() sends no body.
  // Mirrors apiClient's single refresh-and-retry on 401.
  deleteAccount: async (password?: string): Promise<DeleteAccountResult> => {
    const send = () => {
      const { accessToken } = get();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (accessToken) {
        headers["Authorization"] = `Bearer ${accessToken}`;
      }
      return fetch(`${getApiBaseUrl()}/api/user`, {
        method: "DELETE",
        headers,
        body: JSON.stringify(password !== undefined ? { password } : {}),
      });
    };
    let res = await send();
    if (res.status === 401) {
      await get().refreshAccessToken();
      // A failed refresh already logged out (session cleared): this is an
      // expired session, not a delete error.
      if (!get().isAuthenticated) return "signed-out";
      res = await send();
    }
    if (!res.ok) {
      let message = "No se pudo eliminar la cuenta";
      try {
        const body = await res.json();
        const apiMessage: string | undefined = body?.errors?.[0] ?? body?.message;
        message = (apiMessage && DELETE_ACCOUNT_ERRORS[apiMessage]) ?? apiMessage ?? message;
      } catch {
        // ignore parse error
      }
      throw new ApiClientError(message, res.status);
    }
    await get().clearSession();
    await clearOfflineCache().catch(() => undefined);
    return "deleted";
  },

  // Called by the API client interceptor on 401.
  // Uses raw fetch to avoid triggering another interceptor cycle.
  refreshAccessToken: async () => {
    const outcome = await refreshSession();
    // The session this refresh belonged to has ended or been replaced.
    if (outcome.status === "superseded") return;
    // No network: keep the session; the request fails as offline instead.
    if (outcome.status === "offline") return;
    if (outcome.status !== "refreshed") {
      // The session expired: end it on this device only. Drafts stay so the
      // unsynced text survives signing in again; the offline copy goes, so
      // it can never open for whoever signs in next.
      await get().clearSession();
      await clearOfflineCache().catch(() => undefined);
      return;
    }
    set({ accessToken: outcome.tokens.accessToken });
  },

  retryConnection: async () => {
    const { isAuthenticated, accessToken } = get();
    if (isAuthenticated && accessToken) return;
    await applyRestore(await refreshSession());
  },

  clearError: () => set({ error: null }),
  };
});

// Dev-only escape hatch so QA can mock the authenticated state in
// plain browsers (no Tauri → no `load_token` → no session restore).
// Stripped from production builds because `import.meta.env.DEV` is
// statically false at build time.
if (typeof window !== "undefined" && (import.meta as any).env?.DEV) {
  (window as unknown as { __authStore?: typeof useAuthStore }).__authStore = useAuthStore;
}
