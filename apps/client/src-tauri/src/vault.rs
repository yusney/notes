//! Encrypted token storage backed by `tauri-plugin-stronghold`.
//!
//! The helpers in this module are pure: they take `&Stronghold` directly,
//! which makes them unit-testable without spinning up a full Tauri runtime.
//! The `#[tauri::command]` wrappers in `lib.rs` resolve the `Stronghold`
//! plugin state via `app.state::<Stronghold>()` and delegate here.

use std::path::Path;

use iota_stronghold::{Client, ClientError};
use tauri_plugin_stronghold::stronghold::Stronghold;

use crate::vault_key::VaultKey;

/// Key used inside the Stronghold store for the refresh token.
pub const VAULT_KEY_REFRESH_TOKEN: &[u8] = b"refresh_token";

/// Key for the JSON map of note drafts whose save did not reach the API.
pub const VAULT_KEY_NOTE_DRAFTS: &[u8] = b"note_drafts";

/// Key for the JSON copy of the signed-in user's profile, spaces and notes,
/// shown at startup and while offline.
pub const VAULT_KEY_OFFLINE_CACHE: &[u8] = b"offline_cache";

/// Name of the Stronghold client that owns the token store.
///
/// Only *client* stores are written to the snapshot by `Stronghold::save()`
/// (`commit_with_keyprovider`). The Stronghold-level `store()` lives in
/// memory only, so values written there are lost when the app exits.
const VAULT_CLIENT: &[u8] = b"notes-vault";

/// Returns the vault client: already loaded in memory, loaded from the
/// snapshot on disk, or created on first use.
///
/// A new, empty client is created only when the snapshot has none
/// (`ClientDataNotPresent`). Any other load error is returned: creating an
/// empty client there would overwrite the persisted token on the next save.
fn vault_client(sh: &Stronghold) -> Result<Client, String> {
    match sh.get_client(VAULT_CLIENT) {
        Ok(client) => return Ok(client),
        Err(ClientError::ClientDataNotPresent) => {}
        Err(e) => return Err(e.to_string()),
    }
    match sh.load_client(VAULT_CLIENT) {
        Ok(client) => Ok(client),
        Err(ClientError::ClientDataNotPresent) => {
            sh.create_client(VAULT_CLIENT).map_err(|e| e.to_string())
        }
        Err(e) => Err(e.to_string()),
    }
}

/// Vault commands run off the UI thread (async Tauri commands), possibly in
/// parallel. Each write rewrites the whole snapshot file, so reads and writes
/// go one at a time.
static VAULT_IO: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn vault_io() -> std::sync::MutexGuard<'static, ()> {
    VAULT_IO.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Insert a UTF-8 string value into the vault and persist the snapshot to
/// disk so the write survives process restarts.
pub fn vault_save(sh: &Stronghold, key: &[u8], value: &str) -> Result<(), String> {
    let _io = vault_io();
    vault_client(sh)?
        .store()
        .insert(key.to_vec(), value.as_bytes().to_vec(), None)
        .map_err(|e| e.to_string())?;
    sh.save().map_err(|e| e.to_string())
}

/// Read a value from the vault. Returns `Ok(None)` if the key was never
/// written.
pub fn vault_load(sh: &Stronghold, key: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let _io = vault_io();
    vault_client(sh)?.store().get(key).map_err(|e| e.to_string())
}

/// Delete a value from the vault and persist the deletion. Idempotent:
/// deleting a missing key is treated as success so `delete_token` never
/// errors on a stale entry.
pub fn vault_delete(sh: &Stronghold, key: &[u8]) -> Result<(), String> {
    let _io = vault_io();
    // `delete` returns the previous value if any; we ignore it because we
    // only care that the entry is gone afterwards.
    let _ = vault_client(sh)?
        .store()
        .delete(key)
        .map_err(|e| e.to_string())?;
    sh.save().map_err(|e| e.to_string())
}

