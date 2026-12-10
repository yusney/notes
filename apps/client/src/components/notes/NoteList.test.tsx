import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NoteList } from "./NoteList";
import type { Note, Tab } from "../../types";

/**
 * Per-test IntersectionObserver stub. We capture every instance created so
 * tests can trigger intersection manually (jsdom has no real scroll layout).
 */
type IOCallback = (entries: Array<{ isIntersecting: boolean }>) => void;
interface FakeIO {
  observe: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  trigger: (isIntersecting: boolean) => void;
  root: Element | null;
  rootMargin: string;
}
let ioInstances: FakeIO[] = [];
function latestIoWithRoot(root: Element | null): FakeIO | null {
  // Returns the LAST IO whose root matches — supports re-mounts.
  const matches = ioInstances.filter((i) => i.root === root);
  return matches.length > 0 ? matches[matches.length - 1] : null;
}
function installIOMock() {
  ioInstances = [];
  (globalThis as { IntersectionObserver: unknown }).IntersectionObserver = class {
    public root: Element | null;
    public rootMargin: string;
    public observe = vi.fn();
    public disconnect = vi.fn();
    constructor(cb: IOCallback, opts?: { root?: Element | null; rootMargin?: string }) {
      this.root = opts?.root ?? null;
      this.rootMargin = opts?.rootMargin ?? "0px";
      ioInstances.push({
        observe: this.observe,
        disconnect: this.disconnect,
        trigger: (isIntersecting: boolean) => cb([{ isIntersecting }]),
        root: this.root,
        rootMargin: this.rootMargin,
      });
    }
  };
}

const mockNotes: Note[] = [
  {
    id: "n1",
    title: "React Hooks Guide",
    content: "Detailed guide about hooks",
    tabId: "t1",
    userId: "u1",
    createdAt: "2024-01-01",
    updatedAt: "2024-01-02",
    tags: [],
  },
  {
    id: "n2",
    title: "TypeScript Tips",
    content: "Useful TS patterns",
    tabId: "t1",
    userId: "u1",
    createdAt: "2024-01-03",
    updatedAt: "2024-01-03",
    tags: [],
  },
];

