import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ConnectivityNotice } from "./ConnectivityNotice";
import { useConnectivityStore } from "../stores/useConnectivityStore";
import { useAuthStore } from "../stores/useAuthStore";
import { useNoteStore } from "../stores/useNoteStore";
import { useTagStore } from "../stores/useTagStore";

function notice() {
  return (
    <MemoryRouter initialEntries={["/profile"]}>
      <ConnectivityNotice />
    </MemoryRouter>
  );
}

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
    render(notice());

    expect(screen.getByRole("status")).toHaveTextContent("Sin conexión");
    expect(screen.getByRole("status")).toHaveTextContent("mostrando lo guardado en este dispositivo");
  });

  it.each(["/", "/favorites", "/search", "/new", "/notes/n1"])(
    "does not show the floating notice on %s, which has its own inline strip",
    (path) => {
      render(
        <MemoryRouter initialEntries={[path]}>
          <ConnectivityNotice />
        </MemoryRouter>,
      );
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    },
  );

  it("keeps reconnecting (checks session and server) on routes with an inline strip", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <ConnectivityNotice />
      </MemoryRouter>,
    );
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(retryConnection).toHaveBeenCalled();
    expect(fetchTabs).toHaveBeenCalled();
  });

  it("shows nothing while online or signed out", () => {
    useConnectivityStore.setState({ isOffline: false });
    const { rerender } = render(notice());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    act(() => {
      useConnectivityStore.setState({ isOffline: true });
      useAuthStore.setState({ isAuthenticated: false });
    });
    rerender(notice());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("when the device is back online, it checks the session and the server again", async () => {
    render(notice());

    await act(async () => { window.dispatchEvent(new Event("online")); });

    expect(retryConnection).toHaveBeenCalled();
    expect(fetchTabs).toHaveBeenCalled();
  });

  it("once the server answers again, it pushes drafts and reloads the shown list", async () => {
    render(notice());

    await act(async () => { useConnectivityStore.setState({ isOffline: false }); });

    expect(syncDrafts).toHaveBeenCalled();
    expect(fetchNotes).toHaveBeenCalledWith("t1");
    expect(fetchTags).toHaveBeenCalled();
  });

  it("does not request data while signed out", async () => {
    useAuthStore.setState({ isAuthenticated: false });
    render(notice());

    await act(async () => { window.dispatchEvent(new Event("online")); });

    expect(fetchTabs).not.toHaveBeenCalled();
  });
});
