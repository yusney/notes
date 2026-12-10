import { useEffect, useState, type ReactNode } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { AppBar } from "./AppBar";
import { BottomNav } from "./BottomNav";
import { SideSheet } from "./SideSheet";
import { EspaciosSection } from "./EspaciosSection";
import { SearchBar } from "../notes/SearchBar";
import { useNoteStore } from "../../stores/useNoteStore";
import { useMobileSearchStore } from "../../stores/useMobileSearchStore";
import { BackIcon, ChevronDownIcon, MenuIcon } from "../ui/icons";
import { OfflineStrip } from "../OfflineStrip";
import { NoteHeaderActions, NoteHeaderSpace } from "../notes/NoteHeaderActions";

/**
 * Mobile shell — single-column mobile-only chrome that wraps react-router's
 * `<Outlet/>` with the AppBar (top), BottomNav (bottom) and a SideSheet
 * drawer opened from a hamburger trigger.
 *
 * Mount: caller (`MainLayout`) places this inside a `lg:hidden` sibling
 * so the mobile shell only renders at <1024px. MobileShell itself is
 * mount-agnostic — its visibility is decided by the parent.
 *
 * Mobile-only behaviours encoded here:
 *   1. **Hamburger vs. back chevron** — `/` shows a hamburger (opens
 *      SideSheet); every other route shows a back chevron that calls
 *      `navigate(-1)`.
 *   2. **Auto-close on route change** — any `pathname` change forces the
 *      SideSheet closed so navigation + drawer state never go out of
 *      sync.
 *   3. **Store override** — the wide-viewport list↔main split-view is driven
 *      by `useNoteStore.activeNoteId`. On non-home mobile routes we
 *      clear that field so the wide-viewport `<main>` block doesn't fight the
 *      mobile `<Outlet/>`. The reset happens via `useNoteStore.setState`
 *      inside an effect keyed on `pathname`, NOT on `activeNoteId` —
 *      that prevents an infinite loop where clearing triggers a
 *      re-render that re-clears.
 *   4. **Title derivation** — AppBar shows a route-aware title (Notas,
 *      Buscar, Nueva nota, Perfil, Configuración). The `/notes/:id`
 *      route intentionally returns an empty title because the
 *      NoteViewer header below the AppBar already displays the
 *      actual note title — duplicating it as a generic "Nota" was
 *      redundant vertical space on a thumb-driven viewport. This
 *      keeps the shell mount-agnostic while still giving the user
 *      context about which screen they are on.
 *
 * REQ-LAY-01 (wide-viewport-pixel-identical): this component is added as a
 * `lg:hidden` sibling of the existing flex tree in `MainLayout`; the
 * wide-viewport markup (`lg:flex-row`, `lg:flex`, etc.) is untouched.
 */

// Routes that should show the hamburger menu. Note detail routes keep
// the back chevron because they are a drill-down surface; the rest of
// the mobile app stays on the menu-first navigation pattern.
function shouldShowMenu(pathname: string): boolean {
  return isListRoute(pathname) || pathname === "/search" || pathname === "/new" || pathname === "/profile" || pathname === "/settings";
}

/** The note list routes: every note, or only the favourites. */
function isListRoute(pathname: string): boolean {
  return pathname === "/" || pathname === "/favorites";
}

// Route → AppBar title. Kept as a pure helper for easy unit-testing.
//
// `/notes/:id` deliberately returns "" — the NoteViewer header below
// the AppBar already shows the actual note title, so duplicating it as
// a generic "Nota" in the AppBar is redundant vertical space that
// pushes the empty / content area down on a thumb-driven viewport.
// The AppBar still renders the leading slot (back chevron) so the
// user has a clear way out.
//
// `/search` is handled separately below — the AppBar renders the
// SearchBar component (not a string title) in the title slot so the
// search input sits at the same Y position as the hamburger button
// (same flex row), not as a separate row below.
function getMobileTitle(pathname: string): string {
  if (isListRoute(pathname)) return "Notas";
  if (pathname === "/new") return "Nueva nota";
  if (pathname === "/search") return "";
  if (pathname === "/profile") return "Perfil";
  if (pathname === "/settings") return "Configuración";
  if (pathname.startsWith("/notes/")) return "";
  return "";
}

export interface MobileShellProps {
  /**
   * Optional children to render in the main slot. When omitted, the
   * shell renders react-router's `<Outlet/>` so the shell can also be
   * used as a layout route (`<Route element={<MobileShell />}>`).
   *
   * Both modes share the same chrome (AppBar + main + BottomNav +
   * SideSheet) — the slot is just where the page content lives.
   */
  children?: ReactNode;
}

