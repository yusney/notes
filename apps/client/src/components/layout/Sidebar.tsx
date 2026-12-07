import { Link } from "react-router-dom";
import { useDroppable } from "@dnd-kit/core";
import type { Tab } from "../../types";

interface SidebarProps {
  tabs: Tab[];
  activeTabId: string | null;
  onTabSelect: (tabId: string) => void;
  onCreateTab: () => void;
  /** Asks to delete a space; the caller shows the trash warning. */
  onDeleteTab?: (tab: Tab) => void;
  /** Asks to rename a space; the caller shows the rename dialog. */
  onRenameTab?: (tab: Tab) => void;
  userName?: string;
  onLogout?: () => void;
}

export function Sidebar({ tabs, activeTabId, onTabSelect, onCreateTab, onDeleteTab, onRenameTab, userName, onLogout }: SidebarProps) {
  return (
    <aside className="flex h-full w-60 flex-col border-r border-border bg-surface-elevated text-text-primary">
      <div className="border-b border-border px-4 py-5">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-accent">Notes</p>
        <p className="mt-2 text-lg font-semibold text-text-primary">Command center</p>
      </div>

      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-xs font-semibold uppercase tracking-[0.22em] text-text-secondary">Espacios</span>
        <button
          type="button"
          onClick={onCreateTab}
          aria-label="Nueva tab"
          className="grid size-8 place-items-center rounded-full border border-border bg-surface text-lg leading-none text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-text"
        >
          +
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-3">
        {tabs.length === 0 ? (
          <div className="border border-dashed border-border p-4 text-sm text-text-secondary">            No hay tabs todavía. Creá un espacio para agrupar tus notas.
          </div>
        ) : (
          <ul className="space-y-1">
            {tabs.map((tab) => (
              <DroppableTab
                key={tab.id}
                tab={tab}
                isActive={activeTabId === tab.id}
                onTabSelect={onTabSelect}
                onDeleteTab={onDeleteTab}
                onRenameTab={onRenameTab}
              />
            ))}
          </ul>
        )}
      </nav>

      <div className="border-t border-border p-2">
        {(userName || onLogout) && (
          <div className="mb-2 border border-border bg-surface/70 p-3">
            <p className="truncate text-xs font-medium text-text-secondary">Sesión activa</p>
            {userName && <p className="mt-1 truncate text-sm font-semibold text-text-primary">{userName}</p>}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="mt-3 w-full border border-border px-3 py-2 text-xs font-semibold text-text-secondary transition-colors hover:border-danger hover:bg-danger/10 hover:text-danger"
              >
                Cerrar sesión
              </button>
            )}
          </div>
        )}
        <Link
          to="/profile"
          aria-label="Perfil"
          className="flex items-center px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface hover:text-text-primary"
        >
          <span className="mr-2" aria-hidden="true">👤</span> Perfil
        </Link>
        <Link
          to="/trash"
          aria-label="Papelera"
          className="flex items-center px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface hover:text-text-primary"
        >
          <span className="mr-2" aria-hidden="true">🗑</span> Papelera
        </Link>
        <Link
          to="/settings"
          aria-label="Configuración"
          className="flex items-center px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface hover:text-text-primary"
        >
          <span className="mr-2" aria-hidden="true">⚙️</span> Configuración
        </Link>
      </div>
    </aside>
  );
}

/**
 * One droppable tab <li>. Extracted so it can call the useDroppable hook
 * (hooks can't be called in a parent's .map callback).
 *
 * The setNodeRef attaches @dnd-kit's droppable registration to the <li>;
 * the inner <button> handles selection clicks as before.
 */
function DroppableTab({
  tab,
  isActive,
  onTabSelect,
  onDeleteTab,
  onRenameTab,
}: {
  tab: Tab;
  isActive: boolean;
  onTabSelect: (tabId: string) => void;
  onDeleteTab?: (tab: Tab) => void;
  onRenameTab?: (tab: Tab) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: tab.id });

  return (
    <li
      ref={setNodeRef}
      data-testid={`tab-${tab.id}`}
      className={`group flex items-stretch ${isOver ? "ring-2 ring-accent" : ""}`}
    >
      <button
        type="button"
        onClick={() => onTabSelect(tab.id)}
        aria-current={isActive ? "true" : undefined}
        className={`flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition-colors ${
          isActive
            ? "bg-accent-subtle border-l-2 border-accent text-text-primary"
            : "text-text-secondary hover:bg-surface hover:text-text-primary"
        }`}
      >
        <span className="truncate">{tab.name}</span>{" "}
        <span className="shrink-0 text-xs text-text-secondary" data-testid={`tab-${tab.id}-count`}>
          {tab.noteCount ?? 0}
        </span>
      </button>
      {onRenameTab && (
        <button
          type="button"
          onClick={() => onRenameTab(tab)}
          aria-label={`Renombrar espacio ${tab.name}`}
          title="Renombrar espacio"
          data-testid={`tab-${tab.id}-rename`}
          className="grid w-8 shrink-0 place-items-center text-xs text-text-secondary opacity-0 transition-opacity hover:text-accent focus-visible:opacity-100 group-hover:opacity-100"
        >
          <span aria-hidden="true">✎</span>
        </button>
      )}
      {onDeleteTab && (
        <button
          type="button"
          onClick={() => onDeleteTab(tab)}
          aria-label={`Eliminar espacio ${tab.name}`}
          title="Eliminar espacio"
          data-testid={`tab-${tab.id}-delete`}
          className="grid w-8 shrink-0 place-items-center text-xs text-text-secondary opacity-0 transition-opacity hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
        >
          <span aria-hidden="true">🗑</span>
        </button>
      )}
    </li>
  );
}