describe("NoteList", () => {
  beforeEach(() => {
    installIOMock();
  });
  afterEach(() => {
    ioInstances = [];
  });

  it("renders all provided notes", () => {
    render(
      <NoteList notes={mockNotes} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />
    );

    expect(screen.getByText("React Hooks Guide")).toBeInTheDocument();
    expect(screen.getByText("TypeScript Tips")).toBeInTheDocument();
  });

  it("shows empty state when no notes and no search query", () => {
    render(
      <NoteList notes={[]} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} searchQuery="" />
    );

    expect(screen.getByText(/crea tu primera nota/i)).toBeInTheDocument();
  });

  it("shows no results message when no notes and search query present", () => {
    render(
      <NoteList
        notes={[]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        searchQuery="nada"
      />
    );

    expect(screen.getByText(/no se encontraron notas para/i)).toBeInTheDocument();
    expect(screen.getByText(/nada/i)).toBeInTheDocument();
  });

  it("calls onNoteSelect with note id when note clicked", () => {
    const onNoteSelect = vi.fn();
    render(
      <NoteList notes={mockNotes} activeNoteId={null} onNoteSelect={onNoteSelect} onCreateNote={vi.fn()} />
    );

    fireEvent.click(screen.getByText("TypeScript Tips"));

    expect(onNoteSelect).toHaveBeenCalledWith("n2");
  });

  it("marks the active note with aria-current", () => {
    render(
      <NoteList notes={mockNotes} activeNoteId="n1" onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />
    );

    const activeItem = screen.getByRole("button", { name: /React Hooks Guide/i });
    expect(activeItem).toHaveAttribute("aria-current", "true");
  });

  it("has no new-note button in the list header when it has notes (creation lives in the shell)", () => {
    render(
      <NoteList notes={mockNotes} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />
    );

    expect(screen.queryByRole("button", { name: /nueva nota/i })).not.toBeInTheDocument();
  });

  it("the empty state offers 'Nueva nota' which calls onCreateNote", () => {
    const onCreateNote = vi.fn();
    render(
      <NoteList notes={[]} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={onCreateNote} />
    );

    fireEvent.click(screen.getByRole("button", { name: "Nueva nota" }));

    expect(onCreateNote).toHaveBeenCalledTimes(1);
  });

  it("a search with no results offers 'Crear una nota nueva' which calls onCreateNote", () => {
    const onCreateNote = vi.fn();
    render(
      <NoteList notes={[]} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={onCreateNote} searchQuery="nada" />
    );

    fireEvent.click(screen.getByRole("button", { name: "Crear una nota nueva" }));

    expect(onCreateNote).toHaveBeenCalledTimes(1);
  });

  it("renders a delete button for each note when rowActions and onDeleteNote are provided", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        rowActions
      />
    );

    const deleteButtons = screen.getAllByRole("button", { name: "Eliminar nota" });
    expect(deleteButtons).toHaveLength(2);
    expect(screen.getByTestId("note-delete-n1")).toBe(deleteButtons[0]);
  });

  it("calls onDeleteNote with note id when delete button clicked, without opening the note", () => {
    const onDeleteNote = vi.fn();
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
        onDeleteNote={onDeleteNote}
        rowActions
      />
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Eliminar nota" })[0]);

    expect(onDeleteNote).toHaveBeenCalledTimes(1);
    expect(onDeleteNote).toHaveBeenCalledWith("n1");
    expect(onNoteSelect).not.toHaveBeenCalled();
  });

  it("does not render the hover action buttons without rowActions, even with handlers", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={[{ id: "t1", name: "Trabajo" }, { id: "t2", name: "Personal" }]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onToggleFavorite={vi.fn()}
        onMoveToTab={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: "Eliminar nota" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mover a otro espacio" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /favorita/i })).not.toBeInTheDocument();
  });

  it("renders Pagination when pagination prop is provided and totalCount > pageSize", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        pagination={{
          page: 1,
          pageSize: 10,
          totalCount: 25,
          onPageChange: vi.fn(),
        }}
      />
    );

    expect(screen.getByText(/mostrando 1-10 de 25 notas/i)).toBeInTheDocument();
    expect(screen.getByText(/página 1 de 3/i)).toBeInTheDocument();
  });

  it("does not render Pagination when pagination prop is not provided", () => {
    render(
      <NoteList notes={mockNotes} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />
    );

    expect(screen.queryByText(/mostrando/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/página/i)).not.toBeInTheDocument();
  });

  it("calls pagination onPageChange with correct page when Anterior/Siguiente clicked", () => {
    const onPageChange = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        pagination={{
          page: 2,
          pageSize: 10,
          totalCount: 25,
          onPageChange,
        }}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /siguiente/i }));
    expect(onPageChange).toHaveBeenCalledWith(3);

    fireEvent.click(screen.getByRole("button", { name: /anterior/i }));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  // ── Move-note DnD wiring ─────────────────────────────────────────────────

  it("renders a drag handle for each note when enableDrag is true", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    const handles = screen.getAllByTestId(/^note-handle-/);
    expect(handles).toHaveLength(2);
    expect(handles[0]).toHaveAttribute("data-testid", "note-handle-n1");
    expect(handles[1]).toHaveAttribute("data-testid", "note-handle-n2");
  });

  it("drag handle is a SIBLING of the note select button (not nested)", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    const handle = screen.getByTestId("note-handle-n1");
    const selectBtn = screen.getByRole("button", { name: /React Hooks Guide/i });
    // Both inside the same <li>; handle must NOT be inside the select button.
    expect(handle.contains(selectBtn)).toBe(false);
    expect(selectBtn.contains(handle)).toBe(false);
    expect(handle.parentElement).toBe(selectBtn.parentElement);
  });

  it("pointerdown on the drag handle does NOT trigger onNoteSelect", () => {
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    fireEvent.pointerDown(screen.getByTestId("note-handle-n1"));

    expect(onNoteSelect).not.toHaveBeenCalled();
  });

  it("does not render drag handles when enableDrag is false (or omitted)", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    expect(screen.queryByTestId(/^note-handle-/)).not.toBeInTheDocument();
  });
});

// ── Tab badge eyebrow ─────────────────────────────────────────────────────

const mockTabs: Tab[] = [
  { id: "t1", name: "Trabajo", createdAt: "2024-01-01" },
  { id: "t2", name: "Personal", createdAt: "2024-01-01" },
];

