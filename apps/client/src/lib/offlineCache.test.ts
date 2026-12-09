import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { apiClient } from "../api/client";
import { clearOfflineCache, forgetOtherAccounts, loadOfflineCache, syncOfflineCache } from "./offlineCache";

vi.mock("../api/client", () => ({ apiClient: { get: vi.fn() } }));

const user = { id: "u1", email: "a@b.c", name: "Ana" };

/** A fake local database (local_store.rs) plus the old vault copy. */
let db: { owner: string | null; profile: unknown; cursor: number; complete?: boolean; notes: Record<string, unknown> };
let vault: string | null;

function emptyPage(cursor: number, extra: object = {}) {
  return { cursor, hasMore: false, reset: false, notes: [], tabs: [], tags: [], deleted: { notes: [], tabs: [], tags: [] }, ...extra };
}

function syncNote(id: string, tabId = "t1") {
  return { id, tabId, title: id, content: `<p>${id}</p>`, language: "markdown", createdAt: "2026-01-01T00:00:00Z",
    updatedAt: null, version: 1, isFavorite: false, favoritedAt: null, tagIds: [] };
}

beforeEach(() => {
  db = { owner: null, profile: null, cursor: 0, notes: {} };
  vault = null;
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const a = (args ?? {}) as Record<string, unknown>;
    const claim = (id: string) => { if (db.owner !== id) db = { owner: id, profile: null, cursor: 0, notes: {} }; };
    switch (cmd) {
      case "local_save_profile": claim(a.userId as string); db.profile = a.profile; return undefined;
      case "local_sync_cursor": return db.owner === a.userId ? db.cursor : 0;
      case "local_apply_changes": {
        claim(a.userId as string);
        const page = a.page as { reset: boolean; hasMore: boolean; cursor: number; notes: ReturnType<typeof syncNote>[]; deleted: { notes: string[] } };
        if (a.since !== db.cursor) throw new Error("page does not continue the copy");
        if (page.reset) { db.notes = {}; db.cursor = 0; db.complete = false; return 0; }
        for (const n of page.notes) db.notes[n.id] = n;
        for (const id of page.deleted.notes) delete db.notes[id];
        db.cursor = page.cursor;
        if (!page.hasMore) db.complete = true;
        return page.cursor;
      }
      case "local_load_copy": {
        if (!db.owner || !db.profile || !db.complete || (a.userId && a.userId !== db.owner)) return null;
        const notes = Object.fromEntries(Object.entries(db.notes).map(([id, n]) => [id, { ...(n as object), tags: [] }]));
        return { userId: db.owner, user: db.profile, tabs: [{ id: "t1", name: "General" }], notes, lists: { all: Object.keys(db.notes), t1: Object.keys(db.notes) } };
      }
      case "local_wipe": db = { owner: null, profile: null, cursor: 0, notes: {} }; return undefined;
      case "load_offline_cache": return vault;
      case "delete_offline_cache": vault = null; return undefined;
      default: return null;
    }
  });
});

