import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { MobileShell } from "./MobileShell";
import { useConnectivityStore } from "../../stores/useConnectivityStore";
import { useAuthStore } from "../../stores/useAuthStore";

/**
 * Tests for MobileShell (PR2 — shell-redesign-v1).
 *
 * MobileShell is the `lg:hidden` sibling inside `MainLayout`'s flex
 * tree. It composes the mobile-only chrome (AppBar + Outlet + BottomNav)
 * and orchestrates the SideSheet drawer via a hamburger trigger. PR2
 * wires the store-override behaviour that keeps the wide viewport
 * list↔main split-view from fighting the mobile single-column.
 */

// Mock the note store so we can observe setState calls without depending on
// the real Zustand instance. The hook supports both `useNoteStore()` and
// `useNoteStore(selector)` (SpaceTitle, NoteHeaderActions, EspaciosSection
// read it with selectors); `storeState` is the single state object behind it,
// and `setStateSpy` records the shell's `useNoteStore.setState` calls.
const { storeState, setStateSpy, DEFAULT_STORE_STATE } = vi.hoisted(() => {
  const DEFAULT_STORE_STATE = {
    activeNoteId: null as string | null,
    tabs: [] as Array<{ id: string; name: string; noteCount?: number }>,
    activeTabId: null as string | null,
    notes: [] as Array<Record<string, unknown>>,
    totalCount: 0,
    isFavoriteOnly: false,
  };
  return {
    DEFAULT_STORE_STATE,
    storeState: { ...DEFAULT_STORE_STATE } as Record<string, unknown>,
    setStateSpy: vi.fn(),
  };
});

vi.mock("../../stores/useNoteStore", () => {
  Object.assign(storeState, {
    setActiveTab: vi.fn(),
    createTab: vi.fn(),
    toggleFavorite: vi.fn(),
    moveNoteToTab: vi.fn(),
  });
  const hook = vi.fn((selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState) : storeState,
  );
  Object.assign(hook, { getState: () => storeState, setState: setStateSpy });
  return { useNoteStore: hook };
});

function renderShell(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <MobileShell />
    </MemoryRouter>,
  );
}