describe("NoteList — tab badge eyebrow", () => {
  it("names the note's space in the row meta (default showSpace)", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={mockTabs}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    expect(screen.getByTestId("note-tab-eyebrow-n1")).toHaveTextContent("Trabajo");
    expect(screen.getByTestId("note-tab-eyebrow-n2")).toHaveTextContent("Trabajo");
  });

  it("hides the space name when showSpace is false (a list already scoped to one space)", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={mockTabs}
        showSpace={false}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    expect(screen.queryByTestId("note-tab-eyebrow-n1")).not.toBeInTheDocument();
    expect(screen.queryByText("Trabajo")).not.toBeInTheDocument();
  });

  it("renders each note's own tab name when notes belong to different tabs", () => {
    render(
      <NoteList
        notes={[
          { ...mockNotes[0], tabId: "t1" },
          { ...mockNotes[1], tabId: "t2" },
        ]}
        tabs={mockTabs}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    expect(screen.getByText("Trabajo")).toBeInTheDocument();
    expect(screen.getByText("Personal")).toBeInTheDocument();
  });

  it("omits the tab badge when note's tabId cannot be resolved in tabs (no crash)", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={[mockTabs[1]]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    // Note is still rendered.
    expect(screen.getByText("React Hooks Guide")).toBeInTheDocument();
    // Tab name "Trabajo" is NOT rendered because tabs doesn't include t1.
    expect(screen.queryByText("Trabajo")).not.toBeInTheDocument();
    // No crash, no fallback placeholder like "—".
    expect(document.body.textContent).not.toMatch(/^—$/);
  });

  it("does not render any tab badge when tabs prop is not provided", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    expect(screen.queryByText("Trabajo")).not.toBeInTheDocument();
    expect(screen.queryByText("Personal")).not.toBeInTheDocument();
  });
});

// ── Drag handle gutter layout ─────────────────────────────────────────────

