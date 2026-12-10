import { create } from "zustand";
import { previewText } from "../lib/notePreview";
import type { Note, Tab } from "../types";
import { apiClient, ApiClientError, NetworkError } from "../api/client";
import { deleteDraft, loadDraft, loadDrafts, patchDraft, saveDraft, savePendingChange, setDraftsOwner, stepSent, textSent, type DraftInput, type NoteDraft } from "../lib/noteDrafts";
import { newNoteId } from "../lib/newId";
import { useConnectivityStore } from "./useConnectivityStore";
import type { OfflineCache } from "../lib/offlineCache";

const SORT_BY = {
  Creation: "creation",
  Modification: "modification",
  Alphabetical: "alphabetical",
} as const;

const SORT_ORDER = {
  Asc: "asc",
  Desc: "desc",
} as const;

export type SortBy = (typeof SORT_BY)[keyof typeof SORT_BY];
export type SortOrder = (typeof SORT_ORDER)[keyof typeof SORT_ORDER];

const PAGE_SIZE_DEFAULT = 10;

/**
 * Monotonic fetch sequence token — protects against stale-response
 * races. Every `fetchNotes` call captures `++fetchSeq` before the API
 * round-trip; if a newer fetch has started by the time the response
 * arrives, the older one bails out before writing state. This prevents
 * rapid tab switches / page changes from letting an older fetch
 * overwrite the current tab's notes (audit #2308).
 */
let fetchSeq = 0;

interface EntityCreatedResponse {
  id: string;
}

/** POST /api/notes: `created` is false when a note with the sent id existed. */
interface NoteCreatedResponse extends EntityCreatedResponse {
  version?: number;
  created?: boolean;
}

interface ApiTagDto {
  id: string;
  name: string;
}

interface ApiNoteDto {
  id: string;
  tabId: string;
  title: string;
  content?: string;
  language?: string;
  createdAt: string;
  updatedAt: string | null;
  tags?: ApiTagDto[];
  isFavorite?: boolean;
  favoritedAt?: string | null;
  version?: number;
  /** Plain-text start of the body; list items carry it instead of `content`. */
  excerpt?: string;
}

interface ApiPagedNotesResponse {
  items: ApiNoteDto[];
  totalCount: number;
  page: number;
  pageSize: number;
}

interface ApiFavoriteResponse {
  id: string;
  isFavorite: boolean;
  favoritedAt: string | null;
}

function normalizeNote(note: ApiNoteDto, fallback?: Note): Note {
  const fallbackTags = fallback?.tags ?? [];

  return {
    id: note.id,
    tabId: note.tabId,
    title: note.title,
    content: note.content ?? fallback?.content ?? "",
    excerpt: note.excerpt ?? (note.content !== undefined ? previewText(note.content) : fallback?.excerpt),
    // The version belongs to the content it came with: a list item has no
    // content, so it must not move the version of the content held here
    // (an edit of that older content would then look current to the API).
    version: note.content !== undefined ? note.version : (fallback?.version ?? note.version),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    tags: (note.tags ?? fallbackTags).map((tag) => ({
      id: tag.id,
      name: tag.name,
      userId: fallbackTags.find((fallbackTag) => fallbackTag.id === tag.id)?.userId ?? "",
      createdAt: fallbackTags.find((fallbackTag) => fallbackTag.id === tag.id)?.createdAt ?? "",
    })),
    isFavorite: note.isFavorite ?? fallback?.isFavorite ?? false,
    favoritedAt: note.favoritedAt ?? fallback?.favoritedAt ?? null,
  };
}

function normalizePagedResponse(
  response: ApiNoteDto[] | ApiPagedNotesResponse,
  fallbackPageSize: number
): { items: ApiNoteDto[]; totalCount: number; page: number; pageSize: number } {
  if (Array.isArray(response)) {
    return {
      items: response,
      totalCount: response.length,
      page: 1,
      pageSize: fallbackPageSize,
    };
  }
  return response;
}

function normalizeNotesResponse(response: ApiNoteDto[] | ApiPagedNotesResponse, existingNotes: Note[]): Note[] {
  const items = Array.isArray(response) ? response : response.items;
  return items.map((note) => normalizeNote(note, existingNotes.find((existing) => existing.id === note.id)));
}

function toApiSortBy(sortBy: SortBy): string {
  if (sortBy === SORT_BY.Modification) return "UpdatedAt";
  if (sortBy === SORT_BY.Alphabetical) return "Title";
  return "CreatedAt";
}

function toApiSortOrder(sortOrder: SortOrder): string {
  return sortOrder === SORT_ORDER.Asc ? "Asc" : "Desc";
}

/** What a note save sends: also what a conflict keeps as "mine". */
export interface NoteEdit {
  title: string;
  content: string;
  tagNames: string[];
}

/** A save the API rejected because the note changed on another device. */
export interface NoteConflict {
  /** The latest edit made on this device (not saved). */
  mine: NoteEdit;
  /** The note as stored on the server. */
  theirs: Note;
  /** Version "mine" was edited from (kept with its local draft). */
  base?: number;
  /** The copy of the losing version was already created (a retry must not make another). */
  copied?: boolean;
}

/**
 * Thrown by updateNote when the note changed elsewhere since this device
 * loaded it, and while that conflict is unresolved. Nothing was saved; the
 * edit is kept in `conflicts` until resolveConflict runs.
 */
export class NoteConflictError extends Error {
  constructor(public readonly noteId: string) {
    super("The note changed on another device.");
    this.name = "NoteConflictError";
  }
}

interface ApiConflictBody {
  current?: ApiNoteDto;
}

function conflictCurrent(err: unknown): Note | null {
  if (!(err instanceof ApiClientError) || err.statusCode !== 409) return null;
  const current = (err.body as ApiConflictBody | undefined)?.current;
  return current ? normalizeNote(current) : null;
}

interface NoteStore {
  tabs: Tab[];
  notes: Note[];
  visibleNoteIds: string[];
  activeTabId: string | null;
  activeNoteId: string | null;
  /** Unresolved edit conflicts by note id (see NoteConflictError). */
  conflicts: Record<string, NoteConflict>;
  /**
   * Offline copy: every note seen (with its content once opened) and, per
   * list ("all" or a space id), the ids last loaded in it. Kept up to date
   * from what the API returns, saved by OfflineCacheSync, and used when the
   * API cannot be reached.
   */
  offlineNotes: Record<string, Note>;
  offlineLists: Record<string, string[]>;
  /** The list the shown notes belong to, when it is a plain (unfiltered) list. */
  listKey: string | null;
  /** User whose offline copy is loaded; nothing is saved until it is set. */
  offlineOwner: string | null;
  /**
   * Notes created on this device that the server does not have yet, by id
   * (kept in the vault as drafts with `pendingCreate`, uploaded by syncDrafts).
   */
  unsyncedNotes: Record<string, Note>;
  searchQuery: string;
  selectedTagIds: string[];
  sortBy: SortBy;
  sortOrder: SortOrder;
  isFavoriteOnly: boolean;
  isLoading: boolean;
  error: string | null;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;

  // Undo move toast
  lastMove: { noteId: string; sourceTabId: string; destTabName: string } | null;

  // Tab actions
  fetchTabs: () => Promise<void>;
  createTab: (name: string) => Promise<Tab>;
  updateTab: (id: string, name: string) => Promise<void>;
  deleteTab: (id: string) => Promise<void>;
  setActiveTab: (tabId: string | null) => void;

