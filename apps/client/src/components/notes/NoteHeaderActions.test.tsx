import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { NoteHeaderActions, NoteHeaderSpace } from "./NoteHeaderActions";
import { useNoteStore } from "../../stores/useNoteStore";
import type { Note, Tab } from "../../types";

const TABS = [
  { id: "t1", name: "General" },
  { id: "t2", name: "Trabajo" },
] as Tab[];

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    title: "Mi nota",
    content: "<p>x</p>",
    tabId: "t1",
    userId: "u1",
    createdAt: "2024-01-01",
    updatedAt: "2024-01-01",
    tags: [],
    isFavorite: false,
    ...overrides,
  };
}

let toggleFavorite: ReturnType<typeof vi.fn>;
let moveNoteToTab: ReturnType<typeof vi.fn>;
let deleteNote: ReturnType<typeof vi.fn>;
let getShareWarning: ReturnType<typeof vi.fn>;

function PathProbe() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

function renderActions(note: Note = makeNote()) {
  useNoteStore.setState({ notes: [note], tabs: TABS, toggleFavorite, moveNoteToTab, deleteNote, getShareWarning } as never);
  return render(
    <MemoryRouter initialEntries={["/notes/n1"]}>
      <Routes>
        <Route path="/notes/:id" element={<><NoteHeaderSpace noteId="n1" /><NoteHeaderActions noteId="n1" /><PathProbe /></>} />
        <Route path="/" element={<PathProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  toggleFavorite = vi.fn().mockResolvedValue(undefined);
  moveNoteToTab = vi.fn().mockResolvedValue(undefined);
  deleteNote = vi.fn().mockResolvedValue(undefined);
  getShareWarning = vi.fn().mockResolvedValue({ hasActiveShares: false, count: 0 });
});

describe("NoteHeaderActions", () => {
  it("renders nothing when the note is not in the store", () => {
    useNoteStore.setState({ notes: [], tabs: TABS } as never);
    render(
      <MemoryRouter>
        <NoteHeaderActions noteId="missing" />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("note-header-favorite")).not.toBeInTheDocument();
    expect(screen.queryByTestId("note-header-more")).not.toBeInTheDocument();
  });

  it("NoteHeaderSpace shows the name of the note's space", () => {
    renderActions();
    expect(screen.getByText("General")).toBeInTheDocument();
  });

  it("the favorite button calls toggleFavorite with the note id", async () => {
    const user = userEvent.setup();
    renderActions();

    const star = screen.getByTestId("note-header-favorite");
    expect(star).toHaveAccessibleName("Marcar como favorita");
    expect(star).toHaveAttribute("aria-pressed", "false");
    await user.click(star);

    expect(toggleFavorite).toHaveBeenCalledTimes(1);
    expect(toggleFavorite).toHaveBeenCalledWith("n1");
  });

  it("the favorite button reflects a favourite note", () => {
    renderActions(makeNote({ isFavorite: true }));
    const star = screen.getByTestId("note-header-favorite");
    expect(star).toHaveAccessibleName("Quitar de favoritas");
    expect(star).toHaveAttribute("aria-pressed", "true");
  });

  it("the share button opens the share dialog for the note", async () => {
    const user = userEvent.setup();
    renderActions();

    await user.click(screen.getByTestId("note-header-share"));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("'Más acciones' opens the action sheet titled by the note, with move and delete", async () => {
    const user = userEvent.setup();
    renderActions();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("note-header-more"));

    expect(screen.getByRole("dialog", { name: "Mi nota" })).toBeInTheDocument();
    expect(screen.getByTestId("note-action-sheet-move-t2")).toBeEnabled();
    expect(screen.getByTestId("note-action-sheet-move-t1")).toBeDisabled();
    expect(screen.getByTestId("note-action-sheet-option-delete")).toBeInTheDocument();
    expect(screen.getByText(/^En General/)).toBeInTheDocument();
  });

  it("moving to another space calls moveNoteToTab(noteId, tabId) and closes the sheet", async () => {
    const user = userEvent.setup();
    renderActions();

    await user.click(screen.getByTestId("note-header-more"));
    await user.click(screen.getByTestId("note-action-sheet-move-t2"));

    expect(moveNoteToTab).toHaveBeenCalledWith("n1", "t2");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("more -> 'Mover a la papelera' -> confirm deletes the note and navigates to /", async () => {
    const user = userEvent.setup();
    renderActions();
    expect(screen.getByTestId("path")).toHaveTextContent("/notes/n1");

    await user.click(screen.getByTestId("note-header-more"));
    await user.click(screen.getByTestId("note-action-sheet-option-delete"));

    // The sheet closed and the confirmation took its place.
    expect(screen.queryByTestId("note-action-sheet-option-delete")).not.toBeInTheDocument();
    const confirm = await screen.findByTestId("delete-confirm-confirm");
    await waitFor(() => expect(confirm).toBeEnabled());
    await act(async () => { await user.click(confirm); });

    expect(deleteNote).toHaveBeenCalledWith("n1");
    await waitFor(() => expect(screen.getByTestId("path")).toHaveTextContent(/^\/$/));
  });

  it("cancelling the delete confirmation keeps the note and stays on the page", async () => {
    const user = userEvent.setup();
    renderActions();

    await user.click(screen.getByTestId("note-header-more"));
    await user.click(screen.getByTestId("note-action-sheet-option-delete"));
    await user.click(await screen.findByTestId("delete-confirm-cancel"));

    expect(deleteNote).not.toHaveBeenCalled();
    expect(screen.getByTestId("path")).toHaveTextContent("/notes/n1");
  });
});
