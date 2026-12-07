import { useEffect, useState } from "react";
import { apiClient, getApiBaseUrl, ApiClientError } from "../../api/client";

interface AccessToken {
  id: string;
  name: string;
  canWrite: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

interface CreatedAccessToken extends Omit<AccessToken, "lastUsedAt"> {
  /** Plain token: only returned once, on creation. */
  token: string;
}

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("es", { dateStyle: "medium" });

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiClientError && err.message !== "Request failed" ? `${fallback} ${err.message}` : fallback;
}

/**
 * Personal access tokens for the MCP server (/mcp): lets the user connect
 * Claude Code or another MCP client to their notes, and revoke that access.
 */
export function AccessTokensSection() {
  const [tokens, setTokens] = useState<AccessToken[] | null>(null);
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(false);
  const [created, setCreated] = useState<CreatedAccessToken | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mcpUrl = `${getApiBaseUrl()}/mcp`;

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get<AccessToken[]>("/api/access-tokens")
      .then((list) => !cancelled && setTokens(list))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err, "No se pudieron cargar los tokens.")));
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const token = await apiClient.post<CreatedAccessToken>("/api/access-tokens", { name: trimmed, canWrite });
      setCreated(token);
      setTokens((list) => [{ ...token, lastUsedAt: null }, ...(list ?? [])]);
      setName("");
      setCanWrite(false);
    } catch (err) {
      setError(errorMessage(err, "No se pudo crear el token."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string) {
    setError(null);
    try {
      await apiClient.delete(`/api/access-tokens/${id}`);
      setTokens((list) => (list ?? []).filter((t) => t.id !== id));
      if (created?.id === id) setCreated(null);
    } catch (err) {
      setError(errorMessage(err, "No se pudo revocar el token."));
    }
  }

  return (
    <section className="space-y-4 border-t border-border pt-6">
      <div className="space-y-1">
        <h2 className="text-base font-medium text-text-primary">Tokens de acceso</h2>
        <p className="text-xs text-text-secondary">
          Permiten usar tus notas desde Claude Code u otras apps compatibles con MCP. Dirección del servidor:
        </p>
        <code className="block break-all text-xs text-text-primary">{mcpUrl}</code>
      </div>

      {created && <CreatedTokenNotice token={created.token} mcpUrl={mcpUrl} onDismiss={() => setCreated(null)} />}

      <form onSubmit={handleCreate} className="space-y-3">
        <div>
          <label htmlFor="access-token-name" className="block text-xs text-text-secondary mb-1">
            Nombre
          </label>
          <input
            id="access-token-name"
            type="text"
            value={name}
            maxLength={100}
            placeholder="Claude Code en el portátil"
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-surface border border-border px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>
        <label className="flex items-center gap-2 text-xs text-text-secondary">
          <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />
          Permitir crear notas
        </label>
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className="text-sm px-4 py-2 bg-accent text-accent-text hover:bg-accent-hover disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {busy ? "Creando…" : "Crear token"}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}

      {tokens && tokens.length > 0 && (
        <ul className="divide-y divide-border border border-border">
          {tokens.map((token) => (
            <AccessTokenRow key={token.id} token={token} onRevoke={() => handleRevoke(token.id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function CreatedTokenNotice({ token, mcpUrl, onDismiss }: { token: string; mcpUrl: string; onDismiss: () => void }) {
  const command = `claude mcp add --transport http notes ${mcpUrl} --header "Authorization: Bearer ${token}"`;
  return (
    <div className="space-y-2 border border-accent p-3">
      <p className="text-xs text-text-primary">Copiá el token ahora: no se vuelve a mostrar.</p>
      <code className="block break-all text-xs text-text-primary select-all">{token}</code>
      <p className="text-xs text-text-secondary">Para agregarlo a Claude Code:</p>
      <code className="block break-all text-xs text-text-primary select-all">{command}</code>
      <button
        type="button"
        onClick={onDismiss}
        className="text-xs px-3 py-1 border border-border text-text-secondary hover:text-text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        Ya lo copié
      </button>
    </div>
  );
}

function AccessTokenRow({ token, onRevoke }: { token: AccessToken; onRevoke: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0 space-y-0.5">
        <p className="truncate text-sm text-text-primary">{token.name}</p>
        <p className="text-xs text-text-secondary">
          {token.canWrite ? "Lectura y escritura" : "Solo lectura"} · Creado {formatDate(token.createdAt)} ·{" "}
          {token.lastUsedAt ? `Último uso ${formatDate(token.lastUsedAt)}` : "Nunca usado"}
        </p>
      </div>
      {confirming ? (
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onRevoke}
            className="text-xs px-3 py-1 border border-danger text-danger hover:bg-danger hover:text-danger-text transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
          >
            Confirmar
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="text-xs px-3 py-1 text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Cancelar
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="shrink-0 text-xs px-3 py-1 border border-border text-text-secondary hover:text-danger hover:border-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
        >
          Revocar
        </button>
      )}
    </li>
  );
}