  /** Shows the saved copy (with pending drafts on top) while fresh data loads. */
  hydrateOffline: (cache: OfflineCache) => Promise<void>;
  /**
   * Replaces the offline copy in memory with a freshly synced one (pending
   * drafts on top), without touching what is on screen.
   */
  refreshOffline: (cache: OfflineCache) => Promise<void>;
  /** Brings back notes created without network that were not uploaded yet. */
  restorePending: () => Promise<void>;

  // Note actions
  fetchNotes: (tabId?: string) => Promise<void>;
  createNote: (data: { title: string; content: string; tabId: string }) => Promise<Note>;
  fetchNote: (id: string) => Promise<Note>;
  updateNote: (id: string, data: Partial<Pick<Note, "title" | "content" | "tabId">> & { tagNames?: string[] }) => Promise<void>;
  /**
   * Resolves a conflict without losing either version: "mine" saves this
   * device's edit and keeps the other version as a copy titled
   * "<title> (otra versión)"; "theirs" loads the other version and keeps this
   * device's edit as a copy titled "<title> (mi versión)".
   */
  resolveConflict: (id: string, keep: "mine" | "theirs") => Promise<Note | undefined>;
  /**
   * Pushes notes whose save failed earlier (kept as encrypted local drafts)
   * to the API, and uploads notes created without network with their device
   * id. Runs at app start and when the connection comes back. A draft whose
   * note changed elsewhere meanwhile is not forced over it: it becomes a
   * copy titled "<title> (sin conexión)".
   */
  syncDrafts: () => Promise<number>;
  deleteNote: (id: string) => Promise<void>;
  moveNoteToTab: (noteId: string, tabId: string) => Promise<void>;
  toggleFavorite: (noteId: string) => Promise<void>;
  getShareWarning: (noteId: string) => Promise<{ hasActiveShares: boolean; count: number }>;
  exportNotes: () => Promise<void>;
  setActiveNote: (noteId: string | null) => void;

  // Search
  setSearchQuery: (query: string) => void;
  notesForActiveTab: () => Note[];
  filteredNotes: () => Note[];

  // Tag filter
  setSelectedTagIds: (ids: string[]) => void;
  toggleTagFilter: (id: string) => void;
  clearTagFilters: () => void;

  // Sort & favorite filter
  setSortBy: (sortBy: SortBy) => void;
  setSortOrder: (sortOrder: SortOrder) => void;
  setFavoriteFilter: (isFavoriteOnly: boolean) => void;

  // Pagination
  setPage: (page: number) => Promise<void>;
  nextPage: () => Promise<void>;
  prevPage: () => Promise<void>;
  resetPage: () => void;

  // Undo move
  clearUndo: () => void;
}

/**
 * Returns `tabs` with `delta` added to one tab's note count (never below 0).
 * Counts come from the API; local mutations adjust them so the sidebar and
 * drawer stay right without refetching every tab.
 */
// Single-flight guard for syncDrafts: app start and the `online` event can
// fire together, and two runs would PUT the same draft twice.
let syncInFlight: Promise<number> | null = null;

// Per-note queue for everything that writes a note's server copy or its
// draft (updateNote, syncDrafts). Running them in order per note means a
// slow, failing save can never overwrite or re-draft a newer one.
const noteQueues = new Map<string, Promise<unknown>>();

// Notes deleted on this device. A save that arrives after the delete (the
// open editor flushes its last change when it unmounts) must not write the
// note again. It only counts while the note is out of the store, and goes
// away when the server lists the note again (restored from the trash) or
// the delete fails.
const deletedNoteIds = new Set<string>();

function runForNote<T>(noteId: string, task: () => Promise<T>): Promise<T> {
  const previous = noteQueues.get(noteId) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.catch(() => undefined);
  noteQueues.set(noteId, tail);
  void tail.then(() => {
    if (noteQueues.get(noteId) === tail) noteQueues.delete(noteId);
  });
  return run;
}

// updateNote result for an edit of a note not uploaded yet.
const KEPT_ON_DEVICE = Symbol("kept-on-device");

// A sync asked for while one runs (an edit of a note not uploaded yet) runs
// again once the current one ends, so that edit is not left behind.
let syncRequested = false;

/** Saves a draft as belonging to the signed-in user. */
function keepDraft(get: () => NoteStore, id: string, draft: DraftInput): Promise<void> {
  return saveDraft(id, { ...draft, ownerId: draft.ownerId ?? get().offlineOwner ?? undefined });
}

/**
 * Whether a draft belongs to the signed-in user. Drafts survive a session
 * that expires; another account signing in on the device must never see or
 * send them. Drafts from older app versions have no owner.
 */
function isMine(get: () => NoteStore, draft: NoteDraft): boolean {
  if (!draft.ownerId) return true;
  // Until the signed-in account is known, no account's draft is sent.
  const owner = get().offlineOwner;
  return owner !== null && draft.ownerId === owner;
}

/** No answer, or the server failed: worth keeping the change and retrying. */
function isUnreachable(err: unknown): boolean {
  return err instanceof NetworkError || (err instanceof ApiClientError && err.statusCode >= 500);
}

/** A note created on this device, before the server has it. */
function localNote(id: string, data: { title: string; content: string; tabId: string }, createdAt: string, version?: number): Note {
  return { id, tabId: data.tabId, title: data.title, content: data.content, createdAt, updatedAt: null, tags: [], version };
}

/**
 * Uploads a note created without network with its device id. If its space
 * was deleted meanwhile (400), it goes to the first space instead.
 */
async function uploadCreate(
  get: () => NoteStore,
  id: string,
  draft: NoteDraft,
): Promise<{ created: boolean; version: number; tabId: string }> {
  const post = (tabId: string) =>
    apiClient.post<NoteCreatedResponse>("/api/notes", {
      id, tabId, title: draft.title, content: draft.content, tagNames: draft.tagNames, language: "markdown",
    });
  let tabId = draft.pendingCreate!.tabId;
  let response: NoteCreatedResponse;
  try {
    response = await post(tabId);
  } catch (err) {
    if (!(err instanceof ApiClientError && err.statusCode === 400)) throw err;
    // The saved spaces may be out of date: check the current ones before
    // deciding the note's space is gone (quietly: this runs in the background).
    let tabs = get().tabs;
    if (tabs.some((t) => t.id === tabId)) tabs = await apiClient.get<Tab[]>("/api/tabs").catch(() => tabs);
    const fallback = tabs.find((t) => t.id !== tabId)?.id;
    if (tabs.some((t) => t.id === tabId) || !fallback) throw err;
    tabId = fallback;
    response = await post(tabId);
  }
  return { created: response.created !== false, version: response.version ?? 1, tabId };
}

/**
 * Creates a note holding one side of a conflict, next to the original and
 * without opening it. Returns the created note.
 */
async function createCopy(
  set: (fn: (s: NoteStore) => Partial<NoteStore>) => void,
  data: { tabId: string; title: string; content: string; tagNames: string[] },
): Promise<Note> {
  const { id } = await apiClient.post<EntityCreatedResponse>("/api/notes", { ...data, language: "markdown" });
  // The copy exists once the POST succeeded: a failed reload must not make
  // the caller retry and create it twice, so fall back to what was sent.
  const note = await apiClient
    .get<ApiNoteDto>(`/api/notes/${id}`)
    .then((dto) => normalizeNote(dto))
    .catch((): Note => ({
      id, tabId: data.tabId, title: data.title, content: data.content,
      createdAt: new Date().toISOString(), updatedAt: null, tags: [], version: 1,
    }));
  set((s) => ({
    notes: [...s.notes.filter((n) => n.id !== note.id), note],
    visibleNoteIds: [note.id, ...s.visibleNoteIds.filter((existingId) => existingId !== note.id)],
    tabs: adjustTabCount(s.tabs, data.tabId, 1),
    totalCount: s.totalCount + 1,
    totalPages: Math.max(1, Math.ceil((s.totalCount + 1) / s.pageSize)),
  }));
  return note;
}

