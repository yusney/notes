import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { MobileNotePage } from "./MobileNotePage";

const SAMPLE_NOTE = {
  id: "abc-123",
  tabId: "tab-1",
  title: "Mi nota de prueba",
  content: "<p>Contenido de la nota</p>",
  tags: [],
  isFavorite: false,
  favoritedAt: null,
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: null,
};

vi.mock("../stores/useNoteStore", () => ({
  useNoteStore: vi.fn(),
}));

import { useNoteStore } from "../stores/useNoteStore";

/**
 * MobileNotePage — resolves the `:id` route param to a note from the store
 * and opens it STRAIGHT in `<NoteEditor variant="mobile">` (auto-save, bottom
 * formatting toolbar). There is no read-only step: no viewer, no "Editar" or
 * "Compartir" buttons here (favourite / share / more live in the shell header).
 *
 * Loader: if the note isn't in the store (or only has the list copy without
 * content), the page calls `fetchNote(id)` on mount and shows "Cargando nota…"
 * until the full note arrives.
 */
describe("MobileNotePage — opens straight in the editor", () => {
  beforeEach(() => {
    // Default: note is in the store and fetchNote resolves cleanly.
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [SAMPLE_NOTE],
      fetchNote: vi.fn().mockResolvedValue(SAMPLE_NOTE),
    } as never);
  });

  it("mounts the editor with the note title and the formatting toolbar, no viewer", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("textbox", { name: "Título de la nota" })).toHaveValue("Mi nota de prueba");
    expect(container.querySelector(".note-editor")).toBeInTheDocument();
    expect(container.querySelector('[data-testid="editor-toolbar"]')).toBeInTheDocument();
    expect(container.querySelector(".note-viewer")).not.toBeInTheDocument();
  });

  it("has no Editar / Compartir step: the header owns share and the rest of the actions", async () => {
    render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole("textbox", { name: "Título de la nota" });
    expect(screen.queryByRole("button", { name: /editar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /compartir/i })).not.toBeInTheDocument();
  });

  it("applies safe-area-inset-bottom padding on .note-editor-content (REQ-EDIT-05)", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(container.querySelector(".note-editor-content")).toBeInTheDocument();
    });
    expect(container.querySelector(".note-editor-content")?.className).toMatch(
      /pb-\[env\(safe-area-inset-bottom\)\]/,
    );
  });

  it("does NOT render wide-viewport Guardar / Cancelar buttons (mobile variant is status-only)", async () => {
    render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole("textbox", { name: "Título de la nota" });
    expect(screen.queryByRole("button", { name: /guardar nota/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /cancelar edición/i })).not.toBeInTheDocument();
  });

  it("calls fetchNote when the note is not in the store", async () => {
    const fetchNote = vi.fn().mockResolvedValue(SAMPLE_NOTE);
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [],
      fetchNote,
    } as never);

    render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(fetchNote).toHaveBeenCalledWith("abc-123");
    });
  });

  it("shows an error state when fetchNote rejects", async () => {
    const fetchNote = vi.fn().mockRejectedValue(new Error("network down"));
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [],
      fetchNote,
    } as never);

    render(
      <MemoryRouter initialEntries={["/notes/missing-id"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/no se pudo cargar|error/i)).toBeInTheDocument();
    });
  });

  it("shows 'Nota no encontrada.' when the fetch ended and the note is still missing", async () => {
    const fetchNote = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useNoteStore).mockReturnValue({ notes: [], fetchNote } as never);

    render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Nota no encontrada.")).toBeInTheDocument();
  });

  it("shows the loader, not the editor, while a list-only (empty content) note is being fetched", async () => {
    let finish!: () => void;
    const fetchNote = vi.fn().mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [{ ...SAMPLE_NOTE, content: "" }],
      fetchNote,
    } as never);

    const { container } = render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Cargando nota…")).toBeInTheDocument();
    expect(container.querySelector(".note-editor")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Título de la nota" })).not.toBeInTheDocument();
    finish();
  });
});

// ─── PR3-hotfix regression guards ──────────────────────────────────────────
//
// Three regressions surfaced after the PR3 merge on `pr3-polish`:
//
//   A) NoteViewer rendered the "Sin contenido." fallback on mobile even
//      when the note in the store had 528 chars of markdown content
//      (incl. two code blocks). Root cause: the list endpoint
//      (`GET /api/notes`) returns notes WITHOUT the `content` field
//      (server-side projection to keep the list payload small), so the
//      store had the note with `content: ""` after the user landed on
//      the home view. MobileNotePage's useEffect guarded
//      `if (note) return;` — the note IS in the store (just empty),
//      so the early-return skipped fetchNote, and the full content
//      never made it into the store. Fix: guard on
//      `if (note?.content) return;` so the detail is re-fetched when
//      the existing store entry has no content.
//
//   B) `.note-viewer` used `px-8` (32px each side) at all viewports,
//      wasting 64px on a 375px mobile screen. Fix: `px-4 md:px-8` for
//      responsive padding (preserves REQ-LAY-01 wide-viewport-pixel-identical
//      at >=768).
//
// The earlier `Editar`-button-hidden-on-mobile assertion was reverted
// when the user chose the viewer-first UX (the button is now present
// on both viewports). That contract lives in `NoteViewer.test.tsx`.

