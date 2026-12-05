import { describe, expect, it, vi } from "vitest";
import { APP_VERSION, PLAY_STORE_URL, checkForUpdate, isNewerVersion } from "./updateCheck";
import { getApiBaseUrl } from "../api/client";
import pkg from "../../package.json";

const RELEASE_PAGE = "https://github.com/yusney/notes/releases/tag/v0.4.0";

function respond(body: unknown, status = 200) {
  return vi.fn().mockResolvedValue({ status, json: () => Promise.resolve(body) });
}

describe("APP_VERSION", () => {
  it("is the version of the build", () => {
    expect(APP_VERSION).toBe(pkg.version);
  });
});

describe("isNewerVersion", () => {
  it.each([
    ["0.3.11", "0.3.10", true],
    ["v0.4.0", "0.3.10", true],
    ["1.0.0", "0.9.9", true],
    ["0.3.10", "0.3.10", false],
    ["v0.3.9", "0.3.10", false],
    ["0.3.11-beta.1", "0.3.10", false],
    ["not-a-version", "0.3.10", false],
  ])("%s newer than %s → %s", (latest, current, expected) => {
    expect(isNewerVersion(latest, current)).toBe(expected);
  });
});

describe("checkForUpdate", () => {
  it("reports a newer published release with its download page on desktop", async () => {
    const fetchFn = respond({ version: "0.4.0", url: RELEASE_PAGE });
    const update = await checkForUpdate({ currentVersion: "0.3.10", platform: "desktop", fetchFn });
    expect(update).toEqual({ version: "0.4.0", url: RELEASE_PAGE });
    expect(fetchFn).toHaveBeenCalledWith(`${getApiBaseUrl()}/api/app/latest-version`, expect.anything());
  });

  it("sends Android users to Google Play", async () => {
    const fetchFn = respond({ version: "0.4.0", url: RELEASE_PAGE });
    const update = await checkForUpdate({ currentVersion: "0.3.10", platform: "android", fetchFn });
    expect(update).toEqual({ version: "0.4.0", url: PLAY_STORE_URL });
    expect(PLAY_STORE_URL).toBe("https://play.google.com/store/apps/details?id=dev.donduque.notes");
  });

  it("reports nothing when the app is up to date", async () => {
    const fetchFn = respond({ version: "0.3.10", url: RELEASE_PAGE });
    expect(await checkForUpdate({ currentVersion: "0.3.10", platform: "desktop", fetchFn })).toBeNull();
  });

  it.each([
    ["the request fails", vi.fn().mockRejectedValue(new TypeError("offline"))],
    ["the API does not know the latest version", respond(null, 204)],
    ["the API answers an error", respond({ title: "error" }, 500)],
    ["the answer has no version", respond({})],
  ])("reports nothing when %s", async (_, fetchFn) => {
    expect(await checkForUpdate({ currentVersion: "0.3.10", platform: "desktop", fetchFn })).toBeNull();
  });
});
