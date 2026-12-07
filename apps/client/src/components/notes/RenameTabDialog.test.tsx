import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RenameTabDialog } from "./RenameTabDialog";
import { ApiClientError } from "../../api/client";

describe("RenameTabDialog", () => {
  it("starts with the current name and saves the new one", async () => {
    const onRename = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<RenameTabDialog open currentName="Trabajo" onRename={onRename} onClose={onClose} />);

    const input = screen.getByRole("textbox", { name: "Nombre del espacio" });
    expect(input).toHaveValue("Trabajo");
    await userEvent.clear(input);
    await userEvent.type(input, "Oficina{Enter}");

    expect(onRename).toHaveBeenCalledWith("Oficina");
    expect(onClose).toHaveBeenCalled();
  });

  it("rejects an empty name without calling the API", async () => {
    const onRename = vi.fn();
    render(<RenameTabDialog open currentName="Trabajo" onRename={onRename} onClose={vi.fn()} />);

    await userEvent.clear(screen.getByRole("textbox", { name: "Nombre del espacio" }));
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(screen.getByRole("alert")).toHaveTextContent("El nombre no puede estar vacío.");
    expect(onRename).not.toHaveBeenCalled();
  });

  it("explains a name already in use and stays open", async () => {
    const onRename = vi.fn().mockRejectedValue(new ApiClientError("taken", 409));
    const onClose = vi.fn();
    render(<RenameTabDialog open currentName="Trabajo" onRename={onRename} onClose={onClose} />);

    const input = screen.getByRole("textbox", { name: "Nombre del espacio" });
    await userEvent.clear(input);
    await userEvent.type(input, "Casa");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Ya existe un espacio con ese nombre.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes without saving when the name did not change", async () => {
    const onRename = vi.fn();
    const onClose = vi.fn();
    render(<RenameTabDialog open currentName="Trabajo" onRename={onRename} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(onRename).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
