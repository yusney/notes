import { useRef, useState } from "react";
import { previewText } from "../../lib/notePreview";
import type { Note, Tab } from "../../types";
import type { SortBy } from "../../stores/useNoteStore";
import { useDraggable } from "@dnd-kit/core";
import { Pagination } from "./Pagination";
import { MoveToTabMenu } from "./MoveToTabMenu";
import { NoteActionSheet } from "./NoteActionSheet";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";
import { InfiniteScrollSentinel } from "./InfiniteScrollSentinel";
import { SortSelect } from "./SortSelect";
import { ShareDialog } from "../share/ShareDialog";
import { DragIcon, MoveIcon, StarIcon, TrashIcon } from "../ui/icons";
import { relativeDate } from "../../lib/relativeDate";

/**
 * Module-scope empty array used as the default for the optional `tabs` prop,
 * so rows don't get a fresh `[]` every render.
 */
const EMPTY_TABS: Tab[] = [];

/** Long-press duration before the action sheet opens (per Material 3). */
const LONG_PRESS_MS = 500;
/** Touch drift (px) beyond which a pending long press is cancelled (it's a scroll). */
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

interface NoteListProps {
  notes: Note[];
  /** Spaces: names the space on each row and feeds "Mover a…". */
  tabs?: Tab[];
  activeNoteId: string | null;
  onNoteSelect: (noteId: string) => void;
  onCreateNote: () => void;
  /** Hover action "Eliminar" (with `rowActions`). */
  onDeleteNote?: (noteId: string) => void;
  /** Favourite toggle: hover action (with `rowActions`) and in the action sheet. */
  onToggleFavorite?: (noteId: string) => void;
  /** Shows the drag handle; the drop logic lives in MainLayout's DndContext. */
  enableDrag?: boolean;
  /** "Mover a…": hover action (with `rowActions`) and in the action sheet. */
  onMoveToTab?: (noteId: string, tabId: string) => void;
  /** Overrides what a long press does (default: open the action sheet). */
  onLongPress?: (noteId: string) => void;
  /**
   * "cards": separate rounded cards (mobile). "compact": tight rows where only
   * the hovered and the open note are raised (desktop).
   */
  variant?: "cards" | "compact";
  /** Header title (space name). Without it no header is drawn. */
  title?: string;
  /** Count shown in the header; defaults to the rows on screen. */
  count?: number;
  /** Names the note's space on each row: for lists that mix spaces. */
  showSpace?: boolean;
  /** Favourite / move / delete buttons that appear on hover (mouse UIs). */
  rowActions?: boolean;
  searchQuery?: string;
  /** Shown instead of "Crea tu primera nota" when a filter left the list empty. */
  emptyMessage?: string;
  sortBy?: SortBy;
  onSortChange?: (sortBy: SortBy) => void;
  pagination?: {
    page: number;
    pageSize: number;
    totalCount: number;
    onPageChange: (page: number) => void;
  };
  paginationMobileLayout?: boolean;
  /** Mobile: load more when the end of the list scrolls into view. */
  infiniteScroll?: boolean;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
}

