import { useConnectivityStore } from "../stores/useConnectivityStore";

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    /** Parsed JSON error body, when the response had one. */
    public readonly body?: unknown
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

/**
 * The request got no answer: no network, the server is unreachable, or it took
 * longer than REQUEST_TIMEOUT_MS. Unlike ApiClientError, the server never said
 * anything, so it must not be read as a rejection (e.g. of the session).
 */
export class NetworkError extends Error {
  constructor(message = "No connection") {
    super(message);
    this.name = "NetworkError";
  }
}

/** Time limit for one API request; without it a half-dead connection hangs forever. */
export const REQUEST_TIMEOUT_MS = 10_000;

/**
 * While the API is known to be unreachable, one request at a time checks
 * whether it is back, with this shorter limit; the others fail at once so
 * the app falls back to what is saved without waiting.
 */
export const OFFLINE_CHECK_TIMEOUT_MS = 4_000;

let offlineCheckRunning = false;

/**
 * fetch with a time limit. Rejects with NetworkError when there is no answer;
 * records whether the API was reachable for the "Sin conexión" notice.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
  /** False for requests that do not reach the API (they say nothing about it). */
  trackConnectivity = true,
): Promise<Response> {
  let isCheck = false;
  if (trackConnectivity && useConnectivityStore.getState().isOffline) {
    if (offlineCheckRunning) throw new NetworkError("The API is not reachable.");
    offlineCheckRunning = isCheck = true;
    timeoutMs = Math.min(timeoutMs, OFFLINE_CHECK_TIMEOUT_MS);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (trackConnectivity) useConnectivityStore.getState().setOffline(false);
    return response;
  } catch (err) {
    if (trackConnectivity) useConnectivityStore.getState().setOffline(true);
    throw new NetworkError(err instanceof Error ? err.message : undefined);
  } finally {
    clearTimeout(timer);
    if (isCheck) offlineCheckRunning = false;
  }
}

export interface ApiClientOptions {
  /**
   * Lazy URL resolution — resolved at request time so that runtime config
   * overrides applied via `loadRuntimeConfig()` flow through to every call.
   * REQ-PERF-01 — clients built from this factory always use the latest URL,
   * even if it changes after the client was constructed.
   */
  getBaseUrl: () => string;
  getToken?: () => string | null;
  onUnauthorized?: () => Promise<void>;
}

export interface ApiClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
  downloadBlob(path: string, filename: string): Promise<void>;
}

async function request<T>(
  path: string,
  options: RequestInit,
  clientOptions: ApiClientOptions,
  isRetry = false
): Promise<T> {
  const token = clientOptions.getToken?.();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  // Resolve the base URL at request time (not at construction time) so that
  // `loadRuntimeConfig()` overrides flow through to every call.
  const url = `${clientOptions.getBaseUrl()}${path}`;
  const response = await fetchWithTimeout(url, { ...options, headers });

  if (!response.ok) {
    if (response.status === 401 && !isRetry && clientOptions.onUnauthorized) {
      await clientOptions.onUnauthorized();
      return request<T>(path, options, clientOptions, true);
    }

    let message = "Request failed";
    let errorBody: unknown;
    try {
      errorBody = await response.json();
      message = (errorBody as { message?: string } | null)?.message ?? message;
    } catch {
      // ignore parse error
    }
    throw new ApiClientError(message, response.status, errorBody);
  }

  if (response.status === 204) {
    return null as T;
  }

  return response.json();
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  return {
    get<T>(path: string): Promise<T> {
      return request<T>(path, { method: "GET" }, options);
    },
    post<T>(path: string, body?: unknown): Promise<T> {
      return request<T>(
        path,
        { method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined },
        options
      );
    },
    put<T>(path: string, body?: unknown): Promise<T> {
      return request<T>(
        path,
        { method: "PUT", body: body !== undefined ? JSON.stringify(body) : undefined },
        options
      );
    },
    patch<T>(path: string, body?: unknown): Promise<T> {
      return request<T>(
        path,
        { method: "PATCH", body: body !== undefined ? JSON.stringify(body) : undefined },
        options
      );
    },
    delete<T>(path: string): Promise<T> {
      return request<T>(path, { method: "DELETE" }, options);
    },
    async downloadBlob(path: string, filename: string): Promise<void> {
      const token = options.getToken?.();
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;

      // An export can be large: a longer limit than ordinary requests.
      const response = await fetchWithTimeout(`${options.getBaseUrl()}${path}`, { method: "GET", headers }, 120_000);

      if (!response.ok) {
        if (response.status === 401 && options.onUnauthorized) {
          await options.onUnauthorized();
          return this.downloadBlob(path, filename);
        }
        throw new ApiClientError("Download failed", response.status);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    },
  };
}

// Runtime configuration loader — reads from config.json bundled with the app
let _runtimeApiUrl: string | null = null;

export async function loadRuntimeConfig(): Promise<void> {
  try {
    // Bundled with the app: it answers at once or not at all.
    const res = await fetchWithTimeout("/config.json", { cache: "no-store" }, 3_000, false);
    if (res.ok) {
      const cfg = await res.json();
      if (cfg.apiBaseUrl) {
        _runtimeApiUrl = cfg.apiBaseUrl;
        return;
      }
    }
  } catch {
    // silently fall back to build-time or default URL
  }
}

// Build-time fallback (Vite define injection)
declare const __API_BASE_URL__: string;

function resolveBaseUrl(): string {
  // 1. Runtime config wins (allows hot-swapping without rebuild)
  if (_runtimeApiUrl) return _runtimeApiUrl;

  // 2. Build-time env (Vite define)
  if (typeof __API_BASE_URL__ !== "undefined") return __API_BASE_URL__;

  // 3. Ultimate fallback for safety
  return "http://localhost:8080";
}

/**
 * Returns the current API base URL. Callers MUST use this getter rather than
 * caching the value at module load when the URL may have been mutated by
 * `loadRuntimeConfig()` after the module was evaluated.
 *
 * Used directly by raw fetch call sites (`useAuthStore`, `useOAuth`,
 * `ShareDialog`) and by the `apiClient` / `authApiClient` singletons via
 * `createApiClient({ getBaseUrl: getApiBaseUrl })`.
 *
 * REQ-PERF-01 — runtime URL resolution must reach every API call site.
 */
export function getApiBaseUrl(): string {
  return resolveBaseUrl();
}

let _tokenGetter: (() => string | null) | null = null;
let _onUnauthorized: (() => Promise<void>) | null = null;

export function configureApiClient(
  getToken: () => string | null,
  onUnauthorized: () => Promise<void>
) {
  _tokenGetter = getToken;
  _onUnauthorized = onUnauthorized;
}

// Singletons — bound to `getApiBaseUrl` so they always hit the latest URL
// after `loadRuntimeConfig()` resolves. REQ-PERF-01.
export const apiClient = createApiClient({
  getBaseUrl: getApiBaseUrl,
  getToken: () => _tokenGetter?.() ?? null,
  onUnauthorized: () => _onUnauthorized?.() ?? Promise.resolve(),
});