describe("NoteList — drag handle gutter layout", () => {
  it("drag handle is not absolutely positioned over the card (lives in its own gutter)", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    const handle = screen.getByTestId("note-handle-n1");
    expect(handle.className).not.toMatch(/\babsolute\b/);
    expect(handle.className).not.toMatch(/\bfixed\b/);
  });

  it("drag handle is the first child of the note row <li> (left gutter position)", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    const handle = screen.getByTestId("note-handle-n1");
    const selectBtn = screen.getByRole("button", { name: /React Hooks Guide/i });

    // Sibling assertion (existing contract): same parent, neither nested in the other.
    expect(handle.parentElement).toBe(selectBtn.parentElement);
    expect(handle.contains(selectBtn)).toBe(false);
    expect(selectBtn.contains(handle)).toBe(false);

    // Position assertion: handle precedes the select button in DOM order
    // (visually left of the card in an LTR flex row).
    expect(
      handle.compareDocumentPosition(selectBtn) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
});

// ── Favorite star button (must be a sibling of the select button) ─────────

describe("NoteList — favorite star button (rowActions)", () => {
  it("favorite button is a SIBLING of the select button (no nested <button>)", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onToggleFavorite={vi.fn()}
        rowActions
      />
    );

    const selectBtn = screen.getByRole("button", { name: /React Hooks Guide/i });
    // Scope to the FIRST note's favorite button (mockNotes has 2 notes → 2 favorite buttons).
    const favBtn = screen.getAllByRole("button", { name: /favorita/i })[0];

    // No descendant buttons inside the select button — guards against <button> inside <button>.
    expect(selectBtn.querySelector("button")).toBeNull();
    expect(selectBtn.contains(favBtn)).toBe(false);
    // Both live in the same <li>.
    expect(favBtn.closest("li")).toBe(selectBtn.closest("li"));
  });

  it("clicking the favorite button calls onToggleFavorite and does NOT trigger onNoteSelect", () => {
    const onToggleFavorite = vi.fn();
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={[mockNotes[0]]}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
        onToggleFavorite={onToggleFavorite}
        rowActions
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Marcar como favorita" }));

    expect(onToggleFavorite).toHaveBeenCalledWith("n1");
    expect(onNoteSelect).not.toHaveBeenCalled();
  });

  it("favorite button is not rendered when onToggleFavorite is not provided", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        rowActions
      />
    );

    expect(screen.queryByRole("button", { name: /favorita/i })).not.toBeInTheDocument();
  });

  it("favorite button reflects note.isFavorite via aria-pressed and label", () => {
    render(
      <NoteList
        notes={[{ ...mockNotes[0], isFavorite: true }, mockNotes[1]]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onToggleFavorite={vi.fn()}
        rowActions
      />
    );

    const on = screen.getByRole("button", { name: "Quitar de favoritas" });
    expect(on).toHaveAttribute("aria-pressed", "true");
    const off = screen.getByRole("button", { name: "Marcar como favorita" });
    expect(off).toHaveAttribute("aria-pressed", "false");
  });

  it("without rowActions a favourite note shows a read-only 'Favorita' star, not a button", () => {
    render(
      <NoteList
        notes={[{ ...mockNotes[0], isFavorite: true }, mockNotes[1]]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    expect(screen.getAllByRole("img", { name: "Favorita" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /marcar como favorita|quitar de favoritas/i })).not.toBeInTheDocument();
  });
});

// ── "Mover a..." accessible menu (issue #9 explicit a11y criterion) ───────
//
// Closes the gap that the @dnd-kit KeyboardSensor alone did not satisfy:
// "a discoverable, keyboard-operable alternative to drag-and-drop to move a
// note between tabs." See PR #13 review.
//
// These tests run in CI via `pnpm vitest run` (jsdom, no backend) — they
// REPLACE the false confidence of the skipping E2E for this flow.

describe("NoteList — 'Mover a...' accessible menu", () => {
  const tabsForMove: Tab[] = [
    { id: "t1", name: "Trabajo", createdAt: "2024-01-01" },
    { id: "t2", name: "Personal", createdAt: "2024-01-01" },
    { id: "t3", name: "Proyectos", createdAt: "2024-01-01" },
  ];

  it("renders a 'Mover a otro espacio' trigger per note when rowActions and onMoveToTab are provided", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onMoveToTab={vi.fn()}
        rowActions
      />
    );

    const triggers = screen.getAllByRole("button", { name: /mover a otro espacio/i });
    expect(triggers).toHaveLength(2);
  });

  it("'Mover a...' trigger is a SIBLING of the select button (no nested <button>)", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onMoveToTab={vi.fn()}
        rowActions
      />
    );

    const selectBtn = screen.getByRole("button", { name: /React Hooks Guide/i });
    const trigger = screen.getAllByRole("button", { name: /mover a otro espacio/i })[0];

    // No descendant buttons inside the select button — guards against <button> inside <button>.
    expect(selectBtn.querySelector("button")).toBeNull();
    expect(selectBtn.contains(trigger)).toBe(false);
    // Same <li> (mirrors the drag handle / favorite contract).
    expect(trigger.closest("li")).toBe(selectBtn.closest("li"));
  });

  it("trigger declares aria-haspopup='dialog' to advertise it opens a dialog", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onMoveToTab={vi.fn()}
        rowActions
      />
    );

    const trigger = screen.getAllByRole("button", { name: /mover a otro espacio/i })[0];
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("does not render the 'Mover a...' trigger when onMoveToTab is not provided", () => {
    render(
      <NoteList
        notes={mockNotes}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        rowActions
      />
    );

    expect(
      screen.queryByRole("button", { name: /mover a otro espacio/i })
    ).not.toBeInTheDocument();
  });

  it("clicking the trigger does NOT trigger onNoteSelect (event isolation)", () => {
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={[mockNotes[0]]}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
        onMoveToTab={vi.fn()}
        rowActions
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /mover a otro espacio/i }));

    expect(onNoteSelect).not.toHaveBeenCalled();
  });

  it("opening the menu shows all available tabs EXCEPT the note's current tab", async () => {
    render(
      <NoteList
        notes={mockNotes} // both have tabId "t1" (Trabajo)
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onMoveToTab={vi.fn()}
        rowActions
      />
    );

    fireEvent.click(screen.getAllByRole("button", { name: /mover a otro espacio/i })[0]);
    await act(async () => {});

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /personal/i })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /proyectos/i })).toBeInTheDocument();
    // Current tab "Trabajo" must NOT appear as an option.
    expect(within(dialog).queryByRole("button", { name: /^trabajo$/i })).not.toBeInTheDocument();
  });

  it("selecting a tab calls onMoveToTab(noteId, tabId) with the right args", async () => {
    const user = userEvent.setup();
    const onMoveToTab = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onMoveToTab={onMoveToTab}
        rowActions
      />
    );

    // Open the menu for the FIRST note (n1, tabId=t1)
    await user.click(screen.getAllByRole("button", { name: /mover a otro espacio/i })[0]);
    // Click "Personal" (t2) in the dialog
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /personal/i }));

    expect(onMoveToTab).toHaveBeenCalledWith("n1", "t2");
  });

  it("Escape closes the menu without calling onMoveToTab", async () => {
    const onMoveToTab = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onMoveToTab={onMoveToTab}
        rowActions
      />
    );

    fireEvent.click(screen.getAllByRole("button", { name: /mover a otro espacio/i })[0]);
    await act(async () => {});

    const dialog = screen.getByRole("dialog");
    await act(async () => {
      dialog.dispatchEvent(
        new Event("cancel", { bubbles: true, cancelable: true })
      );
    });

    expect(onMoveToTab).not.toHaveBeenCalled();
  });

  // ── Keyboard-only flow (the whole point of issue #9) ───────────────────

  it("keyboard flow: focus trigger → Enter opens → ArrowDown → Enter selects → onMoveToTab called", async () => {
    const user = userEvent.setup();
    const onMoveToTab = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        tabs={tabsForMove}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onMoveToTab={onMoveToTab}
        rowActions
      />
    );

    const trigger = screen.getAllByRole("button", { name: /mover a otro espacio/i })[0];
    trigger.focus();
    expect(trigger).toHaveFocus();

    // Enter opens the menu
    await user.keyboard("{Enter}");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();

    // The dialog should have moved focus to the first option (Personal, t2).
    const firstOption = within(dialog).getByRole("button", { name: /personal/i });
    expect(firstOption).toHaveFocus();

    // ArrowDown → next option (Proyectos, t3)
    await user.keyboard("{ArrowDown}");
    const secondOption = within(dialog).getByRole("button", { name: /proyectos/i });
    expect(secondOption).toHaveFocus();

    // Enter selects it
    await user.keyboard("{Enter}");
    expect(onMoveToTab).toHaveBeenCalledWith("n1", "t3");
  });
});

