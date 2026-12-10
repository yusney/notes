import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useDroppable } from "@dnd-kit/core";
import type { Tab } from "../../types";
import { useConnectivityStore } from "../../stores/useConnectivityStore";
import { EditIcon, NotesIcon, PlusIcon, SettingsIcon, StarIcon, TrashIcon, UserIcon } from "../ui/icons";

interface SidebarProps {
  tabs: Tab[];
  /** Selected space; `null` with `favoritesActive` false = every note. */
  activeTabId: string | null;
  onTabSelect: (tabId: string) => void;
  onCreateTab: () => void;
  onDeleteTab?: (tab: Tab) => void;
  onRenameTab?: (tab: Tab) => void;
  /** "Nueva nota" button at the top. */
  onCreateNote?: () => void;
  /** Search field shown under "Nueva nota". */
  search?: ReactNode;
  /** "Todas las notas": every space. */
  onSelectAll?: () => void;
  /** "Favoritas" filter. */
  favoritesActive?: boolean;
  onSelectFavorites?: () => void;
  userName?: string;
  onLogout?: () => void;
}

const NAV_ITEM =
  "flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const NAV_IDLE = "font-medium text-text-secondary hover:bg-surface hover:text-text-primary";
const NAV_ACTIVE = "bg-accent-subtle font-semibold text-text-primary";

/**
 * Sidebar (wide screens): brand, "Nueva nota", search, then the views
 * (Todas las notas, Favoritas), the spaces with their note counts (drop
 * targets for dragged notes), and at the bottom the trash and the account
 * row with the connection state, profile, settings and sign-out.
 */
export function Sidebar({
  tabs,
  activeTabId,
  onTabSelect,
  onCreateTab,
  onDeleteTab,
  onRenameTab,
  onCreateNote,
  search,
  onSelectAll,
  favoritesActive = false,
  onSelectFavorites,
  userName,
  onLogout,
}: SidebarProps) {
  const totalCount = tabs.reduce((sum, t) => sum + (t.noteCount ?? 0), 0);

  return (
    <aside className="flex h-full w-full flex-col gap-4 bg-surface-elevated px-3.5 py-5 text-text-primary">
      <div className="flex items-center gap-2.5 px-1.5">
        <span aria-hidden="true" className="grid size-8 place-items-center rounded-[9px] bg-accent text-accent-text">
          <EditIcon size={18} strokeWidth={2} />
        </span>
        <span className="text-[15px] font-bold tracking-tight">Donduque Notes</span>
      </div>

      {onCreateNote && (
        <button
          type="button"
          onClick={onCreateNote}
          className="flex min-h-10 items-center justify-center gap-2 rounded-lg bg-accent text-sm font-semibold text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated"
        >
          <PlusIcon size={18} strokeWidth={2.2} />
          Nueva nota
        </button>
      )}

      {search}

      <ViewsNav
        totalCount={totalCount}
        allActive={activeTabId === null && !favoritesActive}
        favoritesActive={favoritesActive}
        onSelectAll={onSelectAll}
        onSelectFavorites={onSelectFavorites}
      />

      <SpacesSection
        tabs={tabs}
        activeTabId={favoritesActive ? null : activeTabId}
        onTabSelect={onTabSelect}
        onCreateTab={onCreateTab}
        onDeleteTab={onDeleteTab}
        onRenameTab={onRenameTab}
      />

      <Link to="/trash" className={`${NAV_ITEM} ${NAV_IDLE}`}>
        <TrashIcon size={18} />
        Papelera
      </Link>

      <AccountRow userName={userName} onLogout={onLogout} />
    </aside>
  );
}

/** "Todas las notas" and "Favoritas". */
function ViewsNav({
  totalCount,
  allActive,
  favoritesActive,
  onSelectAll,
  onSelectFavorites,
}: {
  totalCount: number;
  allActive: boolean;
  favoritesActive: boolean;
  onSelectAll?: () => void;
  onSelectFavorites?: () => void;
}) {
  if (!onSelectAll && !onSelectFavorites) return null;
  return (
    <nav aria-label="Vistas" className="flex flex-col gap-0.5">
      {onSelectAll && (
        <button
          type="button"
          onClick={onSelectAll}
          aria-current={allActive ? "true" : undefined}
          className={`${NAV_ITEM} ${allActive ? NAV_ACTIVE : NAV_IDLE}`}
        >
          <NotesIcon size={18} />
          <span className="flex-1">Todas las notas</span>
          <span className="text-xs font-normal text-text-secondary">{totalCount}</span>
        </button>
      )}
      {onSelectFavorites && (
        <button
          type="button"
          onClick={onSelectFavorites}
          aria-current={favoritesActive ? "true" : undefined}
          className={`${NAV_ITEM} ${favoritesActive ? NAV_ACTIVE : NAV_IDLE}`}
        >
          <StarIcon size={18} filled={favoritesActive} />
          <span className="flex-1">Favoritas</span>
        </button>
      )}
    </nav>
  );
}

