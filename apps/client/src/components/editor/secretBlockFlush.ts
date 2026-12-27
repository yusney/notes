/**
 * Lets a save wait for secret blocks still being encrypted.
 *
 * Each revealed secret block registers a flush that encrypts its pending edit at once and
 * resolves when the ciphertext is in the document. Saves call `settleSecretBlocks` before
 * reading the editor's HTML, so the last edit is never lost to the encryption delay.
 */
type Flush = () => Promise<void>;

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

/** Write every pending secret-block edit of `editor` into the document. */
export async function settleSecretBlocks(editor: object | null | undefined): Promise<void> {
  const set = editor ? flushes.get(editor) : undefined;
  if (!set) return;
  await Promise.all([...set].map((flush) => flush()));
}
