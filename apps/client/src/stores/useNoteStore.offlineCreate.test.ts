/**
 * Creating notes without network: the device picks the id, the note is kept
 * as a pending draft in the vault, and it is uploaded with that same id when
 * the connection returns.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { draftCommand, skipVaultMove } from "../test/localDrafts";
import { invoke } from "@tauri-apps/api/core";
import { useNoteStore } from "./useNoteStore";
import { useConnectivityStore } from "./useConnectivityStore";

interface Call { method: string; url: string; body?: Record<string, unknown> }

let vault: string | null;
let calls: Call[];
let online: boolean;
let handler: (c: Call) => { status: number; body?: unknown } | undefined;

function stored(): Record<string, Record<string, unknown>> {
  return vault ? JSON.parse(vault) : {};
}

const writes = () => calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  skipVaultMove();
  useNoteStore.setState({ offlineOwner: "me" });
  vault = null;
  calls = [];
  online = false;
  handler = () => undefined;
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const fromDb = draftCommand(cmd, args, { get: () => vault, set: (v) => { vault = v; } });
    if (fromDb) return fromDb.value;
    if (cmd === "load_note_drafts") return vault;
    if (cmd === "save_note_drafts") {
      vault = (args as { drafts: string }).drafts;
      return undefined;
    }
    if (cmd === "delete_note_drafts") {
      vault = null;
      return undefined;
    }
    return null;
  });
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(url).replace(/^https?:\/\/[^/]+/, ""),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    if (!online) throw new TypeError("Failed to fetch");
    const answer = handler(call) ?? defaultAnswer(call);
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.body } as Response;
  }) as unknown as typeof fetch;
  useConnectivityStore.setState({ isOffline: false });
  useNoteStore.setState({
    tabs: [{ id: "t1", name: "General", noteCount: 0 } as never, { id: "t2", name: "Trabajo", noteCount: 0 } as never],
    notes: [], visibleNoteIds: [], activeTabId: null, activeNoteId: null,
    searchQuery: "", selectedTagIds: [], isFavoriteOnly: false, page: 1, error: null, isLoading: false,
    conflicts: {}, offlineNotes: {}, offlineLists: {}, listKey: null, unsyncedNotes: {}, totalCount: 0,
  });
});

const created = new Map<string, Record<string, unknown>>();

function defaultAnswer(call: Call): { status: number; body?: unknown } {
  if (call.method === "POST" && call.url === "/api/notes") {
    const id = String(call.body!.id);
    created.set(id, { ...call.body, version: 1 });
    return { status: 201, body: { id, version: 1, created: true } };
  }
  const get = call.url.match(/^\/api\/notes\/([^/?]+)$/);
  if (call.method === "GET" && get && created.has(get[1])) {
    const n = created.get(get[1])!;
    return { status: 200, body: { id: get[1], tabId: n.tabId, title: n.title, content: n.content, createdAt: "", updatedAt: null, tags: [], version: n.version } };
  }
  if (call.method === "GET" && call.url.startsWith("/api/notes?")) {
    return { status: 200, body: { items: [], totalCount: 0, page: 1, pageSize: 20 } };
  }
  if (call.method === "PUT") return { status: 200, body: { version: 2 } };
  return { status: 200, body: {} };
}

async function createOffline(title = "Nueva nota", tabId = "t1") {
  return useNoteStore.getState().createNote({ title, content: "", tabId });
}

describe("creating notes without network", () => {
  it("creates the note on the device at once, opens it and keeps it in the vault", async () => {
    const note = await createOffline();

    const s = useNoteStore.getState();
    expect(note.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.activeNoteId).toBe(note.id);
    expect(s.visibleNoteIds[0]).toBe(note.id);
    expect(s.notes.find((n) => n.id === note.id)).toMatchObject({ title: "Nueva nota", tabId: "t1" });
    expect(s.tabs.find((t) => t.id === "t1")!.noteCount).toBe(1);
    expect(stored()[note.id]).toMatchObject({ title: "Nueva nota", content: "", pendingCreate: { tabId: "t1" } });
  });

  it("asks the server with the id the device picked", async () => {
    online = true;

    const note = await createOffline();

    const post = writes().find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ id: note.id, tabId: "t1", title: "Nueva nota" });
    expect(stored()).toEqual({});
    expect(useNoteStore.getState().unsyncedNotes).toEqual({});
  });

  it("edits made before the upload stay on the device and never call the API offline", async () => {
    const note = await createOffline();

    await useNoteStore.getState().updateNote(note.id, { title: "Lista", content: "<p>leche</p>" });

    expect(writes()).toHaveLength(1); // only the failed create
    expect(stored()[note.id]).toMatchObject({ title: "Lista", content: "<p>leche</p>", pendingCreate: { tabId: "t1" } });
    expect(useNoteStore.getState().notes.find((n) => n.id === note.id)).toMatchObject({ title: "Lista", content: "<p>leche</p>" });
  });

  it("opens a pending note without asking the API", async () => {
    const note = await createOffline();
    calls = [];

    const opened = await useNoteStore.getState().fetchNote(note.id);

    expect(opened.id).toBe(note.id);
    expect(calls).toEqual([]);
  });

  it("survives closing the app: pending notes come back from the vault", async () => {
    const note = await createOffline("Recordar");
    useNoteStore.setState({ notes: [], visibleNoteIds: [], unsyncedNotes: {}, offlineNotes: {}, offlineLists: {} });

    await useNoteStore.getState().restorePending();

    const s = useNoteStore.getState();
    expect(s.unsyncedNotes[note.id]).toMatchObject({ title: "Recordar", tabId: "t1" });
    expect(s.notes.find((n) => n.id === note.id)).toBeDefined();
    expect(s.offlineLists.all).toContain(note.id);
    expect(s.offlineLists.t1).toContain(note.id);
  });

  it("when the connection returns, uploads it with the same id and its latest text", async () => {
    const note = await createOffline();
    await useNoteStore.getState().updateNote(note.id, { title: "Lista", content: "<p>leche</p>" });
    online = true;
    calls = [];

    const pushed = await useNoteStore.getState().syncDrafts();

    expect(pushed).toBe(1);
    const posts = writes().filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({ id: note.id, tabId: "t1", title: "Lista", content: "<p>leche</p>" });
    expect(writes().filter((c) => c.method === "PUT")).toEqual([]);
    expect(stored()).toEqual({});
    expect(useNoteStore.getState().unsyncedNotes).toEqual({});
    expect(useNoteStore.getState().notes.find((n) => n.id === note.id)!.version).toBe(1);
  });

  it("a retry after a lost answer does not duplicate and still uploads the newer text", async () => {
    const note = await createOffline();
    await useNoteStore.getState().updateNote(note.id, { title: "Lista", content: "<p>leche</p>" });
    online = true;
    handler = (c) => (c.method === "POST" ? { status: 200, body: { id: c.body!.id, version: 1, created: false } } : undefined);

    await useNoteStore.getState().syncDrafts();

    const put = writes().find((c) => c.method === "PUT")!;
    expect(put.url).toBe(`/api/notes/${note.id}`);
    expect(put.body).toMatchObject({ title: "Lista", content: "<p>leche</p>", baseVersion: 1 });
    expect(stored()).toEqual({});
    expect(useNoteStore.getState().unsyncedNotes).toEqual({});
  });

  it("if its space no longer exists, the note goes to the first space", async () => {
    const note = await createOffline("Huérfana", "t2");
    useNoteStore.setState({ tabs: [{ id: "t1", name: "General", noteCount: 0 } as never] });
    online = true;
    handler = (c) => (c.method === "POST" && c.body!.tabId === "t2" ? { status: 400, body: { errors: ["Tab not found."] } } : undefined);

    await useNoteStore.getState().syncDrafts();

    const posts = writes().filter((c) => c.method === "POST" && c.url === "/api/notes");
    expect(posts[posts.length - 1].body).toMatchObject({ id: note.id, tabId: "t1" });
    expect(stored()).toEqual({});
    expect(useNoteStore.getState().notes.find((n) => n.id === note.id)!.tabId).toBe("t1");
  });

  it("still without network, the sync keeps the pending note for later", async () => {
    const note = await createOffline();

    await useNoteStore.getState().syncDrafts();

    expect(stored()[note.id]).toMatchObject({ pendingCreate: { tabId: "t1" } });
    expect(useNoteStore.getState().unsyncedNotes[note.id]).toBeDefined();
  });

  it("deleting a pending note offline removes it on the device and deletes it on the server later", async () => {
    const note = await createOffline();
    calls = [];

    await useNoteStore.getState().deleteNote(note.id);

    expect(calls).toEqual([]);
    const s = useNoteStore.getState();
    expect(s.notes.some((n) => n.id === note.id)).toBe(false);
    expect(s.visibleNoteIds).not.toContain(note.id);
    expect(s.unsyncedNotes).toEqual({});
    expect(s.tabs.find((t) => t.id === "t1")!.noteCount).toBe(0);
    // Its create may have reached the server before the answer was lost.
    expect(stored()[note.id]).toMatchObject({ pendingDelete: true });

    online = true;
    handler = (c) => (c.method === "DELETE" ? { status: 404, body: {} } : undefined);
    await useNoteStore.getState().syncDrafts();

    expect(writes().map((c) => c.method)).toEqual(["DELETE"]);
    expect(stored()).toEqual({});
  });

  it("deleting a note whose create got a server error also deletes it on the server", async () => {
    online = true;
    handler = (c) => (c.method === "POST" ? { status: 503 } : undefined);
    const note = await useNoteStore.getState().createNote({ title: "Nueva nota", content: "", tabId: "t1" });
    handler = () => undefined;

    await useNoteStore.getState().deleteNote(note.id);

    expect(writes().some((c) => c.method === "DELETE" && c.url === `/api/notes/${note.id}`)).toBe(true);
    expect(stored()).toEqual({});
  });

  it("a list loaded before the upload still shows the pending note", async () => {
    const note = await createOffline();
    online = true;
    handler = (c) => (c.method === "POST" ? { status: 503 } : undefined);

    await useNoteStore.getState().fetchNotes();

    expect(useNoteStore.getState().visibleNoteIds).toContain(note.id);
  });

  it("another account never sees or uploads a pending note", async () => {
    useNoteStore.setState({ offlineOwner: "userA" });
    const note = await createOffline("secreto de A");
    // A's session expired (drafts are kept); B signs in on this device.
    useNoteStore.setState({
      offlineOwner: "userB", tabs: [{ id: "tB", name: "B", noteCount: 0 } as never],
      unsyncedNotes: {}, notes: [], visibleNoteIds: [], offlineLists: {},
    });

    await useNoteStore.getState().restorePending();
    online = true;
    handler = (c) => (c.method === "POST" && c.body?.tabId !== "tB" ? { status: 400, body: { errors: ["Tab not found."] } } : undefined);
    await useNoteStore.getState().syncDrafts();

    expect(useNoteStore.getState().unsyncedNotes[note.id]).toBeUndefined();
    expect(useNoteStore.getState().notes.some((n) => n.id === note.id)).toBe(false);
    expect(writes().some((c) => c.body?.id === note.id && c.method === "POST" && c.body?.tabId === "tB")).toBe(false);
    // A's text stays on the device for when A signs in again.
    expect(stored()[note.id]).toMatchObject({ title: "secreto de A" });
  });

  it("an edit left by another account is not sent under this account", async () => {
    vault = JSON.stringify({ n9: { title: "de A", content: "x", tagNames: [], baseVersion: 1, ownerId: "userA", savedAt: "" } });
    useNoteStore.setState({ offlineOwner: "userB" });
    online = true;

    await useNoteStore.getState().syncDrafts();

    expect(writes()).toEqual([]);
    expect(stored().n9).toBeDefined();
  });

  it("a note created offline shows after switching spaces offline", async () => {
    useNoteStore.setState({ offlineLists: { all: [], t1: [] }, listKey: null });
    const note = await createOffline();

    await useNoteStore.getState().fetchNotes();
    expect(useNoteStore.getState().visibleNoteIds).toContain(note.id);
    await useNoteStore.getState().fetchNotes("t1");
    expect(useNoteStore.getState().visibleNoteIds).toContain(note.id);
    await useNoteStore.getState().fetchNotes("t2");
    expect(useNoteStore.getState().visibleNoteIds).not.toContain(note.id);
  });

  it("deleting after an upload whose answer was lost also deletes it on the server", async () => {
    const note = await createOffline();
    online = true;
    handler = (c) => {
      if (c.method === "POST") {
        created.set(String(c.body!.id), { ...c.body, version: 1 });
        throw new TypeError("Failed to fetch");
      }
      return undefined;
    };
    await useNoteStore.getState().syncDrafts();
    handler = () => undefined;

    await useNoteStore.getState().deleteNote(note.id);
    await useNoteStore.getState().syncDrafts();

    expect(writes().some((c) => c.method === "DELETE" && c.url === `/api/notes/${note.id}`)).toBe(true);
    expect(stored()).toEqual({});
  });

  it("if the server cannot be reached then, the delete is sent later", async () => {
    const note = await createOffline();
    online = true;
    handler = (c) => {
      if (c.method === "POST") throw new TypeError("Failed to fetch");
      return undefined;
    };
    await useNoteStore.getState().syncDrafts();
    online = false;
    await useNoteStore.getState().deleteNote(note.id);
    expect(useNoteStore.getState().notes.some((n) => n.id === note.id)).toBe(false);

    online = true;
    handler = () => undefined;
    await useNoteStore.getState().syncDrafts();

    expect(writes().filter((c) => c.method === "DELETE" && c.url === `/api/notes/${note.id}`).length).toBeGreaterThan(0);
    expect(writes().some((c) => c.method === "POST" && calls.indexOf(c) > calls.findIndex((d) => d.method === "DELETE"))).toBe(false);
    expect(stored()).toEqual({});
  });

  it("checks the current spaces before moving a note whose space looks gone", async () => {
    const note = await createOffline("Huérfana", "t2");
    // The saved spaces still list t2, but it was deleted on the server.
    online = true;
    handler = (c) => {
      if (c.method === "POST" && c.body!.tabId === "t2") return { status: 400, body: { errors: ["Tab not found."] } };
      if (c.method === "GET" && c.url === "/api/tabs") return { status: 200, body: [{ id: "t1", name: "General", noteCount: 0 }] };
      return undefined;
    };

    await useNoteStore.getState().syncDrafts();

    expect(stored()).toEqual({});
    expect(useNoteStore.getState().notes.find((n) => n.id === note.id)!.tabId).toBe("t1");
  });

  it("a late autosave of a deleted note does not undo the pending delete", async () => {
    const note = await createOffline();
    online = true;
    handler = (c) => {
      if (c.method === "POST") throw new TypeError("Failed to fetch");
      return undefined;
    };
    await useNoteStore.getState().syncDrafts();
    online = false;
    await useNoteStore.getState().deleteNote(note.id);

    await useNoteStore.getState().updateNote(note.id, { title: "tarde", content: "x" }).catch(() => undefined);

    expect(stored()[note.id]).toMatchObject({ pendingDelete: true });
  });

  it("before the account is known, drafts of an account are not sent", async () => {
    vault = JSON.stringify({ n9: { title: "de A", content: "x", tagNames: [], baseVersion: 1, ownerId: "userA", savedAt: "" } });
    useNoteStore.setState({ offlineOwner: null });
    online = true;

    await useNoteStore.getState().syncDrafts();

    expect(writes()).toEqual([]);
    expect(stored().n9).toBeDefined();
  });

  it("if the note was trashed elsewhere after a lost upload answer, the offline text becomes a copy", async () => {
    const note = await createOffline();
    await useNoteStore.getState().updateNote(note.id, { title: "Lista", content: "<p>leche</p>" });
    online = true;
    handler = (c) => {
      if (c.method === "POST" && c.body!.id === note.id) return { status: 200, body: { id: note.id, version: 1, created: false } };
      if (c.method === "PUT") return { status: 404, body: {} };
      return undefined;
    };

    await useNoteStore.getState().syncDrafts();

    const copy = writes().find((c) => c.method === "POST" && c.body!.id !== note.id);
    expect(copy?.body).toMatchObject({ title: "Lista (sin conexión)", content: "<p>leche</p>", tabId: "t1" });
    expect(stored()).toEqual({});
    expect(useNoteStore.getState().notes.some((n) => n.id === note.id)).toBe(false);
  });

  it("space counts keep notes not uploaded yet after reloading the spaces", async () => {
    await createOffline();
    online = true;
    handler = (c) => (c.url === "/api/tabs" ? { status: 200, body: [{ id: "t1", name: "General", noteCount: 5 }] } : undefined);

    await useNoteStore.getState().fetchTabs();

    expect(useNoteStore.getState().tabs.find((t) => t.id === "t1")!.noteCount).toBe(6);
  });

  it("checking the spaces during a background upload shows no loading or error", async () => {
    await createOffline("Huérfana", "t2");
    online = true;
    handler = (c) => {
      if (c.method === "POST" && c.body!.tabId === "t2") return { status: 400, body: { errors: ["Tab not found."] } };
      if (c.url === "/api/tabs") return { status: 500 };
      return undefined;
    };
    const seen: Array<{ isLoading: boolean; error: string | null }> = [];
    const stop = useNoteStore.subscribe((st) => seen.push({ isLoading: st.isLoading, error: st.error }));

    await useNoteStore.getState().syncDrafts();
    stop();

    expect(seen.some((x) => x.isLoading || x.error)).toBe(false);
  });

  it("the delete dialog does not ask the server about links for a note not uploaded yet", async () => {
    const note = await createOffline();
    useConnectivityStore.setState({ isOffline: false });
    online = true;
    calls = [];

    expect(await useNoteStore.getState().getShareWarning(note.id)).toEqual({ hasActiveShares: false, count: 0 });
    expect(calls).toEqual([]);
  });
});