// ── enableDrag rename (cleanup fix #3) ────────────────────────────────────
//
// `onMoveNote` (which was a truthy flag never invoked) is replaced by an
// honest `enableDrag: boolean`. The drag handle's actual move logic stays
// in MainLayout.handleDragEnd (DndContext onDragEnd) — unchanged.

describe("NoteList — enableDrag rename", () => {
  it("renders a drag handle when enableDrag is true", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    expect(screen.getAllByTestId(/^note-handle-/)).toHaveLength(2);
  });

  it("does NOT render a drag handle when enableDrag is false", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={false}
      />
    );

    expect(screen.queryByTestId(/^note-handle-/)).not.toBeInTheDocument();
  });

  it("does NOT render a drag handle when enableDrag is omitted (defaults to falsy)", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />
    );

    expect(screen.queryByTestId(/^note-handle-/)).not.toBeInTheDocument();
  });
});

// ── Drag handle hidden under (hover: none) — REQ-LAY-03 ──────────────────────
//
// On touch-only devices the dnd-kit pickup affordance must NOT be visible
// AND must NOT capture pointer events. The handle uses CSS gating via a
// `.drag-handle` class + a media query in `index.css`. We assert both:
//   1. The rendered <button> carries the `.drag-handle` class so the CSS
//      rule can target it.
//   2. The CSS rule itself exists in `index.css` (jsdom doesn't compute
//      media queries; the contract is the source file).

describe("NoteList — drag handle touch affordance (REQ-LAY-03)", () => {
  // Read index.css from disk for the second assertion.
  // The NoteList.test.tsx already runs in node-types context (vitest
  // includes `types: ["node"]` in tsconfig).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("path") as typeof import("path");

  it("drag handle has the .drag-handle class so the CSS gate can target it", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    const handle = screen.getByTestId("note-handle-n1");
    expect(handle.className).toMatch(/\bdrag-handle\b/);
  });

  it("index.css declares a (hover: none) media query that hides .drag-handle", () => {
    const cssPath = path.resolve(__dirname, "../../index.css");
    const css = fs.readFileSync(cssPath, "utf-8");

    // The CSS rule must (a) target `.drag-handle`, (b) be inside a
    // `@media (hover: none)` block, and (c) hide it (display: none /
    // visibility: hidden) AND prevent it from swallowing touches
    // (pointer-events: none).
    const mediaBlock = css.match(
      /@media\s*\(\s*hover\s*:\s*none\s*\)\s*\{[\s\S]*?\}\s*\}/i
    );
    expect(mediaBlock, "missing @media (hover: none) block in index.css").not.toBeNull();

    const block = mediaBlock![0];
    expect(block).toMatch(/\.drag-handle\b/);
    expect(block).toMatch(/display\s*:\s*none/i);
    expect(block).toMatch(/pointer-events\s*:\s*none/i);
  });

  it("non-touch (mouse) devices still see the drag handle (no false positive)", () => {
    // This is the inverse of the touch-gate test. We don't mock matchMedia
    // here — jsdom's default matchMedia mock from test-setup.ts already
    // returns matches:false for any query, which is the (hover: hover)
    // wide-viewport case. The handle must still render and carry .drag-handle.
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        enableDrag={true}
      />
    );

    const handle = screen.getByTestId("note-handle-n1");
    expect(handle).toBeInTheDocument();
    expect(handle.className).toMatch(/\bdrag-handle\b/);
    // The handle must keep its base hover-affordance classes — the gate is
    // additive, not a replacement.
    expect(handle.className).toMatch(/\bgroup-hover:opacity-100\b/);
  });
});

