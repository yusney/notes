const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Short Spanish date for a note row: "Ahora", "Hace 12 min", "Hace 3 h",
 * "Ayer", a weekday within the week ("lunes"), else "28 nov" (adding the
 * year when it is not the current one). `now` is injectable for tests.
 */
export function relativeDate(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const date = new Date(iso);
  const time = date.getTime();
  if (Number.isNaN(time)) return "";
  const diff = now.getTime() - time;
  if (diff < MINUTE) return "Ahora";
  if (diff < HOUR) return `Hace ${Math.floor(diff / MINUTE)} min`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (time >= startOfToday) return `Hace ${Math.floor(diff / HOUR)} h`;
  if (time >= startOfToday - DAY) return "Ayer";
  if (time >= startOfToday - 6 * DAY) return date.toLocaleDateString("es", { weekday: "long" });
  const sameYear = date.getFullYear() === now.getFullYear();
  return date
    .toLocaleDateString("es", sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" })
    .replace(".", "");
}
