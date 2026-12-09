/**
 * Offline copy in the note store: opening from the saved copy, falling back
 * to it when the API cannot be reached, and remembering what was loaded.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { draftCommand, skipVaultMove } from "../test/localDrafts";
import { invoke } from "@tauri-apps/api/core";
import { useNoteStore } from "./useNoteStore";
import type { OfflineCache } from "../lib/offlineCache";
import type { Note } from "../types";

function note(id: string, tabId: string, content = "", version = 1): Note {
  return { id, tabId, title: `Nota ${id}`, content, createdAt: "2026-12-01T00:00:00Z", updatedAt: null, tags: [], version };
}

const CACHE: OfflineCache = {
  userId: "u1",
  user: { id: "u1", email: "a@b.c", name: "Ana" },
  tabs: [{ id: "t1", name: "General", order: 0, noteCount: 2 } as never, { id: "t2", name: "Trabajo", order: 1, noteCount: 1 } as never],
  notes: {
    a: note("a", "t1", "<p>texto de a</p>"),
    b: note("b", "t1"),
    c: note("c", "t2", "<p>texto de c</p>"),
  },
  lists: { all: ["a", "b", "c"], t1: ["b", "a"], t2: ["c"] },
};

let drafts: string | null;
const offline = () => Promise.reject(new TypeError("Failed to fetch"));

function ok(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: async () => body });
}

beforeEach(() => {
  skipVaultMove();
  useNoteStore.setState({ offlineOwner: "me" });
  drafts = null;
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const fromDb = draftCommand(cmd, args, { get: () => drafts, set: (v) => { drafts = v; } });
    if (fromDb) return fromDb.value;
    if (cmd === "load_note_drafts") return drafts;
    if (cmd === "save_note_drafts") {
      drafts = (args as { drafts: string }).drafts;
      return undefined;
    }
    return null;
  });
  useNoteStore.setState({
    tabs: [], notes: [], visibleNoteIds: [], activeTabId: null, activeNoteId: null,
    searchQuery: "", selectedTagIds: [], isFavoriteOnly: false, page: 1, error: null, isLoading: false,
    conflicts: {}, offlineNotes: {}, offlineLists: {}, listKey: null,
  });
});

describe("useNoteStore offline copy", () => {
  it("opens from the saved copy: spaces, notes and the last list", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);

    const s = useNoteStore.getState();
    expect(s.tabs.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(s.visibleNoteIds).toEqual(["a", "b", "c"]);
    expect(s.notes.find((n) => n.id === "a")!.content).toBe("<p>texto de a</p>");
  });

  it("shows the copy at once, without waiting for the drafts (slow to open), and lays them on top after", async () => {
    let release!: (value: Record<string, string>) => void;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "local_drafts") return new Promise<Record<string, string>>((r) => { release = r; });
      return null;
    });

    const hydrating = useNoteStore.getState().hydrateOffline(CACHE);

    expect(useNoteStore.getState().visibleNoteIds).toEqual(["a", "b", "c"]);
    expect(useNoteStore.getState().offlineOwner).toBe("u1");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    release({ a: JSON.stringify({ title: "Editada", content: "<p>sin conexión</p>", tagNames: [], savedAt: "" }) });
    await hydrating;
    expect(useNoteStore.getState().notes.find((n) => n.id === "a")).toMatchObject({ title: "Editada" });
  });

  it("shows changes still pending on this device: space, favorite and deletion", async () => {
    drafts = JSON.stringify({
      a: { title: "", content: "", tagNames: [], textUnchanged: true, pendingMove: { tabId: "t2" }, pendingFavorite: { isFavorite: true, favoritedAt: "2026-12-09" }, savedAt: "" },
      b: { title: "", content: "", tagNames: [], pendingDelete: true, savedAt: "" },
    });

    await useNoteStore.getState().hydrateOffline(CACHE);

    const s = useNoteStore.getState();
    expect(s.notes.find((n) => n.id === "a")).toMatchObject({ tabId: "t2", isFavorite: true, content: "<p>texto de a</p>" });
    expect(s.notes.find((n) => n.id === "b")).toBeUndefined();
    expect(s.visibleNoteIds).toEqual(["a", "c"]);
    // b (deleted) no longer counts in t1, and a counts in t2 where it moved.
    expect(s.tabs.map((t) => t.noteCount)).toEqual([0, 2]);
  });

  it("shows a pending draft's text instead of the saved copy", async () => {
    drafts = JSON.stringify({ a: { title: "Editada", content: "<p>sin conexión</p>", tagNames: [], savedAt: "" } });

    await useNoteStore.getState().hydrateOffline(CACHE);

    expect(useNoteStore.getState().notes.find((n) => n.id === "a")).toMatchObject({ title: "Editada", content: "<p>sin conexión</p>" });
  });

  it("without network, the list of a space comes from the copy and shows no error", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);
    global.fetch = vi.fn(offline) as unknown as typeof fetch;

    await useNoteStore.getState().fetchNotes("t1");

    const s = useNoteStore.getState();
    expect(s.visibleNoteIds).toEqual(["b", "a"]);
    expect(s.error).toBeNull();
    expect(s.isLoading).toBe(false);
  });

  it("without network, a space never listed before shows its saved notes", async () => {
    await useNoteStore.getState().hydrateOffline({ ...CACHE, lists: { all: ["a", "b", "c"] } });
    global.fetch = vi.fn(offline) as unknown as typeof fetch;

    await useNoteStore.getState().fetchNotes("t2");

    expect(useNoteStore.getState().visibleNoteIds).toEqual(["c"]);
  });

  it("without network, spaces keep the saved ones and show no error", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);
    global.fetch = vi.fn(offline) as unknown as typeof fetch;

    await useNoteStore.getState().fetchTabs();

    expect(useNoteStore.getState().tabs).toHaveLength(2);
    expect(useNoteStore.getState().error).toBeNull();
  });

  it("without network, an opened note comes from the copy", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);
    global.fetch = vi.fn(offline) as unknown as typeof fetch;

    const opened = await useNoteStore.getState().fetchNote("c");

    expect(opened.content).toBe("<p>texto de c</p>");
    expect(useNoteStore.getState().activeNoteId).toBe("c");
  });

  it("without network, a note never opened cannot be read", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);
    global.fetch = vi.fn(offline) as unknown as typeof fetch;

    await expect(useNoteStore.getState().fetchNote("b")).rejects.toThrow();
  });

  it("an edit saved without network is what the note shows afterwards", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);
    global.fetch = vi.fn(offline) as unknown as typeof fetch;

    await useNoteStore.getState().updateNote("a", { title: "Nueva", content: "<p>editado sin red</p>" }).catch(() => undefined);

    expect(useNoteStore.getState().notes.find((n) => n.id === "a")).toMatchObject({ title: "Nueva", content: "<p>editado sin red</p>" });
    expect(useNoteStore.getState().offlineNotes.a.content).toBe("<p>editado sin red</p>");
  });

  it("remembers loaded lists and opened contents for next time", async () => {
    global.fetch = vi.fn((url: string) => {
      const path = new URL(url).pathname;
      if (path === "/api/notes") return ok({ items: [note("x", "t1"), note("y", "t1")], totalCount: 2, page: 1, pageSize: 10 });
      if (path === "/api/notes/x") return ok(note("x", "t1", "<p>contenido x</p>", 4));
      return ok({});
    }) as unknown as typeof fetch;

    await useNoteStore.getState().fetchNotes("t1");
    await useNoteStore.getState().fetchNote("x");

    const s = useNoteStore.getState();
    expect(s.offlineLists.t1).toEqual(["x", "y"]);
    expect(s.offlineNotes.x).toMatchObject({ content: "<p>contenido x</p>", version: 4 });
  });

  it("a later list without contents keeps the saved content and its version", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);
    global.fetch = vi.fn(() => ok({ items: [{ ...note("a", "t1"), title: "Renombrada", version: 7 }], totalCount: 1, page: 1, pageSize: 10 })) as unknown as typeof fetch;

    await useNoteStore.getState().fetchNotes("t1");

    expect(useNoteStore.getState().offlineNotes.a).toMatchObject({ title: "Renombrada", content: "<p>texto de a</p>", version: 1 });
  });

  it("a filtered list (search, tags, favorites) is not remembered as the space's list", async () => {
    useNoteStore.setState({ searchQuery: "receta" });
    global.fetch = vi.fn(() => ok({ items: [note("x", "t1")], totalCount: 1, page: 1, pageSize: 10 })) as unknown as typeof fetch;

    await useNoteStore.getState().fetchNotes("t1");

    expect(useNoteStore.getState().offlineLists.t1).toBeUndefined();
  });

  it("a deleted note is forgotten", async () => {
    await useNoteStore.getState().hydrateOffline(CACHE);
    global.fetch = vi.fn(() => Promise.resolve({ ok: true, status: 204, json: async () => null })) as unknown as typeof fetch;

    await useNoteStore.getState().deleteNote("a");

    const s = useNoteStore.getState();
    expect(s.offlineNotes.a).toBeUndefined();
    expect(Object.values(s.offlineLists).flat()).not.toContain("a");
  });

  it("switching space keeps the saved 'all' list", async () => {
    global.fetch = vi.fn((url: string) =>
      url.includes("tabId=t2")
        ? ok({ items: [note("c", "t2")], totalCount: 1, page: 1, pageSize: 10 })
        : ok({ items: [note("a", "t1"), note("b", "t1")], totalCount: 2, page: 1, pageSize: 10 }),
    ) as unknown as typeof fetch;
    await useNoteStore.getState().fetchNotes();

    useNoteStore.getState().setActiveTab("t2");
    await vi.waitFor(() => expect(useNoteStore.getState().offlineLists.t2).toEqual(["c"]));

    expect(useNoteStore.getState().offlineLists.all).toEqual(["a", "b"]);
  });
});
