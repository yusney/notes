import { useState } from "react";

interface NoteConflictBannerProps {
  /** Keeps one version in the note; the other is saved as a copy. */
  onResolve: (keep: "mine" | "theirs") => Promise<void>;
}

/**
 * Shown in the editor when a save was rejected because the note changed on
 * another device. Saving stays paused until the user picks a version.
 */
export function NoteConflictBanner({ onResolve }: NoteConflictBannerProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function resolve(keep: "mine" | "theirs") {
    setBusy(true);
    setFailed(false);
    try {
      await onResolve(keep);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="alert"
      data-testid="note-conflict-banner"
      className="shrink-0 flex flex-col gap-3 border-b border-danger bg-danger/10 px-4 py-3 md:flex-row md:items-center md:px-8"
    >
      <div className="flex-1 text-sm text-text-primary">
        <p className="font-semibold">Esta nota cambió en otro dispositivo</p>
        <p className="text-text-secondary">Elige qué versión queda en la nota; la otra se guarda como copia.</p>
        {failed && (
          <p className="mt-1 text-danger">No se pudo resolver. Revisa la conexión e inténtalo de nuevo.</p>
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void resolve("theirs")}
          className="border border-border bg-surface-elevated px-3 py-1.5 text-sm text-text-primary hover:bg-surface disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Usar la otra
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void resolve("mine")}
          className="bg-accent px-3 py-1.5 text-sm font-semibold text-accent-text hover:bg-accent-hover disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Quedarme con la mía
        </button>
      </div>
    </div>
  );
}
