import { ReactNode, useEffect } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuthStore } from "../../stores/useAuthStore";
import { configureApiClient } from "../../api/client";
import { useConnectivityStore } from "../../stores/useConnectivityStore";
import { useReconnect } from "../../hooks/useReconnect";

interface AuthProviderProps {
  children: ReactNode;
}

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface">
      <div className="text-center">
        <div className="mx-auto mb-6 h-3 w-48 overflow-hidden rounded-full bg-border">
          <div className="h-full w-2/3 animate-pulse rounded-full bg-accent/60" />
        </div>
        <p className="text-sm font-medium text-text-secondary">Restaurando sesión…</p>
      </div>
    </div>
  );
}

/**
 * Shown when a saved session could not be checked because the API was not
 * reachable and there is no offline copy to open. Retries on its own.
 */
function OfflineStartScreen() {
  const retryConnection = useAuthStore((s) => s.retryConnection);
  useReconnect(retryConnection);
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-6">
      <div className="max-w-sm text-center">
        <h1 className="mb-2 text-lg font-semibold text-text-primary">Sin conexión</h1>
        <p className="mb-6 text-sm text-text-secondary">
          No se pudo conectar con el servidor. Entrarás en cuanto vuelva la conexión.
        </p>
        <button
          type="button"
          onClick={() => void retryConnection()}
          className="bg-accent px-4 py-2 text-sm font-semibold text-accent-text hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Reintentar
        </button>
      </div>
    </div>
  );
}

export function AuthProvider({ children }: AuthProviderProps) {
  // REQ-PERF-01: AuthProvider is now a transparent pass-through. Init is
  // delegated to the store (initialize() runs config + token restore in
  // parallel via Promise.all). The per-route RequireAuth gate still blocks
  // protected content while isInitialized=false — login routes render
  // immediately on cold-boot without waiting for session restore.
  useEffect(() => {
    // Wire the apiClient interceptor before init kicks off so any
    // immediate fetches (e.g. /config.json) get the token getter once
    // available.
    configureApiClient(
      () => useAuthStore.getState().accessToken,
      () => useAuthStore.getState().refreshAccessToken()
    );
    useAuthStore.getState().initialize();
  }, []);

  return <>{children}</>;
}

interface RequireAuthProps {
  children: ReactNode;
}

export function RequireAuth({ children }: RequireAuthProps) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const isOffline = useConnectivityStore((s) => s.isOffline);
  const location = useLocation();

  // Don't redirect while still initializing (prevents flash to login)
  if (!isInitialized) {
    return <LoadingScreen />;
  }

  // The saved session could not be checked: wait for the network instead
  // of sending the user to sign in again.
  if (!isAuthenticated && isOffline) {
    return <OfflineStartScreen />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}
