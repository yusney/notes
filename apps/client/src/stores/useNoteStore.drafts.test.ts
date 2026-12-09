/**
 * Local drafts (save failures must not lose text).
 *
 * When PUT /api/notes/:id fails, the note is kept as an encrypted draft in
 * the Tauri vault and pushed again later (app start, back online). Drafts
 * that conflict with a newer server copy are covered in
 * useNoteStore.conflicts.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { draftCommand, skipVaultMove } from "../test/localDrafts";
import { invoke } from "@tauri-apps/api/core";
import { useNoteStore } from "./useNoteStore";
import type { Note } from "../types";

let vault: string | null;

function storedDrafts(): Record<string, { title: string; content: string; tagNames: string[] }> {
  return vault ? JSON.parse(vault) : {};
}

const NOTE: Note = {
  id: "n1",
  title: "Original",
  content: "<p>old</p>",
  tabId: "t1",
  tags: [],
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: null,
};

function ok(body: unknown, status = 200) {
  return { ok: true, status, json: async () => body };
}

function fail(status: number) {
  return { ok: false, status, json: async () => ({ errors: ["nope"] }) };
}

beforeEach(() => {
  skipVaultMove();
  useNoteStore.setState({ offlineOwner: "me" });
  vault = null;
  vi.mocked(invoke).mockClear();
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
  useNoteStore.setState({ notes: [NOTE], error: null });
});

describe("useNoteStore local drafts", () => {
  it("keeps the note as a local draft when saving fails offline", async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(
      useNoteStore.getState().updateNote("n1", { title: "Nuevo", content: "<p>texto</p>", tagNames: ["a"] }),
    ).rejects.toThrow();

    expect(storedDrafts().n1).toMatchObject({ title: "Nuevo", content: "<p>texto</p>", tagNames: ["a"] });
  });

  it("removes the draft once a later save succeeds", async () => {
    vault = JSON.stringify({ n1: { title: "x", content: "<p>x</p>", tagNames: [], savedAt: "" } });
    global.fetch = vi.fn()
      .mockResolvedValueOnce(ok(null, 204))
      .mockResolvedValueOnce(ok({ ...NOTE, title: "Nuevo" }));

    await useNoteStore.getState().updateNote("n1", { title: "Nuevo", content: "<p>texto</p>" });

    expect(storedDrafts().n1).toBeUndefined();
  });

  it("syncDrafts pushes every draft to the API and clears it", async () => {
    vault = JSON.stringify({
      n1: { title: "Uno", content: "<p>1</p>", tagNames: ["x"], savedAt: "" },
      n2: { title: "Dos", content: "<p>2</p>", tagNames: [], savedAt: "" },
    });
    const fetchMock = vi.fn().mockResolvedValue(ok(null, 204));
    global.fetch = fetchMock;

    await useNoteStore.getState().syncDrafts();

    const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(puts.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/\/api\/notes\/n1$/),
      expect.stringMatching(/\/api\/notes\/n2$/),
    ]);
    expect(JSON.parse(puts[0][1].body)).toEqual({ title: "Uno", content: "<p>1</p>", tagNames: ["x"] });
    expect(storedDrafts()).toEqual({});
  });

  it("syncDrafts keeps a draft while the API is unreachable", async () => {
    vault = JSON.stringify({ n1: { title: "Uno", content: "<p>1</p>", tagNames: [], savedAt: "" } });
    global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

    await useNoteStore.getState().syncDrafts();

    expect(storedDrafts().n1).toBeDefined();
  });

  it("syncDrafts drops a draft whose note no longer exists", async () => {
    vault = JSON.stringify({ n1: { title: "Uno", content: "<p>1</p>", tagNames: [], savedAt: "" } });
    global.fetch = vi.fn().mockResolvedValue(fail(404));

    await useNoteStore.getState().syncDrafts();

    expect(storedDrafts().n1).toBeUndefined();
  });

  it("a successful save without a pending draft does not rewrite the vault", async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce(ok(null, 204))
      .mockResolvedValueOnce(ok(NOTE));

    await useNoteStore.getState().updateNote("n1", { title: "Original" });

    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith("save_note_drafts", expect.anything());
  });

  it("a late failure of an older save does not leave a stale draft behind a newer save", async () => {
    let failFirst!: (reason: unknown) => void;
    global.fetch = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { failFirst = reject; }))
      .mockResolvedValueOnce(ok(null, 204))
      .mockResolvedValueOnce(ok(NOTE));

    const older = useNoteStore.getState().updateNote("n1", { title: "viejo", content: "<p>viejo</p>" });
    const newer = useNoteStore.getState().updateNote("n1", { title: "nuevo", content: "<p>nuevo</p>" });
    await vi.waitFor(() => expect(failFirst).toBeTypeOf("function"));
    failFirst(new TypeError("timeout"));

    await expect(older).rejects.toThrow();
    await newer;

    expect(storedDrafts().n1).toBeUndefined();
  });

  it("syncDrafts pushes the draft that is current when its turn comes, not an older snapshot", async () => {
    vault = JSON.stringify({ n1: { title: "viejo", content: "<p>viejo</p>", tagNames: [], savedAt: "1" } });
    const fetchMock = vi.fn((_url: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(init?.method === "PUT" ? ok(null, 204) : ok(NOTE)));
    global.fetch = fetchMock as unknown as typeof fetch;

    // A save of the same note is queued before the sync gets to it and
    // succeeds: the draft is gone, so the sync must not push the old text.
    const save = useNoteStore.getState().updateNote("n1", { title: "nuevo", content: "<p>nuevo</p>" });
    const sync = useNoteStore.getState().syncDrafts();
    await Promise.all([save, sync]);

    const bodies = fetchMock.mock.calls
      .filter(([, init]) => init?.method === "PUT")
      .map(([, init]) => JSON.parse(String(init?.body)).title);
    expect(bodies).toEqual(["nuevo"]);
    expect(storedDrafts()).toEqual({});
  });

  it("syncDrafts reports how many drafts reached the API", async () => {
    vault = JSON.stringify({
      n1: { title: "Uno", content: "<p>1</p>", tagNames: [], savedAt: "" },
      n2: { title: "Dos", content: "<p>2</p>", tagNames: [], savedAt: "" },
    });
    global.fetch = vi.fn().mockResolvedValueOnce(ok(null, 204)).mockRejectedValueOnce(new TypeError("offline"));

    await expect(useNoteStore.getState().syncDrafts()).resolves.toBe(1);
  });
});
