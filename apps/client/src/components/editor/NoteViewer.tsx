import { useState, useEffect } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
// REQ-PERF-05 — lowlight CSS ships with the viewer lazy chunk.
import "../../styles/lowlight.css";
import { discoverAndRegisterGrammars } from "./grammarLoader";
import { viewerExtensions, lowlight, spellcheckAttributes } from "./extensions";
import type { Note } from "../../types";
import { ShareDialog } from "../share/ShareDialog";
import { EditIcon, NotesIcon, ShareIcon, StarIcon } from "../ui/icons";
import { relativeDate } from "../../lib/relativeDate";

/**
 * Mobile breakpoint (matches Tailwind `md:`). Module-local — not
 * exported, because no test or other module needs to reuse it (the
 * previous export was dead code).
 */
const MOBILE_MAX_PX = 767;

interface NoteViewerProps {
  note: Note;
  onEdit: () => void;
  /**
   * Force the TipTap editor into read-only mode. Defaults to `true` to
   * preserve the original viewer behavior — the viewer is read-only by
   * design (mobile v1.0 is read-only per REQ-VIEW-01 / spec scope).
   *
   * On a touch viewport (max-width: 767px) we ALWAYS force read-only
   * regardless of this prop, because the v1.0 mobile UX is read-only.
   * Desktop callers can opt-in to editable if needed (currently no
   * caller does — the wide-viewport editor uses the separate NoteEditor).
   */
  readOnly?: boolean;
  /** Space the note belongs to, shown in the header breadcrumb. */
  spaceName?: string;
  /** Favourite toggle in the header (shown when given). */
  onToggleFavorite?: () => void;
}

/**
 * `useIsMobile` — minimal matchMedia hook returning `true` when the
 * viewport is at or below the mobile breakpoint. Re-renders on change.
 */
function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia(`(max-width: ${MOBILE_MAX_PX}px)`).matches;
  });
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia(`(max-width: ${MOBILE_MAX_PX}px)`);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    if (mql.addEventListener) mql.addEventListener("change", onChange);
    else mql.addListener(onChange);
    return () => {
      if (mql.removeEventListener) mql.removeEventListener("change", onChange);
      else mql.removeListener(onChange);
    };
  }, []);
  return isMobile;
}