function renderShellWithRoutes(initialPath: string, testId = "child") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route element={<MobileShell />}>
          <Route path="/" element={<div data-testid={testId}>home</div>} />
          <Route path="/notes/:id" element={<div data-testid={testId}>note viewer</div>} />
          <Route path="/new" element={<div data-testid={testId}>new note</div>} />
          <Route path="/search" element={<div data-testid={testId}>search</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("MobileShell (PR2 — shell-redesign-v1)", () => {
  beforeEach(() => {
    Object.assign(storeState, DEFAULT_STORE_STATE, { tabs: [], notes: [] });
    setStateSpy.mockReset();
    useConnectivityStore.setState({ isOffline: false });
    useAuthStore.setState({ isAuthenticated: true });
  });

  it("renders an AppBar + BottomNav inside a `lg:hidden` root", () => {
    const { container } = renderShell("/");
    expect(screen.getByTestId("app-bar")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /navegación principal/i })).toBeInTheDocument();
    const shell = container.querySelector('[data-testid="mobile-shell"]');
    expect(shell).not.toBeNull();
    expect(shell!.className).toMatch(/\blg:hidden\b/);
  });

  it("renders the AppBar + main + BottomNav as direct flex siblings (h-screen flex-col)", () => {
    const { container } = renderShell("/");
    const shell = container.querySelector('[data-testid="mobile-shell"]') as HTMLElement;
    expect(shell).not.toBeNull();
    expect(shell.className).toMatch(/\bh-screen\b/);
    expect(shell.className).toMatch(/\bflex\b/);
    expect(shell.className).toMatch(/\bflex-col\b/);
  });

  it("renders an <Outlet> as the <main> child (route content renders through)", () => {
    renderShellWithRoutes("/", "outlet-child");
    expect(screen.getByTestId("outlet-child")).toHaveTextContent("home");
  });

  it("renders the hamburger button on the / home route", () => {
    renderShell("/");
    expect(screen.getByTestId("mobile-menu-button")).toBeInTheDocument();
  });

  it("renders the hamburger and the space title on /favorites", () => {
    renderShell("/favorites");
    expect(screen.getByTestId("mobile-menu-button")).toBeInTheDocument();
    expect(screen.getByTestId("mobile-space-title")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-back-button")).not.toBeInTheDocument();
  });

  it("the list title is an h1 naming 'Todas las notas' with the total count when no space is active", () => {
    storeState.totalCount = 12;
    renderShell("/");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toContainElement(screen.getByTestId("mobile-space-title"));
    expect(screen.getByTestId("mobile-space-title")).toHaveTextContent("Todas las notas");
    expect(screen.getByTestId("mobile-space-count")).toHaveTextContent("12 notas");
  });

  it("the list title names the active space and singularises a count of 1", () => {
    storeState.tabs = [{ id: "t1", name: "Trabajo" }];
    storeState.activeTabId = "t1";
    storeState.totalCount = 1;
    renderShell("/");
    expect(screen.getByTestId("mobile-space-title")).toHaveTextContent("Trabajo");
    expect(screen.getByTestId("mobile-space-title")).not.toHaveTextContent("Todas las notas");
    expect(screen.getByTestId("mobile-space-count").textContent).toBe("1 nota");
  });

  it("counts from the spaces' note counts, before the list request answers", () => {
    storeState.tabs = [
      { id: "t1", name: "Trabajo", noteCount: 150 },
      { id: "t2", name: "Viajes", noteCount: 2 },
    ];
    storeState.totalCount = 0;
    renderShell("/");
    expect(screen.getByTestId("mobile-space-count")).toHaveTextContent("152 notas");

    cleanup();
    storeState.activeTabId = "t2";
    renderShell("/");
    expect(screen.getByTestId("mobile-space-count")).toHaveTextContent("2 notas");
  });

  it("titles the favourites view 'Favoritas' and counts only the favourites", () => {
    storeState.tabs = [{ id: "t1", name: "Trabajo", noteCount: 150 }];
    storeState.isFavoriteOnly = true;
    storeState.totalCount = 1;
    renderShell("/favorites");
    expect(screen.getByTestId("mobile-space-title")).toHaveTextContent("Favoritas");
    expect(screen.getByTestId("mobile-space-count").textContent).toBe("1 nota");
  });

  it("says the favourite filter is on when a space is chosen in Favoritas", () => {
    storeState.tabs = [{ id: "t1", name: "Trabajo", noteCount: 20 }];
    storeState.activeTabId = "t1";
    storeState.isFavoriteOnly = true;
    storeState.totalCount = 2;
    renderShell("/favorites");
    expect(screen.getByTestId("mobile-space-title")).toHaveTextContent("Favoritas del espacio");
    expect(screen.getByTestId("mobile-space-title")).toHaveTextContent("Trabajo");
    expect(screen.getByTestId("mobile-space-count")).toHaveTextContent("2 notas");
  });

  it("a malformed note link does not break the shell", () => {
    renderShell("/notes/%E0%A4%A");
    expect(screen.getByTestId("mobile-back-button")).toBeInTheDocument();
  });

  it("tapping the space title opens the spaces drawer", async () => {
    const user = userEvent.setup();
    renderShell("/");
    await user.click(screen.getByTestId("mobile-space-title"));
    expect(screen.getByRole("dialog", { name: /menú lateral/i })).toBeInTheDocument();
  });

  it("shows the inline offline strip under the AppBar only when offline and signed in", () => {
    const { unmount } = renderShell("/");
    expect(screen.queryByTestId("offline-strip")).not.toBeInTheDocument();
    unmount();

    useConnectivityStore.setState({ isOffline: true });
    renderShell("/");
    expect(screen.getByTestId("offline-strip")).toHaveTextContent("Sin conexión");
  });

  it("on /notes/:id the AppBar shows the note's space and the note actions", () => {
    storeState.tabs = [{ id: "t1", name: "Trabajo" }];
    storeState.notes = [
      { id: "abc", title: "Mi nota", content: "", tabId: "t1", isFavorite: false, createdAt: "2024-01-01", updatedAt: "2024-01-01" },
    ];
    renderShell("/notes/abc");
    const bar = screen.getByTestId("app-bar");
    expect(bar).toHaveTextContent("Trabajo");
    expect(screen.getByTestId("note-header-favorite")).toBeInTheDocument();
    expect(screen.getByTestId("note-header-share")).toBeInTheDocument();
    expect(screen.getByTestId("note-header-more")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-space-title")).not.toBeInTheDocument();
  });

  it("renders a back chevron on non-home routes (e.g. /notes/:id)", () => {
    renderShell("/notes/abc");
    expect(screen.getByTestId("mobile-back-button")).toBeInTheDocument();
  });

  it("renders the hamburger on /search", () => {
    renderShell("/search");
    expect(screen.getByTestId("mobile-menu-button")).toBeInTheDocument();
  });

  it("renders the hamburger on /new", () => {
    renderShell("/new");
    expect(screen.getByTestId("mobile-menu-button")).toBeInTheDocument();
  });

  it("clicking the hamburger opens the SideSheet (dialog visible)", async () => {
    const user = userEvent.setup();
    renderShell("/");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-menu-button"));
    expect(screen.getByRole("dialog", { name: /menú lateral/i })).toBeInTheDocument();
  });

  it("navigating to a different route auto-closes the open SideSheet", async () => {
    const user = userEvent.setup();
    // Render with a Routes tree so navigation actually changes the URL.
    render(
      <MemoryRouter initialEntries={["/"]}>
        <MobileShell />
        <Routes>
          <Route path="/search" element={<div data-testid="search-page">search</div>} />
        </Routes>
      </MemoryRouter>,
    );
    // Open the sheet
    await user.click(screen.getByTestId("mobile-menu-button"));
    expect(screen.getByRole("dialog", { name: /menú lateral/i })).toBeInTheDocument();
    // Tap the search nav link — that triggers pathname change → sheet closes
    await user.click(screen.getByRole("link", { name: "Buscar" }));
    expect(screen.queryByRole("dialog", { name: /menú lateral/i })).not.toBeInTheDocument();
  });

  it("back chevron on /notes/:id navigates deterministically to /", async () => {
    const user = userEvent.setup();
    let lastPath = "/notes/abc";
    function PathProbe() {
      const loc = useLocation();
      lastPath = loc.pathname;
      return null;
    }
    render(
      <MemoryRouter initialEntries={["/search", "/notes/abc"]} initialIndex={1}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/" element={<div>home</div>} />
            <Route path="/search" element={<div>search</div>} />
            <Route path="/notes/:id" element={<div>note</div>} />
          </Route>
        </Routes>
        <PathProbe />
      </MemoryRouter>,
    );
    expect(lastPath).toBe("/notes/abc");
    await user.click(screen.getByTestId("mobile-back-button"));
    expect(lastPath).toBe("/");
  });

  it("main mobile routes render hamburger instead of back chevron", () => {
    let lastPath = "/search";
    function PathProbe() {
      const loc = useLocation();
      lastPath = loc.pathname;
      return null;
    }
    render(
      <MemoryRouter initialEntries={["/", "/search"]} initialIndex={1}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/" element={<div>home</div>} />
            <Route path="/search" element={<div>search</div>} />
          </Route>
        </Routes>
        <PathProbe />
      </MemoryRouter>,
    );
    expect(lastPath).toBe("/search");
    expect(screen.getByTestId("mobile-menu-button")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-back-button")).not.toBeInTheDocument();
  });

  it.each(["/notes/abc", "/search", "/profile"])("overrides store-driven activeNoteId on %s (Outlet wins)", (path) => {
    // Seed the store with an activeNoteId BEFORE the shell mounts; PR2 must
    // call setState({ activeNoteId: null }) on mount of a non-home route so
    // the wide-viewport list↔main swap doesn't fight the mobile Outlet.
    act(() => {
      renderShell(path);
    });

    // On a non-list route we must have cleared the activeNoteId at least once.
    const calls = setStateSpy.mock.calls;
    const clearedCall = calls.find(
      (c) =>
        typeof c[0] === "object" &&
        c[0] !== null &&
        "activeNoteId" in (c[0] as Record<string, unknown>) &&
        (c[0] as { activeNoteId: unknown }).activeNoteId === null,
    );
    expect(clearedCall, "MobileShell must reset activeNoteId on non-home route").toBeDefined();
  });

  it.each(["/", "/favorites"])("does NOT touch activeNoteId on the list route %s", (path) => {
    act(() => {
      renderShell(path);
    });

    // On a list route we do NOT proactively clear — wide-viewport layout may want to keep
    // its activeNoteId to render the empty state at the same place. (The
    // existing effect in MainLayout already does setActiveNote(null) on /.)
    const calls = setStateSpy.mock.calls;
    const clearedCall = calls.find(
      (c) =>
        typeof c[0] === "object" &&
        c[0] !== null &&
        "activeNoteId" in (c[0] as Record<string, unknown>) &&
        (c[0] as { activeNoteId: unknown }).activeNoteId === null,
    );
    expect(clearedCall).toBeUndefined();
  });
});
