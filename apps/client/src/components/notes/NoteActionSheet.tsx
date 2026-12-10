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
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-labelledby="note-action-sheet-title"
      className="fixed inset-x-0 bottom-0 top-auto z-50 m-0 w-full max-w-full rounded-t-2xl border-0 bg-surface-elevated p-0 text-text-primary shadow-2xl backdrop:bg-black/50 md:inset-0 md:m-auto md:max-w-sm md:rounded-2xl"
    >
      <div className="flex flex-col px-4 pb-[calc(1rem+var(--safe-bottom,0px))] pt-2.5">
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
    </dialog>
  );
}
