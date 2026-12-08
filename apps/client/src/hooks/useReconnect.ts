import { useEffect, useRef } from "react";
import { useConnectivityStore } from "../stores/useConnectivityStore";

/** How often to try the API again while it is unreachable. */
export const RECONNECT_INTERVAL_MS = 15_000;

/**
 * While the API is unreachable, calls `reconnect` when the device reports it
 * is back online and every RECONNECT_INTERVAL_MS (a network can be "up"
 * without reaching the API, so the `online` event alone is not enough).
 */
export function useReconnect(reconnect: () => unknown, active?: boolean): void {
  const isOffline = useConnectivityStore((s) => s.isOffline);
  // `active` overrides the offline state, e.g. when the server answered with
  // an error but the session still could not be checked.
  const enabled = active ?? isOffline;
  const latest = useRef(reconnect);
  latest.current = reconnect;

  useEffect(() => {
    if (!enabled) return;
    const run = () => void latest.current();
    window.addEventListener("online", run);
    const timer = setInterval(run, RECONNECT_INTERVAL_MS);
    return () => {
      window.removeEventListener("online", run);
      clearInterval(timer);
    };
  }, [enabled]);
}
