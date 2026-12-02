import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Modal } from "../ui/Modal";
import { PasswordInput } from "../ui/PasswordInput";
import { useAuthStore } from "../../stores/useAuthStore";

interface DeleteAccountDialogProps {
  open: boolean;
  onClose: () => void;
  /** Accounts with a password must re-enter it (the server requires it); accounts without one only confirm. */
  requiresPassword: boolean;
}

/**
 * DeleteAccountDialog — destructive confirmation for permanent account
 * deletion (`DELETE /api/user`). On success the session is cleared locally
 * (the server already revoked it) and the user lands on the login screen.
 * API errors (e.g. wrong password) are shown inline and keep the session.
 * If the session expired during the call (refresh failed, already logged
 * out), no error is shown: the user is sent to the login screen as well.
 */
export function DeleteAccountDialog({ open, onClose, requiresPassword }: DeleteAccountDialogProps) {
  const deleteAccount = useAuthStore((s) => s.deleteAccount);
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  function handleClose() {
    if (isDeleting) return;
    setPassword("");
    setError(null);
    onClose();
  }

  async function handleConfirm() {
    if (isDeleting || (requiresPassword && password === "")) return;
    setIsDeleting(true);
    setError(null);
    try {
      // Both outcomes ("deleted", "signed-out") end with no session.
      await deleteAccount(requiresPassword ? password : undefined);
      navigate("/login", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar la cuenta");
      setIsDeleting(false);
    }
  }

  const canConfirm = !isDeleting && (!requiresPassword || password !== "");

  return (
    <Modal open={open} onClose={handleClose} title="Eliminar cuenta" closeOnEscape={!isDeleting}>
      <p className="text-sm text-text-primary">
        Tu cuenta y todos tus datos (notas, pestañas, etiquetas y enlaces compartidos) se eliminarán
        de forma inmediata y permanente.
      </p>
      <p className="text-xs text-text-secondary">Esta acción no se puede deshacer.</p>

      {requiresPassword && (
        <div>
          <label htmlFor="delete-account-password" className="block text-xs text-text-secondary mb-1">
            Contraseña actual para confirmar
          </label>
          <PasswordInput
            id="delete-account-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border border-danger bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={handleClose}
          disabled={isDeleting}
          className="min-h-11 min-w-11 rounded border border-border bg-surface-elevated px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:border-accent hover:text-accent focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={() => {
            void handleConfirm();
          }}
          disabled={!canConfirm}
          className="min-h-11 min-w-11 rounded border border-danger bg-danger px-4 py-2 text-sm font-semibold text-danger-text transition-colors hover:bg-danger-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-danger disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isDeleting ? "Eliminando…" : "Eliminar cuenta"}
        </button>
      </div>
    </Modal>
  );
}
