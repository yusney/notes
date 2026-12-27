/**
 * Lets a save wait for secret blocks still being encrypted.
 *
 * Each revealed secret block registers a flush that encrypts its pending edit at once and
 * resolves with the block's position and new ciphertext. Saves read the note through
 * `settledSecretHtml`, so the last edit is never lost to the encryption delay, even when the
 * editor is torn down while the encryption runs (leaving a note on mobile saves on unmount).
 */
import { getHTMLFromFragment, type Editor } from "@tiptap/react";

/**
 * A block's new ciphertext. `node` is the block's node when the flush started; it locates the
 * block in the captured document even after its view was torn down (when `getPos` is gone).
 */
export interface SecretWrite {
  node: object;
  ciphertext: string;
}

type Flush = () => Promise<SecretWrite | null>;

const flushes = new WeakMap<object, Set<Flush>>();

/** Register a block's flush for `editor`; returns the function that removes it. */
export function registerSecretFlush(editor: object, flush: Flush): () => void {
  let set = flushes.get(editor);
  if (!set) {
    set = new Set();
    flushes.set(editor, set);
  }
  set.add(flush);
  return () => {
    set.delete(flush);
  };
}

/** Start every pending secret-block write of `editor` now; resolves with what was written. */
export async function settleSecretBlocks(editor: object | null | undefined): Promise<SecretWrite[]> {
  const set = editor ? flushes.get(editor) : undefined;
  if (!set) return [];
  const writes = await Promise.all([...set].map((flush) => flush()));
  return writes.filter((write): write is SecretWrite => write !== null);
}

/**
 * The editor's HTML once pending secret-block edits are encrypted. The document is captured
 * before waiting: if the editor is destroyed meanwhile, or a block's view was torn down and
 * could not write, the new ciphertext is applied to that capture instead of being lost.
 */
export async function settledSecretHtml(editor: Editor): Promise<string> {
  const snapshot = editor.state;
  const schema = editor.schema;
  const writes = await settleSecretBlocks(editor);
  if (writes.length === 0 && !editor.isDestroyed) return editor.getHTML();

  const base = editor.isDestroyed ? snapshot : editor.state;
  const tr = base.tr;
  for (const { node: written, ciphertext } of writes) {
    let pos = -1;
    snapshot.doc.descendants((candidate, at) => {
      if (candidate === written) pos = at;
      return pos === -1;
    });
    if (pos === -1) continue;
    const node = tr.doc.nodeAt(pos);
    const before = snapshot.doc.nodeAt(pos);
    // Only fill in a block that still holds the ciphertext it had when the save started:
    // anything else was already written, or the document moved and `pos` is someone else's.
    if (
      node?.type.name === "secretBlock" &&
      before?.type.name === "secretBlock" &&
      node.attrs.ciphertext === before.attrs.ciphertext &&
      node.attrs.ciphertext !== ciphertext
    ) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, ciphertext });
    }
  }
  return getHTMLFromFragment(tr.doc.content, schema);
}
