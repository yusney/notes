import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MobileShell } from "../components/layout/MobileShell";
import { MobilePageFrame } from "../components/layout/MobilePageFrame";
import { Modal } from "../components/ui/Modal";
import { TrashList } from "../components/trash/TrashList";
import { useIsMobileViewport } from "../hooks/useIsMobileViewport";
import { useNoteStore } from "../stores/useNoteStore";
import {
  deleteFromTrash,
  fetchTrash,
  restoreFromTrash,
  type TrashContents,
  type TrashSelection,
} from "../lib/trash";

interface TrashPageProps {
  /** Clock for the "time left" labels; injectable for tests. */
  now?: () => Date;
}

function toggle(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

const actionClass =
  "min-h-11 rounded border px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";

/** Trash: deleted spaces and notes, restorable for the retention period. */
export function TrashPage({ now = () => new Date() }: TrashPageProps) {
  const isMobile = useIsMobileViewport();
  const [trash, setTrash] = useState<TrashContents | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedTabIds, setSelectedTabIds] = useState<ReadonlySet<string>>(new Set());
  const [selectedNoteIds, setSelectedNoteIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  async function load() {
    try {
      setTrash(await fetchTrash());
      setError(null);
    } catch {
      setError("No se pudo cargar la papelera.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const selection: TrashSelection = { tabIds: [...selectedTabIds], noteIds: [...selectedNoteIds] };
  const selectedCount = selection.tabIds.length + selection.noteIds.length;

  async function run(action: (s: TrashSelection) => Promise<unknown>, failure: string) {
    setIsBusy(true);
    try {
      await action(selection);
      setSelectedTabIds(new Set());
      setSelectedNoteIds(new Set());
      await load();
      // Restored spaces and notes must show up in the rest of the app.
      const store = useNoteStore.getState();
      void store.fetchTabs();
      void store.fetchNotes();
    } catch {
      setError(failure);
    } finally {
      setIsBusy(false);
    }
  }

  const isEmpty = trash !== null && trash.tabs.length === 0 && trash.notes.length === 0;
  const retentionDays = trash?.retentionDays ?? 3;

  const pageBody = (
    <MobilePageFrame testId="trash-page-body">
      <div className="space-y-6">
        {!isMobile && (
          <Link
            to="/"
            className="inline-flex items-center gap-1 text-sm font-medium text-text-secondary transition-colors hover:text-accent"
          >
            ← Volver
          </Link>
        )}
        <div className="space-y-1">
          <h1 className="text-xl font-semibold text-text-primary">Papelera</h1>
          <p className="text-sm text-text-secondary">
            Lo que borrás queda aquí {retentionDays} días; después se elimina definitivamente.
          </p>
        </div>

        {error && <p role="alert" className="text-xs text-danger">{error}</p>}

        {trash === null && !error && <p className="text-sm text-text-secondary">Cargando…</p>}
        {isEmpty && <p className="text-sm text-text-secondary">La papelera está vacía.</p>}

        {trash !== null && !isEmpty && (
          <>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={selectedCount === 0 || isBusy}
                onClick={() => {
                  void run(restoreFromTrash, "No se pudo restaurar.");
                }}
                className={`${actionClass} border-accent bg-accent text-accent-text hover:opacity-90`}
              >
                Restaurar ({selectedCount})
              </button>
              <button
                type="button"
                disabled={selectedCount === 0 || isBusy}
                onClick={() => setConfirmingDelete(true)}
                className={`${actionClass} border-danger text-danger hover:bg-danger/10`}
              >
                Eliminar definitivamente ({selectedCount})
              </button>
            </div>
            <TrashList
              trash={trash}
              selectedTabIds={selectedTabIds}
              selectedNoteIds={selectedNoteIds}
              onToggleTab={(id) => setSelectedTabIds((s) => toggle(s, id))}
              onToggleNote={(id) => setSelectedNoteIds((s) => toggle(s, id))}
              now={now()}
            />
          </>
        )}
      </div>

      <Modal open={confirmingDelete} onClose={() => setConfirmingDelete(false)} title="Eliminar definitivamente">
        <p className="text-sm text-text-primary">
          Se eliminarán {selectedCount} {selectedCount === 1 ? "elemento" : "elementos"} para siempre. No se puede deshacer.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => setConfirmingDelete(false)}
            className={`${actionClass} border-border bg-surface-elevated text-text-primary hover:border-accent`}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmingDelete(false);
              void run(deleteFromTrash, "No se pudo eliminar.");
            }}
            className={`${actionClass} border-danger bg-danger text-danger-text hover:bg-danger-hover`}
          >
            Eliminar
          </button>
        </div>
      </Modal>
    </MobilePageFrame>
  );

  return isMobile ? <MobileShell>{pageBody}</MobileShell> : pageBody;
}
