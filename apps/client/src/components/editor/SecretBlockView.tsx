/**
 * Node view for a secret block (see secretBlock.ts).
 *
 * Locked: a card with a lock and "Mostrar". Revealing asks for the secret password when the
 * key is locked. Revealed: the plaintext, editable in the editor (re-encrypted shortly after
 * each change) and read-only in the viewer. The plaintext only lives in this component's state.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useSecretKeyStore } from "../../stores/useSecretKeyStore";
import { MalformedSecretError, WrongSecretError } from "../../lib/secretCrypto";
import { registerSecretFlush } from "./secretBlockFlush";

/** Delay before an edit is re-encrypted into the node. */
export const SECRET_BLOCK_ENCRYPT_DELAY_MS = 250;

const buttonClass =
  "rounded border border-border bg-surface-elevated px-2 py-0.5 text-xs font-medium text-text-secondary transition-colors hover:text-text-primary";

export function SecretBlockView({
  node,
  editor,
  updateAttributes,
}: Pick<NodeViewProps, "node" | "editor" | "updateAttributes">) {
  const status = useSecretKeyStore((s) => s.status);
  const load = useSecretKeyStore((s) => s.load);
  const unlock = useSecretKeyStore((s) => s.unlock);
  const encrypt = useSecretKeyStore((s) => s.encrypt);
  const decrypt = useSecretKeyStore((s) => s.decrypt);

  const ciphertext = (node.attrs.ciphertext as string | null) || null;
  const editable = editor.isEditable;

  // A block just inserted while the key is unlocked opens ready to write.
  const [plaintext, setPlaintext] = useState<string | null>(() =>
    editable && !ciphertext && useSecretKeyStore.getState().status === "unlocked" ? "" : null,
  );
  const [askPassword, setAskPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The text waiting for `pending`, so a flush can write it without waiting for a render. */
  const pendingText = useRef("");
  /** The encryption in progress, so a save can wait for it. */
  const inflight = useRef<Promise<void> | null>(null);
  /** Bumped whenever revealed text becomes stale; async work started before a bump is dropped. */
  const editSeq = useRef(0);
  /** The last ciphertext this view wrote itself, so its own update is not mistaken for a replacement. */
  const written = useRef<string | null>(ciphertext);

  function forget() {
    if (pending.current) clearTimeout(pending.current);
    pending.current = null;
    editSeq.current += 1;
    setPlaintext(null);
  }

  useEffect(() => {
    if (status === "unknown") void load();
  }, [status, load]);

  // A lock (manual, auto-lock or sign-out) drops the plaintext from memory.
  useEffect(
    () =>
      useSecretKeyStore.subscribe((state) => {
        if (state.status !== "unlocked") forget();
      }),
    [],
  );

  // ProseMirror reuses this view when the node's ciphertext is replaced (sync, conflict
  // resolution, undo, another note loaded in the viewer): the revealed text belongs to the
  // old ciphertext, so hide it and drop any pending edit instead of writing it into the new one.
  useEffect(() => {
    if (ciphertext === written.current) return;
    written.current = ciphertext;
    forget();
  }, [ciphertext]);

  // Saves wait for pending edits (see secretBlockFlush.ts); a block that goes away with an edit
  // still pending writes it rather than dropping it.
  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => {
    const unregister = registerSecretFlush(editor, () => flushRef.current());
    return () => {
      unregister();
      void flushRef.current();
    };
  }, [editor]);

  async function reveal() {
    setError(null);
    const seq = editSeq.current;
    try {
      const text = ciphertext ? await decrypt(ciphertext) : "";
      // Locked or replaced while decrypting: don't show stale text.
      if (seq === editSeq.current && useSecretKeyStore.getState().status === "unlocked") setPlaintext(text);
    } catch (err) {
      setError(
        err instanceof MalformedSecretError
          ? "Este bloque está dañado y no se puede leer."
          : "No se pudo descifrar este bloque.",
      );
    }
  }

  function handleShow() {
    if (status === "unlocked") void reveal();
    else setAskPassword(true);
  }

  async function handleUnlock(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setBusy(true);
    setError(null);
    try {
      await unlock(password);
      setPassword("");
      setAskPassword(false);
      await reveal();
    } catch (err) {
      setError(err instanceof WrongSecretError ? "Contraseña incorrecta." : "No se pudo desbloquear.");
    } finally {
      setBusy(false);
    }
  }

  function persist(text: string): Promise<void> {
    const seq = ++editSeq.current;
    const run = encrypt(text)
      .then((blob) => {
        if (seq !== editSeq.current) return;
        written.current = blob;
        updateAttributes({ ciphertext: blob });
      })
      .catch(() => setError("No se pudo guardar el bloque: desbloquealo de nuevo."))
      .finally(() => {
        if (inflight.current === run) inflight.current = null;
      });
    inflight.current = run;
    return run;
  }

  function handleChange(text: string) {
    setPlaintext(text);
    pendingText.current = text;
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(() => {
      pending.current = null;
      persist(text);
    }, SECRET_BLOCK_ENCRYPT_DELAY_MS);
  }

  /** Encrypt a pending edit now; resolves once every edit so far is in the node. */
  function flush(): Promise<void> {
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
      return persist(pendingText.current);
    }
    return inflight.current ?? Promise.resolve();
  }

  function handleHide() {
    void flush();
    setPlaintext(null);
  }

  async function handleCopy() {
    if (plaintext === null) return;
    await navigator.clipboard.writeText(plaintext);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <NodeViewWrapper
      className="secret-block my-3 rounded-lg border border-border bg-surface-elevated p-3"
      contentEditable={false}
      data-testid="secret-block"
    >
      <div className="flex items-center gap-2">
        <span aria-hidden="true">🔒</span>
        <span className="text-sm font-medium text-text-primary">Bloque secreto</span>
        <div className="ml-auto flex gap-1">
          {plaintext !== null ? (
            <>
              <button type="button" className={buttonClass} onClick={handleCopy}>
                {copied ? "Copiado ✓" : "Copiar"}
              </button>
              <button type="button" className={buttonClass} onClick={handleHide}>
                Ocultar
              </button>
            </>
          ) : (
            status !== "none" &&
            !askPassword && (
              <button type="button" className={buttonClass} onClick={handleShow}>
                Mostrar
              </button>
            )
          )}
        </div>
      </div>

      {status === "none" && plaintext === null && (
        <p className="mt-2 text-xs text-text-secondary">
          Configurá tu contraseña de bloques secretos en Perfil para usar este bloque.
        </p>
      )}

      {askPassword && plaintext === null && (
        <form className="mt-2 flex gap-2" onSubmit={handleUnlock}>
          <input
            type="password"
            aria-label="Contraseña de bloques secretos"
            placeholder="Contraseña de bloques secretos"
            autoComplete="off"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-w-0 flex-1 rounded border border-border bg-surface px-2 py-1 text-sm text-text-primary"
          />
          <button type="submit" className={buttonClass} disabled={busy || password.length === 0}>
            Desbloquear
          </button>
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setAskPassword(false);
              setPassword("");
              setError(null);
            }}
          >
            Cancelar
          </button>
        </form>
      )}

      {plaintext !== null &&
        (editable ? (
          <textarea
            aria-label="Contenido secreto"
            spellCheck={false}
            autoComplete="off"
            value={plaintext}
            onChange={(e) => handleChange(e.target.value)}
            onBlur={() => void flush()}
            rows={Math.max(2, plaintext.split("\n").length)}
            className="mt-2 w-full resize-y rounded border border-border bg-surface px-2 py-1 font-mono text-sm text-text-primary"
          />
        ) : (
          <pre
            aria-label="Contenido secreto"
            className="mt-2 whitespace-pre-wrap break-words rounded bg-surface px-2 py-1 font-mono text-sm text-text-primary"
          >
            {plaintext}
          </pre>
        ))}

      {error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </NodeViewWrapper>
  );
}