/** The note id in a `/notes/:id` path; a malformed escape is kept as written. */
function noteIdFromPath(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function MobileShell({ children }: MobileShellProps = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [sheetOpen, setSheetOpen] = useState(false);

  // Auto-close the drawer on any URL change. The URL is the source of
  // truth for "where am I" — keeping the sheet open across navigation
  // would feel like the drawer is sticky and broken.
  //
  // The react-doctor `no-mutable-in-deps` rule flags `location.pathname`
  // as a mutable global — false positive. `useLocation()` (line 82)
  // already subscribes the component to location changes; the effect
  // re-runs whenever the component re-renders due to a route change.
  // eslint-disable-next-line react-doctor/no-mutable-in-deps
  useEffect(() => {
    setSheetOpen(false);
  }, [location.pathname]);

  // Mobile/wide-viewport branch coexistence: the wide-viewport split-view uses the
  // store's `activeNoteId` to decide whether to render the list or the
  // viewer. On mobile we don't want that signal — the route IS the
  // source of truth. Resetting on every non-home route keeps the
  // wide-viewport <main> hidden so the mobile <Outlet> owns the viewport.
  // eslint-disable-next-line react-doctor/no-mutable-in-deps
  useEffect(() => {
    if (!isListRoute(location.pathname)) {
      useNoteStore.setState({ activeNoteId: null });
    }
  }, [location.pathname]);

  const showMenu = shouldShowMenu(location.pathname);
  const title = getMobileTitle(location.pathname);
  const isSearchRoute = location.pathname === "/search";
  const openNoteId = location.pathname.startsWith("/notes/")
    ? noteIdFromPath(location.pathname.slice("/notes/".length))
    : null;

  // Reset the mobile search query when the user navigates away from
  // /search so re-entering the route always shows a fresh empty input.
  useEffect(() => {
    if (!isSearchRoute) {
      useMobileSearchStore.getState().resetQuery();
    }
  }, [isSearchRoute]);

  function handleBack() {
    if (location.pathname.startsWith("/notes/")) {
      navigate("/", { replace: true });
      return;
    }
    navigate(-1);
  }

  const leading = showMenu ? (
    <button
      type="button"
      data-testid="mobile-menu-button"
      aria-label="Menú"
      onClick={() => setSheetOpen(true)}
      className="grid size-11 place-items-center rounded text-text-secondary transition-colors hover:bg-surface hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <MenuIcon size={22} />
    </button>
  ) : (
    <button
      type="button"
      data-testid="mobile-back-button"
      aria-label="Volver"
      onClick={handleBack}
      className="grid size-11 place-items-center rounded text-text-secondary transition-colors hover:bg-surface hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <BackIcon size={22} />
    </button>
  );

  return (
    <div
      data-testid="mobile-shell"
      className="lg:hidden flex h-screen flex-col bg-surface text-text-primary"
    >
      <AppBar
        title={
          // On /search, render the SearchBar in the title slot so the
          // search input shares the AppBar's flex row with the hamburger
          // — same Y position, no separate row below that would
          // duplicate the search affordance and read as a misalignment.
          isSearchRoute ? (
            <SearchBar
              onSearch={(q) => useMobileSearchStore.getState().setQuery(q)}
              debounceMs={0}
              variant="appbar"
            />
          ) : isListRoute(location.pathname) ? (
            <SpaceTitle onOpen={() => setSheetOpen(true)} />
          ) : openNoteId ? (
            <NoteHeaderSpace noteId={openNoteId} />
          ) : (
            title
          )
        }
        leading={leading}
        trailing={openNoteId ? <NoteHeaderActions noteId={openNoteId} /> : undefined}
      />
      <OfflineStrip className="mx-4 mt-2" />
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {children !== undefined ? children : <Outlet />}
      </main>
      <BottomNav />
      <SideSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        header={<EspaciosSection onClose={() => setSheetOpen(false)} />}
      />
    </div>
  );
}

/**
 * The list header: which space is shown (or "Todas las notas") and how many
 * notes it holds. Tapping it opens the spaces drawer, the same as the menu.
 */
function SpaceTitle({ onOpen }: { onOpen: () => void }) {
  const spaceName = useNoteStore((s) =>
    s.activeTabId ? (s.tabs.find((t) => t.id === s.activeTabId)?.name ?? null) : null
  );
  const favoritesOnly = useNoteStore((s) => s.isFavoriteOnly);
  const heading = spaceName ?? (favoritesOnly ? "Favoritas" : "Todas las notas");
  // A space with the favourite filter on says so above its name.
  const eyebrow = spaceName ? (favoritesOnly ? "Favoritas del espacio" : "Espacio") : "Notas";
  // Space counts come with the spaces (saved copy included), so they are
  // right before the list request answers; the favourites view only has the
  // list's own total.
  const count = useNoteStore((s) => {
    if (s.isFavoriteOnly || s.tabs.length === 0) return s.totalCount;
    if (s.activeTabId) return s.tabs.find((t) => t.id === s.activeTabId)?.noteCount ?? s.totalCount;
    return s.tabs.reduce((sum, t) => sum + (t.noteCount ?? 0), 0);
  });
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <h1 className="min-w-0">
        <button
          type="button"
          data-testid="mobile-space-title"
          onClick={onOpen}
          aria-label={`${eyebrow}: ${heading}. Cambiar de espacio`}
          className="flex min-h-11 min-w-0 max-w-full flex-col items-start justify-center rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="text-[11px] font-medium leading-tight text-text-secondary">
            {eyebrow}
          </span>
          <span className="flex min-w-0 max-w-full items-center gap-1">
            <span className="truncate text-lg font-bold leading-tight tracking-tight">
              {heading}
            </span>
            <ChevronDownIcon size={16} className="shrink-0 text-text-secondary" />
          </span>
        </button>
      </h1>
      <span className="ml-auto shrink-0 text-xs font-medium text-text-secondary" data-testid="mobile-space-count">
        {count} {count === 1 ? "nota" : "notas"}
      </span>
    </div>
  );
}
