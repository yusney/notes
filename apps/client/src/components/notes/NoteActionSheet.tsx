import type { Tab } from "../../types";
import { MoveIcon, ShareIcon, StarIcon, TrashIcon } from "../ui/icons";

interface NoteActionSheetProps {
  open: boolean;
  onClose: () => void;
  noteTitle: string;
  /** Second line under the title, e.g. "En General". */
  subtitle?: string;
  isFavorite?: boolean;
  /** The note's space: its button is marked as current in "Mover a…". */
  currentTabId?: string;
  /** Spaces offered by "Mover a…". */
  tabs?: Tab[];
  /** Each action shows only when its handler is given. */
  onToggleFavorite?: () => void;
  onMove?: (tabId: string) => void;
  onShare?: () => void;
  onDelete?: () => void;
}

const ROW =
  "flex min-h-12 min-w-11 w-full items-center gap-3.5 rounded-lg px-2 text-left text-base font-medium transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/**
 * NoteActionSheet — the actions of one note, opened by a long press on mobile
 * (and by "Más acciones" in the note header). A native `<dialog>` drawn as a
 * bottom sheet, so focus trap, Escape and the backdrop tap come for free.
 *
 * Every action closes the sheet. "Mover a…" lists the spaces as buttons
 * right in the sheet; the delete action sits apart, in the danger colour.
 */
export function NoteActionSheet({
  open,
  onClose,
  noteTitle,
  subtitle,
  isFavorite = false,
  currentTabId,
  tabs = [],
  onToggleFavorite,
  onMove,
  onShare,
  onDelete,
}: NoteActionSheetProps) {
  if (!open) return null;

  function run(action: () => void) {
    action();
    onClose();
  }

  const moveTargets = onMove ? tabs : [];

  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby="note-action-sheet-title"
      className="fixed inset-0 z-50 m-0 h-full max-h-none w-full max-w-none border-0 bg-transparent p-0 text-text-primary backdrop:bg-transparent"
    >
      <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col rounded-t-2xl bg-surface-elevated px-4 pb-[calc(1rem+var(--safe-bottom,0px))] pt-2.5 shadow-2xl md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:w-full md:max-w-sm md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl">
        <div aria-hidden="true" className="mx-auto mb-3 h-1 w-9 rounded-full bg-border md:hidden" />
        <div className="border-b border-border px-1 pb-3">
          <h2 id="note-action-sheet-title" className="truncate text-[17px] font-bold tracking-tight">
            {noteTitle}
          </h2>
          {subtitle && <p className="mt-0.5 text-[13px] text-text-secondary">{subtitle}</p>}
        </div>

        <div role="group" aria-label={`Acciones para ${noteTitle}`} className="flex flex-col pt-1.5">
          {onToggleFavorite && (
            <button
              type="button"
              data-testid="note-action-sheet-option-favorite"
              onClick={() => run(onToggleFavorite)}
              className={ROW}
            >
              <StarIcon size={22} filled={isFavorite} className="text-accent" />
              {isFavorite ? "Quitar de favoritas" : "Marcar como favorita"}
            </button>
          )}

          {moveTargets.length > 1 && onMove && (
            <div role="group" aria-labelledby="note-action-sheet-move" className="pb-2">
              <p id="note-action-sheet-move" className="flex min-h-11 items-center gap-3.5 px-2 text-base font-medium">
                <MoveIcon size={22} className="text-text-secondary" />
                Mover a…
              </p>
              <div className="flex flex-wrap gap-2 pl-11">
                {moveTargets.map((tab) => {
                  const isCurrent = tab.id === currentTabId;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`note-action-sheet-move-${tab.id}`}
                      disabled={isCurrent}
                      aria-current={isCurrent ? "true" : undefined}
                      onClick={() => run(() => onMove(tab.id))}
                      className={`min-h-11 rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        isCurrent
                          ? "border-accent bg-accent-subtle font-semibold text-text-primary"
                          : "border-border font-medium text-text-secondary hover:border-accent hover:text-text-primary"
                      }`}
                    >
                      {tab.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {onShare && (
            <button
              type="button"
              data-testid="note-action-sheet-option-share"
              onClick={() => run(onShare)}
              className={ROW}
            >
              <ShareIcon size={22} className="text-text-secondary" />
              Compartir enlace
            </button>
          )}

          {onDelete && (
            <>
              {(onToggleFavorite || onShare || moveTargets.length > 1) && (
                <div aria-hidden="true" className="my-1.5 h-px bg-border" />
              )}
              <button
                type="button"
                data-testid="note-action-sheet-option-delete"
                onClick={() => run(onDelete)}
                className={`${ROW} font-semibold text-danger hover:bg-danger/10`}
              >
                <TrashIcon size={22} />
                Mover a la papelera
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          data-testid="note-action-sheet-cancel"
          onClick={onClose}
          className="mt-2 min-h-11 rounded-lg bg-surface px-4 text-sm font-semibold text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Cancelar
        </button>
      </div>
      {/* Tapping outside the sheet closes it. After the sheet in the DOM so
          opening the dialog focuses the sheet, not this; Escape and Cancelar
          cover the keyboard. */}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Cerrar"
        data-testid="note-action-sheet-backdrop"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/50"
      />
    </dialog>
  );
}
