//! Encrypted local database (SQLCipher) that keeps the user's notes on the
//! device, so the app can read and later write them without network.
//!
//! The database file is encrypted with a random 32-byte key kept in the OS
//! secure store under its own account (see `vault_key`). The data in it can
//! always be downloaded again from the server, so whenever the key is new or
//! does not open the file, the file is deleted and created empty: the next
//! sync fills it again.

use rusqlite::{Connection, ErrorCode};
use std::path::Path;

/// Schema changes, in order. `PRAGMA user_version` stores how many of them a
/// database already has, so each one runs exactly once. Never edit or remove
/// an entry that has shipped: append a new one.
const MIGRATIONS: &[&str] = &[
    // 1: key/value settings of the local copy (e.g. the sync cursor).
    "CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);",
    // 2: the user's spaces, tags and notes, as the sync API sends them.
    "CREATE TABLE tabs (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL
     );
     CREATE TABLE tags (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL
     );
     CREATE TABLE notes (
        id TEXT PRIMARY KEY NOT NULL,
        tab_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        language TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        version INTEGER NOT NULL,
        is_favorite INTEGER NOT NULL,
        favorited_at TEXT
     );
     CREATE INDEX notes_by_tab ON notes (tab_id, created_at);
     CREATE TABLE note_tags (
        note_id TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (note_id, tag_id)
     );
     CREATE INDEX note_tags_by_tag ON note_tags (tag_id);",
    // 3: changes made on this device not yet on the server, one entry per
    // user and note with its pending state (JSON owned by the app, see
    // noteDrafts.ts). Kept apart from the copy: they outlive an expired
    // session and another account signing in.
    "CREATE TABLE note_drafts (
        user_id TEXT NOT NULL,
        note_id TEXT NOT NULL,
        draft TEXT NOT NULL,
        PRIMARY KEY (user_id, note_id)
     );",
];

/// Opens (or creates) the encrypted database at `path` with `key` and brings
/// its schema up to date.
///
/// When `key_is_new` is true the file was encrypted with a key that no longer
/// exists, so it is deleted first. A file the key cannot open is also deleted
/// and created again empty.
pub fn open(path: &Path, key: &[u8], key_is_new: bool) -> Result<Connection, String> {
    if key_is_new {
        remove_database(path)?;
    }
    let conn = match open_keyed(path, key) {
        Ok(conn) => conn,
        Err(e) if is_unreadable(&e) => {
            remove_database(path)?;
            open_keyed(path, key).map_err(|e| format!("create local database: {e}"))?
        }
        Err(e) => return Err(format!("open local database: {e}")),
    };
    migrate(&conn)?;
    Ok(conn)
}

/// Opens the file and checks that `key` decrypts it. SQLCipher only notices a
/// wrong key on the first read, so the check reads the schema.
///
/// The key is passed in SQLCipher's raw-key form (`x'<hex>'`): it is already
/// 32 random bytes, so the slow passphrase derivation (PBKDF2, meant for
/// human passwords) is skipped and opening stays fast on phones.
fn open_keyed(path: &Path, key: &[u8]) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.key(None::<&str>, raw_key(key).as_bytes(), false)?;
    // Foreign keys are off by default in SQLite; note_tags relies on them.
    conn.pragma_update(None, "foreign_keys", true)?;
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |row| row.get::<_, i64>(0))?;
    Ok(conn)
}

/// `x'<hex>'`, SQLCipher's syntax for a raw 256-bit key. Wiped on drop.
fn raw_key(key: &[u8]) -> zeroize::Zeroizing<String> {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = zeroize::Zeroizing::new(String::with_capacity(key.len() * 2 + 3));
    s.push_str("x'");
    for byte in key {
        s.push(HEX[(byte >> 4) as usize] as char);
        s.push(HEX[(byte & 0x0f) as usize] as char);
    }
    s.push('\'');
    s
}

/// A file that is not a database for this key: wrong key, or not SQLCipher.
fn is_unreadable(e: &rusqlite::Error) -> bool {
    matches!(e.sqlite_error_code(), Some(ErrorCode::NotADatabase))
}

/// Deletes the database and its journal files. Missing files are fine.
fn remove_database(path: &Path) -> Result<(), String> {
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let mut file = path.as_os_str().to_owned();
        file.push(suffix);
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("delete local database: {e}")),
        }
    }
    Ok(())
}