export function NoteList({
  notes,
  tabs = EMPTY_TABS,
  activeNoteId,
  onNoteSelect,
  onCreateNote,
  onDeleteNote,
  onToggleFavorite,
  enableDrag = false,
  onMoveToTab,
  onLongPress,
  variant = "compact",
  title,
  count,
  showSpace = true,
  rowActions = false,
  searchQuery = "",
  emptyMessage,
  sortBy,
  onSortChange,
  pagination,
  paginationMobileLayout = false,
  infiniteScroll = false,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
}: NoteListProps) {
  const [sheetNoteId, setSheetNoteId] = useState<string | null>(null);
  const [deleteDialogNoteId, setDeleteDialogNoteId] = useState<string | null>(null);
  const [shareNoteId, setShareNoteId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const sheetNote = sheetNoteId ? notes.find((n) => n.id === sheetNoteId) ?? null : null;
  const deleteDialogNote = deleteDialogNoteId
    ? notes.find((n) => n.id === deleteDialogNoteId) ?? null
    : null;
  const shownCount = count ?? notes.length;
  const isCards = variant === "cards";

  return (
    <div
      data-testid="note-list"
      className="flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-surface"
    >
      {title !== undefined && (
        <div className="flex items-end gap-2 px-5 pb-3 pt-5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-xl font-bold tracking-tight text-text-primary">{title}</h2>
            <p className="mt-0.5 text-[13px] text-text-secondary" data-testid="note-list-count">
              {shownCount} {shownCount === 1 ? "nota" : "notas"}
            </p>
          </div>
          {onSortChange && <SortSelect value={sortBy ?? "creation"} onChange={onSortChange} />}
        </div>
      )}

      <ul
        ref={listRef}
        data-testid="note-list-scroller"
        className={`min-h-0 flex-1 overflow-y-auto ${isCards ? "flex flex-col gap-2 px-4 pb-4 pt-1" : "flex flex-col gap-0.5 px-2.5 pb-4"}`}
      >
        {notes.length === 0 ? (
          <li className="m-2 rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-text-secondary">
            {searchQuery ? (
              <>
                No se encontraron notas para{" "}
                <span className="font-medium text-text-primary">"{searchQuery}"</span>
                <p className="mt-2">
                  <button
                    type="button"
                    onClick={onCreateNote}
                    className="font-medium text-accent hover:text-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    Crear una nota nueva
                  </button>
                </p>
              </>
            ) : emptyMessage ? (
              <p>{emptyMessage}</p>
            ) : (
              <>
                <p>Crea tu primera nota</p>
                <button
                  type="button"
                  onClick={onCreateNote}
                  className="mt-3 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  Nueva nota
                </button>
              </>
            )}
          </li>
        ) : (
          notes.map((note) => (
            <NoteRow
              key={note.id}
              note={note}
              tabs={tabs}
              isActive={activeNoteId === note.id}
              isCards={isCards}
              showSpace={showSpace}
              onNoteSelect={onNoteSelect}
              onDeleteNote={rowActions ? onDeleteNote : undefined}
              onToggleFavorite={rowActions ? onToggleFavorite : undefined}
              onMoveToTab={rowActions ? onMoveToTab : undefined}
              enableDrag={enableDrag}
              onLongPress={onLongPress ?? setSheetNoteId}
            />
          ))
        )}
        {infiniteScroll && notes.length > 0 && (
          <>
            <li className="px-2 pb-1">
              <InfiniteScrollSentinel
                enabled={hasMore && !isLoadingMore}
                onIntersect={() => onLoadMore?.()}
                rootRef={listRef}
              />
            </li>
            {hasMore && (
              <li className="px-2 pb-2">
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={isLoadingMore}
                  data-testid="load-more"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs font-semibold text-text-primary transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {isLoadingMore ? "Cargando…" : "Cargar más"}
                </button>
              </li>
            )}
            {!hasMore && (
              <li className="px-2 pb-2 text-center text-[11px] text-text-secondary">
                — {notes.length} {notes.length === 1 ? "nota" : "notas"} —
              </li>
            )}
          </>
        )}
      </ul>
      {/* Desktop pages; mobile scrolls forever (infiniteScroll) instead. */}
      {pagination && !infiniteScroll && (
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          totalCount={pagination.totalCount}
          onPageChange={pagination.onPageChange}
          mobileLayout={paginationMobileLayout}
        />
      )}

      {sheetNote && (
        <NoteActionSheet
          open
          onClose={() => setSheetNoteId(null)}
          noteTitle={sheetNote.title}
          subtitle={spaceSubtitle(sheetNote, tabs)}
          isFavorite={sheetNote.isFavorite ?? false}
          currentTabId={sheetNote.tabId}
          tabs={tabs}
          onToggleFavorite={onToggleFavorite ? () => onToggleFavorite(sheetNote.id) : undefined}
          onMove={onMoveToTab ? (tabId) => onMoveToTab(sheetNote.id, tabId) : undefined}
          onShare={() => setShareNoteId(sheetNote.id)}
          onDelete={() => setDeleteDialogNoteId(sheetNote.id)}
        />
      )}

      {deleteDialogNote && (
        <DeleteConfirmDialog
          open
          onClose={() => setDeleteDialogNoteId(null)}
          noteId={deleteDialogNote.id}
          noteTitle={deleteDialogNote.title}
        />
      )}

      {shareNoteId && (
        <ShareDialog noteId={shareNoteId} isOpen onClose={() => setShareNoteId(null)} />
      )}
    </div>
  );
}

/** "En General · editada ayer" — the sheet's line under the title. */
function spaceSubtitle(note: Note, tabs: Tab[]): string {
  const space = tabs.find((t) => t.id === note.tabId)?.name;
  const when = relativeDate(note.updatedAt ?? note.createdAt).toLowerCase();
  return [space && `En ${space}`, when && `editada ${when}`].filter(Boolean).join(" · ");
}


interface NoteRowProps {
  note: Note;
  tabs: Tab[];
  isActive: boolean;
  isCards: boolean;
  showSpace: boolean;
  onNoteSelect: (noteId: string) => void;
  onDeleteNote?: (noteId: string) => void;
  onToggleFavorite?: (noteId: string) => void;
  onMoveToTab?: (noteId: string, tabId: string) => void;
  enableDrag: boolean;
  onLongPress: (noteId: string) => void;
}

const ROW_ACTION =
  "grid size-8 place-items-center rounded-md bg-surface-elevated shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const ROW_ACTION_IDLE = "text-text-secondary hover:text-text-primary";
// Room kept at the end of the title for the action buttons over it: the
// favourite star when it is always shown, and every action on hover/focus.
const HOVER_ROOM = ["", "group-hover:pr-9 group-focus-within:pr-9", "group-hover:pr-18 group-focus-within:pr-18", "group-hover:pr-27 group-focus-within:pr-27"];

function titleRoom(note: Note, ...actions: Array<unknown>): string {
  const count = actions.filter(Boolean).length;
  const always = note.isFavorite && actions[0] ? "pr-9" : "";
  return `${always} ${HOVER_ROOM[count]}`.trim();
}

const HOVER_ONLY = "opacity-0 focus-visible:opacity-100 group-hover:opacity-100";

function NoteRow({
  note,
  tabs,
  isActive,
  isCards,
  showSpace,
  onNoteSelect,
  onDeleteNote,
  onToggleFavorite,
  onMoveToTab,
  enableDrag,
  onLongPress,
}: NoteRowProps) {
  const draggable = useDraggable({ id: note.id, disabled: !enableDrag });
  const [isMoveMenuOpen, setIsMoveMenuOpen] = useState(false);

  // Long press: a timer started on touchstart, cancelled by a lift or by
  // moving past the tolerance (a scroll). When it fires, the click that
  // follows the lift must not also open the note.
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  function cancelLongPressTimer() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }

  function handleTouchStart(event: React.TouchEvent<HTMLButtonElement>) {
    const touch = event.touches[0];
    if (!touch) return;
    longPressFiredRef.current = false;
    longPressStartRef.current = { x: touch.clientX, y: touch.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      longPressTimerRef.current = null;
      onLongPress(note.id);
    }, LONG_PRESS_MS);
  }

  function handleTouchMove(event: React.TouchEvent<HTMLButtonElement>) {
    const start = longPressStartRef.current;
    const touch = event.touches[0];
    if (!start || !touch) return;
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > LONG_PRESS_MOVE_TOLERANCE_PX) {
      cancelLongPressTimer();
    }
  }

  function handleRowClick() {
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    onNoteSelect(note.id);
  }

  const tabName = showSpace ? (tabs.find((t) => t.id === note.tabId)?.name ?? null) : null;
  // List items come without their body: the server's excerpt stands in.
  // "Vacía" only when the body is known to be empty.
  const preview = note.content ? previewText(note.content) : (note.excerpt ?? "");
  const knownEmpty = !preview && note.excerpt !== undefined;
  const when = relativeDate(note.updatedAt ?? note.createdAt);
  const hasActions = Boolean(onToggleFavorite || onMoveToTab || onDeleteNote);

  const surface = isCards
    ? "rounded-2xl bg-surface-elevated px-4 py-3.5 shadow-sm"
    : `rounded-xl px-3 py-3 ${isActive ? "bg-surface-elevated shadow-sm" : "hover:bg-surface-elevated/60"}`;

  return (
    <li
      ref={draggable.setNodeRef}
      className="group relative flex items-stretch"
      style={draggable.isDragging ? { opacity: 0.4, cursor: "grabbing" } : undefined}
    >
      {enableDrag && (
        <button
          ref={draggable.setActivatorNodeRef}
          type="button"
          data-testid={`note-handle-${note.id}`}
          aria-label="Arrastrar nota"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          {...draggable.listeners}
          {...draggable.attributes}
          className="drag-handle flex w-4 shrink-0 cursor-grab items-center justify-center self-center rounded text-text-secondary/60 opacity-0 transition-opacity hover:text-accent focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent group-hover:opacity-100"
        >
          <DragIcon size={14} />
        </button>
      )}

      <button
        type="button"
        onClick={handleRowClick}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={cancelLongPressTimer}
        onContextMenu={(e) => {
          // Long press on Android also fires contextmenu: keep the sheet only.
          if (longPressFiredRef.current) e.preventDefault();
        }}
        aria-current={isActive ? "true" : undefined}
        data-testid={`note-row-${note.id}`}
        className={`min-w-0 flex-1 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${surface} ${isActive && isCards ? "ring-2 ring-accent" : ""}`}
      >
        <span className="flex items-center gap-2">
          <span className={`min-w-0 flex-1 truncate font-semibold tracking-tight text-text-primary ${isCards ? "text-base" : "text-sm"} ${titleRoom(note, onToggleFavorite, onMoveToTab, onDeleteNote)}`}>
            {note.title}
          </span>
          {note.isFavorite && !onToggleFavorite && (
            <StarIcon size={15} filled className="shrink-0 text-accent" aria-label="Favorita" role="img" aria-hidden={undefined} />
          )}
        </span>
        {preview ? (
          <span className={`mt-1 line-clamp-2 leading-snug text-text-secondary ${isCards ? "text-sm" : "text-[13px]"}`}>
            {preview}
          </span>
        ) : knownEmpty ? (
          <span className={`mt-1 block italic text-text-secondary/70 ${isCards ? "text-sm" : "text-[13px]"}`}>Vacía</span>
        ) : null}
        {when || tabName ? (
          <span className={`flex items-center gap-2 text-xs text-text-secondary ${isCards ? "mt-2" : "mt-1.5"}`}>
            {when && <span>{when}</span>}
            {when && tabName && <span aria-hidden="true" className="size-[3px] rounded-full bg-text-secondary/60" />}
            {tabName && (
              <span data-testid={`note-tab-eyebrow-${note.id}`} className="truncate font-medium">
                {tabName}
              </span>
            )}
          </span>
        ) : null}
      </button>

      {hasActions && (
        <div className="absolute right-2 top-2 flex gap-0.5">
          {onToggleFavorite && (
            <button
              type="button"
              onClick={() => onToggleFavorite(note.id)}
              aria-label={note.isFavorite ? "Quitar de favoritas" : "Marcar como favorita"}
              aria-pressed={note.isFavorite ?? false}
              className={`${ROW_ACTION} ${note.isFavorite ? "text-accent" : `${ROW_ACTION_IDLE} ${HOVER_ONLY}`}`}
            >
              <StarIcon size={16} filled={note.isFavorite ?? false} />
            </button>
          )}
          {onMoveToTab && (
            <button
              type="button"
              data-testid={`note-move-trigger-${note.id}`}
              aria-label="Mover a otro espacio"
              aria-haspopup="dialog"
              onClick={() => setIsMoveMenuOpen(true)}
              className={`${ROW_ACTION} ${ROW_ACTION_IDLE} ${HOVER_ONLY}`}
            >
              <MoveIcon size={16} />
            </button>
          )}
          {onDeleteNote && (
            <button
              type="button"
              data-testid={`note-delete-${note.id}`}
              onClick={() => onDeleteNote(note.id)}
              aria-label="Eliminar nota"
              className={`${ROW_ACTION} text-danger ${HOVER_ONLY}`}
            >
              <TrashIcon size={16} />
            </button>
          )}
        </div>
      )}

      {onMoveToTab && (
        <MoveToTabMenu
          open={isMoveMenuOpen}
          onClose={() => setIsMoveMenuOpen(false)}
          noteTitle={note.title}
          currentTabId={note.tabId}
          tabs={tabs}
          onSelect={(tabId) => onMoveToTab(note.id, tabId)}
        />
      )}
    </li>
  );
}
