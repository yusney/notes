package dev.donduque.notes

import android.content.Intent
import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * Holds text shared to Notes from Android's share menu (ACTION_SEND,
 * text/plain) until the web app takes it. Exposed to the WebView as
 * `window.NotesShare`; the web side reads it once at start and again on
 * the `notes-share` event that MainActivity dispatches.
 */
class SharedTextBridge {
  private var pending: String? = null

  /** Keeps the shared text if the intent is a text share. Returns true when it was. */
  @Synchronized
  fun offer(intent: Intent?): Boolean {
    if (intent?.action != Intent.ACTION_SEND) return false
    if (intent.type?.startsWith("text/") != true) return false
    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return false
    val payload = JSONObject().put("text", text)
    intent.getStringExtra(Intent.EXTRA_SUBJECT)?.let { payload.put("subject", it) }
    pending = payload.toString()
    return true
  }

  /** Returns the pending share as JSON and clears it, or null. Called from JS. */
  @JavascriptInterface
  @Synchronized
  fun take(): String? {
    val value = pending
    pending = null
    return value
  }
}
