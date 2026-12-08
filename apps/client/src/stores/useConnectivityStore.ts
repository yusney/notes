import { create } from "zustand";

/**
 * Whether the API is reachable, as last seen by a request: set when a request
 * fails to get any answer (no network, time limit), cleared when one gets an
 * answer. Drives the "Sin conexión" notice and the reconnect retries.
 */
interface ConnectivityStore {
  isOffline: boolean;
  setOffline: (isOffline: boolean) => void;
}

export const useConnectivityStore = create<ConnectivityStore>((set, get) => ({
  isOffline: false,
  setOffline: (isOffline) => {
    if (get().isOffline !== isOffline) set({ isOffline });
  },
}));
