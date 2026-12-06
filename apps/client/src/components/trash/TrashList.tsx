import type { TrashContents } from "../../lib/trash";
import { purgeLabel } from "../../lib/trash";

interface TrashListProps {
  trash: TrashContents;
  selectedTabIds: ReadonlySet<string>;
  selectedNoteIds: ReadonlySet<string>;
  onToggleTab: (id: string) => void;
  onToggleNote: (id: string) => void;
  now: Date;
}

const rowClass =
  "flex min-h-11 items-center gap-3 border-b border-border px-3 py-2 text-sm text-text-primary";
const checkboxClass = "size-5 shrink-0 accent-[var(--color-accent)]";

/** Presentational list of trashed spaces and notes with selection checkboxes. */
export function TrashList({ trash, selectedTabIds, selectedNoteIds, onToggleTab, onToggleNote, now }: TrashListProps) {
  return (
    <div className="space-y-6">
      {trash.tabs.length > 0 && (
        <section aria-labelledby="trash-tabs-heading">
          <h2 id="trash-tabs-heading" className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-text-secondary">
            Espacios
          </h2>
          <ul className="border-t border-border">
            {trash.tabs.map((tab) => (
              <li key={tab.id} data-testid={`trash-tab-${tab.id}`}>
                <label className={rowClass}>
                  <input
                    type="checkbox"
                    className={checkboxClass}
                    checked={selectedTabIds.has(tab.id)}
                    onChange={() => onToggleTab(tab.id)}
                    aria-label={`Seleccionar espacio ${tab.name}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{tab.name}</span>
                    <span className="block text-xs text-text-secondary">
                      {tab.noteCount} {tab.noteCount === 1 ? "nota" : "notas"} · {purgeLabel(tab.purgeAt, now)}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {trash.notes.length > 0 && (
        <section aria-labelledby="trash-notes-heading">
          <h2 id="trash-notes-heading" className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-text-secondary">
            Notas
          </h2>
          <ul className="border-t border-border">
            {trash.notes.map((note) => (
              <li key={note.id} data-testid={`trash-note-${note.id}`}>
                <label className={rowClass}>
                  <input
                    type="checkbox"
                    className={checkboxClass}
                    checked={selectedNoteIds.has(note.id)}
                    onChange={() => onToggleNote(note.id)}
                    aria-label={`Seleccionar nota ${note.title}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{note.title}</span>
                    <span className="block text-xs text-text-secondary">
                      en {note.tabName} · {purgeLabel(note.purgeAt, now)}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
