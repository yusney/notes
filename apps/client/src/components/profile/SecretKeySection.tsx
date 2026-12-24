import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useSecretKeyStore, SecretKeyExistsError } from "../../stores/useSecretKeyStore";
import { WrongSecretError } from "../../lib/secretCrypto";

export const SECRET_PASSWORD_MIN_LENGTH = 8;

const inputClass =
  "w-full bg-surface border border-border px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent";
const primaryButton =
  "text-sm px-4 py-2 bg-accent text-accent-text hover:bg-accent-hover disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const secondaryButton =
  "text-sm px-3 py-1.5 border border-border text-text-secondary hover:text-text-primary transition-colors";

function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < SECRET_PASSWORD_MIN_LENGTH)
    return `La contraseña necesita al menos ${SECRET_PASSWORD_MIN_LENGTH} caracteres.`;
  if (password !== confirm) return "Las contraseñas no coinciden.";
  return null;
}

function failureMessage(err: unknown, wrongSecret: string): string {
  if (err instanceof WrongSecretError) return wrongSecret;
  if (err instanceof SecretKeyExistsError)
    return "Ya tenés una contraseña de bloques secretos creada desde otro dispositivo. Recargá la página.";
  return "No se pudo completar. Revisá tu conexión e intentá de nuevo.";
}

interface NewPasswordFormProps {
  /** Fields shown before the new password (current password, recovery code). */
  children?: ReactNode;
  submitLabel: string;
  ready?: boolean;
  wrongSecret?: string;
  onSubmit: (password: string) => Promise<void>;
  onCancel?: () => void;
}

/** New password + confirmation, validated locally before `onSubmit` runs. */
function NewPasswordForm({ children, submitLabel, ready = true, wrongSecret = "", onSubmit, onCancel }: NewPasswordFormProps) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = passwordProblem(password, confirm);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await onSubmit(password);
    } catch (err) {
      setError(failureMessage(err, wrongSecret));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {children}
      <input
        type="password"
        aria-label="Nueva contraseña"
        placeholder="Nueva contraseña"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className={inputClass}
      />
      <input
        type="password"
        aria-label="Repetir contraseña"
        placeholder="Repetir contraseña"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        className={inputClass}
      />
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !ready} className={primaryButton}>
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className={secondaryButton} onClick={onCancel}>
            Cancelar
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </form>
  );
}

function ChangePasswordForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const changePassword = useSecretKeyStore((s) => s.changePassword);
  const [current, setCurrent] = useState("");
  return (
    <NewPasswordForm
      submitLabel="Cambiar"
      ready={current.length > 0}
      wrongSecret="La contraseña actual es incorrecta."
      onSubmit={async (password) => {
        await changePassword(current, password);
        onDone();
      }}
      onCancel={onCancel}
    >
      <input
        type="password"
        aria-label="Contraseña actual"
        placeholder="Contraseña actual"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        className={inputClass}
      />
    </NewPasswordForm>
  );
}

function RecoverForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const recover = useSecretKeyStore((s) => s.recover);
  const [code, setCode] = useState("");
  return (
    <NewPasswordForm
      submitLabel="Recuperar"
      ready={code.trim().length > 0}
      wrongSecret="El código de recuperación es incorrecto."
      onSubmit={async (password) => {
        await recover(code, password);
        onDone();
      }}
      onCancel={onCancel}
    >
      <input
        type="text"
        aria-label="Código de recuperación"
        placeholder="Código de recuperación"
        autoComplete="off"
        spellCheck={false}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className={inputClass}
      />
    </NewPasswordForm>
  );
}

function RecoveryCodeNotice({ code, onDismiss }: { code: string; onDismiss: () => void }) {
  return (
    <div className="space-y-2 border border-accent p-3">
      <p className="text-xs text-text-primary">
        Este es tu código de recuperación. Guardalo fuera de la app (por ejemplo, en tu gestor de contraseñas): no
        se vuelve a mostrar.
      </p>
      <code className="block break-all text-sm text-text-primary select-all">{code}</code>
      <button type="button" className={secondaryButton} onClick={onDismiss}>
        Ya lo guardé
      </button>
    </div>
  );
}

type Mode = "idle" | "change" | "recover";

function ManageSecretKey({ unlocked }: { unlocked: boolean }) {
  const lock = useSecretKeyStore((s) => s.lock);
  const [mode, setMode] = useState<Mode>("idle");
  const [message, setMessage] = useState<string | null>(null);

  function done(text: string) {
    setMode("idle");
    setMessage(text);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-text-secondary">
          {unlocked ? "Desbloqueados en este dispositivo." : "Bloqueados."}
        </span>
        {unlocked && (
          <button type="button" className={secondaryButton} onClick={lock}>
            Bloquear ahora
          </button>
        )}
        {mode === "idle" && (
          <>
            <button type="button" className={secondaryButton} onClick={() => setMode("change")}>
              Cambiar contraseña
            </button>
            <button type="button" className={secondaryButton} onClick={() => setMode("recover")}>
              Olvidé la contraseña
            </button>
          </>
        )}
      </div>
      {mode === "change" && (
        <ChangePasswordForm onDone={() => done("Contraseña cambiada.")} onCancel={() => setMode("idle")} />
      )}
      {mode === "recover" && (
        <RecoverForm
          onDone={() => done("Listo: ya podés usar tu nueva contraseña.")}
          onCancel={() => setMode("idle")}
        />
      )}
      {message && <p className="text-xs text-text-secondary">{message}</p>}
    </div>
  );
}

/**
 * Secret blocks: the password that encrypts them in this app (not the account password),
 * the recovery code shown once at setup, password change, recovery and "lock now".
 */
export function SecretKeySection() {
  const status = useSecretKeyStore((s) => s.status);
  const load = useSecretKeyStore((s) => s.load);
  const setup = useSecretKeyStore((s) => s.setup);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (status === "unknown") void load().catch(() => setLoadFailed(true));
  }, [status, load]);

  return (
    <section className="space-y-4 border-t border-border pt-6">
      <div className="space-y-1">
        <h2 className="text-base font-medium text-text-primary">Bloques secretos</h2>
        <p className="text-xs text-text-secondary">
          Se cifran en este dispositivo con una contraseña propia, distinta de la de tu cuenta: el servidor solo
          guarda texto ilegible. Si olvidás la contraseña y perdés el código de recuperación, no hay forma de
          recuperarlos. La búsqueda no encuentra texto dentro de un bloque secreto, y el título de la nota no se
          cifra.
        </p>
      </div>

      {recoveryCode && <RecoveryCodeNotice code={recoveryCode} onDismiss={() => setRecoveryCode(null)} />}

      {status === "unknown" && (
        <p className={loadFailed ? "text-xs text-danger" : "text-xs text-text-secondary"}>
          {loadFailed ? "No se pudo cargar la configuración." : "Cargando…"}
        </p>
      )}

      {status === "none" && (
        <NewPasswordForm
          submitLabel="Crear contraseña"
          onSubmit={async (password) => setRecoveryCode(await setup(password))}
        />
      )}

      {(status === "locked" || status === "unlocked") && <ManageSecretKey unlocked={status === "unlocked"} />}
    </section>
  );
}