// ── Long-press → NoteActionSheet (REQ-LIST-03) ─────────────────────────────
//
// Closes the gap that mobile had no discoverable way to delete a note: the
// wide-viewport delete button uses `group-hover:flex` only and is invisible on
// touch devices. Long-press (500ms hold, cancel on move >10px) opens a
// `<NoteActionSheet>` (TDD-rendered above) with "Eliminar" + share-warning
// delete dialog (mirrors wide-viewport MainLayout.handleDeleteNote).
//
// We assert the contract directly on NoteList via the `onLongPress` callback
// — wiring the sheet into the list state is T3; here we verify the gesture
// recogniser.

describe("NoteList — long-press (REQ-LIST-03)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function touchStart(target: Element, x = 100, y = 100) {
    fireEvent.touchStart(target, {
      touches: [{ clientX: x, clientY: y }],
    });
  }
  function touchMove(target: Element, x: number, y: number) {
    fireEvent.touchMove(target, {
      touches: [{ clientX: x, clientY: y }],
    });
  }
  function touchEnd(target: Element) {
    fireEvent.touchEnd(target, { touches: [] });
  }

  it("500ms touch start without movement fires onLongPress(noteId)", () => {
    const onLongPress = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onLongPress={onLongPress}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledWith("n1");
  });

  it("releasing before 500ms does NOT fire onLongPress (and onNoteSelect still works)", () => {
    const onLongPress = vi.fn();
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
        onLongPress={onLongPress}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    touchEnd(row);

    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("moving >10px cancels the pending long-press (does NOT fire onLongPress)", () => {
    const onLongPress = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onLongPress={onLongPress}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row, 100, 100);
    // Drift >10px BEFORE 500ms elapses — fires touchMove with x+12, y+12.
    touchMove(row, 112, 112);
    act(() => {
      vi.advanceTimersByTime(600);
    });

    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("cumulative drift past 10px cancels the timer (boundary case)", () => {
    // Spec: cancel on movement GREATER THAN 10px. We split drift across two
    // move events so the second one tips it over the threshold — proving the
    // recogniser tracks the cumulative distance from the touchstart origin,
    // not the per-event delta.
    const onLongPress = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onLongPress={onLongPress}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row, 100, 100);
    // 8px drift → under threshold → timer survives.
    touchMove(row, 108, 100);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    // Additional 4px → cumulative hypot = sqrt(64 + 36) = sqrt(100) = 10px
    // exactly; spec says cancel on >10 so the timer still survives here.
    touchMove(row, 108, 104);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    // One more px each axis → cumulative hypot = sqrt(81 + 49) = sqrt(130)
    // ≈ 11.4px, strictly > 10 → timer must cancel.
    touchMove(row, 109, 107);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("after long-press fires, the subsequent click does NOT trigger onNoteSelect", () => {
    const onLongPress = vi.fn();
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
        onLongPress={onLongPress}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    touchEnd(row);
    // The browser synthesises a click on touchend if there was no movement.
    // Our handler must suppress it because long-press already fired.
    fireEvent.click(row);

    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onNoteSelect).not.toHaveBeenCalled();
  });

  it("a normal tap (no long-press) still calls onNoteSelect (the row's primary action)", () => {
    const onLongPress = vi.fn();
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
        onLongPress={onLongPress}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    touchEnd(row);

    expect(onLongPress).not.toHaveBeenCalled();
    // Note: in jsdom fireEvent.click is the synthetic way to invoke the
    // tap-then-click chain; we don't rely on browser synthesised mouse → click.
    fireEvent.click(row);
    expect(onNoteSelect).toHaveBeenCalledWith("n1");
  });

  it("does not render any long-press wiring when onLongPress is omitted", () => {
    // Sans onLongPress prop the row should still tap-open the note via
    // onNoteSelect — no regressions on wide viewports.
    const onNoteSelect = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={onNoteSelect}
        onCreateNote={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /React Hooks Guide/i }));
    expect(onNoteSelect).toHaveBeenCalledWith("n1");
  });
});

// ── NoteActionSheet wiring (REQ-LIST-03) ────────────────────────────────────
//
// After T2 registers the long-press, T3 confirms the parent (`NoteList`)
// opens `<NoteActionSheet>` whenever the gesture fires. The sheet is the
// only surface from which the user can delete a note on mobile.

