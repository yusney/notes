import { useEffect } from "react";
import { useNoteStore } from "../stores/useNoteStore";
import { useAuthStore } from "../stores/useAuthStore";
import { saveOfflineCache } from "../lib/offlineCache";
import type { Note } from "../types";

/** Changes are saved together after this pause (each save rewrites the vault). */
export const SAVE_DELAY_MS = 1_500;

/**
 * Saves the signed-in user's offline copy (profile, spaces, notes and lists)
 * to the encrypted vault whenever it changes. Renders nothing.
 */
export function OfflineCacheSync() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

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
      void saveOfflineCache({ userId: user.id, user, tabs, notes: kept, lists: offlineLists }).catch(() => undefined);
    }

    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, SAVE_DELAY_MS);
    }

    const stopNotes = useNoteStore.subscribe((s, prev) => {
      if (s.offlineNotes !== prev.offlineNotes || s.offlineLists !== prev.offlineLists || s.tabs !== prev.tabs) schedule();
    });
    const stopAuth = useAuthStore.subscribe((s, prev) => {
      if (s.user !== prev.user) schedule();
    });
    return () => {
      stopNotes();
      stopAuth();
      if (timer) clearTimeout(timer);
    };
  }, []);

  return null;
}