/// Applies the migrations the database does not have yet, all in one
/// transaction: a failure leaves the schema as it was.
fn migrate(conn: &Connection) -> Result<(), String> {
    let applied: usize = conn
        .query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
        .map_err(|e| format!("read schema version: {e}"))?
        .try_into()
        .map_err(|_| "negative schema version".to_string())?;
    if applied > MIGRATIONS.len() {
        return Err(format!(
            "local database schema {applied} is newer than this app ({})",
            MIGRATIONS.len()
        ));
    }
    if applied == MIGRATIONS.len() {
        return Ok(());
    }
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("begin migration: {e}"))?;
    for sql in &MIGRATIONS[applied..] {
        tx.execute_batch(sql).map_err(|e| format!("migrate local database: {e}"))?;
    }
    tx.pragma_update(None, "user_version", MIGRATIONS.len() as i64)
        .map_err(|e| format!("set schema version: {e}"))?;
    tx.commit().map_err(|e| format!("commit migration: {e}"))
}

/// Schema version of an open database.
#[cfg(test)]
fn schema_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| format!("read schema version: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    /// A unique database path in the temp dir, deleted when dropped.
    struct TempDb(PathBuf);

    impl TempDb {
        fn new() -> Self {
            let n = COUNTER.fetch_add(1, Ordering::SeqCst);
            let path = std::env::temp_dir().join(format!("notes-local-db-test-{}-{n}.db", std::process::id()));
            let _ = remove_database(&path);
            TempDb(path)
        }
    }

    impl Drop for TempDb {
        fn drop(&mut self) {
            let _ = remove_database(&self.0);
        }
    }

    const KEY_A: [u8; 32] = [7; 32];
    const KEY_B: [u8; 32] = [9; 32];

    fn put(conn: &Connection, key: &str, value: &str) {
        conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)", [key, value])
            .expect("insert");
    }

    fn get(conn: &Connection, key: &str) -> Option<String> {
        conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| row.get(0))
            .ok()
    }

    #[test]
    fn data_written_with_a_key_reads_back_after_reopening() {
        let db = TempDb::new();
        put(&open(&db.0, &KEY_A, false).expect("open"), "cursor", "42");

        let reopened = open(&db.0, &KEY_A, false).expect("reopen");

        assert_eq!(get(&reopened, "cursor").as_deref(), Some("42"));
    }

    #[test]
    fn the_file_on_disk_is_encrypted() {
        let db = TempDb::new();
        put(&open(&db.0, &KEY_A, false).expect("open"), "secret", "texto-de-la-nota");

        let bytes = std::fs::read(&db.0).expect("read file");

        assert!(!bytes.starts_with(b"SQLite format 3"), "plain SQLite header");
        assert!(!bytes.windows(16).any(|w| w == b"texto-de-la-nota"), "plain text on disk");
    }

    #[test]
    fn a_wrong_key_starts_an_empty_database_instead_of_failing() {
        let db = TempDb::new();
        put(&open(&db.0, &KEY_A, false).expect("open"), "cursor", "42");

        let with_other_key = open(&db.0, &KEY_B, false).expect("open with another key");

        assert_eq!(get(&with_other_key, "cursor"), None);
        assert_eq!(schema_version(&with_other_key).unwrap(), MIGRATIONS.len() as i64);
    }

    #[test]
    fn a_new_key_discards_the_old_database() {
        let db = TempDb::new();
        put(&open(&db.0, &KEY_A, false).expect("open"), "cursor", "42");

        let fresh = open(&db.0, &KEY_A, true).expect("open with new key");

        assert_eq!(get(&fresh, "cursor"), None);
    }

    #[test]
    fn migrations_run_once_and_set_the_schema_version() {
        let db = TempDb::new();
        let conn = open(&db.0, &KEY_A, false).expect("open");
        assert_eq!(schema_version(&conn).unwrap(), MIGRATIONS.len() as i64);
        drop(conn);

        // Reopening must not run the migrations again (CREATE TABLE would fail).
        let again = open(&db.0, &KEY_A, false).expect("reopen");
        assert_eq!(schema_version(&again).unwrap(), MIGRATIONS.len() as i64);
    }

    #[test]
    fn a_database_from_a_newer_app_is_refused_not_wiped() {
        let db = TempDb::new();
        let conn = open(&db.0, &KEY_A, false).expect("open");
        conn.pragma_update(None, "user_version", 999_i64).expect("bump");
        put(&conn, "cursor", "42");
        drop(conn);

        assert!(open(&db.0, &KEY_A, false).is_err());
        let conn = open_keyed(&db.0, &KEY_A).expect("still readable");
        assert_eq!(get(&conn, "cursor").as_deref(), Some("42"));
    }
}