describe("NoteList — NoteActionSheet wiring (REQ-LIST-03)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function touchStart(target: Element, x = 100, y = 100) {
    fireEvent.touchStart(target, {
      touches: [{ clientX: x, clientY: y }],
    });
  }

  it("does not render the action sheet before a long-press fires", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );
    // Sheet's title lives inside the dialog (act flush is required for the
    // modal to mount its title h2).
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("long-pressing a row mounts the action sheet with the note's title", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // The sheet is a dialog titled by the note.
    const dialog = screen.getByRole("dialog", { name: "React Hooks Guide" });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { level: 2, name: "React Hooks Guide" })).toBeInTheDocument();
  });

  it("the action sheet exposes the move-to-trash delete option with the right data-testid", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    const eliminarBtn = screen.getByTestId(
      "note-action-sheet-option-delete",
    );
    expect(eliminarBtn).toBeInTheDocument();
    expect(eliminarBtn).toHaveTextContent("Mover a la papelera");
  });

  it("tapping Eliminar closes the sheet AND opens DeleteConfirmDialog", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    const eliminarBtn = screen.getByTestId(
      "note-action-sheet-option-delete",
    );
    fireEvent.click(eliminarBtn);

    // Sheet closed.
    expect(screen.queryByTestId("note-action-sheet-option-delete")).not.toBeInTheDocument();
    // DeleteConfirmDialog opens with a Cancelar button (Cancelar renders
    // synchronously — no waiting for the share-warning fetch). We assert
    // on the cancel testid because it's stable across copy edits.
    expect(screen.getByTestId("delete-confirm-cancel")).toBeInTheDocument();
    expect(screen.getByTestId("delete-confirm-confirm")).toBeInTheDocument();
  });

  it("Escape closes the action sheet", () => {
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", { name: /React Hooks Guide/i });
    touchStart(row);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    const dialog = screen.getByRole("dialog");
    act(() => {
      dialog.dispatchEvent(
        new Event("cancel", { bubbles: true, cancelable: true }),
      );
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the sheet offers favorite and move only when their handlers are given, and share always", () => {
    const { unmount } = render(
      <NoteList notes={mockNotes} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );
    touchStart(screen.getByTestId("note-row-n1"));
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByTestId("note-action-sheet-option-share")).toBeInTheDocument();
    expect(screen.queryByTestId("note-action-sheet-option-favorite")).not.toBeInTheDocument();
    expect(screen.queryByTestId("note-action-sheet-move-t2")).not.toBeInTheDocument();
    unmount();

    const onToggleFavorite = vi.fn();
    const onMoveToTab = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        tabs={mockTabs}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onToggleFavorite={onToggleFavorite}
        onMoveToTab={onMoveToTab}
      />,
    );
    touchStart(screen.getByTestId("note-row-n1"));
    act(() => { vi.advanceTimersByTime(500); });

    fireEvent.click(screen.getByTestId("note-action-sheet-move-t2"));
    expect(onMoveToTab).toHaveBeenCalledWith("n1", "t2");

    touchStart(screen.getByTestId("note-row-n2"));
    act(() => { vi.advanceTimersByTime(500); });
    fireEvent.click(screen.getByTestId("note-action-sheet-option-favorite"));
    expect(onToggleFavorite).toHaveBeenCalledWith("n2");
  });
});

// ── Row content and list header ─────────────────────────────────────────────

