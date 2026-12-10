import type { SortBy } from "../../stores/useNoteStore";
import { SortIcon } from "../ui/icons";

const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: "modification", label: "Recientes" },
  { value: "creation", label: "Creación" },
  { value: "alphabetical", label: "Alfabético" },
];

interface SortSelectProps {
  value: SortBy;
  onChange: (sortBy: SortBy) => void;
}

/**
 * Sort control drawn as a small pill: a native `<select>` (keyboard and
 * screen-reader friendly, native picker on phones) with a sort icon.
 */
export function SortSelect({ value, onChange }: SortSelectProps) {
  return (
    <label className="relative inline-flex min-h-9 shrink-0 items-center rounded-full border border-border bg-surface-elevated text-text-secondary transition-colors focus-within:ring-2 focus-within:ring-accent hover:border-accent">
      <SortIcon size={14} strokeWidth={2} className="pointer-events-none absolute left-3" />
      <select
        aria-label="Ordenar por"
        value={value}
        onChange={(e) => onChange(e.target.value as SortBy)}
        className="min-h-9 cursor-pointer appearance-none rounded-full bg-transparent py-1 pl-8 pr-3 text-[13px] font-medium text-text-primary focus:outline-none"
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
