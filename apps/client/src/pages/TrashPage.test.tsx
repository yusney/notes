import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TrashPage } from "./TrashPage";
import { apiClient } from "../api/client";
import type { TrashContents } from "../lib/trash";

vi.mock("../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/client")>()),
  apiClient: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("../components/layout/MobileShell", () => ({
  MobileShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../hooks/useIsMobileViewport", () => ({ useIsMobileViewport: () => false }));

const noteStore = vi.hoisted(() => ({ fetchTabs: vi.fn(), fetchNotes: vi.fn() }));
vi.mock("../stores/useNoteStore", () => ({ useNoteStore: { getState: () => noteStore } }));

const NOW = new Date("2026-12-06T12:00:00Z");
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000).toISOString();

const TRASH: TrashContents = {
  retentionDays: 3,
  tabs: [{ id: "t1", name: "Viaje", deletedAt: NOW.toISOString(), purgeAt: inDays(3), noteCount: 2 }],
  notes: [
    { id: "n1", title: "Hotel", tabId: "t1", tabName: "Viaje", deletedWithTab: true, deletedAt: NOW.toISOString(), purgeAt: inDays(3) },
    { id: "n2", title: "Lista", tabId: "t0", tabName: "General", deletedWithTab: false, deletedAt: NOW.toISOString(), purgeAt: inDays(0.25) },
  ],
};

function renderPage() {
  return render(
    <MemoryRouter>
      <TrashPage now={() => NOW} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue(TRASH);
  vi.mocked(apiClient.post).mockResolvedValue(null);
});

describe("TrashPage", () => {
  it("lists trashed spaces and notes with where they were and how long is left", async () => {
    renderPage();

    const tab = await screen.findByTestId("trash-tab-t1");
    expect(tab).toHaveTextContent("Viaje");
    expect(tab).toHaveTextContent("2 notas");
    expect(tab).toHaveTextContent("Se elimina en 3 días");
    expect(screen.getByTestId("trash-note-n1")).toHaveTextContent("Hotel");
    expect(screen.getByTestId("trash-note-n1")).toHaveTextContent("en Viaje");
    expect(screen.getByTestId("trash-note-n2")).toHaveTextContent("Se elimina en 6 h");
    expect(screen.getByText("Lo que borrás queda aquí 3 días; después se elimina definitivamente.")).toBeInTheDocument();
  });

  it("shows an empty state", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ retentionDays: 3, tabs: [], notes: [] });
    renderPage();
    expect(await screen.findByText("La papelera está vacía.")).toBeInTheDocument();
  });

  it("restores the marked items and refreshes spaces and notes", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Seleccionar nota Hotel" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar nota Lista" }));

    await userEvent.click(screen.getByRole("button", { name: "Restaurar (2)" }));

    expect(apiClient.post).toHaveBeenCalledWith("/api/trash/restore", { tabIds: [], noteIds: ["n1", "n2"] });
    expect(apiClient.get).toHaveBeenCalledTimes(2);
    expect(noteStore.fetchTabs).toHaveBeenCalled();
    expect(noteStore.fetchNotes).toHaveBeenCalled();
  });

  it("restores a whole space", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Seleccionar espacio Viaje" }));
    await userEvent.click(screen.getByRole("button", { name: "Restaurar (1)" }));

    expect(apiClient.post).toHaveBeenCalledWith("/api/trash/restore", { tabIds: ["t1"], noteIds: [] });
  });

  it("deletes permanently only after confirming", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Seleccionar nota Lista" }));

    await userEvent.click(screen.getByRole("button", { name: "Eliminar definitivamente (1)" }));
    expect(apiClient.post).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog", { name: "Eliminar definitivamente" });
    expect(dialog).toHaveTextContent("No se puede deshacer.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));

    expect(apiClient.post).toHaveBeenCalledWith("/api/trash/delete", { tabIds: [], noteIds: ["n2"] });
  });

  it("disables the actions while nothing is selected", async () => {
    renderPage();
    await screen.findByTestId("trash-tab-t1");
    expect(screen.getByRole("button", { name: "Restaurar (0)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Eliminar definitivamente (0)" })).toBeDisabled();
  });
});
