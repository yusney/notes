import { forgetOtherAccounts, loadOfflineCache } from "../lib/offlineCache";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { Sidebar } from "../components/layout/Sidebar";
import { MobileShell } from "../components/layout/MobileShell";
import { NoteList } from "../components/notes/NoteList";
import { SearchBar } from "../components/notes/SearchBar";
import { DeleteConfirmDialog } from "../components/notes/DeleteConfirmDialog";
import type { Tab } from "../types";
import { DeleteTabDialog } from "../components/notes/DeleteTabDialog";
import { RenameTabDialog } from "../components/notes/RenameTabDialog";
import { CreateTabDialog } from "../components/CreateTabDialog";
import { TagFilter } from "../components/notes/TagFilter";
import { ActiveFiltersBar } from "../components/notes/ActiveFiltersBar";
import { UndoMoveToast } from "../components/notes/UndoMoveToast";
import { EditorSkeleton } from "../components/editor/EditorSkeleton";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
import { useDraftSync } from "../hooks/useDraftSync";
import { useNoteStore } from "../stores/useNoteStore";
import { useAuthStore } from "../stores/useAuthStore";
import { useTagStore } from "../stores/useTagStore";
import { usePreferencesStore } from "../stores/usePreferencesStore";

// REQ-PERF-06 — NoteEditor + NoteViewer are loaded via React.lazy() so
// the TipTap bundle (~620 KB raw / ~207 KB gzip) only lands when the
// user actually selects a note to edit/view. The chunk cache means
// toggling isEditing true→false→true re-uses the same chunk.
// Pages are named-exported, so use the .then adapter form.
const NoteEditor = lazy(() =>
  import("../components/editor/NoteEditor").then((m) => ({ default: m.NoteEditor }))
);
const NoteViewer = lazy(() =>
  import("../components/editor/NoteViewer").then((m) => ({ default: m.NoteViewer }))
);

// List header and empty text for the desktop list: the favourites view has its own.
function listHeading(favoritesOnly: boolean, spaceName: string | null | undefined): string {
  if (favoritesOnly) return "Favoritas";
  return spaceName ?? "Todas las notas";
}

function listEmptyMessage(favoritesOnly: boolean): string | undefined {
  if (!favoritesOnly) return undefined;
  return "Todavía no marcaste notas como favoritas. Usá la estrella de una nota para marcarla.";
}

function tabNameOf(tabs: Tab[], tabId: string): string | undefined {
  return tabs.find((t) => t.id === tabId)?.name;
}