export function NoteViewer({ note, onEdit, readOnly = true, spaceName, onToggleFavorite }: NoteViewerProps) {
  const [shareOpen, setShareOpen] = useState(false);
  const isMobile = useIsMobile();

  // Force read-only on mobile regardless of the prop — v1.0 mobile UX
  // is read-only per REQ-VIEW-01 and spec scope ("mobile editor deferred
  // to v1.1"). This is the strongest invariant for S7 (no editor
  // surface on the back-nav target).
  const effectiveReadOnly = readOnly || isMobile;

  const viewer = useEditor({
    extensions: viewerExtensions,
    content: note.content,
    editable: !effectiveReadOnly,
    immediatelyRender: false,
    editorProps: { attributes: spellcheckAttributes },
  });

  // Lazy grammar discovery — fires on every editor update so freshly
  // inserted code blocks register their grammar before TipTap's
  // renderer asks `lowlight.highlight(language, value)`. Also runs
  // once on initial mount (via the same effect on `viewer`).
  useEffect(() => {
    if (!viewer) return;
    discoverAndRegisterGrammars(viewer, lowlight);
    if (typeof viewer.on !== "function") return;
    const onUpdate = () => discoverAndRegisterGrammars(viewer, lowlight);
    viewer.on("update", onUpdate);
    return () => {
      viewer.off("update", onUpdate);
    };
  }, [viewer]);

  useEffect(() => {
    viewer?.commands.setContent(note.content, { emitUpdate: false });
  }, [note.content, viewer]);

  return (
    <div className="flex h-full w-full flex-1 flex-col overflow-hidden bg-surface">
      {/*
        Header: where the note lives ("Espacio / título"), then favourite,
        Compartir and Editar. The title itself is the large heading in the
        content below.
      */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border/60 bg-surface-elevated px-6 py-3">
        <p className="min-w-0 flex-1 truncate text-[13px] text-text-secondary" data-testid="viewer-breadcrumb">
          {spaceName && (
            <>
              {spaceName}
              <span aria-hidden="true" className="mx-1.5">/</span>
            </>
          )}
          <span className="font-medium text-text-primary">{note.title}</span>
        </p>
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={note.isFavorite ? "Quitar de favoritas" : "Marcar como favorita"}
            aria-pressed={note.isFavorite ?? false}
            className={`grid size-9 place-items-center rounded-lg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${note.isFavorite ? "text-accent" : "text-text-secondary hover:text-text-primary"}`}
          >
            <StarIcon size={18} filled={note.isFavorite ?? false} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setShareOpen(true)}
          aria-label="Compartir nota"
          className="flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium text-text-primary transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ShareIcon size={16} />
          Compartir
        </button>
        <button
          type="button"
          onClick={onEdit}
          aria-label="Editar nota"
          className="flex min-h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[13px] font-semibold text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
        >
          <EditIcon size={16} strokeWidth={2} />
          Editar
        </button>
      </div>

      <ShareDialog noteId={note.id} isOpen={shareOpen} onClose={() => setShareOpen(false)} />

      <div className="note-viewer flex-1 overflow-x-hidden overflow-y-auto px-4 py-6 md:px-8">
        <header className="mx-auto mb-6 w-full max-w-3xl">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight text-text-primary">{note.title}</h1>
          {relativeDate(note.updatedAt ?? note.createdAt) && (
            <p className="mt-2 text-[13px] text-text-secondary">
              Editada {relativeDate(note.updatedAt ?? note.createdAt).toLowerCase()}
            </p>
          )}
        </header>
        {note.content ? (
          <div className="mx-auto w-full max-w-3xl">
            <EditorContent editor={viewer} />
          </div>
        ) : (
          // Empty-state for a brand-new note or one whose content the
          // user has cleared. Wrapped in a dashed-border card so the
          // affordance has visual weight on a phone screen — a small
          // centred paragraph in a huge blank scroll area looked
          // broken (regression reported on mobile v1).
          //
          // Layout:
          //   - Outer flex column is `h-full` so the card can be
          //     vertically centred in the note-viewer scroll area.
          //   - The card itself uses `max-w-xs` so it never stretches
          //     edge-to-edge on a wider screen (wide viewport) and stays
          //     thumb-friendly on mobile.
          //   - The CTA reuses the same `onEdit` prop the header's
          //     `Editar` button calls, so the parent's transition
          //     logic (MainLayout's `setIsEditing(true)` /
          //     MobileNotePage's local `isEditing`) handles the swap.
          <div
            data-testid="viewer-empty-state"
            className="flex h-full flex-col items-center justify-center text-center"
          >
            {/*
              The card fills the content area width on mobile so it
              covers the full screen width minus the content area's
              `px-4` padding. On wide viewports it's capped via `md:max-w-xs`
              so the card stays a readable narrow strip in the right
              pane of the split-view layout (REQ-WIDE-01).
            */}
            <div className="flex w-full md:max-w-xs flex-col items-center gap-5 rounded-2xl border border-dashed border-border bg-surface-elevated/40 px-6 py-10">
              <NotesIcon size={48} strokeWidth={1.4} className="text-text-secondary" />
              <div>
                <p className="text-base font-semibold text-text-primary">Esta nota está vacía</p>
                <p className="mt-1 text-sm text-text-secondary">
                  Usá el botón de abajo para empezar a escribir.
                </p>
              </div>
              <button
                type="button"
                onClick={onEdit}
                className="mt-1 rounded-full bg-accent px-5 py-2 text-sm font-semibold text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Empezar a escribir
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
