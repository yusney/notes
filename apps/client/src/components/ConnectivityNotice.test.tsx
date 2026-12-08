import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { ConnectivityNotice } from "./ConnectivityNotice";
import { useConnectivityStore } from "../stores/useConnectivityStore";
import { useAuthStore } from "../stores/useAuthStore";
import { useNoteStore } from "../stores/useNoteStore";
import { useTagStore } from "../stores/useTagStore";

let retryConnection: ReturnType<typeof vi.fn<() => Promise<void>>>;
let fetchTabs: ReturnType<typeof vi.fn<() => Promise<void>>>;
let fetchNotes: ReturnType<typeof vi.fn<(tabId?: string) => Promise<void>>>;
let syncDrafts: ReturnType<typeof vi.fn<() => Promise<number>>>;
let fetchTags: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  retryConnection = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  fetchTabs = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  fetchNotes = vi.fn<(tabId?: string) => Promise<void>>().mockResolvedValue(undefined);
  syncDrafts = vi.fn<() => Promise<number>>().mockResolvedValue(0);
  fetchTags = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  useAuthStore.setState({ isAuthenticated: true, retryConnection });
  useNoteStore.setState({ fetchTabs, fetchNotes, syncDrafts, activeTabId: "t1" });
  useTagStore.setState({ fetchTags });
  useConnectivityStore.setState({ isOffline: true });
});

describe("ConnectivityNotice", () => {
  it("tells the user the app is offline and showing what is saved", () => {
    render(<ConnectivityNotice />);

    expect(screen.getByRole("status")).toHaveTextContent("Sin conexión");
    expect(screen.getByRole("status")).toHaveTextContent("mostrando lo guardado en este dispositivo");
  });

  it("shows nothing while online or signed out", () => {
    useConnectivityStore.setState({ isOffline: false });
    const { rerender } = render(<ConnectivityNotice />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    act(() => {
      useConnectivityStore.setState({ isOffline: true });
      useAuthStore.setState({ isAuthenticated: false });
    });
    rerender(<ConnectivityNotice />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("when the device is back online, it checks the session and the server again", async () => {
    render(<ConnectivityNotice />);

    await act(async () => { window.dispatchEvent(new Event("online")); });

    expect(retryConnection).toHaveBeenCalled();
    expect(fetchTabs).toHaveBeenCalled();
  });

  it("once the server answers again, it pushes drafts and reloads the shown list", async () => {
    render(<ConnectivityNotice />);

    await act(async () => { useConnectivityStore.setState({ isOffline: false }); });

    expect(syncDrafts).toHaveBeenCalled();
    expect(fetchNotes).toHaveBeenCalledWith("t1");
    expect(fetchTags).toHaveBeenCalled();
  });

  it("does not request data while signed out", async () => {
    useAuthStore.setState({ isAuthenticated: false });
    render(<ConnectivityNotice />);

    await act(async () => { window.dispatchEvent(new Event("online")); });

    expect(fetchTabs).not.toHaveBeenCalled();
  });
});