/**
 * The copy's notes with the changes still pending on this device on top:
 * what was typed, the space it was moved to and its favorite. Notes deleted
 * here and not on the server yet are left out.
 */
async function withDrafts(cache: OfflineCache): Promise<Record<string, Note>> {
  const drafts = await loadDrafts().catch(() => ({}) as Awaited<ReturnType<typeof loadDrafts>>);
  const offlineNotes: Record<string, Note> = {};
  for (const [id, cached] of Object.entries(cache.notes)) {
    const found = drafts[id];
    // The copy is this account's; so must be any draft laid over it.
    const draft = found && (!found.ownerId || found.ownerId === cache.userId) ? found : undefined;
    if (!draft) {
      offlineNotes[id] = cached;
      continue;
    }
    if (draft.pendingDelete) continue;
    // A pending change is newer than the copy: show it.
    offlineNotes[id] = {
      ...cached,
      ...(draft.textUnchanged ? {} : { title: draft.title, content: draft.content }),
      ...(draft.pendingMove ? { tabId: draft.pendingMove.tabId } : {}),
      ...(draft.pendingFavorite ?? {}),
    };
  }
  return offlineNotes;
}

/** The copy's space counts with the pending deletions and moves applied. */
function spaceCounts(tabs: Tab[], cache: OfflineCache, changed: Record<string, Note>, deleted: Set<string>): Tab[] {
  let counted = tabs;
  for (const id of deleted) counted = adjustTabCount(counted, cache.notes[id]?.tabId, -1);
  for (const [id, note] of Object.entries(changed)) {
    const from = cache.notes[id]?.tabId;
    if (from && from !== note.tabId) counted = adjustTabCount(adjustTabCount(counted, from, -1), note.tabId, 1);
  }
  return counted;
}

/** The note's text as a pending change keeps it (its server version). */
function currentText(note: Note) {
  return { title: note.title, content: note.content, tagNames: note.tags.map((t) => t.name), baseVersion: note.version };
}

/** The offline copy without one note (deleted). */
function forgetOffline(s: Pick<NoteStore, "offlineNotes" | "offlineLists">, id: string) {
  const { [id]: _forgotten, ...offlineNotes } = s.offlineNotes;
  const offlineLists = Object.fromEntries(
    Object.entries(s.offlineLists).map(([key, ids]) => [key, ids.filter((listed) => listed !== id)]),
  );
  return { offlineNotes, offlineLists };
}

/**
 * The list to show when the API cannot be reached: the space's last loaded
 * list from the offline copy or, if it was never loaded, its saved notes.
 */
function offlineList(s: NoteStore, tabId: string | undefined): Partial<NoteStore> {
  const pool: Record<string, Note> = { ...s.offlineNotes };
  for (const n of s.notes) pool[n.id] ??= n;
  const key = tabId ?? "all";
  const saved = (s.offlineLists[key] ?? Object.values(pool).filter((n) => !tabId || n.tabId === tabId).map((n) => n.id))
    .filter((id) => id in pool);
  // Notes created on this device since the list was saved go first.
  const pending = Object.values(s.unsyncedNotes)
    .filter((n) => (!tabId || n.tabId === tabId) && !saved.includes(n.id));
  for (const n of pending) pool[n.id] = n;
  const ids = [...pending.map((n) => n.id), ...saved];
  return {
    notes: Object.values(pool),
    visibleNoteIds: ids,
    listKey: null,
    isLoading: false,
    error: null,
    page: 1,
    totalCount: ids.length,
    totalPages: 1,
  };
}

/**
 * Merges a note as shown into its offline copy. A note without content (list
 * items have none) keeps the saved content together with the version that
 * content belongs to.
 */
function mergeOfflineNote(saved: Note | undefined, shown: Note): Note {
  if (shown.content || !saved?.content) return shown;
  return { ...shown, content: saved.content, version: saved.version };
}

function adjustTabCount(tabs: Tab[], tabId: string | undefined, delta: number): Tab[] {
  if (!tabId) return tabs;
  return tabs.map((t) =>
    t.id === tabId ? { ...t, noteCount: Math.max(0, (t.noteCount ?? 0) + delta) } : t,
  );
}

/**
 * Sends a note's pending move and favorite (after its text, if any) and
 * forgets each once the server has it. A note gone from the server drops
 * them; without network they stay for the next sync. Resolves whether
 * everything was sent.
 */
async function sendMoveAndFavorite(id: string, draft: NoteDraft): Promise<boolean> {
  try {
    if (draft.pendingMove) {
      try {
        await apiClient.put(`/api/notes/${id}/tab`, { tabId: draft.pendingMove.tabId });
      } catch (err) {
        // 404 is also the answer when the space was deleted elsewhere: the
        // move is dropped and the rest still goes (a gone note fails next).
        if (!(err instanceof ApiClientError && err.statusCode === 404)) throw err;
      }
      await stepSent(id, { pendingMove: draft.pendingMove });
    }
    if (draft.pendingFavorite) {
      await apiClient.put(`/api/notes/${id}/favorite`, { isFavorite: draft.pendingFavorite.isFavorite });
      await stepSent(id, { pendingFavorite: draft.pendingFavorite });
    }
  } catch (err) {
    if (err instanceof ApiClientError && (err.statusCode === 404 || err.statusCode === 403)) {
      await deleteDraft(id).catch(() => undefined);
      return true;
    }
    return false;
  }
  return true;
}

