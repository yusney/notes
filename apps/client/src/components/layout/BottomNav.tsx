import { Link, useLocation } from "react-router-dom";
import { BOTTOM_NAV_ITEMS } from "./BottomNav.items";

/**
 * BottomNav — mobile bottom navigation.
 *
 * Active item: exact `pathname === item.path` match. Detail routes like
 * `/notes/:id` activate nothing: that view owns the screen and the bar is
 * the way out.
 *
 * The create item ("Nueva nota") is a raised accent button in the centre;
 * the others are icon + label. Every item is at least 44×44 px, and
 * `pb-[var(--safe-bottom)]` lifts the bar above the OS gesture bar.
 */
export function BottomNav() {
  const { pathname } = useLocation();
  return (
    <nav
      aria-label="Navegación principal"
      className="sticky bottom-0 z-10 grid grid-cols-5 items-center border-t border-border bg-surface-elevated pb-[var(--safe-bottom)] text-text-secondary"
    >
      {BOTTOM_NAV_ITEMS.map((item) => {
        const isActive = pathname === item.path;
        if (item.primary) {
          return (
            <Link
              key={item.path}
              to={item.path}
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              className="mx-auto -mt-5 grid min-h-11 min-w-11 size-14 place-items-center rounded-2xl bg-accent text-accent-text shadow-lg shadow-accent/30 transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              {item.icon}
            </Link>
          );
        }
        return (
          <Link
            key={item.path}
            to={item.path}
            aria-current={isActive ? "page" : undefined}
            className={`flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              isActive ? "font-semibold text-accent" : "font-medium hover:text-text-primary"
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
