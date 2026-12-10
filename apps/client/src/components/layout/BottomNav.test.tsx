import { describe, it, expect } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { BottomNav } from "./BottomNav";
import { BOTTOM_NAV_ITEMS } from "./BottomNav.items";

function renderBottomNav(initialPath = "/") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <BottomNav />
    </MemoryRouter>,
  );
}

describe("BottomNav (PR1 — shell-redesign-v1)", () => {
  it("exports the five-item nav config with the locked routes", () => {
    expect(BOTTOM_NAV_ITEMS).toHaveLength(5);
    const paths = BOTTOM_NAV_ITEMS.map((i) => i.path);
    expect(paths).toEqual(["/", "/search", "/new", "/favorites", "/profile"]);
  });

  it("renders the five navigation items by accessible name", () => {
    renderBottomNav();
    expect(screen.getAllByRole("link")).toHaveLength(5);
    expect(screen.getByRole("link", { name: "Notas" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Buscar" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nueva nota" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Favoritas" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Perfil" })).toBeInTheDocument();
  });

  it("renders them in the locked order Notas, Buscar, Nueva nota, Favoritas, Perfil", () => {
    renderBottomNav();
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAccessibleName("Notas");
    expect(links[1]).toHaveAccessibleName("Buscar");
    expect(links[2]).toHaveAccessibleName("Nueva nota");
    expect(links[3]).toHaveAccessibleName("Favoritas");
    expect(links[4]).toHaveAccessibleName("Perfil");
  });

  it("links to the route paths declared in BOTTOM_NAV_ITEMS", () => {
    renderBottomNav();
    expect(screen.getByRole("link", { name: "Notas" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Buscar" })).toHaveAttribute("href", "/search");
    expect(screen.getByRole("link", { name: "Nueva nota" })).toHaveAttribute("href", "/new");
    expect(screen.getByRole("link", { name: "Favoritas" })).toHaveAttribute("href", "/favorites");
    expect(screen.getByRole("link", { name: "Perfil" })).toHaveAttribute("href", "/profile");
  });

  it("the create item is icon-only: it has no visible text, only an aria-label", () => {
    renderBottomNav();
    const nueva = screen.getByRole("link", { name: "Nueva nota" });
    expect(nueva).toHaveAttribute("aria-label", "Nueva nota");
    expect(nueva.textContent).toBe("");
    expect(nueva.querySelector("svg")).not.toBeNull();
  });

  it("marks Favoritas active on /favorites", () => {
    renderBottomNav("/favorites");
    expect(screen.getByRole("link", { name: "Favoritas" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Notas" })).not.toHaveAttribute("aria-current", "page");
  });

  it("marks the active route item with aria-current='page'", () => {
    renderBottomNav("/search");
    expect(screen.getByRole("link", { name: "Buscar" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Notas" })).not.toHaveAttribute("aria-current", "page");
  });

  it("does NOT mark any item active on a non-matching route (e.g., /notes/:id)", () => {
    renderBottomNav("/notes/abc");
    const links = screen.getAllByRole("link");
    for (const link of links) {
      expect(link).not.toHaveAttribute("aria-current", "page");
    }
  });

  it("every item has min-h-11 min-w-11 (44px touch target per spec)", () => {
    renderBottomNav();
    const links = screen.getAllByRole("link");
    for (const link of links) {
      expect(link.className).toMatch(/\bmin-h-11\b/);
      expect(link.className).toMatch(/\bmin-w-11\b/);
    }
  });

  it("applies safe-area bottom padding via var(--safe-bottom)", () => {
    renderBottomNav();
    const nav = screen.getByRole("navigation");
    expect(nav.className).toMatch(/pb-\[var\(--safe-bottom\)\]/);
  });

  it("clicking Nueva navigates the host <MemoryRouter> to /new", async () => {
    const user = userEvent.setup();
    let lastPath = "/";
    function PathProbe() {
      const loc = useLocation();
      lastPath = loc.pathname;
      return null;
    }
    render(
      <MemoryRouter initialEntries={["/"]}>
        <BottomNav />
        <PathProbe />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("link", { name: "Nueva nota" }));
    expect(lastPath).toBe("/new");
    cleanup();
  });
});
