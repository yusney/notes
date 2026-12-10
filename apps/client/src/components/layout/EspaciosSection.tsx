import { useState } from "react";
import { useNoteStore } from "../../stores/useNoteStore";
import { CreateTabDialog } from "../CreateTabDialog";
import { DeleteTabDialog } from "../notes/DeleteTabDialog";
import { RenameTabDialog } from "../notes/RenameTabDialog";
import type { Tab } from "../../types";
import { EditIcon, TrashIcon } from "../ui/icons";

/**
 * EspaciosSection — mobile drawer section listing the user's tabs
 * ("espacios") so they can switch the active tab from the SideSheet
 * without leaving the home view. Mounted inside MobileShell's
 * `md:hidden` subtree, so no extra mobile/wide-viewport gate is needed
 * (REQ-LAY-03). Active-tab tokens are copied verbatim from the wide viewport
 * `Sidebar` (Sidebar.tsx:117) — no new Tailwind utilities, no
 * theme-token namespace conflicts. The "+" button opens the existing
 * `CreateTabDialog`; on success the new tab becomes active and the
 * drawer auto-closes. On `createTab` rejection the dialog stays open
 * (the error surfaces through `useNoteStore.error`).
 */
export interface EspaciosSectionProps {
  /**
   * Called when the user taps a tab row OR after a successful create.
   * `MobileShell` wires this to `closeSideSheet` so the drawer
   * dismisses and the home view re-renders with the new filter.
   */
  onClose: () => void;
}

export function EspaciosSection({ onClose }: EspaciosSectionProps) {
  const { tabs, activeTabId, setActiveTab, createTab, deleteTab, updateTab } = useNoteStore();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Tab | null>(null);
  const [pendingRename, setPendingRename] = useState<Tab | null>(null);

  const handleSelectTab = (tabId: string) => {
    // Idempotent: tapping the active row skips the store call entirely
    // (REQ-TAB-04). The store also defends in depth.
    if (tabId !== activeTabId) {
      setActiveTab(tabId);
    }
    onClose();
  };

  const handleCreate = async (name: string) => {
    try {
      const newTab = await createTab(name);
      setActiveTab(newTab.id);
      setDialogOpen(false);
      onClose();
    } catch {
      // Leave the dialog open so the user can retry; the error
      // surfaces through useNoteStore.error.
    }
  };

  return (
    <div
      data-testid="espacios-section"
      className="flex flex-col border-b border-border"
    >
      <header className="flex items-center justify-between px-4 py-3">
        <span className="text-xs font-semibold uppercase tracking-[0.22em] text-text-secondary">
          Espacios
        </span>
        <button
          type="button"
          data-testid="espacios-create-tab"
          onClick={() => setDialogOpen(true)}
          aria-label="Nueva tab"
          className="grid size-11 place-items-center rounded-full border border-border bg-surface text-lg leading-none text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-text"
        >
          +
        </button>
      </header>

      {tabs.length === 0 ? (
        <div className="border-t border-dashed border-border px-4 py-4 text-sm text-text-secondary">
          No hay espacios. Creá uno para agrupar tus notas.
        </div>
      ) : (
        <nav aria-label="Espacios" className="max-h-72 overflow-y-auto pb-2">
          <ul className="flex flex-col">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const count = tab.noteCount ?? 0;
              return (
                <li key={tab.id} className="flex items-stretch">
                  <button
                    type="button"
                    data-testid={`espacios-tab-${tab.id}`}
                    aria-current={isActive ? "true" : undefined}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`flex min-w-0 flex-1 min-h-11 items-center justify-between gap-2 px-4 py-3 text-left text-[length:var(--type-body-sm)] transition-colors ${
                      isActive
                        ? "bg-accent-subtle border-l-2 border-accent text-text-primary"
                        : "text-text-secondary hover:bg-surface hover:text-text-primary"
                    }`}
                  >
                    <span className="truncate">{tab.name}</span>
                    <span className="shrink-0 pl-2 text-xs text-text-secondary" data-testid={`espacios-tab-${tab.id}-count`}>
                      · {count}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid={`espacios-tab-${tab.id}-rename`}
                    onClick={() => setPendingRename(tab)}
                    aria-label={`Renombrar espacio ${tab.name}`}
                    className="grid size-11 shrink-0 place-items-center text-text-secondary transition-colors hover:text-accent"
                  >
                    <EditIcon size={14} />
                  </button>
                  <button
                    type="button"
                    data-testid={`espacios-tab-${tab.id}-delete`}
                    onClick={() => setPendingDelete(tab)}
                    aria-label={`Eliminar espacio ${tab.name}`}
                    className="grid size-11 shrink-0 place-items-center text-text-secondary transition-colors hover:text-danger"
                  >
                    <TrashIcon size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      <CreateTabDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onCreate={handleCreate}
      />
      <DeleteTabDialog
        open={pendingDelete !== null}
        tabName={pendingDelete?.name ?? ""}
        noteCount={pendingDelete?.noteCount ?? 0}
        onConfirm={async () => {
          if (pendingDelete) await deleteTab(pendingDelete.id);
        }}
        onClose={() => setPendingDelete(null)}
      />
      {pendingRename && (
        <RenameTabDialog
          key={pendingRename.id}
          open
          currentName={pendingRename.name}
          onRename={(name) => updateTab(pendingRename.id, name)}
          onClose={() => setPendingRename(null)}
        />
      )}
    </div>
  );
}
