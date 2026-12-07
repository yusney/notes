import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SaveStatusIndicator } from "./NoteEditor";

describe("SaveStatusIndicator", () => {
  it("tells the user a failed save will be retried (the text is kept as a local draft)", () => {
    render(<SaveStatusIndicator status="error" />);
    expect(screen.getByText("Sin guardar en el servidor · se reintentará")).toBeInTheDocument();
  });

  it("keeps the saved and saving labels", () => {
    const { rerender } = render(<SaveStatusIndicator status="saved" />);
    expect(screen.getByText("Guardado ✓")).toBeInTheDocument();
    rerender(<SaveStatusIndicator status="saving" />);
    expect(screen.getByText("Guardando…")).toBeInTheDocument();
  });
});
