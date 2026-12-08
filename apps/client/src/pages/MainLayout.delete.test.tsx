/**
 * Desktop delete flow: the ✕ on a note row must always ask for confirmation
 * (not only when the note has active share links). MainLayout opens the same
 * DeleteConfirmDialog mobile uses, which handles the share warning itself.
 */
import { render, screen, act, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MainLayout } from "./MainLayout";
import { useAuthStore } from "../stores/useAuthStore";

const NOTE = { id: "n1", title: "Lista de compras", content: "", tabId: "t1", tags: [] };

const noteState = vi.hoisted(() => ({
  tabs: [],
  notes: [] as unknown[],
  activeTabId: null,
  activeNoteId: null,
  isLoading: false,
  error: null,
  fetchTabs: vi.fn(),
  syncDrafts: vi.fn().mockResolvedValue(0),
    restorePending: vi.fn().mockResolvedValue(undefined),
  fetchNotes: vi.fn(),
  createTab: vi.fn(),
  deleteTab: vi.fn(),
  updateTab: vi.fn(),
  createNote: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  getShareWarning: vi.fn(),
  exportNotes: vi.fn(),
  setActiveTab: vi.fn(),
  setActiveNote: vi.fn(),
  setSearchQuery: vi.fn(),
  setSelectedTagIds: vi.fn(),
  setSortBy: vi.fn(),
  setFavoriteFilter: vi.fn(),
  setPage: vi.fn(),
  filteredNotes: vi.fn(),
  searchQuery: "",
  selectedTagIds: [],
  sortBy: "creation",
  isFavoriteOnly: false,
  page: 1,
  pageSize: 10,
  totalCount: 1,
}));

vi.mock("../stores/useNoteStore", () => {
  const hook = vi.fn(() => noteState);
  Object.assign(hook, {
    getState: () => noteState,
    setState: (partial: Partial<typeof noteState>) => Object.assign(noteState, partial),
  });
  return { useNoteStore: hook };
});

vi.mock("../stores/useAuthStore", () => ({
  useAuthStore: Object.assign(vi.fn(), { getState: () => ({ user: { id: "1", name: "Test" } }) }),
}));

vi.mock("../stores/useTagStore", () => {
  const state = { tags: [], fetchTags: vi.fn() };
  const hook = vi.fn(() => state);
  Object.assign(hook, {
    getState: () => state,
    setState: (partial: Partial<typeof state>) => Object.assign(state, partial),
  });
  return { useTagStore: hook };
});

vi.mock("../stores/usePreferencesStore", () => {
  const state = {
    sortBy: "creation",
    sortOrder: "desc",
    theme: "dark",
    fetchPreferences: vi.fn().mockResolvedValue(undefined),
  };
  const hook = vi.fn(() => state);
  Object.assign(hook, { getState: () => state });
  return { usePreferencesStore: hook };
});

vi.mock("../components/layout/Sidebar", () => ({
  Sidebar: ({
    onDeleteTab,
    onRenameTab,
  }: {
    onDeleteTab?: (tab: { id: string; name: string; noteCount: number }) => void;
    onRenameTab?: (tab: { id: string; name: string; noteCount: number }) => void;
  }) => (
    <>
      <button type="button" onClick={() => onDeleteTab?.({ id: "t1", name: "Trabajo", noteCount: 4 })}>
        delete-tab
      </button>
      <button type="button" onClick={() => onRenameTab?.({ id: "t1", name: "Trabajo", noteCount: 4 })}>
        rename-tab
      </button>
    </>
  ),
}));
vi.mock("../components/notes/SearchBar", () => ({ SearchBar: () => null }));
vi.mock("../components/layout/MobileShell", () => ({ MobileShell: () => null }));

vi.mock("../components/notes/NoteList", () => ({
  NoteList: ({ onDeleteNote }: { onDeleteNote?: (id: string) => void }) => (
    <button type="button" onClick={() => onDeleteNote?.("n1")}>
      delete-row
    </button>
  ),
}));

vi.mock("../components/notes/DeleteConfirmDialog", () => ({
  DeleteConfirmDialog: (props: { open: boolean; noteId: string; noteTitle: string; onClose: () => void }) =>
    props.open ? (
      <div data-testid="delete-confirm">
        {props.noteId}:{props.noteTitle}
        <button type="button" onClick={props.onClose}>cancel</button>
      </div>
    ) : null,
}));

function renderLayout() {
  return render(
    <MemoryRouter>
      <MainLayout />
    </MemoryRouter>,
  );
}

describe("MainLayout desktop delete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    noteState.notes = [NOTE];
    noteState.filteredNotes.mockReturnValue([NOTE]);
    noteState.getShareWarning.mockResolvedValue({ hasActiveShares: false, count: 0 });
    vi.mocked(useAuthStore).mockReturnValue({ user: { name: "Test" }, isAuthenticated: false, logout: vi.fn() } as never);
  });

  it("asks for confirmation before deleting a note without share links", async () => {
    renderLayout();

    await act(async () => {
      screen.getByText("delete-row").click();
    });

    expect(screen.getByTestId("delete-confirm")).toHaveTextContent("n1:Lista de compras");
    expect(noteState.deleteNote).not.toHaveBeenCalled();
  });

  it("closing the confirmation keeps the note", async () => {
    renderLayout();

    await act(async () => {
      screen.getByText("delete-row").click();
    });
    await act(async () => {
      screen.getByText("cancel").click();
    });

    expect(screen.queryByTestId("delete-confirm")).not.toBeInTheDocument();
    expect(noteState.deleteNote).not.toHaveBeenCalled();
  });

  it("deletes a space only after the trash warning is confirmed", async () => {
    noteState.deleteTab.mockResolvedValue(undefined);
    renderLayout();

    await act(async () => {
      screen.getByText("delete-tab").click();
    });

    expect(screen.getByTestId("delete-tab-warning")).toHaveTextContent("Sus 4 notas también se moverán a la papelera.");
    expect(noteState.deleteTab).not.toHaveBeenCalled();
    await act(async () => {
      screen.getByRole("button", { name: "Mover a la papelera" }).click();
    });
    expect(noteState.deleteTab).toHaveBeenCalledWith("t1");
  });

  it("renames a space from the sidebar", async () => {
    noteState.updateTab.mockResolvedValue(undefined);
    renderLayout();

    await act(async () => {
      screen.getByText("rename-tab").click();
    });
    const input = screen.getByRole("textbox", { name: "Nombre del espacio" });
    expect(input).toHaveValue("Trabajo");
    await act(async () => {
      fireEvent.change(input, { target: { value: "Oficina" } });
    });
    await act(async () => {
      screen.getByRole("button", { name: "Guardar" }).click();
    });

    expect(noteState.updateTab).toHaveBeenCalledWith("t1", "Oficina");
  });
});
