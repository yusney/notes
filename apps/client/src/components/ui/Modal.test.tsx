import { describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { Modal } from "./Modal";

function renderModal(props: Partial<Parameters<typeof Modal>[0]> = {}) {
  return render(
    <Modal
      open={props.open ?? true}
      onClose={props.onClose ?? vi.fn()}
      title={props.title ?? "Test Modal"}
      closeOnEscape={props.closeOnEscape}
    >
      <div>Modal content</div>
    </Modal>
  );
}

describe("Modal", () => {
  it("renders children when open", async () => {
    renderModal();
    await act(async () => {});
    expect(screen.getByText("Modal content")).toBeInTheDocument();
  });

  it("renders title", async () => {
    renderModal({ title: "My Title" });
    await act(async () => {});
    expect(screen.getByText("My Title")).toBeInTheDocument();
  });

  it("is not rendered when closed", () => {
    renderModal({ open: false });
    expect(screen.queryByText("Modal content")).not.toBeInTheDocument();
  });

  it("exposes a dialog role", async () => {
    renderModal();
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("calls onClose when Escape fires the native cancel event", async () => {
    const onClose = vi.fn();
    renderModal({ open: true, onClose });
    await act(async () => {});

    const dialog = screen.getByRole("dialog");
    await act(async () => {
      dialog.dispatchEvent(
        new Event("cancel", { bubbles: true, cancelable: true })
      );
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not call onClose on Escape when closeOnEscape is false", async () => {
    const onClose = vi.fn();
    renderModal({ open: true, onClose, closeOnEscape: false });
    await act(async () => {});

    const dialog = screen.getByRole("dialog");
    await act(async () => {
      dialog.dispatchEvent(
        new Event("cancel", { bubbles: true, cancelable: true })
      );
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  // Mobile has no Escape key: a dismissible modal must offer a visible way out.
  it("renders a close button that calls onClose", async () => {
    const onClose = vi.fn();
    renderModal({ open: true, onClose });
    await act(async () => {});

    await act(async () => {
      screen.getByRole("button", { name: "Cerrar diálogo" }).click();
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("calls onClose when the backdrop (the dialog element itself) is clicked", async () => {
    const onClose = vi.fn();
    renderModal({ open: true, onClose });
    await act(async () => {});

    await act(async () => {
      screen.getByRole("dialog").click();
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not close when clicking inside the content", async () => {
    const onClose = vi.fn();
    renderModal({ open: true, onClose });
    await act(async () => {});

    await act(async () => {
      screen.getByText("Modal content").click();
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("is not dismissible by close button or backdrop when closeOnEscape is false", async () => {
    const onClose = vi.fn();
    renderModal({ open: true, onClose, closeOnEscape: false });
    await act(async () => {});

    expect(screen.queryByRole("button", { name: "Cerrar diálogo" })).not.toBeInTheDocument();
    await act(async () => {
      screen.getByRole("dialog").click();
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});
