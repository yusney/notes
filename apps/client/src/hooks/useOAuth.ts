import { useEffect, useState } from "react";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAuthStore } from "../stores/useAuthStore";
import { getApiBaseUrl } from "../api/client";

/**
 * Handles OAuth login via the OS browser + deep link callback.
 *
 * Flow:
 *   1. openUrl() → OS browser → Google → backend
 *   2. Backend redirects to notes://auth/callback?code=...
 *   3. OS routes the custom scheme to the app
 *   4. Tauri deep-link plugin delivers the URL to this hook
 *   5. This hook exchanges the one-time code over HTTPS and calls loginWithOAuth()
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

        if (oauthError) {
          throw new Error(decodeURIComponent(oauthError));
        }

        if (!code) {
          throw new Error("OAuth callback code is missing");
        }

        const response = await fetch(`${getApiBaseUrl()}/api/auth/oauth/client/exchange`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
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

    return () => {
      unlisten.then((fn) => fn());
    };
  }, [loginWithOAuth]);

  const startOAuth = async (provider: "google" | "github") => {
    setIsLoading(true);
    setError(null);
    try {
      await openUrl(`${getApiBaseUrl()}/api/auth/oauth/${provider}`);
    } catch (err) {
      console.error("[OAuth] Failed to open browser:", err);
      setError("No se pudo abrir el navegador");
      setIsLoading(false);
    }
  };

  const clearError = () => setError(null);

  return { startOAuth, isLoading, error, clearError };
}
