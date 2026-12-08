import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { loadOfflineCache, saveOfflineCache, clearOfflineCache } from "./offlineCache";

let vault: string | null;

beforeEach(() => {
  vault = null;
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === "load_offline_cache") return vault;
    if (cmd === "save_offline_cache") {
      vault = (args as { cache: string }).cache;
      return undefined;
    }
    if (cmd === "delete_offline_cache") {
      vault = null;
      return undefined;
    }
    return null;
  });
});

const user = { id: "u1", email: "a@b.c", name: "Ana" };

describe("offline cache", () => {
  it("saves and loads the signed-in user's copy", async () => {
    await saveOfflineCache({ userId: "u1", user, tabs: [], notes: {}, lists: { all: [] } });

    const cache = await loadOfflineCache();

    expect(cache).toMatchObject({ userId: "u1", user, lists: { all: [] } });
    expect(typeof cache!.savedAt).toBe("string");
  });

  it("does not return another user's copy", async () => {
    await saveOfflineCache({ userId: "u1", user, tabs: [], notes: {}, lists: {} });

    expect(await loadOfflineCache("u2")).toBeNull();
    expect(await loadOfflineCache("u1")).not.toBeNull();
  });

  it("returns nothing when the vault is unavailable or holds something unreadable", async () => {
    vault = "not json";
    expect(await loadOfflineCache()).toBeNull();

    vi.mocked(invoke).mockRejectedValue(new Error("no vault"));
    expect(await loadOfflineCache()).toBeNull();
  });

  it("clears the copy", async () => {
    await saveOfflineCache({ userId: "u1", user, tabs: [], notes: {}, lists: {} });

    await clearOfflineCache();

    expect(await loadOfflineCache()).toBeNull();
  });
});
