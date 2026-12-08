/**
 * Offline copy of the signed-in user's data, kept in the encrypted Tauri vault
 * so the app opens at once and keeps showing notes without network.
 *
 * It holds the profile, the spaces, every note seen (with its content once it
 * was opened) and, per list ("all" or a space id), the ids last shown in it.
 * It belongs to one user and is deleted at logout.
 *
 * Outside Tauri (plain browser dev) the vault commands are unavailable: reads
 * return nothing and writes reject.
 */
import { invoke } from "@tauri-apps/api/core";
import type { Note, Tab, User } from "../types";

export interface OfflineCache {
  userId: string;
  user: User;
  tabs: Tab[];
  notes: Record<string, Note>;
  lists: Record<string, string[]>;
  savedAt: string;
}

// Writes replace the whole copy; running them in order keeps the newest last.
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const run = queue.then(operation, operation);
  queue = run.catch(() => undefined);
  return run;
}

/** The stored copy, or null when there is none, it is unreadable, or it belongs to another user. */
export function loadOfflineCache(userId?: string): Promise<OfflineCache | null> {
  return enqueue(async () => {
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
  });
}

export function saveOfflineCache(cache: Omit<OfflineCache, "savedAt">): Promise<void> {
  return enqueue(async () => {
    await invoke("save_offline_cache", { cache: JSON.stringify({ ...cache, savedAt: new Date().toISOString() }) });
  });
}

export function clearOfflineCache(): Promise<void> {
  return enqueue(async () => {
    await invoke("delete_offline_cache");
  });
}
