import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useNoteStore } from "../../stores/useNoteStore";
import { MoreIcon, ShareIcon, StarIcon } from "../ui/icons";
import { NoteActionSheet } from "./NoteActionSheet";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";
import { ShareDialog } from "../share/ShareDialog";
import { relativeDate } from "../../lib/relativeDate";

const ICON_BUTTON =
  "grid size-11 place-items-center rounded-xl transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const ICON_IDLE = "text-text-secondary hover:text-text-primary";

/** The open note's space name, shown in the mobile header next to "back". */
export function NoteHeaderSpace({ noteId }: { noteId: string }) {
  const spaceName = useNoteStore((s) => {
    const note = s.notes.find((n) => n.id === noteId);
    return note ? (s.tabs.find((t) => t.id === note.tabId)?.name ?? null) : null;
  });
  if (!spaceName) return null;
  return <span className="truncate text-sm font-medium text-text-secondary">{spaceName}</span>;
}

/**
 * Header actions of an open note on mobile: favourite, share, and "Más
 * acciones" (move to another space, delete). Deleting goes back to the list.
 */
export function NoteHeaderActions({ noteId }: { noteId: string }) {
  const navigate = useNavigate();
  const note = useNoteStore((s) => s.notes.find((n) => n.id === noteId) ?? null);
  const tabs = useNoteStore((s) => s.tabs);
  const toggleFavorite = useNoteStore((s) => s.toggleFavorite);
  const moveNoteToTab = useNoteStore((s) => s.moveNoteToTab);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (!note) return null;
  const isFavorite = note.isFavorite ?? false;
  const spaceName = tabs.find((t) => t.id === note.tabId)?.name;
  const when = relativeDate(note.updatedAt ?? note.createdAt).toLowerCase();

  return (
    <div className="flex items-center">
      <button
        type="button"
        data-testid="note-header-favorite"
        aria-label={isFavorite ? "Quitar de favoritas" : "Marcar como favorita"}
        aria-pressed={isFavorite}
        onClick={() => { void toggleFavorite(note.id).catch(() => undefined); }}
        className={`${ICON_BUTTON} ${isFavorite ? "text-accent" : ICON_IDLE}`}
      >
        <StarIcon size={22} filled={isFavorite} />
      </button>
      <button
        type="button"
        data-testid="note-header-share"
        aria-label="Compartir"
        onClick={() => setShareOpen(true)}
        className={`${ICON_BUTTON} ${ICON_IDLE}`}
      >
        <ShareIcon size={22} />
      </button>
      <button
        type="button"
        data-testid="note-header-more"
        aria-label="Más acciones"
        aria-haspopup="dialog"
        onClick={() => setSheetOpen(true)}
        className={`${ICON_BUTTON} ${ICON_IDLE}`}
      >
        <MoreIcon size={22} />
      </button>

      <NoteActionSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        noteTitle={note.title}
        subtitle={[spaceName && `En ${spaceName}`, when && `editada ${when}`].filter(Boolean).join(" · ")}
        currentTabId={note.tabId}
        tabs={tabs}
        onMove={(tabId) => { moveNoteToTab(note.id, tabId).catch(() => undefined); }}
        onDelete={() => setDeleteOpen(true)}
      />
      {shareOpen && <ShareDialog noteId={note.id} isOpen onClose={() => setShareOpen(false)} />}
      {deleteOpen && (
        <DeleteConfirmDialog
          open
          onClose={() => setDeleteOpen(false)}
          noteId={note.id}
          noteTitle={note.title}
          onDeleted={() => navigate("/", { replace: true })}
        />
      )}
    </div>
  );
}
