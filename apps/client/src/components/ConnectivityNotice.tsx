import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useConnectivityStore } from "../stores/useConnectivityStore";
import { useAuthStore } from "../stores/useAuthStore";
import { useNoteStore } from "../stores/useNoteStore";
import { useTagStore } from "../stores/useTagStore";
import { useReconnect } from "../hooks/useReconnect";

/** Checks the session and whether the API answers again (any request updates the offline state). */
async function probe() {
  // Signed out, the "Sin conexión" start screen does its own retries.
  if (!useAuthStore.getState().isAuthenticated) return;
  await useAuthStore.getState().retryConnection();
  await useNoteStore.getState().fetchTabs();
}

/** Brings the screen up to date once the API answers again. */
function refreshAfterReconnect() {
  // Changes made offline go first: a list asked before would bring back a
  // note deleted here or show a moved one in its old space.
  void useNoteStore
    .getState()
    .syncDrafts()
    .catch(() => 0)
    .then(() => {
      const notes = useNoteStore.getState();
      return notes.fetchNotes(notes.activeTabId ?? undefined);
    });
  void useTagStore.getState().fetchTags();
}

/**
 * Screens that draw their own inline "Sin conexión" strip (`OfflineStrip`):
 * the notes shell on phones and the sidebar on wide screens.
 */
function hasInlineStrip(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/favorites" ||
    pathname === "/search" ||
    pathname === "/new" ||
    pathname.startsWith("/notes/")
  );
}

/**
 * While signed in and the API cannot be reached: a notice that the app shows
 * what is saved on this device, retries on its own, and reloads when the
 * connection comes back.
 */
export function ConnectivityNotice() {
  const isOffline = useConnectivityStore((s) => s.isOffline);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const wasOffline = useRef(isOffline);
  const { pathname } = useLocation();

  useReconnect(probe);

  useEffect(() => {
    if (wasOffline.current && !isOffline && useAuthStore.getState().isAuthenticated) refreshAfterReconnect();
    wasOffline.current = isOffline;
  }, [isOffline]);

  if (!isOffline || !isAuthenticated || hasInlineStrip(pathname)) return null;
  return (
    <output
      aria-live="polite"
      data-testid="connectivity-notice"
      className="fixed bottom-20 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-2 border border-border bg-surface-elevated px-4 py-2 text-sm text-text-primary shadow-lg md:bottom-6"
    >
      <span className="font-semibold">Sin conexión</span>
      <span className="text-text-secondary">· mostrando lo guardado en este dispositivo</span>
    </output>
  );
}
