import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NoteConflictBanner } from "./NoteConflictBanner";

describe("NoteConflictBanner", () => {
  it("explains the conflict and that the other version is kept as a copy", () => {
    render(<NoteConflictBanner onResolve={vi.fn()} />);

    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent("Esta nota cambió en otro dispositivo");
    expect(banner).toHaveTextContent("la otra se guarda como copia");
  });

  it.each([
    ["Quedarme con la mía", "mine"],
    ["Usar la otra", "theirs"],
  ])("'%s' resolves with %s", async (label, keep) => {
    const onResolve = vi.fn().mockResolvedValue(undefined);
    render(<NoteConflictBanner onResolve={onResolve} />);

    await userEvent.click(screen.getByRole("button", { name: label }));

    expect(onResolve).toHaveBeenCalledWith(keep);
  });

  it("disables both choices while resolving, and shows an error if it fails", async () => {
    let fail: (e: Error) => void = () => undefined;
    const onResolve = vi.fn(() => new Promise<void>((_, reject) => { fail = reject; }));
    render(<NoteConflictBanner onResolve={onResolve} />);

    await userEvent.click(screen.getByRole("button", { name: "Usar la otra" }));
    expect(screen.getByRole("button", { name: "Quedarme con la mía" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Usar la otra" })).toBeDisabled();

    fail(new Error("offline"));
    expect(await screen.findByText("No se pudo resolver. Revisa la conexión e inténtalo de nuevo.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usar la otra" })).toBeEnabled();
  });
});
