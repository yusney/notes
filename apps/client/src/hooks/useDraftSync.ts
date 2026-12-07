import { useEffect } from "react";
import { useNoteStore } from "../stores/useNoteStore";

/**
 * Pushes notes saved as local drafts (their save failed) to the API when
 * the connection comes back. App start is handled by MainLayout's init,
 * which syncs drafts before fetching notes.
 */
export function useDraftSync(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onOnline = () => {
      void useNoteStore.getState().syncDrafts();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [enabled]);
}
