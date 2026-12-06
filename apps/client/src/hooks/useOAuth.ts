import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAuthStore } from "../stores/useAuthStore";
import { getApiBaseUrl } from "../api/client";

/**
 * Handles OAuth login via the OS browser.
 *
 * Flow:
 *   1. Desktop starts a one-shot loopback listener (`start_oauth_loopback`);
 *      on mobile that command fails and the deep link is used instead.
 *   2. openUrl() → OS browser → Google → backend, with a PKCE challenge
 *   3. Backend redirects to http://127.0.0.1:<port>/auth/callback?code=...
 *      (desktop) or notes://auth/callback?code=... (mobile)
 *   4. The loopback event or the deep-link plugin delivers the callback URL
 *   5. This hook exchanges the one-time code plus the PKCE verifier over HTTPS
 *      and calls loginWithOAuth()
 *
 * Desktop avoids the custom scheme because browsers do not reliably hand a
 * server redirect to `notes://` over to the OS (Chrome on Linux drops it).
 */

/**
 * Callback codes already handed to the exchange endpoint during this app
 * session. Codes are single-use, and the same callback URL can reach the
 * hook more than once: `getCurrent()` keeps returning the last deep link for
 * the app's lifetime (so every remount of the login page sees it again), and
 * on launch both `getCurrent()` and the open-url event may carry it.
 * Module-level so it survives remounts.
 */
const handledCallbackCodes = new Set<string>();

/**
 * Must match the API redirect (`AuthController.BuildOAuthRedirectUrl`) and the
 * Android/iOS registration in `tauri.conf.json` (`plugins.deep-link.mobile`).
 * Pinned by `oauthCallbackContract.test.ts`.
 */
export const OAUTH_CALLBACK_URL_PREFIX = "notes://auth/callback";

/**
 * Branded API page the browser is sent to after a desktop login
 * (`OAuthClientFlow.SuccessPagePath`). Pinned by `oauthCallbackContract.test.ts`.
 */
export const OAUTH_SUCCESS_PAGE_PATH = "/api/auth/oauth/done";

/** Emitted by the Rust loopback listener (`oauth_loopback::CALLBACK_EVENT`). */
export const OAUTH_LOOPBACK_EVENT = "oauth-loopback-callback";

/**
 * PKCE verifier of the login in progress (RFC 7636). Kept in localStorage so a
 * mobile app recreated while the browser was open can still finish the login;
 * removed as soon as a callback uses it.
 */
const PKCE_VERIFIER_KEY = "oauth_pkce_verifier";

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

function takePkceVerifier(): string | null {
  const verifier = localStorage.getItem(PKCE_VERIFIER_KEY);
  localStorage.removeItem(PKCE_VERIFIER_KEY);
  return verifier;
}

export function useOAuthLogin() {
  const { loginWithOAuth } = useAuthStore();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // eslint-disable-next-line react-doctor/no-fetch-in-effect -- this is a Tauri deep-link listener, not a data-fetching effect
  useEffect(() => {
    async function handleUrls(urls: string[] | null) {
      if (!urls) return;

      try {
        const callbackUrl = urls.find((url) => url.startsWith(OAUTH_CALLBACK_URL_PREFIX));
        if (!callbackUrl) return;

        const url = new URL(callbackUrl);
        const oauthError = url.searchParams.get("error");
        const code = url.searchParams.get("code");

        if (code) {
          // Claim the code synchronously, before any await, so concurrent
          // deliveries of the same URL cannot both reach the exchange.
          if (handledCallbackCodes.has(code)) return;
          handledCallbackCodes.add(code);
        }

        // Only a login this app started is completed. A callback without a
        // pending verifier was not requested here (e.g. a page firing a
        // notes:// or loopback URL with someone else's code), so ignore it.
        const codeVerifier = takePkceVerifier();
        if (!codeVerifier) return;

        if (oauthError) {
          throw new Error(decodeURIComponent(oauthError));
        }

        if (!code) {
          throw new Error("OAuth callback code is missing");
        }

        const response = await fetch(`${getApiBaseUrl()}/api/auth/oauth/client/exchange`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, codeVerifier }),
        });

        if (!response.ok) {
          throw new Error("No se pudo completar el inicio de sesión con OAuth");
        }

        const { accessToken, refreshToken } = await response.json() as {
          accessToken?: string;
          refreshToken?: string;
        };

        if (!accessToken || !refreshToken) {
          throw new Error("OAuth token exchange response is invalid");
        }

        await loginWithOAuth(accessToken, refreshToken);
      } catch (err) {
        console.error("[OAuth] Callback error:", err);
        setError(err instanceof Error ? err.message : "Error en el callback de OAuth");
      } finally {
        setIsLoading(false);
      }
    }

    // Handles app launch via `notes://...` and future deep-link events.
    getCurrent().then(handleUrls).catch((err) => {
      console.error("[OAuth] Failed to read current deep link:", err);
    });

    const unlisten = onOpenUrl(handleUrls);
    const unlistenLoopback = listen<string>(OAUTH_LOOPBACK_EVENT, (event) => handleUrls([event.payload]));

    return () => {
      unlisten.then((fn) => fn());
      unlistenLoopback.then((fn) => fn());
    };
  }, [loginWithOAuth]);

  const startOAuth = async (provider: "google" | "github") => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();

      try {
        const port = await invoke<number>("start_oauth_loopback", {
          successUrl: `${getApiBaseUrl()}${OAUTH_SUCCESS_PAGE_PATH}`,
        });
        params.set("redirect_port", String(port));
      } catch {
        // Mobile: the callback arrives through the notes:// deep link.
      }

      const { verifier, challenge } = await createPkcePair();
      localStorage.setItem(PKCE_VERIFIER_KEY, verifier);
      params.set("code_challenge", challenge);
      params.set("code_challenge_method", "S256");

      await openUrl(`${getApiBaseUrl()}/api/auth/oauth/${provider}?${params}`);
    } catch (err) {
      console.error("[OAuth] Failed to open browser:", err);
      setError("No se pudo abrir el navegador");
      setIsLoading(false);
    }
  };

  const clearError = () => setError(null);

  return { startOAuth, isLoading, error, clearError };
}
