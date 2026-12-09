import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { FIRST_SYNC_DELAY_MS, OfflineCacheSync, SYNC_DELAY_MS } from "./OfflineCacheSync";
import { useNoteStore } from "../stores/useNoteStore";
import { useAuthStore } from "../stores/useAuthStore";
import { loadOfflineCache, syncOfflineCache } from "../lib/offlineCache";
import type { Note } from "../types";

vi.mock("../lib/offlineCache", () => ({ syncOfflineCache: vi.fn(), loadOfflineCache: vi.fn() }));
vi.mock("../lib/noteDrafts", async (original) => ({
  ...(await original<typeof import("../lib/noteDrafts")>()),
  loadDrafts: vi.fn(async () => ({})),
}));

const USER = { id: "u1", email: "a@b.c", name: "Ana" };

function note(id: string, content = ""): Note {
  return { id, tabId: "t1", title: id, content, createdAt: "", updatedAt: null, tags: [], version: 1 };
}

const syncs = () => vi.mocked(syncOfflineCache).mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(syncOfflineCache).mockReset().mockResolvedValue(false);
  vi.mocked(loadOfflineCache).mockReset().mockResolvedValue(null);
  useAuthStore.setState({ user: USER, isAuthenticated: true });
  useNoteStore.setState({ notes: [], offlineNotes: {}, offlineLists: {}, offlineOwner: "u1" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("OfflineCacheSync", () => {
  it("syncs right after opening the app", async () => {
    render(<OfflineCacheSync />);
    await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_SYNC_DELAY_MS); });

    expect(syncs()).toBe(1);
    expect(vi.mocked(syncOfflineCache).mock.calls[0][0]).toEqual(USER);
  });

  it("syncs again a moment after the app shows changed notes", async () => {
    render(<OfflineCacheSync />);
    await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_SYNC_DELAY_MS); });

    act(() => { useNoteStore.setState({ offlineNotes: { a: note("a", "<p>x</p>") } }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS - 1); });
    expect(syncs()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });

    expect(syncs()).toBe(2);
  });

  it("does not sync before the user's copy was loaded, nor when signed out", async () => {
    useNoteStore.setState({ offlineOwner: null });
    render(<OfflineCacheSync />);
    await act(async () => { await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS); });
    expect(syncs()).toBe(0);

    act(() => { useAuthStore.setState({ user: null, isAuthenticated: false }); useNoteStore.setState({ offlineOwner: "u1" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS); });
    expect(syncs()).toBe(0);
  });

  it("after a sync that changed something, the copy in memory is the synced one", async () => {
    vi.mocked(syncOfflineCache).mockResolvedValue(true);
    vi.mocked(loadOfflineCache).mockResolvedValue({
      userId: "u1", user: USER, tabs: [], notes: { b: note("b", "<p>b</p>") }, lists: { all: ["b"] },
    });
    useNoteStore.setState({ notes: [note("a")], visibleNoteIds: ["a"] });
    render(<OfflineCacheSync />);

    await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_SYNC_DELAY_MS); });

    const s = useNoteStore.getState();
    expect(s.offlineNotes.b.content).toBe("<p>b</p>");
    expect(s.offlineLists).toEqual({ all: ["b"] });
    expect(s.visibleNoteIds).toEqual(["a"]);
    // Refreshing the copy does not start another sync.
    await act(async () => { await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS); });
    expect(syncs()).toBe(1);
  });

  it("the sync of a user who signed out meanwhile is stopped", async () => {
    render(<OfflineCacheSync />);
    await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_SYNC_DELAY_MS); });
    const isCurrent = vi.mocked(syncOfflineCache).mock.calls[0][1];
    expect(isCurrent()).toBe(true);

    act(() => { useAuthStore.setState({ user: { ...USER, id: "u2" } }); });

    expect(isCurrent()).toBe(false);
  });

  it("signing out leaves the data in memory without an owner, so the next sign-in loads it again", () => {
    render(<OfflineCacheSync />);

    act(() => { useAuthStore.setState({ user: null, isAuthenticated: false }); });

    expect(useNoteStore.getState().offlineOwner).toBeNull();
  });

  it("syncs when the app comes back online", async () => {
    render(<OfflineCacheSync />);
    await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_SYNC_DELAY_MS); });

    act(() => { window.dispatchEvent(new Event("online")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_SYNC_DELAY_MS); });

    expect(syncs()).toBe(2);
  });
});
