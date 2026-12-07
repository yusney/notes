import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "../stores/useAuthStore";
import { parseSharedText, sharedTextToNote } from "../lib/sharedText";

/** Bridge MainActivity.kt adds to the WebView on Android. */
interface NotesShareBridge {
  /** Returns the pending shared text as JSON and clears it, or null. */
  take(): string | null;
}

declare global {
  interface Window {
    NotesShare?: NotesShareBridge;
  }
}

/** Event MainActivity dispatches when text is shared while the app is open. */
const SHARE_EVENT = "notes-share";

/**
 * Turns text shared to Notes from Android's share menu into a new note:
 * opens /new with the title and content prefilled. Text shared while
 * signed out stays pending in the bridge until the user signs in.
 */
export function AndroidShareReceiver() {
  const navigate = useNavigate();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  useEffect(() => {
    if (!isAuthenticated) return;

    const openPending = () => {
      const shared = parseSharedText(window.NotesShare?.take());
      if (shared) navigate("/new", { state: { sharedNote: sharedTextToNote(shared) } });
    };

    openPending();
    window.addEventListener(SHARE_EVENT, openPending);
    return () => window.removeEventListener(SHARE_EVENT, openPending);
  }, [isAuthenticated, navigate]);

  return null;
}
