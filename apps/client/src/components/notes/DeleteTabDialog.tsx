import { useState } from "react";
import { Modal } from "../ui/Modal";

interface DeleteTabDialogProps {
  open: boolean;
  tabName: string;
  noteCount: number;
  /** Deletes the space; the dialog closes when it resolves and stays open if it rejects. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

const RETENTION_DAYS = 3;

function warningCopy(noteCount: number): string {
  if (noteCount === 0) {
    return `El espacio se moverá a la papelera. Podés recuperarlo durante ${RETENTION_DAYS} días; después se elimina definitivamente.`;
  }
  const notes = noteCount === 1
    ? "Su nota también se moverá a la papelera. Podés recuperarla"
    : `Sus ${noteCount} notas también se moverán a la papelera. Podés recuperarlas`;
  return `${notes} durante ${RETENTION_DAYS} días; después se eliminan definitivamente.`;
}

/**
 * Confirmation before deleting a space. Deleting a space always warns,
 * because its notes go to the trash with it.
 */
export function DeleteTabDialog({ open, tabName, noteCount, onConfirm, onClose }: DeleteTabDialogProps) {
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleConfirm() {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await onConfirm();
      onClose();
    } catch {
      // The store surfaces the error; keep the dialog so the user can retry.
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Eliminar espacio" closeOnEscape={!isDeleting}>
      <p className="text-sm text-text-primary">
        ¿Eliminar el espacio <strong>«{tabName}»</strong>?
      </p>
      <p
        data-testid="delete-tab-warning"
        className="border border-danger bg-danger/10 px-3 py-2 text-xs text-danger"
      >
        {warningCopy(noteCount)}
      </p>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onClose}
          disabled={isDeleting}
          className="min-h-11 min-w-11 rounded border border-border bg-surface-elevated px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:border-accent hover:text-accent focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-60"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={() => {
            void handleConfirm();
          }}
          disabled={isDeleting}
          className="min-h-11 min-w-11 rounded border border-danger bg-danger px-4 py-2 text-sm font-semibold text-danger-text transition-colors hover:bg-danger-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-danger disabled:cursor-not-allowed disabled:opacity-60"
        >
          Mover a la papelera
        </button>
      </div>
    </Modal>
  );
}
