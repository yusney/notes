/**
 * BottomNav items — extracted from BottomNav.tsx so the component file
 * can be fast-refreshed (Vite/React Fast Refresh requires component
 * files to export only React components; see
 * react-doctor/only-export-components). Tests and other consumers import
 * the items from here.
 */
import type { ReactNode } from "react";
import { NotesIcon, PlusIcon, SearchIcon, StarIcon, UserIcon } from "../ui/icons";

export interface BottomNavItem {
  label: string;
  path: string;
  icon: ReactNode;
  /** The centre "create" action: drawn as a raised accent button. */
  primary?: boolean;
}

/**
 * The mobile nav, in order: Notas, Buscar, the centre "+" (Nueva nota),
 * Favoritas, Perfil. Line icons, the create action raised in the middle.
 */
export const BOTTOM_NAV_ITEMS: readonly BottomNavItem[] = [
  { label: "Notas", path: "/", icon: <NotesIcon size={24} /> },
  { label: "Buscar", path: "/search", icon: <SearchIcon size={24} /> },
  { label: "Nueva nota", path: "/new", icon: <PlusIcon size={26} strokeWidth={2.2} />, primary: true },
  { label: "Favoritas", path: "/favorites", icon: <StarIcon size={24} /> },
  { label: "Perfil", path: "/profile", icon: <UserIcon size={24} /> },
] as const;