/** The spaces with their counts, and the button to add one. */
function SpacesSection({
  tabs,
  activeTabId,
  onTabSelect,
  onCreateTab,
  onDeleteTab,
  onRenameTab,
}: {
  tabs: Tab[];
  activeTabId: string | null;
  onTabSelect: (tabId: string) => void;
  onCreateTab: () => void;
  onDeleteTab?: (tab: Tab) => void;
  onRenameTab?: (tab: Tab) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center px-2.5 pb-1.5">
        <span className="flex-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary">Espacios</span>
        <button
          type="button"
          onClick={onCreateTab}
          aria-label="Nuevo espacio"
          className="grid size-7 place-items-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <PlusIcon size={16} strokeWidth={2} />
        </button>
      </div>
      <nav aria-label="Espacios" className="min-h-0 flex-1 overflow-y-auto">
        {tabs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-3 text-sm text-text-secondary">
            No hay espacios todavía. Creá uno para agrupar tus notas.
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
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
    </div>
  );
}

/** Account row: profile with the sync state, settings, and sign-out. */
function AccountRow({ userName, onLogout }: { userName?: string; onLogout?: () => void }) {
  const isOffline = useConnectivityStore((s) => s.isOffline);
  return (
    <>
      <div className="flex items-center gap-2 border-t border-border px-1 pt-3">
        <Link
          to="/profile"
          aria-label="Perfil"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-surface text-text-secondary">
            {userName ? <span className="text-[13px] font-semibold">{userName.charAt(0).toUpperCase()}</span> : <UserIcon size={16} />}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold text-text-primary">{userName || "Tu cuenta"}</span>
            <span data-testid="sidebar-sync-state" className="flex items-center gap-1.5 text-xs text-text-secondary">
              <span aria-hidden="true" className={`size-1.5 rounded-full ${isOffline ? "bg-accent" : "bg-green-500"}`} />
              {isOffline ? "Sin conexión · se guarda aquí" : "Sincronizado"}
            </span>
          </span>
        </Link>
        <Link
          to="/settings"
          aria-label="Configuración"
          className="grid size-9 shrink-0 place-items-center rounded-lg text-text-secondary transition-colors hover:bg-surface hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <SettingsIcon size={18} />
        </Link>
      </div>
      {onLogout && (
        <button
          type="button"
          onClick={onLogout}
          className="-mt-2 self-start rounded px-2 py-1 text-xs font-medium text-text-secondary transition-colors hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Cerrar sesión
        </button>
      )}
    </>
  );
}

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
      className={`group flex items-stretch rounded-lg ${isOver ? "ring-2 ring-accent" : ""}`}
    >
      <button
        type="button"
        onClick={() => onTabSelect(tab.id)}
        aria-current={isActive ? "true" : undefined}
        className={`${NAV_ITEM} min-w-0 flex-1 ${isActive ? NAV_ACTIVE : NAV_IDLE}`}
      >
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-[3px] ${isActive ? "bg-accent" : "bg-text-secondary/50"}`} />
        <span className="flex-1 truncate">{tab.name}</span>{" "}
        <span className="shrink-0 text-xs font-normal text-text-secondary group-hover:hidden group-focus-within:hidden" data-testid={`tab-${tab.id}-count`}>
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
          className="hidden w-7 shrink-0 place-items-center rounded-md text-text-secondary hover:text-accent focus-visible:grid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent group-hover:grid group-focus-within:grid"
        >
          <EditIcon size={14} />
        </button>
      )}
      {onDeleteTab && (
        <button
          type="button"
          onClick={() => onDeleteTab(tab)}
          aria-label={`Eliminar espacio ${tab.name}`}
          title="Eliminar espacio"
          data-testid={`tab-${tab.id}-delete`}
          className="hidden w-7 shrink-0 place-items-center rounded-md text-text-secondary hover:text-danger focus-visible:grid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent group-hover:grid group-focus-within:grid"
        >
          <TrashIcon size={14} />
        </button>
      )}
    </li>
  );
}
