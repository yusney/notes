/**
 * Tests for NoteActionSheet — the note actions bottom sheet (long press on
 * the list, "Más acciones" in the note header). A native `<dialog>`, so
 * Escape and focus handling come from the platform.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NoteActionSheet } from "./NoteActionSheet";
import type { Tab } from "../../types";

const TABS = [
  { id: "t1", name: "General" },
  { id: "t2", name: "Trabajo" },
  { id: "t3", name: "Ideas" },
] as Tab[];

function renderSheet(props: Partial<Parameters<typeof NoteActionSheet>[0]> = {}) {
  const onClose = vi.fn();
  const utils = render(
    <NoteActionSheet open noteTitle="My Test Note" onClose={onClose} {...props} />,
  );
  return { onClose, ...utils };
}

describe("NoteActionSheet", () => {
  it("renders nothing when closed (open=false)", () => {
    renderSheet({ open: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders a dialog titled by the note, with the optional subtitle", async () => {
    renderSheet({ subtitle: "En General · editada hoy" });
    await act(async () => {});
    expect(screen.getByRole("dialog", { name: "My Test Note" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "My Test Note" })).toBeInTheDocument();
    expect(screen.getByText("En General · editada hoy")).toBeInTheDocument();
  });

  it("shows only the actions whose handler is given", async () => {
    renderSheet({ onDelete: vi.fn() });
    await act(async () => {});
    expect(screen.getByTestId("note-action-sheet-option-delete")).toHaveTextContent("Mover a la papelera");
    expect(screen.queryByTestId("note-action-sheet-option-favorite")).not.toBeInTheDocument();
    expect(screen.queryByTestId("note-action-sheet-option-share")).not.toBeInTheDocument();
    expect(screen.queryByText("Mover a…")).not.toBeInTheDocument();
  });

  it("each action runs its handler exactly once and closes the sheet", async () => {
    const user = userEvent.setup();
    const onToggleFavorite = vi.fn();
    const onShare = vi.fn();
    const onDelete = vi.fn();
    const { onClose } = renderSheet({ onToggleFavorite, onShare, onDelete });
    await act(async () => {});

    await user.click(screen.getByTestId("note-action-sheet-option-favorite"));
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("note-action-sheet-option-share"));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);

    await user.click(screen.getByTestId("note-action-sheet-option-delete"));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("the favorite action is labelled by the current state", async () => {
    const { rerender } = renderSheet({ onToggleFavorite: vi.fn(), isFavorite: false });
    await act(async () => {});
    expect(screen.getByTestId("note-action-sheet-option-favorite")).toHaveTextContent("Marcar como favorita");

    rerender(<NoteActionSheet open noteTitle="n" onClose={vi.fn()} onToggleFavorite={vi.fn()} isFavorite />);
    expect(screen.getByTestId("note-action-sheet-option-favorite")).toHaveTextContent("Quitar de favoritas");
  });

  it("tapping a space chip calls onMove with that tab id and closes the sheet", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn();
    const { onClose } = renderSheet({ tabs: TABS, currentTabId: "t1", onMove });
    await act(async () => {});

    expect(screen.getByText("Mover a…")).toBeInTheDocument();
    await user.click(screen.getByTestId("note-action-sheet-move-t3"));

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith("t3");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the note's current space chip is disabled and cannot be picked", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn();
    renderSheet({ tabs: TABS, currentTabId: "t1", onMove });
    await act(async () => {});

    const current = screen.getByTestId("note-action-sheet-move-t1");
    expect(current).toBeDisabled();
    expect(screen.getByTestId("note-action-sheet-move-t2")).toBeEnabled();
    await user.click(current);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("hides 'Mover a…' with a single space or without onMove", async () => {
    const { rerender } = renderSheet({ tabs: [TABS[0]], currentTabId: "t1", onMove: vi.fn() });
    await act(async () => {});
    expect(screen.queryByText("Mover a…")).not.toBeInTheDocument();

    rerender(<NoteActionSheet open noteTitle="n" onClose={vi.fn()} tabs={TABS} currentTabId="t1" />);
    expect(screen.queryByText("Mover a…")).not.toBeInTheDocument();
    expect(screen.queryByTestId("note-action-sheet-move-t2")).not.toBeInTheDocument();
  });

  it("action buttons keep 44px touch targets (min-h-11 / min-w-11 or taller)", async () => {
    renderSheet({ onDelete: vi.fn(), tabs: TABS, currentTabId: "t1", onMove: vi.fn() });
    await act(async () => {});
    expect(screen.getByTestId("note-action-sheet-option-delete").className).toMatch(/\bmin-h-1[1-9]\b/);
    expect(screen.getByTestId("note-action-sheet-move-t2").className).toMatch(/\bmin-h-11\b/);
    expect(screen.getByTestId("note-action-sheet-cancel").className).toMatch(/\bmin-h-11\b/);
  });

  it("Escape closes the sheet without firing any action", async () => {
    const onDelete = vi.fn();
    const { onClose } = renderSheet({ onDelete });
    await act(async () => {});

    await act(async () => {
      screen.getByRole("dialog").dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("has a Cancelar button that closes the sheet without firing an action", async () => {
    const onDelete = vi.fn();
    const { onClose } = renderSheet({ onDelete });
    await act(async () => {});

    await userEvent.click(screen.getByTestId("note-action-sheet-cancel"));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onDelete).not.toHaveBeenCalled();
  });
  it("tapping outside the sheet closes it", async () => {
    const onClose = vi.fn();
    render(<NoteActionSheet open noteTitle="n" onClose={onClose} />);
    screen.getByTestId("note-action-sheet-backdrop").click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