describe("NoteList — row content", () => {
  it("shows the preview text of the note body, stripped of markup", () => {
    render(
      <NoteList
        notes={[{ ...mockNotes[0], content: "<p>Hello <strong>world</strong></p>" }]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    expect(screen.getByTestId("note-row-n1")).toHaveTextContent("Hello world");
  });

  it("shows 'Vacía' for a note whose body is known to be empty", () => {
    render(
      <NoteList
        notes={[{ ...mockNotes[0], content: "", excerpt: "" }]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    expect(screen.getByTestId("note-row-n1")).toHaveTextContent("Vacía");
  });

  it("previews a list item with the server's excerpt when its body was not loaded", () => {
    render(
      <NoteList
        notes={[{ ...mockNotes[0], content: "", excerpt: "Tom & Jerry" }]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    const row = screen.getByTestId("note-row-n1");
    expect(row).toHaveTextContent("Tom & Jerry");
    expect(row).not.toHaveTextContent("Vacía");
  });

  it("does not call a note empty when neither its body nor an excerpt is known", () => {
    render(
      <NoteList
        notes={[{ ...mockNotes[0], content: "", excerpt: undefined }]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    expect(screen.getByTestId("note-row-n1")).not.toHaveTextContent("Vacía");
  });

  it("decodes entities in the preview of a loaded body", () => {
    render(
      <NoteList
        notes={[{ ...mockNotes[0], content: "<p>A &amp; B</p>" }]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );

    expect(screen.getByTestId("note-row-n1")).toHaveTextContent("A & B");
  });

  it("shows the given empty message instead of the create prompt", () => {
    render(
      <NoteList
        notes={[]}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        emptyMessage="Todavía no marcaste notas como favoritas."
      />,
    );

    expect(screen.getByText("Todavía no marcaste notas como favoritas.")).toBeInTheDocument();
    expect(screen.queryByText("Crea tu primera nota")).not.toBeInTheDocument();
  });

  it("does not render tag chips on rows", () => {
    const notesWithTags: Note[] = [
      {
        ...mockNotes[0],
        tags: [
          { id: "tag-1", name: "react", userId: "u1", createdAt: "2024-01-01" },
          { id: "tag-2", name: "frontend", userId: "u1", createdAt: "2024-01-01" },
        ],
      },
    ];

    render(
      <NoteList notes={notesWithTags} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );

    expect(screen.queryByText("react")).not.toBeInTheDocument();
    expect(screen.queryByText("frontend")).not.toBeInTheDocument();
  });

  it("renders the same rows for both variants", () => {
    const { rerender } = render(
      <NoteList notes={mockNotes} variant="cards" activeNoteId="n1" onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );
    expect(screen.getByTestId("note-row-n1")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("note-row-n2")).not.toHaveAttribute("aria-current");

    rerender(
      <NoteList notes={mockNotes} variant="compact" activeNoteId="n1" onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );
    expect(screen.getByTestId("note-row-n1")).toHaveAttribute("aria-current", "true");
    expect(screen.getAllByTestId(/^note-row-/)).toHaveLength(2);
  });
});

describe("NoteList — header (title, count, sort)", () => {
  it("draws no header without a title", () => {
    render(
      <NoteList notes={mockNotes} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );

    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(screen.queryByTestId("note-list-count")).not.toBeInTheDocument();
  });

  it("shows the title and the number of rows by default", () => {
    render(
      <NoteList notes={mockNotes} title="Trabajo" activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Trabajo" })).toBeInTheDocument();
    expect(screen.getByTestId("note-list-count")).toHaveTextContent("2 notas");
  });

  it("uses the count prop (e.g. the server total) and singularises 1", () => {
    const { rerender } = render(
      <NoteList notes={mockNotes} title="Todas" count={42} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );
    expect(screen.getByTestId("note-list-count")).toHaveTextContent("42 notas");

    rerender(
      <NoteList notes={mockNotes} title="Todas" count={1} activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );
    expect(screen.getByTestId("note-list-count")).toHaveTextContent("1 nota");
    expect(screen.getByTestId("note-list-count")).not.toHaveTextContent("1 notas");
  });

  it("shows the sort select in the header only when onSortChange is given", () => {
    const { rerender } = render(
      <NoteList notes={mockNotes} title="Todas" activeNoteId={null} onNoteSelect={vi.fn()} onCreateNote={vi.fn()} />,
    );
    expect(screen.queryByRole("combobox", { name: "Ordenar por" })).not.toBeInTheDocument();

    rerender(
      <NoteList
        notes={mockNotes}
        title="Todas"
        sortBy="alphabetical"
        onSortChange={vi.fn()}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Ordenar por" })).toHaveValue("alphabetical");
  });
});

describe("NoteList — infinite scroll", () => {
  beforeEach(() => {
    installIOMock();
  });

  it("infiniteScroll fires onLoadMore when the sentinel intersects the <ul> scroller (regression)", () => {
    // The <ul> is a nested scroller (overflow-y-auto). The IO MUST observe
    // against the <ul>, not the viewport. We mock the IO with a "withRoot"
    // helper that captures the root the sentinel passed, then trigger
    // intersection and assert the parent's onLoadMore fires.
    // This is the bug the user reported: "no se mueve las notas" — the
    // sentinel was watching the viewport instead of the scroller.
    const onLoadMore = vi.fn();
    render(
      <NoteList
        notes={mockNotes}
        activeNoteId={null}
        onNoteSelect={vi.fn()}
        onCreateNote={vi.fn()}
        infiniteScroll
        hasMore
        isLoadingMore={false}
        onLoadMore={onLoadMore}
      />,
    );
    // Find the IO instance whose root is the <ul> scroller.
    const scroller = document.querySelector('[data-testid="note-list-scroller"]') as HTMLElement | null;
    expect(scroller).not.toBeNull();
    const io = latestIoWithRoot(scroller as Element);
    expect(io).not.toBeNull();
    // Simulate the sentinel entering the scroller.
    io!.trigger(true);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});
