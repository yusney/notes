import { useEffect } from "react";
import { useNoteStore } from "../stores/useNoteStore";
import { useAuthStore } from "../stores/useAuthStore";
import { loadOfflineCache, syncOfflineCache } from "../lib/offlineCache";

/** Changes seen in the app are synced together after this pause. */
export const SYNC_DELAY_MS = 3_000;

/** The first sync after opening the app (or signing in) starts at once. */
export const FIRST_SYNC_DELAY_MS = 500;

/**
 * Keeps the signed-in user's offline copy (the local database) up to date
 * with the server: after signing in, when the app comes back to the
 * foreground or online, and shortly after the app shows changed data (an
 * edit made here is on the server, so the sync brings it). Renders nothing.
 */
export function OfflineCacheSync() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The copy in memory is being replaced by the synced one: that change
    // must not schedule yet another sync.
    let refreshing = false;
    let synced = false;

    async function sync() {
      timer = null;
      const { user, isAuthenticated } = useAuthStore.getState();
      // Before the copy is loaded the store's offline data is not this user's.
      if (!user || !isAuthenticated || useNoteStore.getState().offlineOwner !== user.id) return;
      const isCurrent = () => {
        const s = useAuthStore.getState();
        return s.isAuthenticated && s.user?.id === user.id;
      };
      try {
        const changed = await syncOfflineCache(user, isCurrent);
        synced = true;
        if (!changed || !isCurrent()) return;
        const cache = await loadOfflineCache(user.id);
        if (!cache || !isCurrent()) return;
        refreshing = true;
        try {
          await useNoteStore.getState().refreshOffline(cache);
        } finally {
          refreshing = false;
        }
      } catch {
        // No network, or the user changed: the next trigger tries again.
      }
    }

    function schedule(delay = synced ? SYNC_DELAY_MS : FIRST_SYNC_DELAY_MS) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void sync(), delay);
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") schedule(FIRST_SYNC_DELAY_MS);
    }
    const onOnline = () => schedule(FIRST_SYNC_DELAY_MS);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onOnline);

    const stopNotes = useNoteStore.subscribe((s, prev) => {
      if (refreshing) return;
      if (s.offlineOwner !== prev.offlineOwner) schedule(FIRST_SYNC_DELAY_MS);
      else if (s.offlineNotes !== prev.offlineNotes || s.tabs !== prev.tabs) schedule();
    });
    const stopAuth = useAuthStore.subscribe((s, prev) => {
      if (s.isAuthenticated !== prev.isAuthenticated || s.user?.id !== prev.user?.id) synced = false;
      // Signed out: the data in memory is no one's until the next sign-in
      // loads it again (see MainLayout).
      if (!s.isAuthenticated && prev.isAuthenticated) useNoteStore.setState({ offlineOwner: null });
      if (s.user !== prev.user) schedule();
    });
    schedule();
    return () => {
      stopNotes();
      stopAuth();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onOnline);
      if (timer) clearTimeout(timer);
    };
  }, []);

  return null;
}
