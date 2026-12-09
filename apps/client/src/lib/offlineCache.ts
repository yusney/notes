/**
 * Offline copy of the signed-in user's data, so the app opens at once and
 * keeps showing notes without network.
 *
 * It lives in the encrypted local database (SQLCipher, see local_store.rs)
 * and is kept up to date by `syncOfflineCache`, which downloads what changed
 * from `GET /api/sync`: every note with its content, the spaces and the tags.
 * It belongs to one user and is wiped at logout.
 *
 * Versions up to 0.4.x kept the copy as one JSON blob in the Stronghold vault.
 * That copy is still read while the database has none (the first start after
 * updating, possibly offline) and is deleted once the database has its own.
 *
 * Outside Tauri (plain browser dev) the commands are unavailable: reads return
 * nothing, writes and syncs reject.
 */
import { invoke } from "@tauri-apps/api/core";
import { apiClient } from "../api/client";
import type { Note, Tab, Tag, User } from "../types";

export interface OfflineCache {
  userId: string;
  user: User;
  tabs: Tab[];
  notes: Record<string, Note>;
  lists: Record<string, string[]>;
}

/** The copy as the local database returns it (local_load_copy). */
interface LocalCopy {
  userId: string;
  user: User;
  tabs: { id: string; name: string }[];
  notes: Record<string, Omit<Note, "tags"> & { tags: { id: string; name: string }[] }>;
  lists: Record<string, string[]>;
}

/** One page of GET /api/sync (see SyncChangesDto). */
interface SyncPage {
  cursor: number;
  hasMore: boolean;
  reset: boolean;
  notes: unknown[];
  tabs: unknown[];
  tags: unknown[];
  deleted: { notes: string[]; tabs: string[]; tags: string[] };
}

// Database operations run one at a time, in the order they were asked: a
// page being applied can never land after the wipe of a logout that came later.
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const run = queue.then(operation, operation);
  queue = run.catch(() => undefined);
  return run;
}

function fromLocal(copy: LocalCopy): OfflineCache {
  // The screen lists notes in the order they are held, and the database
  // sends them unordered: hold them newest first, as in the "all" list.
  const notes: Record<string, Note> = {};
  for (const id of [...(copy.lists.all ?? []), ...Object.keys(copy.notes)]) {
    const n = copy.notes[id];
    if (!n || id in notes) continue;
    const tags: Tag[] = n.tags.map((t) => ({ ...t, userId: copy.userId, createdAt: "" }));
    notes[id] = { ...n, tags };
  }
  const tabs: Tab[] = copy.tabs.map((t) => ({ ...t, noteCount: copy.lists[t.id]?.length ?? 0 }));
  return { userId: copy.userId, user: copy.user, tabs, notes, lists: copy.lists };
}

async function loadLegacy(userId?: string): Promise<OfflineCache | null> {
  try {
    const raw = await invoke<string | null>("load_offline_cache");
    if (!raw) return null;
    const cache = JSON.parse(raw) as OfflineCache;
    if (!cache || typeof cache !== "object" || typeof cache.userId !== "string") return null;
    if (userId && cache.userId !== userId) return null;
    return cache;
  } catch {
    return null;
  }
}

function deleteLegacy(): Promise<void> {
  return invoke("delete_offline_cache").then(() => undefined, () => undefined);
}

/** The stored copy, or null when there is none, it is unreadable, or it belongs to another user. */
export function loadOfflineCache(userId?: string): Promise<OfflineCache | null> {
  return enqueue(async () => {
    let copy: LocalCopy | null = null;
    try {
      copy = await invoke<LocalCopy | null>("local_load_copy", { userId: userId ?? null });
    } catch {
      copy = null;
    }
    if (copy) {
      // The database has its own copy now: the vault's is outdated.
      void deleteLegacy();
      return fromLocal(copy);
    }
    return loadLegacy(userId);
  });
}

/** Removes the stored copy (sign-out, or the server refused the session). */
export function clearOfflineCache(): Promise<void> {
  return enqueue(async () => {
    await deleteLegacy();
    await invoke("local_wipe");
  });
}

/**
 * Deletes a copy that belongs to an account other than `userId`. The local
 * database already never returns another user's copy and replaces it on this
 * user's first sync; the old vault copy has to be deleted here.
 */
export function forgetOtherAccounts(userId: string): Promise<void> {
  return enqueue(async () => {
    const legacy = await loadLegacy();
    if (legacy && legacy.userId !== userId) await deleteLegacy();
  });
}

function hasChanges(page: SyncPage): boolean {
  const { deleted } = page;
  return page.reset || page.notes.length + page.tabs.length + page.tags.length > 0
    || deleted.notes.length + deleted.tabs.length + deleted.tags.length > 0;
}

/** A page applies only while its user is still the signed-in one. */
export class SyncSupersededError extends Error {
  constructor() {
    super("The signed-in user changed during the sync.");
    this.name = "SyncSupersededError";
  }
}

/** Pages per sync at most: a guard against a server that never says "no more". */
const MAX_PAGES = 1_000;

let running: { userId: string; run: Promise<boolean> } | null = null;

/**
 * Brings `user`'s copy up to date with the server, page by page, and keeps
 * the profile with it. Resolves whether anything changed. `isCurrent` says
 * whether `user` is still signed in: once it is not, nothing more is written.
 * A sync already running for the same user is shared, not repeated.
 */
export function syncOfflineCache(user: User, isCurrent: () => boolean): Promise<boolean> {
  if (running?.userId === user.id) return running.run;
  const run = runSync(user, isCurrent).finally(() => {
    if (running?.run === run) running = null;
  });
  running = { userId: user.id, run };
  return run;
}

async function runSync(user: User, isCurrent: () => boolean): Promise<boolean> {
  const write = <T,>(operation: () => Promise<T>) =>
    enqueue(async () => {
      if (!isCurrent()) throw new SyncSupersededError();
      return operation();
    });

  await write(() => invoke("local_save_profile", { userId: user.id, profile: user }));
  let since = await write(() => invoke<number>("local_sync_cursor", { userId: user.id }));
  let changed = false;
  for (let pages = 0; pages < MAX_PAGES; pages++) {
    const asked = since;
    const page = await apiClient.get<SyncPage>(`/api/sync?since=${asked}`);
    // Refused if the copy was wiped or synced meanwhile (see local_store.rs).
    since = await write(() => invoke<number>("local_apply_changes", { userId: user.id, since: asked, page }));
    changed ||= hasChanges(page);
    // After a reset the copy is empty and `since` is 0: download it all again.
    if (page.reset) continue;
    if (!page.hasMore || since <= asked) break;
  }
  return changed;
}