export const useNoteStore = create<NoteStore>((set, get) => ({
  tabs: [],
  notes: [],
  visibleNoteIds: [],
  activeTabId: null,
  activeNoteId: null,
  conflicts: {},
  offlineNotes: {},
  offlineLists: {},
  listKey: null,
  offlineOwner: null,
  unsyncedNotes: {},
  searchQuery: "",
  selectedTagIds: [],
  sortBy: "creation",
  sortOrder: "desc",
  isFavoriteOnly: false,
  isLoading: false,
  error: null,
  page: 1,
  pageSize: PAGE_SIZE_DEFAULT,
  totalCount: 0,
  totalPages: 1,
  lastMove: null,

  hydrateOffline: async (cache) => {
    // The copy shows at once; pending drafts (in the vault, slow to open on
    // a cold start) are laid on top once they are read.
    set({
      tabs: cache.tabs,
      offlineNotes: cache.notes,
      offlineLists: cache.lists,
      notes: Object.values(cache.notes),
      visibleNoteIds: (cache.lists.all ?? []).filter((id) => id in cache.notes),
      listKey: null,
      offlineOwner: cache.userId,
    });
    const typed = await withDrafts(cache);
    const changed: Record<string, Note> = {};
    for (const [id, note] of Object.entries(typed)) if (note !== cache.notes[id]) changed[id] = note;
    const deleted = new Set(Object.keys(cache.notes).filter((id) => !(id in typed)));
    if ((Object.keys(changed).length === 0 && deleted.size === 0) || get().offlineOwner !== cache.userId) return;
    set((s) => ({
      offlineNotes: Object.fromEntries(
        Object.entries({ ...s.offlineNotes, ...changed }).filter(([id]) => !deleted.has(id)),
      ),
      // Only notes still shown from the copy: fresher data replaced the rest.
      notes: s.notes.flatMap((n) => {
        if (n !== cache.notes[n.id]) return [n];
        return deleted.has(n.id) ? [] : [changed[n.id] ?? n];
      }),
      visibleNoteIds: s.visibleNoteIds.filter((id) => !deleted.has(id)),
      // Counts still from the copy: a note deleted or moved here moves with it.
      tabs: s.tabs !== cache.tabs ? s.tabs : spaceCounts(s.tabs, cache, changed, deleted),
    }));
  },

  refreshOffline: async (cache) => {
    const offlineNotes = await withDrafts(cache);
    if (get().offlineOwner !== cache.userId) return;
    set({ offlineNotes, offlineLists: cache.lists });
  },

  restorePending: async () => {
    const drafts = await loadDrafts().catch(() => ({}) as Awaited<ReturnType<typeof loadDrafts>>);
    const pending: Record<string, Note> = {};
    for (const [id, draft] of Object.entries(drafts)) {
      if (draft.pendingCreate && !draft.pendingDelete && isMine(get, draft)) {
        pending[id] = localNote(id, { ...draft, tabId: draft.pendingCreate.tabId }, draft.pendingCreate.createdAt);
      }
    }
    if (Object.keys(pending).length === 0) return;
    set((s) => {
      const notes = [...Object.values(pending), ...s.notes.filter((n) => !(n.id in pending))];
      const offlineLists = { ...s.offlineLists };
      for (const n of Object.values(pending)) {
        for (const key of ["all", n.tabId]) {
          const ids = offlineLists[key] ?? notes.filter((m) => key === "all" || m.tabId === key).map((m) => m.id);
          offlineLists[key] = [n.id, ...ids.filter((listed) => listed !== n.id)];
        }
      }
      const shown = Object.values(pending)
        .filter((n) => !s.activeTabId || n.tabId === s.activeTabId)
        .map((n) => n.id)
        .filter((id) => !s.visibleNoteIds.includes(id));
      return {
        unsyncedNotes: { ...s.unsyncedNotes, ...pending },
        notes,
        offlineLists,
        visibleNoteIds: [...shown, ...s.visibleNoteIds],
      };
    });
  },

  fetchTabs: async () => {
    set({ isLoading: true, error: null });
    try {
      const tabs = await apiClient.get<Tab[]>("/api/tabs");
      // The server does not count notes created here and not uploaded yet.
      const pending = Object.values(get().unsyncedNotes);
      set({
        tabs: tabs.map((t) => {
          const extra = pending.filter((n) => n.tabId === t.id).length;
          return extra ? { ...t, noteCount: (t.noteCount ?? 0) + extra } : t;
        }),
        isLoading: false,
      });
    } catch (err) {
      // Without network the saved spaces stay on screen.
      if (err instanceof NetworkError) set({ isLoading: false });
      else set({ isLoading: false, error: "Error al cargar tabs" });
    }
  },

  createTab: async (name) => {
    const { id } = await apiClient.post<EntityCreatedResponse>("/api/tabs", { name });
    const tab: Tab = {
      id,
      name,
      noteCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: null,
    };
    set((s) => ({ tabs: [...s.tabs, tab] }));
    return tab;
  },

  updateTab: async (id, name) => {
    const trimmed = name.trim();
    await apiClient.put<null>(`/api/tabs/${id}`, { name: trimmed });
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, name: trimmed } : t)) }));
  },

  deleteTab: async (id) => {
    await apiClient.delete(`/api/tabs/${id}`);
    set((s) => ({
      tabs: s.tabs.filter((t) => t.id !== id),
      notes: s.notes.filter((n) => n.tabId !== id),
      visibleNoteIds: s.visibleNoteIds.filter(
        (visibleId) => s.notes.find((note) => note.id === visibleId)?.tabId !== id
      ),
      activeTabId: s.activeTabId === id ? null : s.activeTabId,
    }));
  },

  setActiveTab: (tabId) => {
    // Idempotent: tapping the already-active tab is a no-op so a repeat
    // tap from the drawer doesn't churn pagination state. See
    // REQ-TAB-04 "Tapping the active tab is idempotent".
    if (get().activeTabId === tabId) return;
    set({ activeTabId: tabId, activeNoteId: null, page: 1, visibleNoteIds: [], listKey: null });
    // Re-fetch notes for the newly selected tab. Without this the
    // accumulated `notes` array still holds the previous tab's rows
    // and `filteredNotes()` returns stale data (or empty results if
    // the backend filters by tab server-side and the previous fetch
    // only covered one tab). The fire-and-forget `void` is intentional
    // — callers don't need to await the round-trip before continuing.
    void get().fetchNotes(tabId ?? undefined);
  },

  fetchNotes: async (tabId) => {
    set({ isLoading: true, error: null });
    // Capture this fetch's sequence. If a newer fetch starts while the
    // API call is in flight, our response is stale and we bail out
    // before committing state (audit #2308).
    const mySeq = ++fetchSeq;
    try {
      const params = new URLSearchParams();
      if (tabId) params.set("tabId", tabId);
      const { selectedTagIds, sortBy, sortOrder, isFavoriteOnly, searchQuery, notes, page, pageSize, visibleNoteIds } = get();
      if (searchQuery.trim()) params.set("query", searchQuery.trim());
      for (const id of selectedTagIds) params.append("tagIds", id);
      params.set("sortBy", toApiSortBy(sortBy));
      params.set("sortOrder", toApiSortOrder(sortOrder));
      if (isFavoriteOnly) params.set("isFavoriteOnly", "true");
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      const query = params.toString();
      const url = query ? `/api/notes?${query}` : "/api/notes";
      // The react-doctor `async-defer-await` rule (false positive) suggests
      // moving the await AFTER the `if (mySeq !== fetchSeq) return` guard.
      // We cannot: the guard's whole purpose is to detect OTHER fetches
      // that started WHILE we awaited this one — moving the await first
      // would defeat the stale-response protection (audit #2308).
      // eslint-disable-next-line react-doctor/async-defer-await
      const response = await apiClient.get<ApiNoteDto[] | ApiPagedNotesResponse>(url);
      const paged = normalizePagedResponse(response, pageSize);
      const fetchedNotes = normalizeNotesResponse(paged, notes);
      const fetchedIds = fetchedNotes.map((note) => note.id);
      const fetchedById = new Map(fetchedNotes.map((note) => [note.id, note]));
      const totalPages = Math.max(1, Math.ceil(paged.totalCount / paged.pageSize));

      // Stale-response guard (audit #2308): if a newer fetch started
      // while we were awaiting, discard this response entirely. Writing
      // a stale fetch's notes/visibleNoteIds would overwrite the current
      // tab/page with the old tab's data.
      if (mySeq !== fetchSeq) return;

      // Infinite-scroll accumulation:
      //   - When the new page's ids don't overlap with visibleNoteIds AND
      //     the requested page is > 1, APPEND the new ids. This is the
      //     "nextPage" case (mobile infinite scroll).
      //   - Otherwise (initial load, filter change, or explicit pagination
      //     navigation), REPLACE the list with just the fetched ids.
      // The dedupe happens via the id set: a page that overlaps with the
      // tail of visibleNoteIds is treated as a refresh, not an append.
      // Listed by the server again (restored from the trash): editable again.
      for (const fetchedId of fetchedIds) deletedNoteIds.delete(fetchedId);
      const existingIds = new Set(visibleNoteIds);
      const allNew = fetchedIds.every((id) => !existingIds.has(id));
      const isAppend = allNew && paged.page > 1;
      const isPlainList = !searchQuery.trim() && selectedTagIds.length === 0 && !isFavoriteOnly;
      // Notes created on this device that the server does not have yet
      // stay in their list until they are uploaded.
      const pending = !isAppend && isPlainList && paged.page === 1
        ? Object.values(get().unsyncedNotes).filter((n) => (!tabId || n.tabId === tabId) && !fetchedById.has(n.id))
        : [];
      const nextVisibleNoteIds = isAppend
        ? [...visibleNoteIds, ...fetchedIds]
        : [...pending.map((n) => n.id), ...fetchedIds];

      set({
        // When replacing (page 1, filter/tab change, refresh), wipe the
        // accumulated notes array and use ONLY the fetched ones. The old
        // merge logic (`...notes.map(...) + ...fetchedNotes.filter(...)`)
        // kept notes from previous sessions/tabs, inflating the count
        // (e.g. user A's 55 + user B's 48 = 103 visible in /search).
        // On append (infinite scroll nextPage), keep accumulating.
        notes: isAppend
          ? [
              ...notes.map((note) => fetchedById.get(note.id) ?? note),
              ...fetchedNotes.filter((note) => !notes.some((existing) => existing.id === note.id)),
            ]
          : [...pending, ...fetchedNotes],
        visibleNoteIds: nextVisibleNoteIds,
        page: paged.page,
        pageSize: paged.pageSize,
        totalCount: paged.totalCount + pending.length,
        totalPages,
        isLoading: false,
        // Only a plain list (no search, tags or favorites filter) is
        // remembered as the list of its space for offline use.
        listKey: isPlainList ? (tabId ?? "all") : null,
      });
    } catch (err) {
      if (mySeq !== fetchSeq) return;
      if (err instanceof NetworkError) {
        set(offlineList(get(), tabId));
        return;
      }
      set({ isLoading: false, error: "Error al cargar notas" });
    }
  },

  createNote: async (data) => {
    // The id is picked here, so a note created without network keeps it
    // when it is uploaded later, and a retried create never duplicates it.
    const id = newNoteId();
    const createdAt = new Date().toISOString();
    let note: Note;
    try {
      const { version } = await apiClient.post<NoteCreatedResponse>("/api/notes", { ...data, id, language: "markdown" });
      // The note exists once the POST succeeded: a failed reload must not
      // fail the create, so fall back to what was sent.
      note = await apiClient
        .get<ApiNoteDto>(`/api/notes/${id}`)
        .then((dto) => normalizeNote(dto))
        .catch(() => localNote(id, data, createdAt, version ?? 1));
    } catch (err) {
      if (!isUnreachable(err)) throw err;
      // Without network: the note lives on the device (in the vault, so
      // closing the app keeps it) until syncDrafts uploads it.
      note = localNote(id, data, createdAt);
      await keepDraft(get, id, {
        title: data.title, content: data.content, tagNames: [], pendingCreate: { tabId: data.tabId, createdAt },
      }).catch(() => {
        throw err;
      });
      set((s) => ({ unsyncedNotes: { ...s.unsyncedNotes, [id]: note } }));
    }
    set((s) => ({
      notes: s.notes.some((existing) => existing.id === note.id)
        ? s.notes.map((existing) => (existing.id === note.id ? note : existing))
        : [...s.notes, note],
      visibleNoteIds: [note.id, ...s.visibleNoteIds.filter((existingId) => existingId !== note.id)],
      activeNoteId: note.id,
      tabs: adjustTabCount(s.tabs, data.tabId, 1),
      // Keep pagination totals in sync so setPage/totalPages next/prev
      // checks use accurate counts (audit #2310).
      totalCount: s.totalCount + 1,
      totalPages: Math.max(1, Math.ceil((s.totalCount + 1) / s.pageSize)),
    }));
    return note;
  },

  fetchNote: async (id) => {
    let note: Note;
    const pending = get().unsyncedNotes[id];
    // Not on the server yet: the device holds the only copy.
    if (pending) note = pending;
    else try {
      note = await apiClient.get<ApiNoteDto>(`/api/notes/${id}`).then((dto) => normalizeNote(dto));
    } catch (err) {
      // Without network a note opened before still opens from the copy.
      const saved = get().notes.find((n) => n.id === id && n.content) ?? get().offlineNotes[id];
      if (!(err instanceof NetworkError) || !saved?.content) throw err;
      note = saved;
    }
    set((s) => ({
      notes: s.notes.some((existing) => existing.id === id)
        ? s.notes.map((existing) => (existing.id === id ? { ...existing, ...note } : existing))
        : [...s.notes, note],
      visibleNoteIds: s.visibleNoteIds.includes(id) ? s.visibleNoteIds : [id, ...s.visibleNoteIds],
      activeNoteId: id,
    }));
    return note;
  },

  updateNote: async (id, data) => {
    const current = get().notes.find((note) => note.id === id);
    if (!current && deletedNoteIds.has(id)) return;
    const payload: NoteEdit = {
      title: data.title ?? current?.title ?? "Nueva nota",
      content: data.content ?? current?.content ?? "",
      tagNames: data.tagNames ?? (current?.tags ?? []).map((t) => t.name),
    };
    // Queued per note with syncDrafts, so an older save that fails late can
    // never write a draft after a newer save already reached the API.
    const savedVersion = await runForNote(id, async (): Promise<number | undefined | typeof KEPT_ON_DEVICE> => {
      if (get().unsyncedNotes[id]) {
        // Not on the server yet: keep the edit with the pending note; the
        // upload sends the latest text.
        await keepDraft(get, id, payload);
        set((s) => ({
          unsyncedNotes: { ...s.unsyncedNotes, [id]: { ...s.unsyncedNotes[id], title: payload.title, content: payload.content } },
          notes: s.notes.map((n) => (n.id === id ? { ...n, title: payload.title, content: payload.content } : n)),
          offlineNotes: s.offlineNotes[id]
            ? { ...s.offlineNotes, [id]: { ...s.offlineNotes[id], title: payload.title, content: payload.content } }
            : s.offlineNotes,
        }));
        return KEPT_ON_DEVICE;
      }
      const open = get().conflicts[id];
      if (open) {
        // Saving now would overwrite the other version: keep the latest
        // edit with the conflict until the user resolves it.
        set((s) => ({ conflicts: { ...s.conflicts, [id]: { ...open, mine: payload } } }));
        // On the device too: closing the app now must not lose the edit. With
        // its outdated base version, syncDrafts turns it into a copy later.
        await keepDraft(get, id, { ...payload, baseVersion: open.base }).catch(() => undefined);
        throw new NoteConflictError(id);
      }
      // Read at run time: an earlier queued save may have moved it.
      const baseVersion = get().notes.find((note) => note.id === id)?.version;
      let response: { version?: number } | null;
      try {
        response = await apiClient.put<{ version?: number } | null>(`/api/notes/${id}`, { ...payload, baseVersion });
      } catch (err) {
        const theirs = conflictCurrent(err);
        if (theirs) {
          set((s) => ({ conflicts: { ...s.conflicts, [id]: { mine: payload, theirs, base: baseVersion } } }));
          await keepDraft(get, id, { ...payload, baseVersion }).catch(() => undefined);
          throw new NoteConflictError(id);
        }
        // Keep the text on the device so closing the app does not lose it;
        // syncDrafts retries later. Best effort: a vault failure must not
        // hide the original save error.
        await keepDraft(get, id, { ...payload, baseVersion }).catch(() => undefined);
        // Until it reaches the API, the note shows the unsaved text, here
        // and in the offline copy.
        set((s) => ({
          notes: s.notes.map((n) => (n.id === id ? { ...n, title: payload.title, content: payload.content } : n)),
          offlineNotes: s.offlineNotes[id]
            ? { ...s.offlineNotes, [id]: { ...s.offlineNotes[id], title: payload.title, content: payload.content } }
            : s.offlineNotes,
        }));
        throw err;
      }
      // A move or favorite still pending stays for the next sync.
      await textSent(id).catch(() => undefined);
      const version = response?.version;
      if (version !== undefined) {
        set((s) => ({
          notes: s.notes.map((n) => (n.id === id ? { ...n, ...payload, tags: n.tags, version } : n)),
        }));
      }
      return version;
    });
    if (savedVersion === KEPT_ON_DEVICE) {
      if (!useConnectivityStore.getState().isOffline) void get().syncDrafts().catch(() => 0);
      return;
    }
    const updated = await apiClient.get<ApiNoteDto>(`/api/notes/${id}`).then((dto) => normalizeNote(dto));
    // A later save of this device, or another device, may have moved the
    // note meanwhile: only take the copy that matches this save.
    const held = get().notes.find((n) => n.id === id)?.version;
    if (savedVersion !== undefined && (updated.version !== savedVersion || held !== savedVersion)) return;
    set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, ...updated } : n)) }));
  },

  resolveConflict: async (id, keep) =>
    runForNote(id, async () => {
      const conflict = get().conflicts[id];
      if (!conflict) return get().notes.find((n) => n.id === id);
      const { mine, theirs } = conflict;
      const close = (note: Partial<Note>) => {
        set((s) => {
          const { [id]: _resolved, ...conflicts } = s.conflicts;
          return { conflicts, notes: s.notes.map((n) => (n.id === id ? { ...n, ...note } : n)) };
        });
        return textSent(id).catch(() => undefined);
      };
      const markCopied = () =>
        set((s) => ({ conflicts: { ...s.conflicts, [id]: { ...s.conflicts[id], copied: true } } }));

      if (keep === "theirs") {
        if (!conflict.copied) {
          await createCopy(set, { tabId: theirs.tabId, title: `${mine.title} (mi versión)`, content: mine.content, tagNames: mine.tagNames });
          markCopied();
        }
        await close(theirs);
        return get().notes.find((n) => n.id === id);
      }
      // Copy the other version first: once mine is saved over it, the copy
      // is the only place it remains.
      if (!conflict.copied) {
        await createCopy(set, {
          tabId: theirs.tabId,
          title: `${theirs.title} (otra versión)`,
          content: theirs.content,
          tagNames: theirs.tags.map((t) => t.name),
        });
        markCopied();
      }
      let response: { version?: number } | null;
      try {
        response = await apiClient.put<{ version?: number } | null>(`/api/notes/${id}`, { ...mine, baseVersion: theirs.version });
      } catch (err) {
        const newer = conflictCurrent(err);
        // Changed again meanwhile: the conflict stays open with the newer
        // version, which has no copy yet.
        if (newer) set((s) => ({ conflicts: { ...s.conflicts, [id]: { ...s.conflicts[id], theirs: newer, copied: false } } }));
        throw err;
      }
      await close({ ...theirs, ...mine, tags: get().notes.find((n) => n.id === id)?.tags ?? theirs.tags, version: response?.version });
      return get().notes.find((n) => n.id === id);
    }),

  deleteNote: async (id) => {
    deletedNoteIds.add(id);
    try {
      // In the note's queue: an upload running now finishes first, and then
      // the note is deleted on the server like any other.
      const onDeviceOnly = await runForNote(id, async () => {
        if (!get().unsyncedNotes[id]) return false;
        // Its create may have reached the server even though no answer came
        // back: delete it there too, now or (without network) at the next sync.
        if (!useConnectivityStore.getState().isOffline) {
          try {
            await apiClient.delete(`/api/notes/${id}`);
            await deleteDraft(id);
            return true;
          } catch (err) {
            if (err instanceof ApiClientError && err.statusCode === 404) {
              await deleteDraft(id);
              return true;
            }
            if (!isUnreachable(err)) throw err;
          }
        }
        await keepDraft(get, id, { title: "", content: "", tagNames: [], pendingCreate: null, pendingDelete: true });
        return true;
      });
      if (!onDeviceOnly) {
        await runForNote(id, async () => {
          try {
            await apiClient.delete(`/api/notes/${id}`);
            await deleteDraft(id).catch(() => undefined);
          } catch (err) {
            // Already gone from the server: nothing left to send for it.
            if (err instanceof ApiClientError && err.statusCode === 404) {
              await deleteDraft(id).catch(() => undefined);
              return;
            }
            if (!isUnreachable(err)) throw err;
            // Without network the delete waits on this device for the next sync.
            await keepDraft(get, id, { title: "", content: "", tagNames: [], pendingCreate: null, pendingDelete: true });
          }
        });
      }
      set((s) => ({
        ...forgetOffline(s, id),
        unsyncedNotes: Object.fromEntries(Object.entries(s.unsyncedNotes).filter(([key]) => key !== id)),
        tabs: adjustTabCount(s.tabs, s.notes.find((n) => n.id === id)?.tabId, -1),
        notes: s.notes.filter((n) => n.id !== id),
        visibleNoteIds: s.visibleNoteIds.filter((visibleId) => visibleId !== id),
        activeNoteId: s.activeNoteId === id ? null : s.activeNoteId,
        // Keep pagination totals in sync so setPage/totalPages next/prev
        // checks use accurate counts (audit #2310).
        totalCount: Math.max(0, s.totalCount - 1),
        totalPages: Math.max(1, Math.ceil(Math.max(0, s.totalCount - 1) / s.pageSize)),
      }));
    } catch (err) {
      deletedNoteIds.delete(id);
      throw err;
    }
  },

  moveNoteToTab: async (noteId, tabId) => {
    // Capture source BEFORE the PUT so undo has the correct previous tab,
    // even if the PUT later mutates server state. We hold the snapshot in a
    // local closure and only commit it to `lastMove` after the PUT resolves
    // successfully — committing earlier would surface a "Nota movida a X"
    // toast for moves that ultimately fail (network/404/500).
    const { notes, tabs, activeTabId, unsyncedNotes } = get();
    // A note not uploaded yet may be outside the page shown.
    const note = notes.find((n) => n.id === noteId) ?? unsyncedNotes[noteId];
    const sourceTabId = note?.tabId ?? "";
    const destTab = tabs.find((t) => t.id === tabId);
    const destTabName = destTab?.name ?? "";

    // In the note's queue, so a sync sending this note runs before or after
    // the move, never in between.
    const keptOnDevice = await runForNote(noteId, async () => {
      // A note not uploaded yet takes the space in its pending creation.
      let kept = !!get().unsyncedNotes[noteId];
      if (!kept) {
        try {
          await apiClient.put(`/api/notes/${noteId}/tab`, { tabId });
          // Sent: a move left pending earlier must not undo it later.
          await patchDraft(noteId, {}, ["pendingMove"]).catch(() => undefined);
        } catch (err) {
          if (!isUnreachable(err) || !note) {
            // Surface to the existing error banner (rendered in MainLayout) and
            // re-throw so callers (e.g. UndoMoveToast) can react with context-
            // specific feedback ("No se pudo deshacer el movimiento"). We do NOT
            // commit `lastMove` here — that would be a misleading success toast.
            set({ error: "No se pudo mover la nota" });
            throw new Error("No se pudo mover la nota");
          }
          kept = true;
        }
      }
      if (kept && !note) {
        set({ error: "No se pudo mover la nota" });
        throw new Error("No se pudo mover la nota");
      }
      // Without network: the move waits on this device for the next sync.
      if (kept && note) await savePendingChange(noteId, { pendingMove: { tabId } }, currentText(note));
      return kept;
    });
    if (keptOnDevice && note) {
      const moved = (n: Note): Note => (n.id === noteId ? { ...n, tabId } : n);
      set((s) => ({
        lastMove: { noteId, sourceTabId, destTabName },
        tabs: sourceTabId === tabId ? s.tabs : adjustTabCount(adjustTabCount(s.tabs, sourceTabId, -1), tabId, 1),
        notes: s.notes.map(moved),
        unsyncedNotes: s.unsyncedNotes[noteId] ? { ...s.unsyncedNotes, [noteId]: moved(s.unsyncedNotes[noteId]) } : s.unsyncedNotes,
        offlineNotes: s.offlineNotes[noteId] ? { ...s.offlineNotes, [noteId]: moved(s.offlineNotes[noteId]) } : s.offlineNotes,
        // Out of the space shown, like after a move online.
        visibleNoteIds: activeTabId && activeTabId !== tabId ? s.visibleNoteIds.filter((id) => id !== noteId) : s.visibleNoteIds,
      }));
      return;
    }

    // PUT succeeded → safe to surface the undo toast + reconcile pagination.
    set((s) => ({
      lastMove: { noteId, sourceTabId, destTabName },
      tabs: sourceTabId === tabId
        ? s.tabs
        : adjustTabCount(adjustTabCount(s.tabs, sourceTabId, -1), tabId, 1),
    }));
    await get().fetchNotes(activeTabId ?? undefined);
  },

  syncDrafts: () => {
    if (syncInFlight) {
      syncRequested = true;
      return syncInFlight;
    }
    syncInFlight = (async () => {
      let pushed = 0;
      try {
        do {
          syncRequested = false;
          const ids = Object.keys(await loadDrafts());
          for (const id of ids) {
            // One at a time on purpose: a burst of PUTs right after the
            // connection returns is likely to fail together again.
            // eslint-disable-next-line react-doctor/async-await-in-loop
            const reached = await runForNote(id, async () => {
              // Re-read inside the note's queue: a save that ran meanwhile
              // may have replaced or removed the draft.
              let draft = await loadDraft(id);
              if (!draft) return false;
              // Left by another account whose session expired: not ours to send.
              if (!isMine(get, draft)) return false;
              // The editor is showing this conflict: the user decides there.
              if (get().conflicts[id]) return false;
              if (draft.pendingDelete) {
                try {
                  await apiClient.delete(`/api/notes/${id}`);
                } catch (err) {
                  if (!(err instanceof ApiClientError && err.statusCode === 404)) return false;
                }
                await deleteDraft(id).catch(() => undefined);
                return true;
              }
              if (draft.pendingCreate) {
                // Created without network: upload it with its device id.
                const sent = draft;
                let upload: Awaited<ReturnType<typeof uploadCreate>>;
                try {
                  upload = await uploadCreate(get, id, sent);
                } catch {
                  return false;
                }
                const from = sent.pendingCreate!.tabId;
                set((s) => ({
                  unsyncedNotes: Object.fromEntries(Object.entries(s.unsyncedNotes).filter(([key]) => key !== id)),
                  notes: s.notes.map((n) =>
                    n.id === id
                      ? { ...n, title: sent.title, content: sent.content, tabId: upload.tabId, version: upload.created ? upload.version : 1 }
                      : n,
                  ),
                  tabs: from === upload.tabId ? s.tabs : adjustTabCount(adjustTabCount(s.tabs, from, -1), upload.tabId, 1),
                }));
                if (upload.created && !sent.pendingFavorite) {
                  // If the database cannot drop the draft, at least it must not
                  // be uploaded again as a new note.
                  await deleteDraft(id).catch(() =>
                    keepDraft(get, id, { ...sent, pendingCreate: null, baseVersion: upload.version }).catch(() => undefined),
                  );
                  return true;
                }
                if (upload.created) {
                  // Uploaded with its text and space; its favorite goes next.
                  draft = { ...sent, pendingCreate: undefined, baseVersion: upload.version, textUnchanged: true };
                  await patchDraft(id, { baseVersion: upload.version, textUnchanged: true }, ["pendingCreate"]);
                  return await sendMoveAndFavorite(id, draft);
                }
                // An earlier upload already reached the server (its answer was
                // lost): send the text as an edit of that first version, so a
                // change made elsewhere since becomes a copy, not overwritten.
                draft = { ...sent, pendingCreate: undefined, baseVersion: 1, recoverAsCopy: true };
                await keepDraft(get, id, { ...draft, pendingCreate: null }).catch(() => undefined);
              }
              // Only a move or favorite is pending: the text is the server's.
              if (draft.textUnchanged) return await sendMoveAndFavorite(id, draft);
              let response: { version?: number } | null;
              try {
                response = await apiClient.put<{ version?: number } | null>(`/api/notes/${id}`, {
                  title: draft.title,
                  content: draft.content,
                  tagNames: draft.tagNames,
                  // Missing in drafts from older app versions: last save wins.
                  baseVersion: draft.baseVersion,
                });
              } catch (err) {
                const theirs = conflictCurrent(err);
                if (theirs) {
                  // The note changed elsewhere while this device was offline:
                  // keep the offline edit as a copy instead of overwriting.
                  await createCopy(set, {
                    tabId: theirs.tabId,
                    title: `${draft.title} (sin conexión)`,
                    content: draft.content,
                    tagNames: draft.tagNames,
                  });
                  set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, ...theirs } : n)) }));
                  // The text is settled as a copy; a move or favorite still goes.
                  await textSent(id);
                  return await sendMoveAndFavorite(id, draft);
                }
                if (draft.recoverAsCopy && err instanceof ApiClientError && err.statusCode === 404) {
                  // Uploaded from here, then trashed or deleted elsewhere
                  // before this edit arrived: keep the text as a new copy.
                  const tabId = get().notes.find((n) => n.id === id)?.tabId ?? get().tabs[0]?.id;
                  if (!tabId) return false;
                  await createCopy(set, {
                    tabId, title: `${draft.title} (sin conexión)`, content: draft.content, tagNames: draft.tagNames,
                  });
                  await deleteDraft(id).catch(() => undefined);
                  set((s) => ({
                    ...forgetOffline(s, id),
                    notes: s.notes.filter((n) => n.id !== id),
                    visibleNoteIds: s.visibleNoteIds.filter((visibleId) => visibleId !== id),
                    activeNoteId: s.activeNoteId === id ? null : s.activeNoteId,
                    tabs: adjustTabCount(s.tabs, tabId, -1),
                  }));
                  return true;
                }
                // The note was deleted or is no longer the user's: retrying
                // would never succeed. Anything else (offline, 5xx, expired
                // session) keeps the draft for the next attempt.
                if (err instanceof ApiClientError && (err.statusCode === 404 || err.statusCode === 403)) {
                  await deleteDraft(id).catch(() => undefined);
                }
                return false;
              }
              // The server now holds the draft: the next save builds on it.
              const version = response?.version;
              if (version !== undefined) {
                set((s) => ({
                  notes: s.notes.map((n) =>
                    n.id === id ? { ...n, title: draft.title, content: draft.content, version } : n,
                  ),
                }));
              }
              // The text is sent; a later failure must not send it again.
              await textSent(id);
              return await sendMoveAndFavorite(id, draft);
            }).catch(() => false);
            if (reached) pushed += 1;
          }
        } while (syncRequested);
      } finally {
        syncInFlight = null;
      }
      return pushed;
    })();
    return syncInFlight;
  },

  clearUndo: () => set({ lastMove: null }),

  // In the note's queue: a sync sending this note runs before or after, and
  // a second tap reads the value the first one left.
  toggleFavorite: (noteId) => runForNote(noteId, async () => {
    const note = get().notes.find((n) => n.id === noteId) ?? get().unsyncedNotes[noteId];
    const isFavorite = !note?.isFavorite;
    const keep = async () => {
      // Without network: the favorite waits on this device for the next sync.
      const kept = { isFavorite, favoritedAt: isFavorite ? new Date().toISOString() : null };
      await savePendingChange(noteId, { pendingFavorite: kept }, currentText(note!));
      return kept;
    };
    let updated: { isFavorite: boolean; favoritedAt: string | null };
    if (note && get().unsyncedNotes[noteId]) {
      updated = await keep();
    } else {
      try {
        // The wanted value, not a toggle: safe to send again after a lost answer.
        updated = await apiClient.put<ApiFavoriteResponse>(`/api/notes/${noteId}/favorite`, { isFavorite });
        await patchDraft(noteId, {}, ["pendingFavorite"]).catch(() => undefined);
      } catch (err) {
        if (!note || !isUnreachable(err)) throw err;
        updated = await keep();
      }
    }
    const favorite = (n: Note): Note =>
      n.id === noteId ? { ...n, isFavorite: updated.isFavorite, favoritedAt: updated.favoritedAt } : n;
    set((s) => ({
      notes: s.notes.map(favorite),
      offlineNotes: s.offlineNotes[noteId] ? { ...s.offlineNotes, [noteId]: favorite(s.offlineNotes[noteId]) } : s.offlineNotes,
      // If the favorite-only filter is active and the note was just
      // unfavorited, drop it from the visible list so it disappears
      // immediately instead of lingering as a stale row (audit #2309).
      visibleNoteIds:
        s.isFavoriteOnly && !updated.isFavorite
          ? s.visibleNoteIds.filter((id) => id !== noteId)
          : s.visibleNoteIds,
      unsyncedNotes: s.unsyncedNotes[noteId] ? { ...s.unsyncedNotes, [noteId]: favorite(s.unsyncedNotes[noteId]) } : s.unsyncedNotes,
    }));
  }),

  getShareWarning: async (noteId) => {
    // A note not uploaded yet cannot have links, and without network the
    // answer would only make the delete dialog wait.
    if (get().unsyncedNotes[noteId] || useConnectivityStore.getState().isOffline) {
      return { hasActiveShares: false, count: 0 };
    }
    const result = await apiClient.get<{ hasActiveShares: boolean; count: number }>(
      `/api/notes/${noteId}/share-warning`
    );
    return result;
  },

  exportNotes: async () => {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    await apiClient.downloadBlob("/api/notes/export", `notes-export-${timestamp}.zip`);
  },

  setActiveNote: (noteId) => set({ activeNoteId: noteId }),

  setSearchQuery: (query) => set({ searchQuery: query, page: 1, visibleNoteIds: [], listKey: null }),

  notesForActiveTab: () => {
    const { notes, activeTabId } = get();
    if (!activeTabId) return notes;
    return notes.filter((n) => n.tabId === activeTabId);
  },

  filteredNotes: () => {
    const { visibleNoteIds } = get();
    const activeTabNotes = get().notesForActiveTab();

    if (visibleNoteIds.length === 0) return activeTabNotes;

    const visibleIdSet = new Set(visibleNoteIds);
    return activeTabNotes.filter((note) => visibleIdSet.has(note.id));
  },

  setSelectedTagIds: (ids) => set({ selectedTagIds: ids, page: 1, visibleNoteIds: [], listKey: null }),

  toggleTagFilter: (id) =>
    set((s) => ({
      selectedTagIds: s.selectedTagIds.includes(id)
        ? s.selectedTagIds.filter((t) => t !== id)
        : [...s.selectedTagIds, id],
      page: 1,
      visibleNoteIds: [],
      listKey: null,
    })),

  clearTagFilters: () => set({ selectedTagIds: [], page: 1, visibleNoteIds: [], listKey: null }),

  setSortBy: (sortBy) => set({ sortBy, page: 1, visibleNoteIds: [], listKey: null }),
  setSortOrder: (sortOrder) => set({ sortOrder, page: 1, visibleNoteIds: [], listKey: null }),
  setFavoriteFilter: (isFavoriteOnly) => set({ isFavoriteOnly, page: 1, visibleNoteIds: [], listKey: null }),

  setPage: async (page) => {
    const { totalPages, page: currentPage, activeTabId } = get();
    if (page < 1 || page > totalPages || page === currentPage) return;
    set({ page });
    // Forward activeTabId so the server fetch is tab-scoped, not a
    // global fetch that the client then wrongly filters (audit #2307).
    await get().fetchNotes(activeTabId ?? undefined);
  },

  nextPage: async () => {
    await get().setPage(get().page + 1);
  },

  prevPage: async () => {
    await get().setPage(get().page - 1);
  },

  resetPage: () => set({ page: 1, visibleNoteIds: [], listKey: null }),
}));

