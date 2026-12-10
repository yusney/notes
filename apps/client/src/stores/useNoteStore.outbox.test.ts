/**
 * Changes to notes already on the server, made without network: deleting,
 * moving to another space and marking as favorite are applied on the device
 * at once, kept as pending, and sent once the API can be reached, without
 * sending any step twice.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { draftCommand, skipVaultMove } from "../test/localDrafts";
import { useNoteStore } from "./useNoteStore";
import { useConnectivityStore } from "./useConnectivityStore";
import { loadDrafts, savePendingChange } from "../lib/noteDrafts";

interface Call { method: string; url: string; body?: Record<string, unknown> }

let db: string | null;
let calls: Call[];
let online: boolean;
let handler: (c: Call) => { status: number; body?: unknown } | undefined;

const stored = (): Record<string, Record<string, unknown>> => (db ? JSON.parse(db) : {});
const writes = () => calls.filter((c) => c.method !== "GET");

const SERVER_NOTE = {
  id: "s1", tabId: "t1", title: "Compras", content: "<p>pan</p>", createdAt: "", updatedAt: null,
  tags: [], version: 3, isFavorite: false, favoritedAt: null,
};

beforeEach(() => {
  skipVaultMove();
  db = null;
  calls = [];
  online = false;
  handler = () => undefined;
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const fromDb = draftCommand(cmd, args, { get: () => db, set: (v) => { db = v; } });
    return fromDb ? fromDb.value : null;
  });
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(url).replace(/^https?:\/\/[^/]+/, ""),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    if (!online) throw new TypeError("Failed to fetch");
    const answer = handler(call) ?? { status: 200, body: call.url.endsWith("/favorite") ? { id: "s1", ...call.body, favoritedAt: null } : { version: 4 } };
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.body } as Response;
  }) as unknown as typeof fetch;
  useConnectivityStore.setState({ isOffline: false });
  useNoteStore.setState({
    offlineOwner: "me",
    tabs: [{ id: "t1", name: "General", noteCount: 1 } as never, { id: "t2", name: "Trabajo", noteCount: 0 } as never],
    notes: [{ ...SERVER_NOTE }], visibleNoteIds: ["s1"], activeTabId: null, activeNoteId: null,
    searchQuery: "", selectedTagIds: [], isFavoriteOnly: false, page: 1, error: null, isLoading: false,
    conflicts: {}, offlineNotes: {}, offlineLists: {}, listKey: null, unsyncedNotes: {}, totalCount: 1, lastMove: null,
  });
});

async function sync() {
  online = true;
  calls = [];
  return useNoteStore.getState().syncDrafts();
}

describe("changes to server notes without network", () => {
  it("a save that arrives after the delete (the editor closing) writes nothing", async () => {
    online = true;
    await useNoteStore.getState().deleteNote("s1");
    calls = [];

    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>último cambio</p>" });

    expect(writes()).toEqual([]);
    expect(stored()).toEqual({});
  });

  it("list items keep the server's excerpt, and a restored note can be edited again", async () => {
    online = true;
    await useNoteStore.getState().deleteNote("s1");
    handler = (call) => (call.method === "GET" && call.url.startsWith("/api/notes?")
      ? { status: 200, body: { items: [{ id: "s1", tabId: "t1", title: "Compras", createdAt: "", updatedAt: null, tags: [], version: 3, excerpt: "pan y leche" }], totalCount: 1, page: 1, pageSize: 20 } }
      : undefined);

    await useNoteStore.getState().fetchNotes();
    expect(useNoteStore.getState().notes[0]).toMatchObject({ id: "s1", content: "", excerpt: "pan y leche" });

    calls = [];
    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>de nuevo</p>" });
    expect(writes().map((c) => `${c.method} ${c.url}`)).toEqual(["PUT /api/notes/s1"]);
  });

  it("without network, a save after the delete keeps only the pending delete", async () => {
    await useNoteStore.getState().deleteNote("s1");

    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>último cambio</p>" }).catch(() => undefined);

    expect(stored().s1).toMatchObject({ pendingDelete: true, content: "" });
  });

  it("deleting removes the note on the device and deletes it on the server later", async () => {
    await useNoteStore.getState().deleteNote("s1");

    expect(useNoteStore.getState().notes).toEqual([]);
    expect(stored().s1).toMatchObject({ pendingDelete: true });

    expect(await sync()).toBe(1);
    expect(writes()).toEqual([{ method: "DELETE", url: "/api/notes/s1", body: undefined }]);
    expect(stored()).toEqual({});
  });

  it("moving shows the note in its new space at once and moves it on the server later", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");

    const s = useNoteStore.getState();
    expect(s.notes[0].tabId).toBe("t2");
    expect(s.error).toBeNull();
    expect(s.lastMove).toMatchObject({ noteId: "s1", sourceTabId: "t1" });
    expect(s.tabs.map((t) => t.noteCount)).toEqual([0, 1]);
    expect(stored().s1).toMatchObject({ pendingMove: { tabId: "t2" }, textUnchanged: true });

    await sync();
    // Only the move: the text was not changed, so it is not sent.
    expect(writes()).toEqual([{ method: "PUT", url: "/api/notes/s1/tab", body: { tabId: "t2" } }]);
    expect(stored()).toEqual({});
  });

  it("favorite shows at once and sends the last value wanted, not a toggle", async () => {
    await useNoteStore.getState().toggleFavorite("s1");
    expect(useNoteStore.getState().notes[0].isFavorite).toBe(true);
    await useNoteStore.getState().toggleFavorite("s1");
    await useNoteStore.getState().toggleFavorite("s1");

    await sync();
    expect(writes()).toEqual([{ method: "PUT", url: "/api/notes/s1/favorite", body: { isFavorite: true } }]);
    expect(stored()).toEqual({});
  });

  it("an edit, a move and a favorite go together, and a step already sent is not sent again", async () => {
    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>pan y leche</p>" }).catch(() => undefined);
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    await useNoteStore.getState().toggleFavorite("s1");
    let tabAnswers = 0;
    handler = (c) => (c.url.endsWith("/tab") && tabAnswers++ === 0 ? { status: 503 } : undefined);

    expect(await sync()).toBe(0);
    expect(writes().map((c) => c.url)).toEqual(["/api/notes/s1", "/api/notes/s1/tab"]);
    expect(writes()[0].body).toMatchObject({ content: "<p>pan y leche</p>", baseVersion: 3 });

    await sync();
    expect(writes().map((c) => c.url)).toEqual(["/api/notes/s1/tab", "/api/notes/s1/favorite"]);
    expect(stored()).toEqual({});
  });

  it("editing a moved note keeps the move pending", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>otra</p>" }).catch(() => undefined);

    expect(stored().s1).toMatchObject({ content: "<p>otra</p>", pendingMove: { tabId: "t2" } });
    expect(stored().s1.textUnchanged).toBeUndefined();
  });

  it("a note gone from the server drops its pending move", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    handler = () => ({ status: 404, body: {} });

    await sync();
    expect(stored()).toEqual({});
  });

  it("a text saved once the network is back keeps the move and favorite still pending", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    await useNoteStore.getState().toggleFavorite("s1");
    online = true;
    handler = (c) => (c.method === "GET" ? { status: 200, body: { ...SERVER_NOTE, version: 4 } } : undefined);

    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>leche</p>" });

    expect(stored().s1).toMatchObject({ pendingMove: { tabId: "t2" }, pendingFavorite: { isFavorite: true }, textUnchanged: true });
    await sync();
    expect(writes().map((c) => c.url)).toEqual(["/api/notes/s1/tab", "/api/notes/s1/favorite"]);
    expect(stored()).toEqual({});
  });

  it("a text that conflicts becomes a copy, and the move still reaches the server", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>mía</p>" }).catch(() => undefined);
    handler = (c) => {
      if (c.method === "PUT" && c.url === "/api/notes/s1") return { status: 409, body: { current: { ...SERVER_NOTE, content: "<p>suya</p>", version: 5 } } };
      if (c.method === "POST") return { status: 201, body: { id: "copy", version: 1, created: true } };
      return undefined;
    };

    await sync();
    expect(writes().map((c) => `${c.method} ${c.url}`)).toEqual(["PUT /api/notes/s1", "POST /api/notes", "PUT /api/notes/s1/tab"]);
    expect(stored()).toEqual({});
  });

  it("a favorite changed while the move is being sent is not lost", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    handler = (c) => {
      if (c.url.endsWith("/tab")) {
        void savePendingChange("s1", { pendingFavorite: { isFavorite: true, favoritedAt: "x" } }, { title: "Compras", content: "", tagNames: [] });
      }
      return undefined;
    };

    await sync();
    await useNoteStore.getState().syncDrafts();

    expect(calls.some((c) => c.url.endsWith("/favorite"))).toBe(true);
    expect(stored()).toEqual({});
  });

  it("a newer move saved while an older one is being sent is sent too", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    handler = (c) => {
      if (c.url.endsWith("/tab") && c.body?.tabId === "t2") {
        void savePendingChange("s1", { pendingMove: { tabId: "t1" } }, { title: "Compras", content: "", tagNames: [] });
      }
      return undefined;
    };

    await sync();
    await useNoteStore.getState().syncDrafts();

    expect(writes().filter((c) => c.url.endsWith("/tab")).map((c) => c.body?.tabId)).toEqual(["t2", "t1"]);
    expect(stored()).toEqual({});
  });

  it("text typed as the session ends is kept for the user who typed it", async () => {
    // Signing out (an expired session) clears the owner before the save fails.
    useNoteStore.setState({ offlineOwner: null });

    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>no se pierde</p>" }).catch(() => undefined);

    expect(stored().s1).toMatchObject({ content: "<p>no se pierde</p>", ownerId: "me" });
  });

  it("a move to a space deleted elsewhere is dropped, and the favorite is still sent", async () => {
    await useNoteStore.getState().moveNoteToTab("s1", "t2");
    await useNoteStore.getState().toggleFavorite("s1");
    handler = (c) => (c.url.endsWith("/tab") ? { status: 404, body: { errors: ["Tab not found."] } } : undefined);

    await sync();
    expect(writes().map((c) => c.url)).toEqual(["/api/notes/s1/tab", "/api/notes/s1/favorite"]);
    expect(stored()).toEqual({});
  });

  it("two quick taps on the favorite leave it as it was", async () => {
    online = true;

    await Promise.all([useNoteStore.getState().toggleFavorite("s1"), useNoteStore.getState().toggleFavorite("s1")]);

    expect(writes().map((c) => c.body?.isFavorite)).toEqual([true, false]);
    expect(useNoteStore.getState().notes[0].isFavorite).toBe(false);
  });

  it("deleting a note already gone from the server forgets its pending changes", async () => {
    await useNoteStore.getState().updateNote("s1", { title: "Compras", content: "<p>x</p>" }).catch(() => undefined);
    online = true;
    handler = (c) => (c.method === "DELETE" ? { status: 404, body: {} } : undefined);

    await useNoteStore.getState().deleteNote("s1");

    expect(stored()).toEqual({});
  });

  it("moving a note not uploaded yet, while another page is shown, keeps the move", async () => {
    const note = await useNoteStore.getState().createNote({ title: "Nueva", content: "", tabId: "t1" });
    useNoteStore.setState({ notes: [] });

    await useNoteStore.getState().moveNoteToTab(note.id, "t2");

    expect(stored()[note.id]).toMatchObject({ pendingCreate: { tabId: "t2" } });
  });

  it("with network, a move is sent at once and nothing stays pending", async () => {
    online = true;
    handler = (c) => (c.method === "GET" ? { status: 200, body: { items: [], totalCount: 0, page: 1, pageSize: 20 } } : undefined);

    await useNoteStore.getState().moveNoteToTab("s1", "t2");

    expect(writes()).toEqual([{ method: "PUT", url: "/api/notes/s1/tab", body: { tabId: "t2" } }]);
    expect(stored()).toEqual({});
  });
});

describe("drafts kept by versions up to 0.5.x", () => {
  it("are moved from the vault to the database once, each for its account", async () => {
    localStorage.removeItem("notes.draftsMoved");
    let vault: string | null = JSON.stringify({
      a: { title: "mía", content: "", tagNames: [], ownerId: "me", savedAt: "" },
      b: { title: "sin dueño", content: "", tagNames: [], savedAt: "" },
      c: { title: "de otra cuenta", content: "", tagNames: [], ownerId: "other", savedAt: "" },
    });
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "load_note_drafts") return vault;
      if (cmd === "delete_note_drafts") { vault = null; return undefined; }
      const fromDb = draftCommand(cmd, args, { get: () => db, set: (v) => { db = v; } });
      return fromDb ? fromDb.value : null;
    });

    const mine = await loadDrafts();

    expect(Object.keys(mine).sort()).toEqual(["a", "b"]);
    expect(stored().c).toMatchObject({ title: "de otra cuenta", ownerId: "other" });
    expect(vault).toBeNull();
    await loadDrafts();
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "load_note_drafts")).toHaveLength(1);
  });

  it("a move that stopped halfway does not overwrite what is already in the database", async () => {
    localStorage.removeItem("notes.draftsMoved");
    db = JSON.stringify({ a: { title: "más nueva", content: "", tagNames: [], ownerId: "me", savedAt: "" } });
    let vault: string | null = JSON.stringify({
      a: { title: "vieja", content: "", tagNames: [], ownerId: "me", savedAt: "" },
      b: { title: "otra", content: "", tagNames: [], ownerId: "me", savedAt: "" },
    });
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "load_note_drafts") return vault;
      if (cmd === "delete_note_drafts") { vault = null; return undefined; }
      const fromDb = draftCommand(cmd, args, { get: () => db, set: (v) => { db = v; } });
      return fromDb ? fromDb.value : null;
    });

    await loadDrafts();

    expect(stored().a.title).toBe("más nueva");
    expect(stored().b.title).toBe("otra");
  });

  it("a vault that cannot be read now is tried again later", async () => {
    localStorage.removeItem("notes.draftsMoved");
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "load_note_drafts") throw new Error("vault locked");
      const fromDb = draftCommand(cmd, args, { get: () => db, set: (v) => { db = v; } });
      return fromDb ? fromDb.value : null;
    });

    await loadDrafts();

    expect(localStorage.getItem("notes.draftsMoved")).toBeNull();
  });
});
