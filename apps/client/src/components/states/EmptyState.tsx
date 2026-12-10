import { NotesIcon } from "../ui/icons";
/**
 * EmptyState (S1) — first launch, zero notes.
 *
 * Rendered by the list view when GET /api/notes returns an empty
 * array for an authenticated user. Copy follows the project Spanish
 * convention from the spec.
 */
interface EmptyStateProps {
  onCreate: () => void;
}

export function EmptyState({ onCreate }: EmptyStateProps) {
  return (
    <div
      data-testid="empty-state"
      className="flex h-full w-full flex-col items-center justify-center gap-4 p-8 text-center"
    >
      <NotesIcon size={48} strokeWidth={1.4} className="text-text-secondary" />
      <div>
        <p className="text-base font-semibold text-text-primary">Aún no tienes notas</p>
        <p className="mt-1 text-sm text-text-secondary">
          Tocá el botón para crear tu primera nota.
        </p>
      </div>
      <button
        type="button"
        onClick={onCreate}
        className="rounded-full bg-accent px-5 py-2 text-sm font-semibold text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        Crear nota
      </button>
    </div>
  );
}
