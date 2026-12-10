import { useConnectivityStore } from "../stores/useConnectivityStore";
import { useAuthStore } from "../stores/useAuthStore";
import { OfflineIcon } from "./ui/icons";

/**
 * A one-line "Sin conexión" strip that sits in the page flow (it pushes the
 * content down instead of covering it). Shown only while signed in and the
 * API cannot be reached.
 */
export function OfflineStrip({ className = "" }: { className?: string }) {
  const isOffline = useConnectivityStore((s) => s.isOffline);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (!isOffline || !isAuthenticated) return null;
  return (
    <output
      aria-live="polite"
      data-testid="offline-strip"
      className={`flex items-center gap-2 rounded-lg bg-accent-subtle px-3 py-1.5 text-[13px] font-medium text-text-primary ${className}`}
    >
      <OfflineIcon size={15} strokeWidth={2} className="shrink-0 text-accent" />
      <span className="truncate">Sin conexión · los cambios se guardan aquí</span>
    </output>
  );
}
