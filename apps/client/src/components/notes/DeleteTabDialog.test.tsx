import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DeleteTabDialog } from "./DeleteTabDialog";

describe("DeleteTabDialog", () => {
  it("always warns that the space and its notes go to the trash for 3 days", () => {
    render(<DeleteTabDialog open tabName="Trabajo" noteCount={10} onConfirm={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: "Eliminar espacio" })).toBeInTheDocument();
    expect(screen.getByText(/«Trabajo»/)).toBeInTheDocument();
    expect(screen.getByTestId("delete-tab-warning")).toHaveTextContent(
      "Sus 10 notas también se moverán a la papelera. Podés recuperarlas durante 3 días; después se eliminan definitivamente.",
    );
  });

  it("uses the singular for one note and a shorter warning for an empty space", () => {
    const { rerender } = render(
      <DeleteTabDialog open tabName="A" noteCount={1} onConfirm={vi.fn()} onClose={vi.fn()} />,
    );
    expect(screen.getByTestId("delete-tab-warning")).toHaveTextContent("Su nota también se moverá a la papelera.");

    rerender(<DeleteTabDialog open tabName="A" noteCount={0} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByTestId("delete-tab-warning")).toHaveTextContent(
      "El espacio se moverá a la papelera. Podés recuperarlo durante 3 días; después se elimina definitivamente.",
    );
  });

  it("confirms and closes, or cancels without deleting", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<DeleteTabDialog open tabName="A" noteCount={2} onConfirm={onConfirm} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Mover a la papelera" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("stays open when the delete fails", async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error("offline"));
    const onClose = vi.fn();
    render(<DeleteTabDialog open tabName="A" noteCount={2} onConfirm={onConfirm} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Mover a la papelera" }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Mover a la papelera" })).toBeEnabled();
  });
});
