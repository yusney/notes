/**
 * Edit conflicts: every save sends the version it is based on; when the note
 * changed on another device the API answers 409 with the stored note, and no
 * version may be lost.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { draftCommand, skipVaultMove } from "../test/localDrafts";
import { invoke } from "@tauri-apps/api/core";
import { useNoteStore, NoteConflictError } from "./useNoteStore";
import type { Note } from "../types";

interface ServerNote {
  id: string;
  tabId: string;
  title: string;
  content: string;
  version: number;
  createdAt: string;
  updatedAt: string | null;
  tags: { id: string; name: string }[];
}

let server: Map<string, ServerNote>;
let puts: { id: string; body: Record<string, unknown> }[];
let vault: string | null;
let nextId: number;

function respond(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 400, status, json: async () => body });
}

function fakeFetch(url: string, init?: RequestInit) {
  const method = init?.method ?? "GET";
  const path = new URL(url).pathname;
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (method === "POST" && path === "/api/notes") {
    const id = `copy-${nextId++}`;
    server.set(id, {
      id, tabId: String(body.tabId), title: String(body.title), content: String(body.content),
      version: 1, createdAt: "2026-12-08T00:00:00Z", updatedAt: null, tags: [],
    });
    return respond(201, { id });
  }
  const match = path.match(/^\/api\/notes\/([^/]+)$/);
  const note = match ? server.get(match[1]) : undefined;
  if (!match || !note) return respond(404, { errors: ["Note not found."] });
  if (method === "GET") return respond(200, note);
  if (method === "PUT") {
    puts.push({ id: note.id, body });
    if (typeof body.baseVersion === "number" && body.baseVersion !== note.version) {
      return respond(409, { errors: ["The note changed since it was loaded."], current: note });
    }
    Object.assign(note, {
      title: body.title, content: body.content, version: note.version + 1, updatedAt: "2026-12-08T10:00:00Z",
    });
    return respond(200, { version: note.version });
  }
  return respond(405, {});
}

function local(id = "n1"): Note {
  return useNoteStore.getState().notes.find((n) => n.id === id)!;
}

/** Another device saves the note on the server. */
function otherDeviceSaves(title: string, content: string) {
  const note = server.get("n1")!;
  Object.assign(note, { title, content, version: note.version + 1, updatedAt: "2026-12-08T09:00:00Z" });
}

beforeEach(() => {
  skipVaultMove();
  useNoteStore.setState({ offlineOwner: "me" });
  nextId = 1;
  puts = [];
  vault = null;
  server = new Map([["n1", {
    id: "n1", tabId: "t1", title: "Receta", content: "<p>v1</p>", version: 1,
    createdAt: "2026-12-01T00:00:00Z", updatedAt: null, tags: [],
  }]]);
  global.fetch = vi.fn(fakeFetch) as unknown as typeof fetch;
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
  useNoteStore.setState({
    notes: [{ ...server.get("n1")!, tags: [], version: 1 }],
    visibleNoteIds: ["n1"],
    activeNoteId: "n1",
    tabs: [{ id: "t1", name: "General", order: 0, noteCount: 1 } as never],
    totalCount: 1,
    conflicts: {},
  });
});