describe("offline copy", () => {
  it("a sync downloads every page and the copy opens with notes, spaces and profile", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce(emptyPage(3, { hasMore: true, notes: [syncNote("a")] }))
      .mockResolvedValueOnce(emptyPage(7, { notes: [syncNote("b")] }));

    expect(await syncOfflineCache(user, () => true)).toBe(true);

    expect(vi.mocked(apiClient.get).mock.calls.map(([path]) => path)).toEqual(["/api/sync?since=0", "/api/sync?since=3"]);
    const copy = await loadOfflineCache("u1");
    expect(copy?.user).toEqual(user);
    expect(Object.keys(copy!.notes).sort()).toEqual(["a", "b"]);
    expect(copy!.notes.a.content).toBe("<p>a</p>");
    expect(copy!.tabs).toEqual([{ id: "t1", name: "General", noteCount: 2 }]);
  });

  it("holds the notes newest first, whatever order the database sends them in", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(1));
    await syncOfflineCache(user, () => true);
    const load = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd !== "local_load_copy") return load(cmd, args as never);
      const n = (id: string) => ({ ...syncNote(id), tags: [] });
      return { userId: "u1", user, tabs: [], notes: { b: n("b"), c: n("c"), a: n("a") }, lists: { all: ["a", "b", "c"] } };
    });

    expect(Object.keys((await loadOfflineCache("u1"))!.notes)).toEqual(["a", "b", "c"]);
  });

  it("the next sync asks only for what changed after the cursor", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(5, { notes: [syncNote("a")] }));
    await syncOfflineCache(user, () => true);
    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(5));

    expect(await syncOfflineCache(user, () => true)).toBe(false);

    expect(vi.mocked(apiClient.get)).toHaveBeenLastCalledWith("/api/sync?since=5");
  });

  it("on reset the copy is emptied and downloaded again from 0", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(5, { notes: [syncNote("old")] }));
    await syncOfflineCache(user, () => true);
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce(emptyPage(5, { reset: true }))
      .mockResolvedValueOnce(emptyPage(2, { notes: [syncNote("new")] }));

    await syncOfflineCache(user, () => true);

    expect(vi.mocked(apiClient.get)).toHaveBeenLastCalledWith("/api/sync?since=0");
    expect(Object.keys((await loadOfflineCache("u1"))!.notes)).toEqual(["new"]);
  });

  it("once the user signed out, a page that arrives late is not written", async () => {
    let signedIn = true;
    vi.mocked(apiClient.get).mockImplementationOnce(async () => {
      signedIn = false;
      await clearOfflineCache();
      return emptyPage(5, { notes: [syncNote("a")] });
    });

    await expect(syncOfflineCache(user, () => signedIn)).rejects.toThrow();

    expect(db.owner).toBeNull();
    expect(await loadOfflineCache()).toBeNull();
  });

  it("does not return another user's copy", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(1));
    await syncOfflineCache(user, () => true);

    expect(await loadOfflineCache("u2")).toBeNull();
    expect(await loadOfflineCache("u1")).not.toBeNull();
  });

  it("before the first sync, the copy saved by older versions opens, and is deleted once the database has one", async () => {
    vault = JSON.stringify({ userId: "u1", user, tabs: [], notes: {}, lists: { all: [] } });
    expect((await loadOfflineCache("u1"))?.user).toEqual(user);

    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(1));
    await syncOfflineCache(user, () => true);
    await loadOfflineCache("u1");
    await Promise.resolve();

    expect(vault).toBeNull();
  });

  it("a first sync cut short keeps opening the old copy, which is not deleted", async () => {
    vault = JSON.stringify({ userId: "u1", user, tabs: [], notes: {}, lists: { all: [] } });
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce(emptyPage(3, { hasMore: true, notes: [syncNote("a")] }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(syncOfflineCache(user, () => true)).rejects.toThrow();

    expect(await loadOfflineCache("u1")).toMatchObject({ userId: "u1", notes: {} });
    await Promise.resolve();
    expect(vault).not.toBeNull();
  });

  it("a page that arrives after signing out and in again is not applied", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(5, { notes: [syncNote("a")] }));
    await syncOfflineCache(user, () => true);
    vi.mocked(apiClient.get).mockImplementationOnce(async () => {
      await clearOfflineCache();
      return emptyPage(9, { notes: [syncNote("late")] });
    });

    await expect(syncOfflineCache(user, () => true)).rejects.toThrow();

    expect(db.notes).toEqual({});
  });

  it("stops when the server says there is more but the cursor does not move", async () => {
    vi.mocked(apiClient.get).mockResolvedValue(emptyPage(0, { hasMore: true }));

    await syncOfflineCache(user, () => true);

    expect(vi.mocked(apiClient.get)).toHaveBeenCalledTimes(1);
  });

  it("forgets the old copy of another account but keeps this account's", async () => {
    vault = JSON.stringify({ userId: "u1", user, tabs: [], notes: {}, lists: {} });
    await forgetOtherAccounts("u1");
    expect(vault).not.toBeNull();

    await forgetOtherAccounts("u2");
    expect(vault).toBeNull();
  });

  it("clears the copy", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce(emptyPage(1));
    await syncOfflineCache(user, () => true);

    await clearOfflineCache();

    expect(await loadOfflineCache()).toBeNull();
  });

  it("returns nothing when the commands are unavailable", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("no tauri"));
    expect(await loadOfflineCache()).toBeNull();
  });
});
