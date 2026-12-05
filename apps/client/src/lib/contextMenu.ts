/**
 * Hides the WebView's built-in context menu (Reload, Back, ...) on app
 * content, so a release build feels like a native app instead of a web page.
 *
 * The menu stays available where users need it: inside editable fields and
 * the note editor (cut, copy, paste) and over selected text (copy). Menus the
 * app already handles (an earlier `preventDefault`) are left alone.
 *
 * Returns a function that removes the listener.
 */
export function blockAppContextMenu(doc: Document): () => void {
  const onContextMenu = (event: Event) => {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, [contenteditable]:not([contenteditable='false'])")) {
      return;
    }
    if (doc.getSelection()?.toString()) return;
    event.preventDefault();
  };
  // Bubble phase, so handlers in the app run first.
  doc.addEventListener("contextmenu", onContextMenu);
  return () => doc.removeEventListener("contextmenu", onContextMenu);
}

/**
 * Whether this is a release build of the desktop app. Mobile is left out:
 * there a long press fires `contextmenu` too, and blocking it could get in
 * the way of selecting text.
 */
export function isDesktopAppRelease(env: {
  production: boolean;
  inTauri: boolean;
  userAgent: string;
}): boolean {
  return env.production && env.inTauri && !/Android|iPhone|iPad|iPod/i.test(env.userAgent);
}