describe("useNoteStore edit conflicts", () => {
  it("sends the version the edit is based on, and keeps the new one", async () => {
    await useNoteStore.getState().updateNote("n1", { content: "<p>v2</p>" });

    expect(puts[0].body.baseVersion).toBe(1);
    expect(local().version).toBe(2);
  });

  it("does not report a conflict between two quick saves of the same device", async () => {
    const first = useNoteStore.getState().updateNote("n1", { content: "<p>a</p>" });
    const second = useNoteStore.getState().updateNote("n1", { content: "<p>ab</p>" });

    await Promise.all([first, second]);

    expect(puts.map((p) => p.body.baseVersion)).toEqual([1, 2]);
    expect(server.get("n1")!.content).toBe("<p>ab</p>");
  });

  it("on a conflict it saves nothing, keeps no draft, and records both versions", async () => {
    otherDeviceSaves("Receta (móvil)", "<p>del móvil</p>");

    await expect(
      useNoteStore.getState().updateNote("n1", { title: "Receta", content: "<p>mía</p>" }),
    ).rejects.toBeInstanceOf(NoteConflictError);

    expect(server.get("n1")!.content).toBe("<p>del móvil</p>");
    expect(useNoteStore.getState().conflicts.n1).toMatchObject({
      mine: { title: "Receta", content: "<p>mía</p>" },
      theirs: { title: "Receta (móvil)", content: "<p>del móvil</p>", version: 2 },
    });
  });

  it("while a conflict is open, later saves wait instead of reaching the server", async () => {
    otherDeviceSaves("x", "<p>del móvil</p>");
    await useNoteStore.getState().updateNote("n1", { content: "<p>mía</p>" }).catch(() => undefined);
    const before = puts.length;

    await expect(useNoteStore.getState().updateNote("n1", { content: "<p>más mía</p>" }))
      .rejects.toBeInstanceOf(NoteConflictError);

    expect(puts.length).toBe(before);
    expect(useNoteStore.getState().conflicts.n1.mine.content).toBe("<p>más mía</p>");
  });

  it("'keep mine' saves mine over the other version and keeps the other as a copy", async () => {
    otherDeviceSaves("Receta", "<p>del móvil</p>");
    await useNoteStore.getState().updateNote("n1", { content: "<p>mía</p>" }).catch(() => undefined);

    await useNoteStore.getState().resolveConflict("n1", "mine");

    expect(server.get("n1")!.content).toBe("<p>mía</p>");
    const copy = [...server.values()].find((n) => n.id !== "n1")!;
    expect(copy).toMatchObject({ title: "Receta (otra versión)", content: "<p>del móvil</p>", tabId: "t1" });
    expect(useNoteStore.getState().conflicts.n1).toBeUndefined();
    expect(useNoteStore.getState().activeNoteId).toBe("n1");
    expect(local().content).toBe("<p>mía</p>");
    expect(local().version).toBe(3);
  });

  it("'use theirs' loads the other version and keeps mine as a copy", async () => {
    otherDeviceSaves("Receta (móvil)", "<p>del móvil</p>");
    await useNoteStore.getState().updateNote("n1", { title: "Receta", content: "<p>mía</p>" }).catch(() => undefined);

    await useNoteStore.getState().resolveConflict("n1", "theirs");

    expect(server.get("n1")!.content).toBe("<p>del móvil</p>");
    const copy = [...server.values()].find((n) => n.id !== "n1")!;
    expect(copy).toMatchObject({ title: "Receta (mi versión)", content: "<p>mía</p>", tabId: "t1" });
    expect(local()).toMatchObject({ title: "Receta (móvil)", content: "<p>del móvil</p>", version: 2 });
    expect(useNoteStore.getState().conflicts.n1).toBeUndefined();
    expect(useNoteStore.getState().activeNoteId).toBe("n1");
  });

  it("a list refresh does not move the version past the content the device holds", async () => {
    otherDeviceSaves("Receta", "<p>del móvil</p>");
    // The list has no content: taking its version would make a stale edit look current.
    global.fetch = vi.fn((url: string, init?: RequestInit) =>
      new URL(url).pathname === "/api/notes" && (init?.method ?? "GET") === "GET"
        ? respond(200, { items: [{ ...server.get("n1")!, content: undefined }], totalCount: 1, page: 1, pageSize: 20 })
        : fakeFetch(url, init),
    ) as unknown as typeof fetch;

    await useNoteStore.getState().fetchNotes();
    await expect(useNoteStore.getState().updateNote("n1", { content: "<p>mía</p>" }))
      .rejects.toBeInstanceOf(NoteConflictError);

    expect(server.get("n1")!.content).toBe("<p>del móvil</p>");
  });

  it("an offline draft keeps its base version, and becomes a copy when it conflicts on sync", async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch;
    await useNoteStore.getState().updateNote("n1", { content: "<p>sin conexión</p>" }).catch(() => undefined);
    expect(JSON.parse(vault!).n1.baseVersion).toBe(1);

    otherDeviceSaves("Receta", "<p>del móvil</p>");
    global.fetch = vi.fn(fakeFetch) as unknown as typeof fetch;
    await useNoteStore.getState().syncDrafts();

    expect(server.get("n1")!.content).toBe("<p>del móvil</p>");
    const copy = [...server.values()].find((n) => n.id !== "n1")!;
    expect(copy).toMatchObject({ title: "Receta (sin conexión)", content: "<p>sin conexión</p>", tabId: "t1" });
    expect(JSON.parse(vault ?? "{}").n1).toBeUndefined();
  });

  it("a draft saved by an older version of the app (no base version) still syncs", async () => {
    vault = JSON.stringify({ n1: { title: "Receta", content: "<p>vieja</p>", tagNames: [], savedAt: "" } });
    otherDeviceSaves("Receta", "<p>del móvil</p>");

    await useNoteStore.getState().syncDrafts();

    expect(puts[0].body.baseVersion).toBeUndefined();
    expect(server.get("n1")!.content).toBe("<p>vieja</p>");
  });

  it("keeps my edit on the device while the conflict is open, so closing the app does not lose it", async () => {
    otherDeviceSaves("Receta", "<p>del móvil</p>");
    await useNoteStore.getState().updateNote("n1", { content: "<p>mía</p>" }).catch(() => undefined);
    await useNoteStore.getState().updateNote("n1", { content: "<p>más mía</p>" }).catch(() => undefined);

    expect(JSON.parse(vault!).n1).toMatchObject({ content: "<p>más mía</p>", baseVersion: 1 });
  });

  it("resolving the conflict removes the kept draft", async () => {
    otherDeviceSaves("Receta", "<p>del móvil</p>");
    await useNoteStore.getState().updateNote("n1", { content: "<p>mía</p>" }).catch(() => undefined);

    await useNoteStore.getState().resolveConflict("n1", "theirs");

    expect(JSON.parse(vault ?? "{}").n1).toBeUndefined();
  });

  it("syncing drafts skips a note whose conflict is open on screen", async () => {
    otherDeviceSaves("Receta", "<p>del móvil</p>");
    await useNoteStore.getState().updateNote("n1", { content: "<p>mía</p>" }).catch(() => undefined);
    const before = server.size;

    await useNoteStore.getState().syncDrafts();

    expect(server.size).toBe(before);
    expect(useNoteStore.getState().conflicts.n1).toBeDefined();
  });

  it("after a draft is pushed, the next save is based on the version it created", async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch;
    await useNoteStore.getState().updateNote("n1", { content: "<p>sin conexión</p>" }).catch(() => undefined);
    global.fetch = vi.fn(fakeFetch) as unknown as typeof fetch;
    await useNoteStore.getState().syncDrafts();

    await useNoteStore.getState().updateNote("n1", { content: "<p>sigo escribiendo</p>" });

    expect(puts[puts.length - 1].body.baseVersion).toBe(2);
    expect(server.get("n1")!.content).toBe("<p>sigo escribiendo</p>");
  });

  it("a late reload after a save does not roll back a newer save", async () => {
    let releaseFirstGet: () => void = () => undefined;
    let held = false;
    global.fetch = vi.fn((url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET" && !held) {
        held = true;
        const snapshot = JSON.parse(JSON.stringify(server.get("n1")));
        return new Promise((resolve) => {
          releaseFirstGet = () => resolve({ ok: true, status: 200, json: async () => snapshot });
        });
      }
      return fakeFetch(url, init);
    }) as unknown as typeof fetch;

    const first = useNoteStore.getState().updateNote("n1", { content: "<p>a</p>" });
    await vi.waitFor(() => expect(held).toBe(true));
    await useNoteStore.getState().updateNote("n1", { content: "<p>ab</p>" });
    releaseFirstGet();
    await first;
    await useNoteStore.getState().updateNote("n1", { content: "<p>abc</p>" });

    expect(puts[puts.length - 1].body.baseVersion).toBe(3);
    expect(server.get("n1")!.content).toBe("<p>abc</p>");
  });

  it("retrying 'keep mine' after a failed save does not create a second copy", async () => {
    otherDeviceSaves("Receta", "<p>del móvil</p>");
    await useNoteStore.getState().updateNote("n1", { content: "<p>mía</p>" }).catch(() => undefined);
    let failPut = true;
    global.fetch = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "PUT" && failPut) {
        failPut = false;
        return respond(503, {});
      }
      return fakeFetch(url, init);
    }) as unknown as typeof fetch;

    await expect(useNoteStore.getState().resolveConflict("n1", "mine")).rejects.toThrow();
    await useNoteStore.getState().resolveConflict("n1", "mine");

    expect([...server.values()].filter((n) => n.title === "Receta (otra versión)")).toHaveLength(1);
    expect(server.get("n1")!.content).toBe("<p>mía</p>");
  });

  it("'use theirs' returns the note now held, so the editor can load it", async () => {
    otherDeviceSaves("Receta (móvil)", "<p>v1</p>");
    await useNoteStore.getState().updateNote("n1", { title: "Mía", content: "<p>v1</p>" }).catch(() => undefined);

    const kept = await useNoteStore.getState().resolveConflict("n1", "theirs");

    expect(kept).toMatchObject({ title: "Receta (móvil)", content: "<p>v1</p>", version: 2 });
  });
});
