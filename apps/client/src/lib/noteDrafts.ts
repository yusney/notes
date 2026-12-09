import { invoke } from "@tauri-apps/api/core";

/**
 * Changes made on this device that did not reach the API yet (the outbox),
 * one entry per note holding its pending state: text, creation, deletion,
 * space and favorite. syncDrafts (useNoteStore) sends them when the API can
 * be reached.
 *
 * They live in the encrypted local database (local_store.rs), apart from
 * the copy: they outlive an expired session and are wiped only on an
 * explicit logout. Versions up to 0.5.x kept them in the Stronghold vault:
 * those are moved to the database the first time drafts are read.
 *
 * Each draft belongs to a user. Reads and writes are for the user whose copy
 * is loaded (`setDraftsOwner`); until one is, there are none to read and
 * saves without an owner are refused.
 *
 * Outside Tauri (plain browser dev) the commands are unavailable: reads
 * return no drafts and writes reject.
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
  /** Space the note was moved to on this device, not sent yet. */
  pendingMove?: { tabId: string };
  /** Favorite value set on this device, not sent yet. */
  pendingFavorite?: { isFavorite: boolean; favoritedAt: string | null };
  /**
   * Only a move or favorite is pending: the text is the server's and is not
   * sent. A text edit saved later clears it.
   */
  textUnchanged?: boolean;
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
export type DraftInput = Omit<NoteDraft, "savedAt" | "pendingCreate" | "pendingMove" | "pendingFavorite" | "textUnchanged"> & {
  pendingCreate?: PendingCreate | null;
};

export type NoteDrafts = Record<string, NoteDraft>;

// Saves merge with the stored entry, so operations run one at a time to
// avoid losing a change to an interleaved write.
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const run = queue.then(operation, operation);
  queue = run.catch(() => undefined);
  return run;
}

let owner: string | null = null;
// The last user whose copy was loaded. A save that fails as the session
// ends (owner already cleared) is still kept for the user who typed it.
let lastOwner: string | null = null;

/** Sets whose drafts are read and written (the user whose copy is loaded). */
export function setDraftsOwner(userId: string | null): void {
  owner = userId;
  if (userId) lastOwner = userId;
}

/** Older versions' drafts were moved out of the vault (once per device). */
const MOVED_KEY = "notes.draftsMoved";

