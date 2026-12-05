import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { checkForUpdate, type AvailableUpdate } from "../lib/updateCheck";

interface UpdateBannerProps {
  /** Injected in tests; defaults to the GitHub release check. */
  check?: () => Promise<AvailableUpdate | null>;
}

/**
 * Checks once per app launch for a newer published version and, if there
 * is one, suggests updating. "Actualizar" opens the release page on
 * desktop or Google Play on Android; "Ahora no" hides it until next launch.
 */
export function UpdateBanner({ check = checkForUpdate }: UpdateBannerProps) {
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);

  useEffect(() => {
    let active = true;
    check().then((result) => {
      if (active) setUpdate(result);
    });
    return () => {
      active = false;
    };
  }, [check]);

  if (!update) return null;

  const handleUpdate = () => {
    // Opening the browser can fail (no handler); the banner just closes.
    Promise.resolve()
      .then(() => openUrl(update.url))
      .catch(() => {});
    setUpdate(null);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="update-banner"
      className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 flex w-[calc(100%-2rem)] max-w-md items-center gap-3 border border-border bg-surface-elevated px-4 py-3 shadow-lg md:bottom-6"
    >
      <p className="flex-1 text-sm text-text-primary">Hay una versión nueva de Notes: {update.version}</p>
      <button
        type="button"
        onClick={() => setUpdate(null)}
        className="text-sm text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        Ahora no
      </button>
      <button
        type="button"
        onClick={handleUpdate}
        className="text-sm px-3 py-1.5 bg-accent text-accent-text hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        Actualizar
      </button>
    </div>
  );
}
