import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { NoteList } from "./NoteList";
import type { Note } from "../../types";

const makeNote = (overrides: Partial<Note> = {}): Note => ({
  id: "n1",
  title: "Test Note",
  content: "Content",
  tabId: "t1",
  userId: "u1",
  createdAt: "2024-01-01",
  updatedAt: "2024-01-01",
  tags: [],
  isFavorite: false,
  ...overrides,
});

describe("NoteList - favorites and sort features", () => {
  it("renders a star button for each note when rowActions is on", () => {
    const notes = [makeNote({ id: "n1" }), makeNote({ id: "n2", title: "Other" })];
    render(
      <NoteList
        notes={notes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onToggleFavorite={vi.fn()}
        rowActions
      />
    );

    const stars = screen.getAllByRole("button", { name: "Marcar como favorita" });
    expect(stars).toHaveLength(2);
  });

  it("calls onToggleFavorite with note id when star clicked", () => {
    const onToggleFavorite = vi.fn();
    const notes = [makeNote({ id: "n1" }), makeNote({ id: "n2", title: "Other" })];
    render(
      <NoteList
        notes={notes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onToggleFavorite={onToggleFavorite}
        rowActions
      />
    );

    const stars = screen.getAllByRole("button", { name: /favorita/i });
    fireEvent.click(stars[1]);

    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
    expect(onToggleFavorite).toHaveBeenCalledWith("n2");
  });

  it("marks favorite notes as pressed with the 'Quitar de favoritas' label", () => {
    const notes = [makeNote({ id: "n1", isFavorite: true })];
    render(
      <NoteList
        notes={notes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onToggleFavorite={vi.fn()}
        rowActions
      />
    );

    const star = screen.getByRole("button", { name: "Quitar de favoritas" });
    expect(star).toHaveAttribute("aria-pressed", "true");
  });

  it("renders the sort select with Recientes / Creación / Alfabético in the header", () => {
    render(
      <NoteList
        notes={[]}
        title="Todas las notas"
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        sortBy="creation"
        onSortChange={vi.fn()}
      />
    );

    const select = screen.getByRole("combobox", { name: "Ordenar por" });
    expect(select).toHaveValue("creation");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Recientes",
      "Creación",
      "Alfabético",
    ]);
  });

  it("calls onSortChange with the chosen sort when the select changes", () => {
    const onSortChange = vi.fn();
    render(
      <NoteList
        notes={[]}
        title="Todas las notas"
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        sortBy="creation"
        onSortChange={onSortChange}
      />
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Ordenar por" }), {
      target: { value: "alphabetical" },
    });
    expect(onSortChange).toHaveBeenLastCalledWith("alphabetical");

    fireEvent.change(screen.getByRole("combobox", { name: "Ordenar por" }), {
      target: { value: "modification" },
    });
    expect(onSortChange).toHaveBeenLastCalledWith("modification");
  });

  it("no longer renders a favorites filter toggle in the list (it lives in the sidebar)", () => {
    render(
      <NoteList
        notes={[]}
        title="Todas las notas"
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        sortBy="creation"
        onSortChange={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: /solo favoritos/i })).not.toBeInTheDocument();
  });
});
