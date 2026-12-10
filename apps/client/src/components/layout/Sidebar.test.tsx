import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { useConnectivityStore } from "../../stores/useConnectivityStore";
import type { Tab } from "../../types";

const mockTabs: Tab[] = [
  { id: "t1", name: "Frontend", userId: "u1", createdAt: "", updatedAt: "" },
  { id: "t2", name: "Backend", userId: "u1", createdAt: "", updatedAt: "" },
  { id: "t3", name: "DevOps", userId: "u1", createdAt: "", updatedAt: "" },
];

function renderSidebar(props: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  return render(
    <MemoryRouter>
      <Sidebar
        tabs={mockTabs}
        activeTabId="t1"
        onTabSelect={vi.fn()}
        onCreateTab={vi.fn()}
        {...props}
      />
    </MemoryRouter>
  );
}

describe("Sidebar", () => {
  beforeEach(() => {
    useConnectivityStore.setState({ isOffline: false });
  });

  it("renders all tab names", () => {
    renderSidebar();

    expect(screen.getByText("Frontend")).toBeInTheDocument();
    expect(screen.getByText("Backend")).toBeInTheDocument();
    expect(screen.getByText("DevOps")).toBeInTheDocument();
  });

  it("highlights the active tab with aria-current", () => {
    renderSidebar({ activeTabId: "t2" });

    const backendBtn = screen.getByRole("button", { name: /^Backend\b/ });
    expect(backendBtn).toHaveAttribute("aria-current", "true");

    const frontendBtn = screen.getByRole("button", { name: /^Frontend\b/ });
    expect(frontendBtn).not.toHaveAttribute("aria-current", "true");
  });

  it("calls onTabSelect with tab id when tab clicked", () => {
    const onTabSelect = vi.fn();
    renderSidebar({ onTabSelect });

    fireEvent.click(screen.getByRole("button", { name: /^DevOps\b/ }));

    expect(onTabSelect).toHaveBeenCalledWith("t3");
  });

  it("renders empty state message when no tabs", () => {
    renderSidebar({ tabs: [], activeTabId: null });

    expect(screen.getByText(/no hay espacios todavía/i)).toBeInTheDocument();
  });

  it("renders a button to create a new space", () => {
    renderSidebar();

    expect(screen.getByRole("button", { name: "Nuevo espacio" })).toBeInTheDocument();
  });

  it("calls onCreateTab when the new space button is clicked", () => {
    const onCreateTab = vi.fn();
    renderSidebar({ onCreateTab });

    fireEvent.click(screen.getByRole("button", { name: "Nuevo espacio" }));

    expect(onCreateTab).toHaveBeenCalledTimes(1);
  });

  // ── Move-note DnD wiring ─────────────────────────────────────────────────

  it("renders a data-testid=\"tab-{id}\" on each tab <li> for droppable wiring", () => {
    renderSidebar();

    expect(screen.getByTestId("tab-t1")).toBeInTheDocument();
    expect(screen.getByTestId("tab-t2")).toBeInTheDocument();
    expect(screen.getByTestId("tab-t3")).toBeInTheDocument();
  });

  it("shows each tab's note count next to its name", () => {
    renderSidebar({
      tabs: [
        { ...mockTabs[0], noteCount: 12 },
        { ...mockTabs[1], noteCount: 0 },
        mockTabs[2],
      ],
    });

    expect(screen.getByTestId("tab-t1-count")).toHaveTextContent("12");
    expect(screen.getByTestId("tab-t2-count")).toHaveTextContent("0");
    expect(screen.getByTestId("tab-t3-count")).toHaveTextContent("0");
  });

  it("offers a delete button per space that does not select it", () => {
    const onDeleteTab = vi.fn();
    const onTabSelect = vi.fn();
    renderSidebar({ onDeleteTab, onTabSelect });

    fireEvent.click(screen.getByRole("button", { name: "Eliminar espacio Backend" }));

    expect(onDeleteTab).toHaveBeenCalledWith(mockTabs[1]);
    expect(onTabSelect).not.toHaveBeenCalled();
  });

  it("offers a rename button per space that does not select it", () => {
    const onRenameTab = vi.fn();
    const onTabSelect = vi.fn();
    renderSidebar({ onRenameTab, onTabSelect });

    fireEvent.click(screen.getByRole("button", { name: "Renombrar espacio Backend" }));

    expect(onRenameTab).toHaveBeenCalledWith(mockTabs[1]);
    expect(onTabSelect).not.toHaveBeenCalled();
  });

  // ── Redesigned header, views and account row ─────────────────────────────

  it("'Nueva nota' calls onCreateNote and is absent without the handler", () => {
    const onCreateNote = vi.fn();
    const { unmount } = renderSidebar({ onCreateNote });
    fireEvent.click(screen.getByRole("button", { name: "Nueva nota" }));
    expect(onCreateNote).toHaveBeenCalledTimes(1);
    unmount();

    renderSidebar();
    expect(screen.queryByRole("button", { name: "Nueva nota" })).not.toBeInTheDocument();
  });

  it("renders the provided search node", () => {
    renderSidebar({ search: <input aria-label="Buscar notas" /> });
    expect(screen.getByRole("textbox", { name: "Buscar notas" })).toBeInTheDocument();
  });

  it("'Todas las notas' shows the total count and calls onSelectAll", () => {
    const onSelectAll = vi.fn();
    renderSidebar({
      onSelectAll,
      tabs: [
        { ...mockTabs[0], noteCount: 5 },
        { ...mockTabs[1], noteCount: 7 },
      ],
    });
    const all = screen.getByRole("button", { name: /^Todas las notas/ });
    expect(all).toHaveTextContent("12");
    fireEvent.click(all);
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });

  it("'Todas las notas' is current only when no space and no favorites view is active", () => {
    const { unmount } = renderSidebar({ onSelectAll: vi.fn(), activeTabId: null });
    expect(screen.getByRole("button", { name: /^Todas las notas/ })).toHaveAttribute("aria-current", "true");
    unmount();

    renderSidebar({ onSelectAll: vi.fn(), activeTabId: "t1" });
    expect(screen.getByRole("button", { name: /^Todas las notas/ })).not.toHaveAttribute("aria-current");
  });

  it("'Favoritas' calls onSelectFavorites; when active it is current and no space is", () => {
    const onSelectFavorites = vi.fn();
    renderSidebar({ onSelectFavorites, favoritesActive: true, activeTabId: "t1" });

    const fav = screen.getByRole("button", { name: "Favoritas" });
    expect(fav).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /^Frontend\b/ })).not.toHaveAttribute("aria-current");

    fireEvent.click(fav);
    expect(onSelectFavorites).toHaveBeenCalledTimes(1);
  });

  it("links to the trash, profile and settings", () => {
    renderSidebar();
    expect(screen.getByRole("link", { name: "Papelera" })).toHaveAttribute("href", "/trash");
    expect(screen.getByRole("link", { name: "Perfil" })).toHaveAttribute("href", "/profile");
    expect(screen.getByRole("link", { name: "Configuración" })).toHaveAttribute("href", "/settings");
  });

  it("shows the sync state from the connectivity store", () => {
    renderSidebar();
    expect(screen.getByTestId("sidebar-sync-state")).toHaveTextContent("Sincronizado");
  });

  it("shows the offline sync state while the API is unreachable", () => {
    useConnectivityStore.setState({ isOffline: true });
    renderSidebar();
    expect(screen.getByTestId("sidebar-sync-state")).toHaveTextContent("Sin conexión · se guarda aquí");
  });

  it("'Cerrar sesión' calls onLogout and is absent without the handler", () => {
    const onLogout = vi.fn();
    const { unmount } = renderSidebar({ onLogout });
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
    unmount();

    renderSidebar();
    expect(screen.queryByRole("button", { name: "Cerrar sesión" })).not.toBeInTheDocument();
  });
});
