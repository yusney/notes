/**
 * App version and the "is there a newer one?" check run at startup.
 *
 * The API answers with the latest *published* GitHub release (drafts and
 * pre-releases are skipped, so a release only reaches users once it is
 * promoted) and caches it, so users behind a shared IP never hit GitHub's
 * per-IP limit. Any failure (offline, no answer, bad answer) means "no
 * update": the check must never get in the way of using the app.
 */

import { getApiBaseUrl } from "../api/client";

declare const __APP_VERSION__: string;

/** Version of this build, from package.json (injected by Vite). */
export const APP_VERSION: string = __APP_VERSION__;

export const LATEST_VERSION_PATH = "/api/app/latest-version";
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=dev.donduque.notes";

const CHECK_TIMEOUT_MS = 5000;

export type UpdatePlatform = "desktop" | "android";

export interface AvailableUpdate {
  version: string;
  /** Where the user gets it: the release page on desktop, Google Play on Android. */
  url: string;
}

/** Parses `1.2.3` or `v1.2.3`. Pre-releases (`1.2.3-beta`) and anything else give `null`. */
function parseVersion(version: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Whether `latest` is a stable version greater than `current`. */
export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export function currentPlatform(userAgent: string = navigator.userAgent): UpdatePlatform {
  return /Android/i.test(userAgent) ? "android" : "desktop";
}

interface CheckOptions {
  currentVersion?: string;
  platform?: UpdatePlatform;
  fetchFn?: (url: string, init: RequestInit) => Promise<Pick<Response, "status" | "json">>;
}

/** Returns the newer published version, or `null` when up to date or unknown. */
export async function checkForUpdate({
  currentVersion = APP_VERSION,
  platform = currentPlatform(),
  fetchFn = fetch,
}: CheckOptions = {}): Promise<AvailableUpdate | null> {
  try {
    const response = await fetchFn(`${getApiBaseUrl()}${LATEST_VERSION_PATH}`, {
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    // 204: the API cannot tell right now.
    if (response.status !== 200) return null;
    const latest = (await response.json()) as { version?: unknown; url?: unknown };
    if (typeof latest.version !== "string" || !isNewerVersion(latest.version, currentVersion)) {
      return null;
    }
    if (platform === "android") return { version: latest.version, url: PLAY_STORE_URL };
    if (typeof latest.url !== "string") return null;
    return { version: latest.version, url: latest.url };
  } catch {
    return null;
  }
}