export function MainLayout() {
  const { user, logout } = useAuthStore();
  const {
    tabs,
    notes,
    activeTabId,
    activeNoteId,
    searchQuery,
    selectedTagIds,
    sortBy,
    isFavoriteOnly,
    isLoading,
    error,
    page,
    pageSize,
    totalCount,
    fetchNotes,
    fetchNote,
    createTab,
    deleteTab,
    updateTab,
    createNote,
    updateNote,
    conflicts,
    resolveConflict,
    moveNoteToTab,
    toggleFavorite,
    exportNotes,
    setActiveTab,
    setActiveNote,
    setSearchQuery,
    setSelectedTagIds,
    setSortBy,
    setFavoriteFilter,
    setPage,
    filteredNotes,
  } = useNoteStore();
  const { tags, fetchTags } = useTagStore();

  const searchRef = useRef<HTMLInputElement>(null);
  const location = useLocation();

  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  // ── Reset active note when arriving at "/" via the in-viewer back button.
  // The viewer navigates to "/" with `replace: true` from
  // NoteViewer.tsx; without this effect the list stays hidden behind the
  // still-open note because activeNoteId persists across routes.
  // We also reset on initial mount so the home shows the list, not the
  // last note the user had open before navigating away.
  //
  // The react-doctor `no-mutable-in-deps` rule flags `location.pathname`
  // as a mutable global — false positive. `useLocation()` subscribes the
  // component to route changes; the effect re-runs whenever the
  // component re-renders because the route changed.
  // eslint-disable-next-line react-doctor/no-mutable-in-deps
  useEffect(() => {
    if (location.pathname === "/") {
      setActiveNote(null);
    }
  }, [location.pathname, setActiveNote]);

  // ── Init: load saved preferences first, then fetch data + tags ─────────────
  // Only run when authenticated — prevents 401 storms on login page
  useEffect(() => {
    if (!isAuthenticated) return;
    // `/notes/:id` is its own route: this layout unmounts while a note is
    // open and mounts again on "back". This user's data is still loaded
    // then: keep the list and the space they were in, and only refresh it.
    const userId = useAuthStore.getState().user?.id;
    const loaded = useNoteStore.getState();
    if (userId && loaded.offlineOwner === userId) {
      // From the first page, like a fresh list: a later page loaded by the
      // infinite scroll would otherwise become the top of the list.
      useNoteStore.setState({ page: 1 });
      void Promise.resolve(loaded.fetchNotes(loaded.activeTabId ?? undefined)).catch(() => undefined);
      return;
    }
    async function init() {
      // ⚠️ Clear stale data from previous users BEFORE fetching new data.
      // useNoteStore.fetchNotes() MERGES existing `notes` with the
      // server response (line ~283 of useNoteStore.ts) — without this
      // reset, notes from a previous user session bleed into the new
      // user's view (e.g. user A had 55 + user B has 48 = 103 visible).
      useNoteStore.setState({
        notes: [],
        visibleNoteIds: [],
        tabs: [],
        activeTabId: null,
        activeNoteId: null,
        page: 1,
        totalPages: 1,
        totalCount: 0,
        searchQuery: "",
        selectedTagIds: [],
        isFavoriteOnly: false,
        offlineNotes: {},
        offlineLists: {},
        listKey: null,
        offlineOwner: null,
        unsyncedNotes: {},
      });
      useTagStore.setState({ tags: [] });
      // Show this user's saved copy at once; the requests below replace it
      // with fresh data, or it stays on screen when there is no network.
      const userId = useAuthStore.getState().user?.id;
      if (userId) {
        const cache = await loadOfflineCache(userId);
        if (cache) {
          await useNoteStore.getState().hydrateOffline(cache);
        } else {
          // A copy of another account must not survive to open offline.
          await forgetOtherAccounts(userId).catch(() => undefined);
          useNoteStore.setState({ offlineOwner: userId });
        }
        // Notes created without network that were not uploaded yet.
        await useNoteStore.getState().restorePending();
      }
      await usePreferencesStore.getState().fetchPreferences();
      const prefs = usePreferencesStore.getState();
      useNoteStore.setState({
        sortBy: prefs.sortBy ?? "creation",
        sortOrder: prefs.sortOrder ?? "desc",
      });
      // Push edits whose save failed last time (kept as local drafts) in
      // the background: a slow connection must not hold up the load. When
      // any draft reached the API, reload the list so it shows them.
      void useNoteStore.getState().syncDrafts()
        .then((pushed) => {
          if (pushed > 0) void useNoteStore.getState().fetchNotes();
        })
        .catch(() => undefined);
      // Now fetch with correct sort preferences
      // fetchTabs and fetchTags are independent — run in parallel
      await Promise.all([
        useNoteStore.getState().fetchTabs(),
        useTagStore.getState().fetchTags(),
      ]);
      // fetchNotes runs after fetchTabs so the active tab is available
      await useNoteStore.getState().fetchNotes();
    }
    init();
  }, [isAuthenticated]);

  useDraftSync(isAuthenticated);

  // Note awaiting delete confirmation. Every delete asks first; the dialog
  // also loads and shows the share-link warning when the note has any.
  const [pendingDelete, setPendingDelete] = useState<{
    noteId: string;
    title: string;
  } | null>(null);

  // Space awaiting delete confirmation: deleting a space always warns,
  // because its notes go to the trash with it.
  const [pendingTabDelete, setPendingTabDelete] = useState<Tab | null>(null);
  const [pendingTabRename, setPendingTabRename] = useState<Tab | null>(null);

  const [isCreateTabDialogOpen, setIsCreateTabDialogOpen] = useState(false);

  const [isEditing, setIsEditing] = useState(false);

  const visibleNotes = filteredNotes();
  // Leer la nota activa desde el array completo del store (no desde filteredNotes)
  // para garantizar que se usa la versión con contenido completo cargada por fetchNote.
  const activeNote = activeNoteId
    ? (notes.find((n) => n.id === activeNoteId) ?? null)
    : null;

  const activeTabName = activeTabId
    ? (tabs.find((t) => t.id === activeTabId)?.name ?? null)
    : null;

  function handleClearFilters() {
    setActiveTab(null);
    setSearchQuery("");
    setSelectedTagIds([]);
    setFavoriteFilter(false);
    fetchNotes();
  }

  async function handleCreateTab() {
    setIsCreateTabDialogOpen(true);
  }

  async function handleCreateTabSubmit(name: string) {
    setIsCreateTabDialogOpen(false);
    await createTab(name);
  }

  async function handleCreateNote() {
    let tabId = activeTabId ?? tabs[0]?.id;
    if (!tabId) {
      const tab = await createTab("General");
      tabId = tab.id;
      setActiveTab(tab.id);
    }
    if (!tabId) return;
    await createNote({ title: "Nueva nota", content: "", tabId });
    setIsEditing(true);
  }

  async function handleSelectNote(noteId: string) {
    setActiveNote(noteId);
    setIsEditing(false);
    await fetchNote(noteId);
  }

  async function handleSaveNote(data: { title: string; content: string; tagNames?: string[] }) {
    if (!activeNoteId) return;
    await updateNote(activeNoteId, data);
    if (data.tagNames) await fetchTags();
  }

  async function handleSaveAndExit(data: { title: string; content: string; tagNames?: string[] }) {
    if (!activeNoteId) return;
    await updateNote(activeNoteId, data);
    if (data.tagNames) await fetchTags();
    setIsEditing(false);
  }

  async function handleTagFilterChange(ids: string[]) {
    setSelectedTagIds(ids);
    await fetchNotes(activeTabId ?? undefined);
  }

  async function handleSearchNotes(query: string) {
    setSearchQuery(query);
    await fetchNotes(activeTabId ?? undefined);
  }

  async function handleSortChange(sort: typeof sortBy) {
    setSortBy(sort);
    // Persist the preference
    usePreferencesStore.getState().updatePreferences({ sortBy: sort }).catch(() => {});
    await fetchNotes(activeTabId ?? undefined);
  }

  useKeyboardShortcuts({
    onCreateNote: handleCreateNote,
    onSave: () => { /* auto-save handles this */ },
    onFocusSearch: () => searchRef.current?.focus(),
    onExport: exportNotes,
  });

  // ── DnD wiring ───────────────────────────────────────────────────────
  // PointerSensor for mouse/touch drag; KeyboardSensor for a11y
  // (space to pick up, arrows to navigate, enter to drop, escape to cancel).
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor)
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return; // dropped outside any droppable
    const noteId = String(active.id);
    const destTabId = String(over.id);
    if (!noteId || !destTabId) return;
    // moveNoteToTab now sets the store error and re-throws on PUT failure.
    // Swallow at the call site so we don't get an unhandled rejection in
    // the synthetic event handler; the user already sees the error banner.
    moveNoteToTab(noteId, destTabId).catch(() => {
      /* surfaced via store.error → MainLayout banner */
    });
  }

  function handleDeleteNote(noteId: string) {
    const note = visibleNotes.find((n) => n.id === noteId);
    setPendingDelete({ noteId, title: note?.title ?? "" });
  }

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
      {/*
        Responsive root (REQ-LAY-01):
        - Mobile (<1024px): flex-col → the wide-viewport branch's three panels
          collapse (Sidebar is `hidden lg:flex`, list/main swap to hidden
          on mobile). The new MobileShell subtree (last sibling) carries
          `lg:hidden` so it's invisible at wide-viewport and the only visible
          surface at <1024px. MobileShell contains the AppBar + Outlet
          (rendering MobileNotePage / NewNotePage / MobileSearchPage) +
          BottomNav + SideSheet.
        - Desktop (≥1024px): lg:flex-row → identical 3-column layout to
          pre-PR2 (REQ-WIDE-01 / S9 visual-regression baseline).
          MobileShell subtree is `lg:hidden` and contributes zero pixels
          to the wide viewport.

        PR2 wiring: PR2 also DROPS the FAB (`<FloatingActionButton />`)
        per REQ-LAY-02. The "+" action moves to the BottomNav "Nueva"
        tab inside MobileShell (also reaches the same thumb zone on
        mobile). On wide viewports, the existing "+" inside the list panel
        header stays.
      */}
      <div className="relative flex h-screen flex-col lg:flex-row overflow-hidden bg-surface text-text-primary">
        <div className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-border">
          <Sidebar
            tabs={tabs}
            activeTabId={activeTabId}
            onTabSelect={(id) => {
              setFavoriteFilter(false);
              setActiveTab(id);
              fetchNotes(id);
            }}
            onCreateTab={handleCreateTab}
            onDeleteTab={setPendingTabDelete}
            onRenameTab={setPendingTabRename}
            onCreateNote={handleCreateNote}
            search={<SearchBar onSearch={handleSearchNotes} />}
            onSelectAll={() => {
              setFavoriteFilter(false);
              setActiveTab(null);
              fetchNotes();
            }}
            favoritesActive={isFavoriteOnly}
            onSelectFavorites={() => {
              setFavoriteFilter(true);
              setActiveTab(null);
              fetchNotes();
            }}
            userName={user?.name}
            onLogout={logout}
          />
        </div>

        {/*
          Desktop-only list panel — PR2 removes the activeNote-conditional
          visibility swap. Pre-PR2 the list was `hidden` on mobile when a
          note was active; in PR2 the mobile surface is owned by
          MobileShell (added as a `lg:hidden` sibling below). The wide viewport
          list is hidden on mobile via `hidden lg:flex` and the panel
          takes its full wide-viewport width via `md:w-80`.
        */}
        <div className="hidden lg:flex lg:h-full lg:w-[22rem] lg:min-w-[260px] lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-r lg:border-border lg:bg-surface">
          <div className="px-4 pt-3">
            <TagFilter tags={tags} selectedTagIds={selectedTagIds} onChange={handleTagFilterChange} />
          </div>
          <ActiveFiltersBar
            resultCount={visibleNotes.length}
            activeTabName={activeTabName}
            searchQuery={searchQuery}
            selectedTags={tags.filter((t) => selectedTagIds.includes(t.id))}
            isFavoriteOnly={isFavoriteOnly}
            sortBy={sortBy}
            onClearTab={() => { setActiveTab(null); fetchNotes(); }}
            onClearSearch={() => { setSearchQuery(""); fetchNotes(activeTabId ?? undefined); }}
            onRemoveTag={(tagId) => { handleTagFilterChange(selectedTagIds.filter((id) => id !== tagId)); }}
            onClearFavorites={() => { setFavoriteFilter(false); fetchNotes(activeTabId ?? undefined); }}
            onClearAll={handleClearFilters}
          />
          {error && (
            <div role="alert" className="mx-4 mb-2 border border-danger bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </div>
          )}
          {isLoading && visibleNotes.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-sm text-text-secondary">Cargando notas…</div>
          ) : (
            <NoteList
              notes={visibleNotes}
              tabs={tabs}
              title={listHeading(isFavoriteOnly, activeTabName)}
              count={totalCount}
              emptyMessage={listEmptyMessage(isFavoriteOnly)}
              showSpace={activeTabId === null}
              rowActions
              activeNoteId={activeNoteId}
              onNoteSelect={handleSelectNote}
              onCreateNote={handleCreateNote}
              onDeleteNote={handleDeleteNote}
              onToggleFavorite={toggleFavorite}
              enableDrag={true}
              onMoveToTab={(noteId, tabId) => {
                // Same swallow-and-surface-error pattern as handleDragEnd:
                // the store sets `error` and re-throws; we catch so a failed
                // move from the menu doesn't generate an unhandled rejection
                // in this synthetic event handler.
                moveNoteToTab(noteId, tabId).catch(() => {
                  /* surfaced via store.error → MainLayout banner */
                });
              }}
              searchQuery={searchQuery}
              sortBy={sortBy}
              onSortChange={handleSortChange}
              pagination={{
                page,
                pageSize,
                totalCount,
                onPageChange: (p) => { void setPage(p); },
              }}
            />
          )}
        </div>

        <main className="hidden lg:block md:min-w-0 md:flex-1 md:overflow-hidden md:h-full">
          {activeNote ? (
            <Suspense fallback={<EditorSkeleton />}>
              {isEditing ? (
                <NoteEditor
                  key={activeNote.id}
                  note={activeNote}
                  availableTags={tags}
                  onSave={handleSaveNote}
                  onSaveAndExit={handleSaveAndExit}
                  onCancel={() => setIsEditing(false)}
                  conflict={Boolean(conflicts?.[activeNote.id])}
                  onResolveConflict={(keep) => resolveConflict(activeNote.id, keep)}
                />
              ) : (
                <div data-testid={`editor-${activeNote.id}`} className="h-full">
                  <NoteViewer
                    note={activeNote}
                    onEdit={() => setIsEditing(true)}
                    spaceName={tabNameOf(tabs, activeNote.tabId)}
                    onToggleFavorite={() => { void toggleFavorite(activeNote.id).catch(() => undefined); }}
                  />
                </div>
              )}
            </Suspense>
          ) : (
            <div className="flex h-full items-center justify-center bg-surface p-10 text-text-secondary">
              <div className="max-w-md rounded-2xl border border-border bg-surface-elevated p-8 text-center">
                <h1 className="text-3xl font-semibold tracking-tight text-text-primary">Elegí una nota o empezá una nueva.</h1>
                <p className="mt-3 text-sm leading-6 text-text-secondary">
                  Usá la búsqueda, tags, favoritos y espacios para encontrar contexto rápido sin romper el foco de escritura.
                </p>
                <button
                  type="button"
                  onClick={handleCreateNote}
                  className="mt-6 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                >
                  Empezar nota
                </button>
              </div>
            </div>
          )}
        </main>

        {pendingDelete && (
          <DeleteConfirmDialog
            open
            onClose={() => setPendingDelete(null)}
            noteId={pendingDelete.noteId}
            noteTitle={pendingDelete.title}
          />
        )}

        <DeleteTabDialog
          open={pendingTabDelete !== null}
          tabName={pendingTabDelete?.name ?? ""}
          noteCount={pendingTabDelete?.noteCount ?? 0}
          onConfirm={async () => {
            if (pendingTabDelete) await deleteTab(pendingTabDelete.id);
          }}
          onClose={() => setPendingTabDelete(null)}
        />

        {pendingTabRename && (
          <RenameTabDialog
            key={pendingTabRename.id}
            open
            currentName={pendingTabRename.name}
            onRename={(name) => updateTab(pendingTabRename.id, name)}
            onClose={() => setPendingTabRename(null)}
          />
        )}

        <CreateTabDialog
          open={isCreateTabDialogOpen}
          onClose={() => setIsCreateTabDialogOpen(false)}
          onCreate={handleCreateTabSubmit}
        />

        {/*
          PR2 — Mobile shell subtree (REQ-LAY-01 / shell-redesign-v1).
          Wrapped in `lg:hidden` so it contributes zero pixels at
          wide viewports. Inside, MobileShell owns the AppBar,
          Outlet (mobile drill-down routes), BottomNav, and SideSheet.
          The MobileShell itself also calls `useNoteStore.setState({ activeNoteId: null })`
          on non-home mobile routes so the wide-viewport store-driven
          list↔main swap doesn't fight the mobile single-column.
        */}
        <div className="lg:hidden h-full w-full">
          <MobileShell />
        </div>

        <UndoMoveToast />
      </div>
    </DndContext>
  );
}
