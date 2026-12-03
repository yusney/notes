package io.crates.keyring

import android.content.Context

/**
 * Bridge to android-native-keyring-store: gives its Rust side the
 * application context so the vault key can be kept in the Android Keystore.
 * Tauri does not initialize ndk-context, so MainActivity calls this first.
 */
class Keyring {
  companion object {
    init {
      // The store is linked into the app library; loading it again is a no-op.
      System.loadLibrary("client_lib")
    }

    external fun initializeNdkContext(context: Context)
  }
}