/// Opens the vault snapshot at `path` with `key`.
///
/// A snapshot that cannot be used with this key is discarded and replaced by
/// an empty vault: when the key was just generated (the snapshot was
/// encrypted with another key) or when the snapshot fails to open (wrong key,
/// corrupt file). The only data in the vault is the refresh token, so the
/// cost is one more sign-in.
pub fn open_vault(path: &Path, key: &VaultKey) -> Result<Stronghold, String> {
    if key.is_new {
        discard_snapshot(path)?;
    }
    match Stronghold::new(path, key.bytes.to_vec()) {
        Ok(sh) => Ok(sh),
        Err(e) => {
            // Only replace a snapshot we could read: an I/O error (permissions,
            // a file locked by another process) is not a reason to drop it.
            if let Err(io) = std::fs::read(path) {
                if io.kind() != std::io::ErrorKind::NotFound {
                    return Err(format!("read vault snapshot: {io} ({e})"));
                }
            }
            discard_snapshot(path)?;
            Stronghold::new(path, key.bytes.to_vec()).map_err(|e| format!("init stronghold: {e}"))
        }
    }
}

fn discard_snapshot(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("discard vault snapshot: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;
    use std::sync::atomic::{AtomicU64, Ordering};
    use tauri_plugin_stronghold::stronghold::Stronghold;

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    /// Build a brand-new Stronghold instance backed by a unique temp file
    /// so tests don't share state. The password must be exactly 32 bytes
    /// because the underlying `KeyProvider::try_from` uses `NCKey::load`,
    /// which only accepts 32-byte keys (matches the upstream
    /// `iota_stronghold::security::keyprovider` unit test).
    fn temp_snapshot_path() -> std::path::PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let tmp = env::temp_dir().join(format!(
            "notes-vault-test-{}-{}-{}.hold",
            std::process::id(),
            n,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        // `Stronghold::new` errors if a snapshot already exists at the path.
        let _ = std::fs::remove_file(&tmp);
        tmp
    }

    fn key(byte: u8, is_new: bool) -> VaultKey {
        VaultKey {
            bytes: zeroize::Zeroizing::new(vec![byte; 32]),
            is_new,
        }
    }

    fn write_token(path: &std::path::Path, key_byte: u8, token: &str) {
        let sh = Stronghold::new(path, vec![key_byte; 32]).expect("open vault");
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, token).expect("save");
    }

    #[test]
    fn open_vault_reads_a_snapshot_written_with_the_same_key() {
        let path = temp_snapshot_path();
        write_token(&path, 7, "rt-kept");
        let sh = open_vault(&path, &key(7, false)).expect("open");
        let loaded = vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).expect("load");
        let _ = std::fs::remove_file(&path);
        assert_eq!(loaded.as_deref(), Some(&b"rt-kept"[..]));
    }

    #[test]
    fn open_vault_discards_a_snapshot_when_the_key_is_new() {
        let path = temp_snapshot_path();
        write_token(&path, 7, "rt-old");
        let sh = open_vault(&path, &key(7, true)).expect("open");
        assert!(vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).expect("load").is_none());
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "rt-new").expect("save");
        let reopened = open_vault(&path, &key(7, false)).expect("reopen");
        let loaded = vault_load(&reopened, VAULT_KEY_REFRESH_TOKEN).expect("load");
        let _ = std::fs::remove_file(&path);
        assert_eq!(loaded.as_deref(), Some(&b"rt-new"[..]));
    }

    #[test]
    fn open_vault_replaces_a_snapshot_encrypted_with_another_key() {
        let path = temp_snapshot_path();
        write_token(&path, 0xA5, "rt-legacy");
        let sh = open_vault(&path, &key(9, false)).expect("open with a different key");
        assert!(vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).expect("load").is_none());
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "rt-new").expect("save");
        let reopened = open_vault(&path, &key(9, false)).expect("reopen");
        let loaded = vault_load(&reopened, VAULT_KEY_REFRESH_TOKEN).expect("load");
        let _ = std::fs::remove_file(&path);
        assert_eq!(loaded.as_deref(), Some(&b"rt-new"[..]));
    }

    #[test]
    fn open_vault_replaces_a_corrupt_snapshot() {
        let path = temp_snapshot_path();
        std::fs::write(&path, b"not a stronghold snapshot").expect("write garbage");
        let sh = open_vault(&path, &key(9, false)).expect("open");
        assert!(vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).expect("load").is_none());
        let _ = std::fs::remove_file(&path);
    }

    #[cfg(unix)]
    #[test]
    fn open_vault_keeps_a_snapshot_it_cannot_read() {
        use std::os::unix::fs::PermissionsExt;
        let path = temp_snapshot_path();
        write_token(&path, 7, "rt-kept");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).expect("chmod");
        let result = open_vault(&path, &key(7, false));
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).expect("chmod back");
        assert!(result.is_err(), "an unreadable snapshot must not be replaced");
        let sh = open_vault(&path, &key(7, false)).expect("open once readable");
        let loaded = vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).expect("load");
        let _ = std::fs::remove_file(&path);
        assert_eq!(loaded.as_deref(), Some(&b"rt-kept"[..]));
    }

    fn fresh_stronghold() -> Stronghold {
        let tmp = temp_snapshot_path();
        // 32 zero bytes — same shape as the iota_stronghold keyprovider test
        // (`std::iter::repeat(6).take(32)`).
        let password = vec![0xA5_u8; 32];
        Stronghold::new(tmp, password).expect("failed to construct test Stronghold")
    }

    #[test]
    fn secure_storage_round_trip_saves_and_loads_same_value() {
        let sh = fresh_stronghold();
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "rt-abc-123")
            .expect("vault_save should succeed");
        let loaded = vault_load(&sh, VAULT_KEY_REFRESH_TOKEN)
            .expect("vault_load should succeed");
        assert_eq!(
            loaded.as_deref(),
            Some(&b"rt-abc-123"[..]),
            "loaded bytes should equal the saved bytes"
        );
    }

    /// Regression: the token must survive a process restart, i.e. be read
    /// back from a *new* Stronghold instance opened on the same snapshot.
    #[test]
    fn secure_storage_value_survives_reopening_the_snapshot() {
        let path = temp_snapshot_path();
        {
            let sh = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("open vault");
            vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "rt-persisted")
                .expect("vault_save should succeed");
        }
        let reopened = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("reopen vault");
        let loaded = vault_load(&reopened, VAULT_KEY_REFRESH_TOKEN)
            .expect("vault_load should succeed");
        let _ = std::fs::remove_file(&path);
        assert_eq!(
            loaded.as_deref(),
            Some(&b"rt-persisted"[..]),
            "the refresh token must be persisted to disk, not only kept in memory"
        );
    }

    /// Snapshots written before the vault used a named client hold no
    /// client at all; opening one must start an empty vault, not fail.
    #[test]
    fn secure_storage_upgrades_a_snapshot_without_the_vault_client() {
        let path = temp_snapshot_path();
        {
            let sh = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("open vault");
            sh.save().expect("write a snapshot with no client");
        }
        let sh = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("reopen vault");
        assert!(vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).expect("load").is_none());
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "rt-new").expect("save");
        let reopened = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("reopen vault");
        let loaded = vault_load(&reopened, VAULT_KEY_REFRESH_TOKEN).expect("load");
        let _ = std::fs::remove_file(&path);
        assert_eq!(loaded.as_deref(), Some(&b"rt-new"[..]));
    }

    /// Regression: a delete must also be persisted, so a logged-out token
    /// does not come back after a restart.
    #[test]
    fn secure_storage_delete_survives_reopening_the_snapshot() {
        let path = temp_snapshot_path();
        {
            let sh = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("open vault");
            vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "rt-old").expect("save");
        }
        {
            let sh = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("reopen vault");
            vault_delete(&sh, VAULT_KEY_REFRESH_TOKEN).expect("delete");
        }
        let reopened = Stronghold::new(&path, vec![0xA5_u8; 32]).expect("reopen vault");
        let loaded = vault_load(&reopened, VAULT_KEY_REFRESH_TOKEN).expect("load");
        let _ = std::fs::remove_file(&path);
        assert!(loaded.is_none(), "a deleted token must stay deleted after a restart");
    }

    #[test]
    fn secure_storage_load_returns_none_for_missing_key() {
        let sh = fresh_stronghold();
        let loaded = vault_load(&sh, VAULT_KEY_REFRESH_TOKEN)
            .expect("vault_load on empty store should succeed");
        assert!(
            loaded.is_none(),
            "load on a fresh stronghold must return None, not error"
        );
    }

    #[test]
    fn secure_storage_delete_then_load_returns_none() {
        let sh = fresh_stronghold();
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "rt-to-be-deleted")
            .expect("vault_save should succeed");
        vault_delete(&sh, VAULT_KEY_REFRESH_TOKEN)
            .expect("vault_delete should succeed");
        let loaded = vault_load(&sh, VAULT_KEY_REFRESH_TOKEN)
            .expect("vault_load after delete should succeed");
        assert!(
            loaded.is_none(),
            "after delete_token, load_token must return None"
        );
    }

    #[test]
    fn secure_storage_delete_is_idempotent_on_missing_key() {
        let sh = fresh_stronghold();
        // Deleting a key that was never written must not error — this matches
        // the previous keyring behaviour where `delete` swallowed "No credential".
        vault_delete(&sh, VAULT_KEY_REFRESH_TOKEN)
            .expect("vault_delete on missing key must be idempotent (Ok)");
    }

    #[test]
    fn secure_storage_overwrite_replaces_previous_value() {
        let sh = fresh_stronghold();
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "first").unwrap();
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "second").unwrap();
        let loaded = vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).unwrap();
        assert_eq!(loaded.as_deref(), Some(&b"second"[..]));
    }

    #[test]
    fn offline_cache_is_stored_apart_from_drafts_and_the_refresh_token() {
        let sh = fresh_stronghold();
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "token").unwrap();
        vault_save(&sh, VAULT_KEY_NOTE_DRAFTS, r#"{"n1":{}}"#).unwrap();
        vault_save(&sh, VAULT_KEY_OFFLINE_CACHE, r#"{"userId":"u1"}"#).unwrap();

        vault_delete(&sh, VAULT_KEY_OFFLINE_CACHE).unwrap();

        assert_eq!(vault_load(&sh, VAULT_KEY_OFFLINE_CACHE).unwrap(), None);
        assert!(vault_load(&sh, VAULT_KEY_NOTE_DRAFTS).unwrap().is_some());
        assert!(vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).unwrap().is_some());
    }

    #[test]
    fn note_drafts_are_stored_apart_from_the_refresh_token() {
        let sh = fresh_stronghold();
        vault_save(&sh, VAULT_KEY_REFRESH_TOKEN, "token").unwrap();
        vault_save(&sh, VAULT_KEY_NOTE_DRAFTS, r#"{"n1":{}}"#).unwrap();

        vault_delete(&sh, VAULT_KEY_NOTE_DRAFTS).unwrap();

        assert_eq!(vault_load(&sh, VAULT_KEY_NOTE_DRAFTS).unwrap(), None);
        assert_eq!(
            vault_load(&sh, VAULT_KEY_REFRESH_TOKEN).unwrap().as_deref(),
            Some(&b"token"[..])
        );
    }

    #[test]
    fn parallel_writes_all_persist_and_the_snapshot_stays_readable() {
        let path = temp_snapshot_path();
        let sh = std::sync::Arc::new(open_vault(&path, &key(5, true)).expect("open"));
        let writers: Vec<_> = [VAULT_KEY_REFRESH_TOKEN, VAULT_KEY_NOTE_DRAFTS, VAULT_KEY_OFFLINE_CACHE]
            .into_iter()
            .map(|k| {
                let sh = sh.clone();
                std::thread::spawn(move || {
                    for i in 0..5 {
                        vault_save(&sh, k, &format!("value-{i}")).expect("save");
                    }
                })
            })
            .collect();
        for w in writers {
            w.join().expect("writer");
        }
        drop(sh);
        let reopened = open_vault(&path, &key(5, false)).expect("reopen");
        for k in [VAULT_KEY_REFRESH_TOKEN, VAULT_KEY_NOTE_DRAFTS, VAULT_KEY_OFFLINE_CACHE] {
            assert_eq!(vault_load(&reopened, k).expect("load").as_deref(), Some(&b"value-4"[..]));
        }
        let _ = std::fs::remove_file(&path);
    }
}
