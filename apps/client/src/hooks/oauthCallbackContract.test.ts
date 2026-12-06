import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { OAUTH_CALLBACK_URL_PREFIX, OAUTH_LOOPBACK_EVENT, OAUTH_SUCCESS_PAGE_PATH } from "./useOAuth";

// Cross-app contract for the OAuth deep-link callback. Three places must agree
// on the same `scheme://host/path`, or mobile login silently hangs:
//   1. the API redirect (OAuthClientFlow.BuildRedirectUrl),
//   2. the client handler prefix (useOAuth.ts),
//   3. the mobile deep-link registration (tauri.conf.json), which generates the
//      Android intent-filter and gates which URLs the plugin forwards to JS.
const repoRoot = resolve(__dirname, "../../../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("OAuth callback deep-link contract", () => {
  const callback = new URL(OAUTH_CALLBACK_URL_PREFIX);

  const apiFlow = readRepoFile("apps/api/Notes.Api/Controllers/OAuthClientFlow.cs");
  const apiPath = apiFlow.match(/const string CallbackPath = "([^"]+)";/)?.[1];

  it("matches the URL the API redirects to", () => {
    const protocol = apiFlow.match(/const string DeepLinkProtocol = "([^"]+)";/)?.[1];

    expect(`${protocol}://${apiPath}`).toBe(OAUTH_CALLBACK_URL_PREFIX);
  });

  it("matches the desktop loopback listener", () => {
    const listener = readRepoFile("apps/client/src-tauri/src/oauth_loopback.rs");
    const loopbackPath = listener.match(/const CALLBACK_PATH: &str = "([^"]+)";/)?.[1];
    const deepLink = listener.match(/const DEEP_LINK_CALLBACK: &str = "([^"]+)";/)?.[1];
    const event = listener.match(/pub const CALLBACK_EVENT: &str = "([^"]+)";/)?.[1];

    expect(loopbackPath).toBe(`/${apiPath}`);
    expect(deepLink).toBe(OAUTH_CALLBACK_URL_PREFIX);
    expect(event).toBe(OAUTH_LOOPBACK_EVENT);
  });

  it("sends the browser to the API success page", () => {
    const pagePath = apiFlow.match(/const string SuccessPagePath = "([^"]+)";/)?.[1];
    const controller = readRepoFile("apps/api/Notes.Api/Controllers/AuthController.cs");

    expect(pagePath).toBe(OAUTH_SUCCESS_PAGE_PATH);
    expect(controller).toContain(`[HttpGet("${pagePath?.replace("/api/auth/", "")}")]`);
  });

  it("is registered for mobile in tauri.conf.json", () => {
    const config = JSON.parse(readRepoFile("apps/client/src-tauri/tauri.conf.json"));
    const mobile: Array<{ scheme?: string[]; host?: string; pathPrefix?: string[] }> =
      config.plugins["deep-link"].mobile;

    const match = mobile.find(
      (domain) =>
        domain.scheme?.includes(callback.protocol.replace(":", "")) &&
        domain.host === callback.host &&
        (domain.pathPrefix ?? []).some((prefix) => callback.pathname.startsWith(prefix)),
    );

    expect(match).toBeDefined();
  });
});
