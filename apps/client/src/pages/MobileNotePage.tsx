import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { NoteEditor } from "../components/editor/NoteEditor";
import { useNoteStore } from "../stores/useNoteStore";

/**
 * MobileNotePage — `/notes/:id` on mobile.
 *
 * Resolves the route param to a note from the store, fetching it when only
 * the list copy (without content) is loaded. The note opens straight in the
 * editor: no read-only step and no "Editar" button. Changes save on their
 * own (auto-save, flushed on `visibilitychange` and unmount); favourite,
 * share and the other actions live in the shell header (`NoteHeaderActions`).
 */
export function MobileNotePage() {
  const { id } = useParams<{ id: string }>();
  const { notes, fetchNote, updateNote, conflicts, resolveConflict } = useNoteStore();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const note = id ? notes.find((n) => n.id === id) ?? null : null;

  useEffect(() => {
    if (!id) return;
    // Only skip the fetch when we already have a note WITH content.
    // The list endpoint (`GET /api/notes`) returns notes without the
    // `content` field (server-side projection to keep the list payload
    // small) — so a note in the store may have `content: ""` even
    // though the note object exists. Guarding on `if (note) return;`
    // would skip the detail fetch in that case and leave the editor
    // empty (mobile-note-edit lifted the read-only fallback that
    // PR3-hotfix on shell-redesign-v1 originally protected against).
    if (note?.content) return;
    let cancelled = false;
    setLoading(true);
    fetchNote(id)
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "No se pudo cargar la nota");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // We deliberately don't put `note` in the deps: the goal is to
    // fetch exactly once per id. Re-renders with a freshly-loaded
    // note must not re-fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, fetchNote]);

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-text-secondary">
        <p className="text-sm">No se pudo cargar la nota.</p>
        <p className="text-xs text-text-secondary/80">{error}</p>
      </div>
    );
  }

  // The list copy has no body: wait for the full note before opening the
  // editor, so it never starts (and auto-saves) from an empty body.
  if (!note || (loading && !note.content)) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-text-secondary">
        {loading ? (
          <>
            <div
              aria-hidden="true"
              className="size-10 animate-spin rounded-full border-2 border-border border-t-accent"
            />
            <p className="text-sm">Cargando nota…</p>
          </>
        ) : (
          <p className="text-sm">Nota no encontrada.</p>
        )}
      </div>
    );
  }

  // Edit surface — mobile variant (no Cancelar/Guardar header,
  // bottom-mounted formatting toolbar, `pb-[env(safe-area-inset-bottom)]`
  // on the content area so the virtual keyboard never covers the last
  // line, auto-save flush on visibilitychange + unmount per REQ-EDIT-08).
  // `key={note.id}` resets the editor's local reducer + TipTap
  // instance when navigating between notes.
  return (
    <NoteEditor
      key={note.id}
      note={note}
      variant="mobile"
      onSave={async (data) => {
        if (!id) return;
        await updateNote(id, data);
      }}
      conflict={Boolean(conflicts?.[note.id])}
      onResolveConflict={(keep) => resolveConflict(note.id, keep)}
    />
  );
}