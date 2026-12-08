import { invoke } from "@tauri-apps/api/core";

/**
 * Local drafts of notes whose last save did not reach the API.
 *
 * They live in the encrypted Tauri vault (Stronghold, keyed from the OS
 * secure store), next to the refresh token, as one JSON map under a single
 * vault entry. Drafts are written only when a save fails and removed once a
 * save succeeds, so normal typing never rewrites the vault.
 *
 * A note created without network is kept the same way, marked with
 * `pendingCreate`: it does not exist on the server yet.
 *
 * Outside Tauri (plain browser dev) the vault commands are unavailable:
 * reads return no drafts and writes reject.
 */
export interface PendingCreate {
  tabId: string;
  createdAt: string;
}

export interface NoteDraft {
  title: string;
  content: string;
  tagNames: string[];
  /** Version of the note the draft was edited from. Missing in drafts from older app versions. */
  baseVersion?: number;
  /** Set while the note was created on this device and not uploaded yet. */
  pendingCreate?: PendingCreate;
  /**
   * A note deleted on this device whose earlier upload may have reached the
   * server: the delete is sent there once it can be reached.
   */
  pendingDelete?: boolean;
  /** User the draft belongs to; drafts of another account are never sent or shown. */
  ownerId?: string;
  /**
   * The note was uploaded from this device but the answer was lost: if it
   * is gone from the server by the time the edit is sent, the text is kept
   * as a new copy instead of being dropped.
   */
  recoverAsCopy?: boolean;
  savedAt: string;
}

/**
 * What a caller saves. `pendingCreate` left out keeps the stored one (an
 * edit of a note not uploaded yet stays pending); `null` removes it.
 */
export type DraftInput = Omit<NoteDraft, "savedAt" | "pendingCreate"> & { pendingCreate?: PendingCreate | null };

export type NoteDrafts = Record<string, NoteDraft>;

// Every operation reads, changes and writes the whole map, so they run one
// at a time to avoid losing a draft to an interleaved write.
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const run = queue.then(operation, operation);
  queue = run.catch(() => undefined);
  return run;
}

async function readDrafts(): Promise<NoteDrafts> {
  try {
    const raw = await invoke<string | null>("load_note_drafts");
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as NoteDrafts) : {};
  } catch {
    return {};
  }
}

async function writeDrafts(drafts: NoteDrafts): Promise<void> {
  await invoke("save_note_drafts", { drafts: JSON.stringify(drafts) });
}

export function saveDraft(noteId: string, draft: DraftInput): Promise<void> {
  return enqueue(async () => {
    const drafts = await readDrafts();
    // A note deleted on this device waits only for its delete: a late save
    // of it must not turn the delete back into an edit.
    if (drafts[noteId]?.pendingDelete && !draft.pendingDelete) return;
    const { pendingCreate, ...rest } = draft;
    const pending = pendingCreate === undefined ? drafts[noteId]?.pendingCreate : (pendingCreate ?? undefined);
    const ownerId = rest.ownerId ?? drafts[noteId]?.ownerId;
    const recoverAsCopy = rest.recoverAsCopy ?? drafts[noteId]?.recoverAsCopy;
    drafts[noteId] = {
      ...rest,
      ...(ownerId ? { ownerId } : {}),
      ...(recoverAsCopy ? { recoverAsCopy } : {}),
      ...(pending ? { pendingCreate: pending } : {}),
      savedAt: new Date().toISOString(),
    };
    await writeDrafts(drafts);
  });
}

/** Removes a note's draft; does not touch the vault when there is none. */
export function deleteDraft(noteId: string): Promise<void> {
  return enqueue(async () => {
    const drafts = await readDrafts();
    if (!(noteId in drafts)) return;
    delete drafts[noteId];
    await writeDrafts(drafts);
  });
}

export function loadDrafts(): Promise<NoteDrafts> {
  return enqueue(readDrafts);
}

/** The current draft of one note, or `undefined` when there is none. */
export function loadDraft(noteId: string): Promise<NoteDraft | undefined> {
  return enqueue(async () => (await readDrafts())[noteId]);
}

/** Removes every draft (explicit logout: the next user must not see them). */
export function clearDrafts(): Promise<void> {
  return enqueue(async () => {
    await invoke("delete_note_drafts");
  });
}
