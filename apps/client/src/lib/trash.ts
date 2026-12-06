import { apiClient } from "../api/client";

export interface TrashedTab {
  id: string;
  name: string;
  deletedAt: string;
  purgeAt: string;
  noteCount: number;
}

export interface TrashedNote {
  id: string;
  title: string;
  tabId: string;
  tabName: string;
  deletedWithTab: boolean;
  deletedAt: string;
  purgeAt: string;
}

export interface TrashContents {
  retentionDays: number;
  tabs: TrashedTab[];
  notes: TrashedNote[];
}

export interface TrashSelection {
  tabIds: string[];
  noteIds: string[];
}

export function fetchTrash(): Promise<TrashContents> {
  return apiClient.get<TrashContents>("/api/trash");
}

/** Restores spaces (with the notes deleted with them) and notes. */
export function restoreFromTrash(selection: TrashSelection): Promise<unknown> {
  return apiClient.post("/api/trash/restore", selection);
}

/** Deletes spaces (with all their notes) and notes for good. */
export function deleteFromTrash(selection: TrashSelection): Promise<unknown> {
  return apiClient.post("/api/trash/delete", selection);
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** "Se elimina en 3 días" / "Se elimina en 6 h" / "Se elimina en menos de 1 h". */
export function purgeLabel(purgeAt: string, now: Date): string {
  const left = new Date(purgeAt).getTime() - now.getTime();
  if (left >= DAY) {
    const days = Math.round(left / DAY);
    return `Se elimina en ${days} ${days === 1 ? "día" : "días"}`;
  }
  const hours = Math.floor(left / HOUR);
  return hours >= 1 ? `Se elimina en ${hours} h` : "Se elimina en menos de 1 h";
}
