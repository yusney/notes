import { useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { NoteList } from "../components/notes/NoteList";
import { SortSelect } from "../components/notes/SortSelect";
import { StarIcon } from "../components/ui/icons";
import { usePreferencesStore } from "../stores/usePreferencesStore";
import type { SortBy } from "../stores/useNoteStore";
import { EmptyState } from "../components/states/EmptyState";
import { useNoteStore } from "../stores/useNoteStore";

/**
 * MobileHomePage — content for the mobile home route (`/`) on mobile.
 *
 * PR3 hotfix (shell-redesign-v1): before this page existed, the
 * `MobileShell` mounted inside `MainLayout` rendered AppBar +
 * BottomNav + SideSheet but its `<main><Outlet/></main>` slot was
 * empty at `/` because `App.tsx`'s `/` route had no child route to
 * resolve the Outlet. The user saw a blank body between AppBar and
 * BottomNav (verified by `docs/screenshots/v1/pr3-home-with-notes-mobile.png`).
 *
 * This component is the routed content for `/` on mobile — mounted
 * by React Router via `<Outlet/>` from inside `MobileShell`'s
 * `<main>` slot. On wide viewports the same `<MobileShell/>` subtree is
 * present in the React tree but `md:hidden` makes it visually
 * invisible, so this component does not contribute pixels to the
 * wide-viewport layout (REQ-LAY-01 wide-viewport-pixel-identical invariant).
 *
 * Behaviour (matches `MobileSearchPage` / `MobileNotePage` patterns):
 *   - Empty store (`notes.length === 0`) → render `<EmptyState>`
 *     with a single CTA (decisions #2207 — no double-discurso).
 *   - Populated store → render `<NoteList>` filtered by the active
 *     tab and the current sort/search/tag/favorite selections.
 *   - Tapping a note row → `navigate('/notes/:id')` to open the
 *     read-only mobile viewer (the URL is the source of truth on
 *     mobile; we also keep `activeNoteId` in the store in sync so
 *     the wide-viewport branch, if later visible, doesn't fight the
 *     mobile URL).
 *   - Tapping the empty-state CTA → `createNote` with a default
 *     title/content in the active tab (or in a freshly-created
 *     "General" tab if there are none). The BottomNav "Nueva"
 *     entry is the canonical mobile create path; this CTA is
 *     its sibling in the empty body.
 *
 * Why this is a NEW component (not a wrapper around `MobileNotePage`):
 *   `MobileNotePage` resolves `/notes/:id` — it expects a route
 *   param. The mobile home (`/`) has no `:id`. A separate page
 *   keeps each route's contract single-purpose and testable in
 *   isolation.
 */
export function MobileHomePage({ favoritesOnly = false }: { favoritesOnly?: boolean } = {}) {
  const navigate = useNavigate();
  const {
    notes,
    filteredNotes,
    isLoading,
    error,
    activeTabId,
    tabs,
    page,
    totalCount,
    totalPages,
    nextPage,
    createNote,
    createTab,
    setActiveNote,
    offlineOwner,
    sortBy,
    setSortBy,
    isFavoriteOnly,
    setFavoriteFilter,
    fetchNotes,
    toggleFavorite,
    moveNoteToTab,
  } = useNoteStore();

  // `/favorites` and `/` are the same list with the favourite filter on or
  // off: set the store's filter when the route changes. Only then: this page
  // also stays mounted (hidden) on desktop, where the sidebar sets the filter
  // without changing the route.
  const routeApplied = useRef<boolean | null>(null);
  useEffect(() => {
    if (routeApplied.current === favoritesOnly) return;
    routeApplied.current = favoritesOnly;
    if (isFavoriteOnly === favoritesOnly) return;
    setFavoriteFilter(favoritesOnly);
    void fetchNotes(activeTabId ?? undefined).catch(() => undefined);
  }, [favoritesOnly, isFavoriteOnly, setFavoriteFilter, fetchNotes, activeTabId]);

  function handleSortChange(sort: SortBy) {
    setSortBy(sort);
    usePreferencesStore.getState().updatePreferences({ sortBy: sort }).catch(() => {});
    void fetchNotes(activeTabId ?? undefined).catch(() => undefined);
  }

  async function handleCreateNote() {
    // Same logic as the wide-viewport MainLayout.handleCreateNote —
    // pick the active tab, or the first tab, or create "General".
    let tabId = activeTabId ?? tabs[0]?.id ?? null;
    if (!tabId) {
      const tab = await createTab("General");
      tabId = tab.id;
    }
    if (!tabId) return;
    const note = await createNote({ title: "Nueva nota", content: "", tabId });
    setActiveNote(note.id);
    navigate(`/notes/${note.id}`);
  }

  function handleSelectNote(noteId: string) {
    // Mirror the URL into the store so the wide-viewport branch (if
    // visible at >= md, e.g. window resize / Tauri installed client) sees
    // the same active note. On mobile this just keeps state
    // consistent across layout switches.
    setActiveNote(noteId);
    navigate(`/notes/${noteId}`);
  }

  // Infinite-scroll gate. We only fire when:
  //   - we have notes to show
  //   - the store still has more pages
  //   - we're not already loading the next page
  //   - we're not in the middle of the initial fetch (isLoading is the
  //     initial mount; the subsequent re-fetches triggered by setPage
  //     leave isLoading=false because they update `page` then refetch —
  //     see useNoteStore.fetchNotes which only sets isLoading=true once
  //     per call). The store doesn't track a separate "isLoadingMore"
  //     flag; we derive it from `isLoading` + `page > 1` OR from the
  //     re-render timing. For simplicity we gate on `isLoading` only
  //     when we're past the first page.
  const hasMore = totalCount > 0 && page < totalPages;
  const isLoadingMore = isLoading && page > 1;

  // Loading state: brief inline message (the same copy as the
  // wide-viewport list panel).
  // Only while there is nothing to show: notes from the offline copy stay
  // on screen while fresh ones load.
  // Until the user's saved copy was opened (no owner yet) an empty store
  // does not mean there are no notes: never offer "Crear nota" then.
  if (notes.length === 0 && (isLoading || !offlineOwner)) {
    return (
      <div
        data-testid="home-loading"
        className="flex h-full w-full items-center justify-center text-sm text-text-secondary"
      >
        Cargando notas…
      </div>
    );
  }

  // Error state: inline alert — mirrors the wide-viewport banner copy.
  if (error) {
    return (
      <div
        role="alert"
        data-testid="home-error"
        className="mx-4 mt-4 border border-danger bg-danger/10 px-3 py-2 text-xs text-danger"
      >
        {error}
      </div>
    );
  }

  // Empty state: single CTA per decisions #2207 (the favourites view keeps
  // its filter bar so the user can go back to every note).
  if (notes.length === 0 && !favoritesOnly) {
    return <EmptyState onCreate={() => { void handleCreateNote(); }} />;
  }

  // Long press opens the action sheet (favourite, move, share, delete); the
  // rows themselves carry no buttons. The space is named on each card only
  // when the list mixes spaces.
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 pb-2 pt-3">
        <FilterChip to="/" active={!favoritesOnly}>Todas</FilterChip>
        <FilterChip to="/favorites" active={favoritesOnly}>
          <StarIcon size={14} strokeWidth={2} filled={favoritesOnly} />
          Favoritas
        </FilterChip>
        <div className="flex-1" />
        <SortSelect value={sortBy} onChange={handleSortChange} />
      </div>
      {favoritesOnly && notes.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-text-secondary">
          Todavía no marcaste notas como favoritas. Mantené presionada una nota para marcarla.
        </p>
      ) : (
        <NoteList
          notes={filteredNotes()}
          tabs={tabs}
          activeNoteId={null}
          variant="cards"
          showSpace={activeTabId === null}
          onNoteSelect={handleSelectNote}
          onCreateNote={() => { void handleCreateNote(); }}
          onToggleFavorite={(id) => { void toggleFavorite(id).catch(() => undefined); }}
          onMoveToTab={(id, tabId) => { moveNoteToTab(id, tabId).catch(() => undefined); }}
          infiniteScroll
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          onLoadMore={() => { void nextPage(); }}
        />
      )}
    </div>
  );
}

/** "Todas" / "Favoritas" switch: a link styled as a pill. */
function FilterChip({ to, active, children }: { to: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      replace
      aria-current={active ? "page" : undefined}
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        active
          ? "bg-text-primary font-semibold text-surface"
          : "border border-border bg-surface-elevated font-medium text-text-secondary hover:text-text-primary"
      }`}
    >
      {children}
    </Link>
  );
}
