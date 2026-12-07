package dev.donduque.notes

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import io.crates.keyring.Keyring

class MainActivity : TauriActivity() {
  private val sharedText = SharedTextBridge()
  private var webView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // Before the webview starts: the vault key store needs the app context.
    Keyring.initializeNdkContext(applicationContext)
    // Opened from the share menu with the app closed. Skipped when the
    // activity is being restored, so the same share is not handled twice.
    if (savedInstanceState == null) sharedText.offer(intent)
    super.onCreate(savedInstanceState)
  }

  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    // Added before the page loads, so `window.NotesShare` exists at start.
    webView.addJavascriptInterface(sharedText, "NotesShare")
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    // Shared while the app is open (singleTop): tell the web app to take it.
    if (sharedText.offer(intent)) {
      webView?.evaluateJavascript("window.dispatchEvent(new Event('notes-share'))", null)
    }
  }
}
