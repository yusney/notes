import { useEffect } from "react";
import { useNoteStore } from "../stores/useNoteStore";
import { useAuthStore } from "../stores/useAuthStore";
import { saveOfflineCache } from "../lib/offlineCache";
import type { Note } from "../types";

/** Changes are saved together after this pause (each save rewrites the vault). */
export const SAVE_DELAY_MS = 3_000;

/**
 * The first copy after opening the app (or signing in) is saved sooner: on
 * mobile the user may leave the app a moment later.
 */
export const FIRST_SAVE_DELAY_MS = 500;

/**
 * Saves the signed-in user's offline copy (profile, spaces, notes and lists)
 * to the encrypted vault whenever it changes. Renders nothing.
 */
export function OfflineCacheSync() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // What was last written: an identical copy is not written again.
    let lastSaved: string | null = null;

    function save() {
      timer = null;
      const { user, isAuthenticated } = useAuthStore.getState();
      const { tabs, notes, offlineNotes, offlineLists, offlineOwner } = useNoteStore.getState();
      // Before the copy is loaded, saving would replace it with an empty one.
      if (!user || !isAuthenticated || offlineOwner !== user.id) return;
      // Keep notes still listed somewhere or on screen; others were deleted
      // or moved out of every list since.
      const keep = new Set([...Object.values(offlineLists).flat(), ...notes.map((n) => n.id)]);
      const kept: Record<string, Note> = {};
      for (const [id, n] of Object.entries(offlineNotes)) if (keep.has(id)) kept[id] = n;
      const cache = { userId: user.id, user, tabs, notes: kept, lists: offlineLists };
      const serialized = JSON.stringify(cache);
      if (serialized === lastSaved) return;
      lastSaved = serialized;
      void saveOfflineCache(cache).catch(() => {
        lastSaved = null;
      });
    }

    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, lastSaved === null ? FIRST_SAVE_DELAY_MS : SAVE_DELAY_MS);
    }

    // Android pauses timers once the app is in the background, and closing it
    // from the recent apps then loses a scheduled save: save it right away.
    function flush() {
      if (!timer) return;
      clearTimeout(timer);
      save();
    }
    function onVisibilityChange() {
      if (document.visibilityState === "hidden") flush();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flush);

    const stopNotes = useNoteStore.subscribe((s, prev) => {
      if (s.offlineNotes !== prev.offlineNotes || s.offlineLists !== prev.offlineLists || s.tabs !== prev.tabs) schedule();
    });
    const stopAuth = useAuthStore.subscribe((s, prev) => {
      // Signing out deletes the copy from the vault: the next one must be
      // written even if it is identical.
      if (s.isAuthenticated !== prev.isAuthenticated || s.user?.id !== prev.user?.id) lastSaved = null;
      if (s.user !== prev.user) schedule();
    });
    return () => {
      stopNotes();
      stopAuth();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flush);
      if (timer) clearTimeout(timer);
    };
  }, []);

  return null;
}
