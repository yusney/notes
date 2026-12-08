import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { FIRST_SAVE_DELAY_MS, OfflineCacheSync, SAVE_DELAY_MS } from "./OfflineCacheSync";
import { useNoteStore } from "../stores/useNoteStore";
import { useAuthStore } from "../stores/useAuthStore";
import type { Note } from "../types";

const USER = { id: "u1", email: "a@b.c", name: "Ana" };

function note(id: string, content = ""): Note {
  return { id, tabId: "t1", title: id, content, createdAt: "", updatedAt: null, tags: [], version: 1 };
}

function saved(): { userId: string; notes: Record<string, Note>; lists: Record<string, string[]>; tabs: unknown[] } | null {
  const calls = vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "save_offline_cache");
  const call = calls[calls.length - 1];
  return call ? JSON.parse((call[1] as { cache: string }).cache) : null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockClear();
  vi.mocked(invoke).mockResolvedValue(undefined);
  useAuthStore.setState({ user: USER, isAuthenticated: true });
  useNoteStore.setState({
    tabs: [{ id: "t1", name: "General", order: 0, noteCount: 1 } as never],
    notes: [], offlineNotes: {}, offlineLists: {}, offlineOwner: "u1",
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("OfflineCacheSync", () => {
  it("saves the user's copy a moment after it changes", async () => {
    render(<OfflineCacheSync />);

    act(() => {
      useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") }, offlineLists: { all: ["a"] } });
    });
    expect(saved()).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });

    expect(saved()).toMatchObject({ userId: "u1", lists: { all: ["a"] }, notes: { a: { content: "<p>x</p>" } } });
    expect(saved()!.tabs).toHaveLength(1);
  });

  it("does not save before the user's copy was loaded (it would overwrite it)", async () => {
    useNoteStore.setState({ offlineOwner: null });
    render(<OfflineCacheSync />);

    act(() => { useNoteStore.setState({ offlineNotes: { a: note("a") } }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });

    expect(saved()).toBeNull();
  });

  it("keeps only notes still in a list or on screen", async () => {
    render(<OfflineCacheSync />);

    act(() => {
      useNoteStore.setState({
        notes: [note("b")],
        offlineNotes: { a: note("a"), b: note("b"), gone: note("gone") },
        offlineLists: { all: ["a"] },
      });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });

    expect(Object.keys(saved()!.notes).sort()).toEqual(["a", "b"]);
  });

  it("saves nothing when signed out", async () => {
    useAuthStore.setState({ user: null, isAuthenticated: false });
    render(<OfflineCacheSync />);

    act(() => { useNoteStore.setState({ offlineNotes: { a: note("a") } }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });

    expect(saved()).toBeNull();
  });

  it("a save pending at logout does not bring the deleted copy back", async () => {
    render(<OfflineCacheSync />);
    act(() => { useNoteStore.setState({ offlineNotes: { a: note("a") } }); });

    await act(async () => {
      await useAuthStore.getState().logout();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    });

    const calls = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(calls).toContain("delete_offline_cache");
    expect(calls.lastIndexOf("save_offline_cache")).toBeLessThan(calls.lastIndexOf("delete_offline_cache"));
  });

  it("does not rewrite the vault when the copy did not change", async () => {
    render(<OfflineCacheSync />);
    act(() => useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") }, offlineLists: { all: ["a"] } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });
    const writes = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "save_offline_cache").length;
    expect(writes()).toBe(1);

    // Same content again (for example a refetch that returns the same notes).
    act(() => useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") }, offlineLists: { all: ["a"] } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });

    expect(writes()).toBe(1);
  });

  it("after signing out and in again, the same copy is written again", async () => {
    render(<OfflineCacheSync />);
    act(() => useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") }, offlineLists: { all: ["a"] } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });

    // Logout deleted the copy from the vault; the same user signs in again.
    act(() => useAuthStore.setState({ user: null, isAuthenticated: false }));
    act(() => useAuthStore.setState({ user: USER, isAuthenticated: true }));
    act(() => useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") }, offlineLists: { all: ["a"] } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });

    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "save_offline_cache")).toHaveLength(2);
  });

  it("when the app goes to the background, a pending copy is saved at once", async () => {
    render(<OfflineCacheSync />);
    // A first copy was saved; then the user keeps using the app.
    act(() => useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") }, offlineLists: { all: ["a"] } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });
    act(() => useNoteStore.setState({ offlineNotes: { a: note("a", "<p>y</p>") }, offlineLists: { all: ["a"] } }));

    // Android pauses timers in the background: the pending save must not wait.
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });

    expect(saved()?.notes.a.content).toBe("<p>y</p>");
  });

  it("the first copy after opening the app is saved without the long pause", async () => {
    render(<OfflineCacheSync />);
    act(() => useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") }, offlineLists: { all: ["a"] } }));

    await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_SAVE_DELAY_MS); });

    expect(FIRST_SAVE_DELAY_MS).toBeLessThan(SAVE_DELAY_MS);
    expect(saved()?.notes.a.content).toBe("<p>x</p>");
  });
});