function isDraftMap(value: unknown): value is NoteDrafts {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Moves the drafts kept in the vault by versions up to 0.5.x into the
 * database, each for its account (drafts without one are `userId`'s, as
 * those versions showed them to whoever signed in).
 */
async function moveVaultDrafts(userId: string): Promise<void> {
  if (localStorage.getItem(MOVED_KEY) === "1") return;
  let vault: NoteDrafts = {};
  try {
    const raw = await invoke<string | null>("load_note_drafts");
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (isDraftMap(parsed)) vault = parsed;
  } catch {
    return; // Vault unreadable now: try again next time.
  }
  const inDb = new Map<string, Record<string, string>>();
  for (const [id, draft] of Object.entries(vault)) {
    const ownerId = draft.ownerId ?? userId;
    // eslint-disable-next-line react-doctor/async-await-in-loop -- one owner at a time, few drafts
    if (!inDb.has(ownerId)) inDb.set(ownerId, (await invoke<Record<string, string>>("local_drafts", { userId: ownerId })) ?? {});
    // Moved by an earlier attempt that stopped halfway: the database's is newer.
    if (id in inDb.get(ownerId)!) continue;
    // eslint-disable-next-line react-doctor/async-await-in-loop -- one write at a time, few drafts
    await putDraft(ownerId, id, { ...draft, ownerId });
  }
  // Only once all are in the database: a failure above leaves the vault as it was.
  if (Object.keys(vault).length > 0) await invoke("delete_note_drafts");
  localStorage.setItem(MOVED_KEY, "1");
}

async function readDrafts(userId: string | null = owner): Promise<NoteDrafts> {
  if (!userId) return {};
  try {
    await moveVaultDrafts(userId).catch(() => undefined);
    const raw = await invoke<Record<string, string>>("local_drafts", { userId });
    const drafts: NoteDrafts = {};
    for (const [id, json] of Object.entries(raw ?? {})) {
      try {
        const parsed: unknown = JSON.parse(json);
        if (isDraftMap(parsed)) drafts[id] = parsed as unknown as NoteDraft;
      } catch {
        // An unreadable entry is skipped, never sent.
      }
    }
    return drafts;
  } catch {
    return {};
  }
}

function putDraft(userId: string, noteId: string, draft: NoteDraft): Promise<void> {
  return invoke("local_put_draft", { userId, noteId, draft: JSON.stringify(draft) });
}

export function saveDraft(noteId: string, draft: DraftInput): Promise<void> {
  return enqueue(async () => {
    const userId = draft.ownerId ?? owner ?? lastOwner;
    if (!userId) throw new Error("No signed-in user to keep the change for.");
    const stored = (await readDrafts(userId))[noteId];
    // A note deleted on this device waits only for its delete: a late save
    // of it must not turn the delete back into an edit.
    if (stored?.pendingDelete && !draft.pendingDelete) return;
    const { pendingCreate, ...rest } = draft;
    const pending = pendingCreate === undefined ? stored?.pendingCreate : (pendingCreate ?? undefined);
    const recoverAsCopy = rest.recoverAsCopy ?? stored?.recoverAsCopy;
    await putDraft(userId, noteId, {
      ...rest,
      ownerId: userId,
      ...(recoverAsCopy ? { recoverAsCopy } : {}),
      ...(pending ? { pendingCreate: pending } : {}),
      // A move or favorite waiting to be sent stays with the new text.
      ...(stored?.pendingMove && !draft.pendingDelete ? { pendingMove: stored.pendingMove } : {}),
      ...(stored?.pendingFavorite && !draft.pendingDelete ? { pendingFavorite: stored.pendingFavorite } : {}),
      savedAt: new Date().toISOString(),
    });
  });
}

/**
 * Keeps a move or favorite change of a note for when the API can be
 * reached, together with any text change already waiting. A note created on
 * this device and not uploaded yet takes the space in its creation instead.
 */
export function savePendingChange(
  noteId: string,
  change: { pendingMove?: { tabId: string }; pendingFavorite?: { isFavorite: boolean; favoritedAt: string | null } },
  current: { title: string; content: string; tagNames: string[]; baseVersion?: number },
): Promise<void> {
  return enqueue(async () => {
    const userId = owner;
    if (!userId) throw new Error("No signed-in user to keep the change for.");
    const stored = (await readDrafts())[noteId];
    if (stored?.pendingDelete) return;
    const next: NoteDraft = stored
      ? { ...stored }
      : { ...current, ownerId: userId, savedAt: "", textUnchanged: true };
    if (change.pendingMove) {
      if (next.pendingCreate) next.pendingCreate = { ...next.pendingCreate, tabId: change.pendingMove.tabId };
      else next.pendingMove = change.pendingMove;
    }
    if (change.pendingFavorite) next.pendingFavorite = change.pendingFavorite;
    next.savedAt = new Date().toISOString();
    await putDraft(userId, noteId, next);
  });
}

/** Whether an entry still holds something to send. */
function hasPending(d: NoteDraft): boolean {
  return !d.textUnchanged || !!(d.pendingCreate || d.pendingDelete || d.pendingMove || d.pendingFavorite);
}

/**
 * Changes part of a note's entry: `patch` is merged in and `drop` fields are
 * removed (e.g. a step already sent). An entry left with nothing to send is
 * removed.
 */
export function patchDraft(noteId: string, patch: Partial<NoteDraft>, drop: (keyof NoteDraft)[] = []): Promise<void> {
  return enqueue(async () => {
    const userId = owner;
    if (!userId) return;
    const stored = (await readDrafts())[noteId];
    if (!stored) return;
    // A step sent for a note deleted here since must not revive it.
    if (stored.pendingDelete) return;
    const next: NoteDraft = { ...stored, ...patch };
    for (const key of drop) delete next[key];
    if (hasPending(next)) await putDraft(userId, noteId, next);
    else await invoke("local_delete_draft", { userId, noteId });
  });
}

/**
 * The note's text reached the server: the entry keeps only its move and
 * favorite still to send, and is removed when there are none.
 */
export function textSent(noteId: string): Promise<void> {
  return patchDraft(noteId, { textUnchanged: true }, ["pendingCreate", "recoverAsCopy"]);
}

/**
 * A move or favorite reached the server: each is forgotten only if it is
 * still the one sent, so a newer change saved meanwhile is kept.
 */
export function stepSent(
  noteId: string,
  sent: { pendingMove?: { tabId: string }; pendingFavorite?: { isFavorite: boolean } },
): Promise<void> {
  return enqueue(async () => {
    const userId = owner;
    if (!userId) return;
    const stored = (await readDrafts())[noteId];
    if (!stored || stored.pendingDelete) return;
    const next: NoteDraft = { ...stored };
    if (sent.pendingMove && next.pendingMove?.tabId === sent.pendingMove.tabId) delete next.pendingMove;
    if (sent.pendingFavorite && next.pendingFavorite?.isFavorite === sent.pendingFavorite.isFavorite) delete next.pendingFavorite;
    if (hasPending(next)) await putDraft(userId, noteId, next);
    else await invoke("local_delete_draft", { userId, noteId });
  });
}

/** Removes a note's draft. */
export function deleteDraft(noteId: string): Promise<void> {
  return enqueue(async () => {
    if (!owner) return;
    await invoke("local_delete_draft", { userId: owner, noteId });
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
    await invoke("local_clear_drafts");
    // Drafts of older versions not moved yet.
    await invoke("delete_note_drafts").catch(() => undefined);
  });
}
