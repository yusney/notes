import { useRef } from "react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  /**
   * Whether the user can dismiss the modal: Escape, the close (✕) button and
   * a tap on the backdrop. Default: true. Set false for dialogs that require
   * an explicit choice or must not close mid-operation.
   */
  closeOnEscape?: boolean;
}

/**
 * Generic modal built on the native <dialog> element.
 *
 * The dialog is mounted only while `open` is true, so it is never visible
 * when closed — regardless of webview quirks around the native dialog
 * default display. On mount, `showModal()` activates the native focus trap
 * and backdrop; Escape is handled via the native `cancel` event (no document
 * listener, no useEffectEvent).
 *
 * Native <dialog> does not close on a backdrop click, and phones have no
 * Escape key, so a dismissible modal also gets a visible close button and
 * closes when the backdrop is tapped. The padding lives on an inner wrapper
 * so the only clicks that target the <dialog> element itself are backdrop
 * clicks.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  closeOnEscape = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Only mount the dialog while open — guarantees it is never shown when
  // closed, in any webview.
  if (!open) return null;

  function handleCancel(event: React.SyntheticEvent) {
    // Keep `open` as the source of truth: prevent the native close and let
    // the parent flip `open` to false, which unmounts the dialog.
    event.preventDefault();
    if (closeOnEscape) {
      onClose();
    }
  }

  function handleBackdropClick(event: React.MouseEvent<HTMLDialogElement>) {
    if (closeOnEscape && event.target === event.currentTarget) {
      onClose();
    }
  }

  return (
    // eslint-disable-next-line react-doctor/no-noninteractive-element-interactions -- backdrop tap; keyboard users have Escape and the close button
    <dialog
      ref={(el) => {
        dialogRef.current = el;
        // Activate as a modal on mount: native focus trap + backdrop.
        if (el && !el.open) {
          el.showModal();
        }
      }}
      onCancel={handleCancel}
      onClick={handleBackdropClick}
      aria-labelledby="modal-title"
      className="fixed inset-0 z-50 m-auto max-w-full border border-border bg-surface-elevated rounded-xl shadow-2xl p-0 w-80"
    >
      <div className="flex flex-col gap-4 p-6">
        <div className="flex items-start justify-between gap-2">
          <h2 id="modal-title" className="text-text-primary font-semibold text-base">
            {title}
          </h2>
          {closeOnEscape && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar diálogo"
              className="-mr-3 -mt-3 flex min-h-11 min-w-11 items-center justify-center rounded-full text-lg leading-none text-text-secondary transition-colors hover:bg-surface hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span aria-hidden="true">✕</span>
            </button>
          )}
        </div>
        {children}
      </div>
    </dialog>
  );
}