describe("MobileNotePage — PR3-hotfix viewer mobile regressions", () => {
  beforeEach(() => {
    // Default: mobile viewport (matches the production bug at 375×812).
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("767"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  // Test A — "Sin contenido" regression
  it("fetches the full note via fetchNote when the store entry has empty content (list-endpoint strip)", async () => {
    // The list endpoint does NOT include the `content` field — so the
    // store entry from fetchNotes() has `content: ""`. The fix is to
    // trigger fetchNote on mount in that case so the viewer gets the
    // full content.
    const listStrippedNote = { ...SAMPLE_NOTE, content: "" };
    const fetchNote = vi.fn().mockResolvedValue(SAMPLE_NOTE);
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [listStrippedNote],
      fetchNote,
    } as never);

    render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(fetchNote).toHaveBeenCalledWith("abc-123");
    });
  });

  it("does NOT re-fetch when the store entry already has full content", async () => {
    // Regression guard: the fix must not trigger an extra fetch when
    // the note in the store is already complete.
    const fetchNote = vi.fn().mockResolvedValue(SAMPLE_NOTE);
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [SAMPLE_NOTE],
      fetchNote,
    } as never);

    render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Give the effect a tick to run.
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchNote).not.toHaveBeenCalled();
  });

  it("renders the TipTap viewer (ProseMirror + code blocks) when the note has full MARKDOWN content", async () => {
    // The actual user-facing assertion: TipTap mounts AND the
    // markdown is parsed so the two fenced code blocks render as
    // <pre> blocks (not as a single <p> of literal markdown text).
    //
    // Notes.Api stores note content as MARKDOWN (see API response in
    // docs — content field carries ```typescript ...``` source). The
    // viewer must run the content through the tiptap-markdown parser
    // for code blocks to surface as <pre>. This test uses REAL
    // markdown content (not HTML) to match the production shape and
    // catch the regression where the viewer was missing the Markdown
    // extension.
    //
    // Note on `pre` count: NoteViewer's codeBlock node view wraps
    // the highlighted content in a <pre>. We assert on <pre> (the
    // user-visible "code block" surface).
    const noteWithMarkdownCodeBlocks = {
      ...SAMPLE_NOTE,
      content:
        '# Code Block Test\n\n' +
        'Acá va un code block ancho:\n\n' +
        '```typescript\n' +
        'interface UserPreferences {\n' +
        '  theme: "dark" | "light" | "system";\n' +
        '}\n' +
        '```\n\n' +
        'Y uno más con SQL largo:\n\n' +
        '```sql\n' +
        'SELECT u.email, COUNT(n.id) AS note_count\n' +
        'FROM users u LEFT JOIN notes n ON n.user_id = u.id\n' +
        'GROUP BY u.id, u.email HAVING COUNT(n.id) > 5;\n' +
        '```\n',
    };
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [noteWithMarkdownCodeBlocks],
      fetchNote: vi.fn().mockResolvedValue(noteWithMarkdownCodeBlocks),
    } as never);

    const { container } = render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(container.querySelectorAll(".ProseMirror").length).toBeGreaterThanOrEqual(1);
    });
    expect(container.querySelectorAll("pre").length).toBeGreaterThanOrEqual(2);
  });
});

// ─── mobile-note-edit (REQ-EDIT-01..08) ────────────────────────────────────

describe("MobileNotePage — editor conflict flow (REQ-EDIT-01..08)", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("767"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it("an open conflict shows the banner and resolves through the store", async () => {
    const user = userEvent.setup();
    const resolveConflict = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useNoteStore).mockReturnValue({
      notes: [SAMPLE_NOTE],
      fetchNote: vi.fn().mockResolvedValue(SAMPLE_NOTE),
      updateNote: vi.fn().mockResolvedValue(undefined),
      conflicts: { [SAMPLE_NOTE.id]: { mine: { title: "", content: "", tagNames: [] }, theirs: SAMPLE_NOTE } },
      resolveConflict,
    } as never);

    render(
      <MemoryRouter initialEntries={["/notes/abc-123"]}>
        <Routes>
          <Route path="/notes/:id" element={<MobileNotePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Esta nota cambió en otro dispositivo");
    await user.click(screen.getByRole("button", { name: "Usar la otra" }));
    await waitFor(() => expect(resolveConflict).toHaveBeenCalledWith(SAMPLE_NOTE.id, "theirs"));
  });
});
