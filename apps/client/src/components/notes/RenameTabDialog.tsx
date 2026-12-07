import { useState } from "react";
import { Modal } from "../ui/Modal";
import { ApiClientError } from "../../api/client";

const MAX_TAB_NAME_LENGTH = 50;

interface RenameTabDialogProps {
  open: boolean;
  currentName: string;
  /** Saves the new name; the dialog closes when it resolves and shows an error if it rejects. */
  onRename: (name: string) => Promise<void>;
  onClose: () => void;
}

/**
 * Renames a space. Mount it with a `key` per space so the field starts from
 * that space's current name each time it opens.
 */
export function RenameTabDialog({ open, currentName, onRename, onClose }: RenameTabDialogProps) {
  const [name, setName] = useState(currentName);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function submit() {
    if (isSaving) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("El nombre no puede estar vacío.");
      return;
    }
    if (trimmed.length > MAX_TAB_NAME_LENGTH) {
      setError("El nombre no puede exceder los 50 caracteres.");
      return;
    }
    if (trimmed === currentName) {
      onClose();
      return;
    }
    setIsSaving(true);
    try {
      await onRename(trimmed);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.statusCode === 409
          ? "Ya existe un espacio con ese nombre."
          : "No se pudo renombrar el espacio.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Renombrar espacio" closeOnEscape={!isSaving}>
      <div className="flex flex-col gap-3">
        <div>
          <input
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
            maxLength={MAX_TAB_NAME_LENGTH}
            className="w-full border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder-text-secondary outline-none focus:border-accent"
            aria-label="Nombre del espacio"
          />
          {error && (
            <p role="alert" className="mt-1.5 text-xs text-danger">
              {error}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="min-h-11 flex-1 border border-border px-4 py-2 text-sm text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => {
              void submit();
            }}
            disabled={isSaving}
            className="min-h-11 flex-1 bg-accent px-4 py-2 text-sm font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            Guardar
          </button>
        </div>
      </div>
    </Modal>
  );
}
