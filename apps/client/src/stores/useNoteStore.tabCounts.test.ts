import { describe, it, expect, vi, beforeEach } from "vitest";
import { useNoteStore } from "./useNoteStore";
import type { Note } from "../types";

const note = (id: string, tabId: string): Note => ({
  id,
  tabId,
  title: id,
  content: "",
  tags: [],
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: null,
});

function ok(body: unknown, status = 200) {
  return { ok: true, status, json: async () => body };
}

function countOf(tabId: string) {
  return useNoteStore.getState().tabs.find((t) => t.id === tabId)?.noteCount;
}

beforeEach(() => {
  vi.restoreAllMocks();
  useNoteStore.setState({
    tabs: [
      { id: "tab-1", name: "General", noteCount: 3 },
      { id: "tab-2", name: "Trabajo", noteCount: 1 },
    ],
    notes: [note("n1", "tab-1")],
    visibleNoteIds: ["n1"],
    activeTabId: "tab-1",
    activeNoteId: null,
    isLoading: false,
    error: null,
    page: 1,
    pageSize: 10,
    totalCount: 3,
    totalPages: 1,
    lastMove: null,
  });
});

describe("useNoteStore tab note counts", () => {
  it("fetchTabs keeps the noteCount sent by the API", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(ok([{ id: "tab-9", name: "X", order: 0, noteCount: 12 }]));

    await useNoteStore.getState().fetchTabs();

    expect(countOf("tab-9")).toBe(12);
  });

  it("createNote adds one to the note's tab", async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce(ok({ id: "n2" }, 201))
      .mockResolvedValueOnce(ok(note("n2", "tab-2")));

    await useNoteStore.getState().createNote({ title: "n2", content: "", tabId: "tab-2" });

    expect(countOf("tab-2")).toBe(2);
    expect(countOf("tab-1")).toBe(3);
  });

  it("deleteNote subtracts one from the note's tab", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(ok(null, 204));

    await useNoteStore.getState().deleteNote("n1");

    expect(countOf("tab-1")).toBe(2);
    expect(countOf("tab-2")).toBe(1);
  });

  it("moveNoteToTab moves one from the source tab to the destination", async () => {
    global.fetch = vi.fn().mockResolvedValue(ok([]));

    await useNoteStore.getState().moveNoteToTab("n1", "tab-2");

    expect(countOf("tab-1")).toBe(2);
    expect(countOf("tab-2")).toBe(2);
  });

  it("a failed move leaves the counts unchanged", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });

    await expect(useNoteStore.getState().moveNoteToTab("n1", "tab-2")).rejects.toThrow();

    expect(countOf("tab-1")).toBe(3);
    expect(countOf("tab-2")).toBe(1);
  });

  it("createTab starts the new tab at 0", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(ok({ id: "tab-3" }, 201));

    await useNoteStore.getState().createTab("Nuevo");

    expect(countOf("tab-3")).toBe(0);
  });
});
