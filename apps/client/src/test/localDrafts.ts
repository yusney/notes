/**
 * Test stand-in for the local database's draft commands (local_drafts,
 * local_put_draft, local_delete_draft, local_clear_drafts), kept over one
 * JSON map of note id → draft, like the vault tests used before. Each draft
 * belongs to its `ownerId`.
 */
export interface DraftsStore {
  get(): string | null;
  set(value: string | null): void;
}

type Drafts = Record<string, { ownerId?: string }>;

/** Marks the vault drafts as moved, so tests start on the database. */
export function skipVaultMove(): void {
  localStorage.setItem("notes.draftsMoved", "1");
}

/** Answers a draft command; `undefined` for any other command. */
export function draftCommand(cmd: string, args: unknown, store: DraftsStore): { value: unknown } | undefined {
  const map = (): Drafts => {
    const raw = store.get();
    return raw ? (JSON.parse(raw) as Drafts) : {};
  };
  const a = (args ?? {}) as { userId?: string; noteId?: string; draft?: string };
  switch (cmd) {
    case "local_drafts": {
      const mine: Record<string, string> = {};
      for (const [id, d] of Object.entries(map())) if ((d.ownerId ?? a.userId) === a.userId) mine[id] = JSON.stringify(d);
      return { value: mine };
    }
    case "local_put_draft": {
      const drafts = map();
      drafts[a.noteId!] = JSON.parse(a.draft!);
      store.set(JSON.stringify(drafts));
      return { value: undefined };
    }
    case "local_delete_draft": {
      const drafts = map();
      if (drafts[a.noteId!] && (drafts[a.noteId!].ownerId ?? a.userId) === a.userId) delete drafts[a.noteId!];
      store.set(Object.keys(drafts).length ? JSON.stringify(drafts) : null);
      return { value: undefined };
    }
    case "local_clear_drafts":
      store.set(null);
      return { value: undefined };
    default:
      return undefined;
  }
}
