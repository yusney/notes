import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { OAUTH_CALLBACK_URL_PREFIX } from "./useOAuth";

// Cross-app contract for the OAuth deep-link callback. Three places must agree
// on the same `scheme://host/path`, or mobile login silently hangs:
//   1. the API redirect (AuthController.BuildOAuthRedirectUrl),
//   2. the client handler prefix (useOAuth.ts),
//   3. the mobile deep-link registration (tauri.conf.json), which generates the
//      Android intent-filter and gates which URLs the plugin forwards to JS.
const repoRoot = resolve(__dirname, "../../../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("OAuth callback deep-link contract", () => {
  const callback = new URL(OAUTH_CALLBACK_URL_PREFIX);

  it("matches the URL the API redirects to", () => {
    const controller = readRepoFile("apps/api/Notes.Api/Controllers/AuthController.cs");
    const protocol = controller.match(/var protocol = "([^"]+)";/)?.[1];
    const path = controller.match(/var path = "([^"]+)";/)?.[1];

    expect(`${protocol}://${path}`).toBe(OAUTH_CALLBACK_URL_PREFIX);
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