// Keep the offline copy in step with what is shown: every note loaded (and its
// content once opened) and, for a plain list, which notes it holds.
useNoteStore.subscribe((state, prev) => {
  if (state.notes === prev.notes && state.visibleNoteIds === prev.visibleNoteIds && state.listKey === prev.listKey) return;
  let offlineNotes = state.offlineNotes;
  for (const n of state.notes) {
    const merged = mergeOfflineNote(offlineNotes[n.id], n);
    if (merged !== offlineNotes[n.id]) {
      if (offlineNotes === state.offlineNotes) offlineNotes = { ...offlineNotes };
      offlineNotes[n.id] = merged;
    }
  }
  const offlineLists = state.listKey
    ? { ...state.offlineLists, [state.listKey]: state.visibleNoteIds }
    : state.offlineLists;
  if (offlineNotes !== state.offlineNotes || offlineLists !== state.offlineLists) {
    useNoteStore.setState({ offlineNotes, offlineLists });
  }
});

if (typeof window !== "undefined" && (import.meta as any).env?.DEV) {
  (window as unknown as { __noteStore?: typeof useNoteStore }).__noteStore = useNoteStore;
}

// Drafts are read and written for the user whose copy is loaded.
setDraftsOwner(useNoteStore.getState().offlineOwner);
useNoteStore.subscribe((s, prev) => {
  if (s.offlineOwner !== prev.offlineOwner) setDraftsOwner(s.offlineOwner);
});
