//! The user's notes, spaces and tags in the local database, kept up to date
//! from the sync API (`GET /api/sync`) and read by the app to open at once and
//! work without network.
//!
//! The database belongs to one user at a time (`meta.user_id`): data of
//! another user is wiped before anything is read or written for a new one.

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ─── What the sync API sends (camelCase JSON, see SyncChangesDto) ────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPage {
    pub cursor: i64,
    #[serde(default)]
    pub has_more: bool,
    #[serde(default)]
    pub reset: bool,
    pub notes: Vec<SyncNote>,
    pub tabs: Vec<SyncTab>,
    pub tags: Vec<SyncTag>,
    pub deleted: SyncDeleted,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncNote {
    pub id: String,
    pub tab_id: String,
    pub title: String,
    pub content: String,
    pub language: String,
    pub created_at: String,
    pub updated_at: Option<String>,
    pub version: i64,
    pub is_favorite: bool,
    pub favorited_at: Option<String>,
    pub tag_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct SyncTab {
    pub id: String,
    pub name: String,
    pub order: i64,
}

#[derive(Debug, Deserialize)]
pub struct SyncTag {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Deserialize, Default)]
pub struct SyncDeleted {
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(default)]
    pub tabs: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

// ─── What the app reads (the shape of its offline copy) ──────────────────────

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalCopy {
    pub user_id: String,
    /// The user's profile as the app last saved it (opaque JSON).
    pub user: serde_json::Value,
    pub tabs: Vec<LocalTab>,
    pub notes: HashMap<String, LocalNote>,
    /// Note ids per list ("all" and each space id), newest first.
    pub lists: HashMap<String, Vec<String>>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct LocalTab {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalNote {
    pub id: String,
    pub tab_id: String,
    pub title: String,
    pub content: String,
    pub language: String,
    pub created_at: String,
    pub updated_at: Option<String>,
    pub version: i64,
    pub is_favorite: bool,
    pub favorited_at: Option<String>,
    pub tags: Vec<LocalTag>,
}

#[derive(Debug, Serialize, PartialEq, Clone)]
pub struct LocalTag {
    pub id: String,
    pub name: String,
}

// ─── Operations ──────────────────────────────────────────────────────────────

const OWNER: &str = "user_id";
const CURSOR: &str = "cursor";
const PROFILE: &str = "profile";
/// Set once a sync reached the end (no more pages): until then the copy is
/// partial and is not offered to open offline.
const COMPLETE: &str = "complete";

fn meta(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
        .optional()
}

fn set_meta(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

/// Deletes the synced copy: notes, spaces, tags and settings. Pending
/// changes made on this device are kept (see `clear_drafts`).
fn clear(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "DELETE FROM note_tags; DELETE FROM notes; DELETE FROM tags; DELETE FROM tabs; DELETE FROM meta;",
    )
}

/// Makes the database `user_id`'s: another user's data is wiped first.
fn claim(tx: &Transaction, user_id: &str) -> rusqlite::Result<()> {
    if meta(tx, OWNER)?.as_deref() != Some(user_id) {
        clear(tx)?;
        set_meta(tx, OWNER, user_id)?;
    }
    Ok(())
}

fn err(e: rusqlite::Error) -> String {
    format!("local database: {e}")
}

/// The change number `user_id`'s copy is complete up to: the `since` of the
/// next sync. 0 when there is no copy for this user yet.
pub fn cursor(conn: &Connection, user_id: &str) -> Result<i64, String> {
    if meta(conn, OWNER).map_err(err)?.as_deref() != Some(user_id) {
        return Ok(0);
    }
    Ok(meta(conn, CURSOR)
        .map_err(err)?
        .and_then(|v| v.parse().ok())
        .unwrap_or(0))
}

/// Applies one page of `GET /api/sync`, asked with `since`, atomically and
/// returns the new cursor. On `reset` the copy is emptied and the cursor goes
/// back to 0, so the next sync downloads everything again.
///
/// A page asked from another cursor than the stored one (the copy was wiped
/// or synced meanwhile) is refused: applying it would skip changes.
pub fn apply(conn: &mut Connection, user_id: &str, since: i64, page: &SyncPage) -> Result<i64, String> {
    let tx = conn.transaction().map_err(err)?;
    claim(&tx, user_id).map_err(err)?;
    if cursor(&tx, user_id)? != since {
        return Err(format!("local database: page from {since} does not continue the local copy"));
    }
    if page.reset {
        let profile = meta(&tx, PROFILE).map_err(err)?;
        // The server starts over; what this device has not uploaded yet stays.
        clear(&tx).map_err(err)?;
        set_meta(&tx, OWNER, user_id).map_err(err)?;
        if let Some(profile) = profile {
            set_meta(&tx, PROFILE, &profile).map_err(err)?;
        }
        set_meta(&tx, CURSOR, "0").map_err(err)?;
        tx.commit().map_err(err)?;
        return Ok(0);
    }

    for tab in &page.tabs {
        tx.execute(
            "INSERT INTO tabs (id, name, sort_order) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order",
            params![tab.id, tab.name, tab.order],
        )
        .map_err(err)?;
    }
    for tag in &page.tags {
        tx.execute(
            "INSERT INTO tags (id, name) VALUES (?1, ?2)
             ON CONFLICT (id) DO UPDATE SET name = excluded.name",
            params![tag.id, tag.name],
        )
        .map_err(err)?;
    }
    for note in &page.notes {
        tx.execute(
            "INSERT INTO notes (id, tab_id, title, content, language, created_at, updated_at, version, is_favorite, favorited_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT (id) DO UPDATE SET
                tab_id = excluded.tab_id, title = excluded.title, content = excluded.content,
                language = excluded.language, created_at = excluded.created_at, updated_at = excluded.updated_at,
                version = excluded.version, is_favorite = excluded.is_favorite, favorited_at = excluded.favorited_at",
            params![
                note.id, note.tab_id, note.title, note.content, note.language, note.created_at,
                note.updated_at, note.version, note.is_favorite, note.favorited_at
            ],
        )
        .map_err(err)?;
        tx.execute("DELETE FROM note_tags WHERE note_id = ?1", [&note.id]).map_err(err)?;
        for tag_id in &note.tag_ids {
            tx.execute(
                "INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?1, ?2)",
                [&note.id, tag_id],
            )
            .map_err(err)?;
        }
    }
    for id in &page.deleted.notes {
        // Its tag links go with it (ON DELETE CASCADE).
        tx.execute("DELETE FROM notes WHERE id = ?1", [id]).map_err(err)?;
    }
    for id in &page.deleted.tabs {
        tx.execute("DELETE FROM tabs WHERE id = ?1", [id]).map_err(err)?;
    }
    for id in &page.deleted.tags {
        tx.execute("DELETE FROM note_tags WHERE tag_id = ?1", [id]).map_err(err)?;
        tx.execute("DELETE FROM tags WHERE id = ?1", [id]).map_err(err)?;
    }
    set_meta(&tx, CURSOR, &page.cursor.to_string()).map_err(err)?;
    if !page.has_more {
        set_meta(&tx, COMPLETE, "1").map_err(err)?;
    }
    tx.commit().map_err(err)?;
    Ok(page.cursor)
}

/// Keeps `user_id`'s profile (opaque JSON) so the app can open offline.
pub fn save_profile(conn: &mut Connection, user_id: &str, profile: &serde_json::Value) -> Result<(), String> {
    let tx = conn.transaction().map_err(err)?;
    claim(&tx, user_id).map_err(err)?;
    set_meta(&tx, PROFILE, &profile.to_string()).map_err(err)?;
    tx.commit().map_err(err)
}

/// `user_id`'s copy, or `None` when the database holds no copy of this user
/// (another user's, no profile saved, or no sync ever reached the end).
/// With no `user_id`, whichever user's copy there is.
pub fn load(conn: &Connection, user_id: Option<&str>) -> Result<Option<LocalCopy>, String> {
    let Some(owner) = meta(conn, OWNER).map_err(err)? else {
        return Ok(None);
    };
    if user_id.is_some_and(|id| id != owner) {
        return Ok(None);
    }
    if meta(conn, COMPLETE).map_err(err)?.is_none() {
        return Ok(None);
    }
    let Some(profile) = meta(conn, PROFILE).map_err(err)? else {
        return Ok(None);
    };
    let user: serde_json::Value = serde_json::from_str(&profile).map_err(|e| format!("local profile: {e}"))?;

    let tabs = conn
        .prepare("SELECT id, name FROM tabs ORDER BY sort_order, name")
        .and_then(|mut s| {
            s.query_map([], |r| Ok(LocalTab { id: r.get(0)?, name: r.get(1)? }))?
                .collect::<rusqlite::Result<Vec<_>>>()
        })
        .map_err(err)?;

    let mut tags_by_note: HashMap<String, Vec<LocalTag>> = HashMap::new();
    conn.prepare("SELECT nt.note_id, t.id, t.name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id ORDER BY t.name")
        .and_then(|mut s| {
            let rows = s.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, LocalTag { id: r.get(1)?, name: r.get(2)? }))
            })?;
            for row in rows {
                let (note_id, tag) = row?;
                tags_by_note.entry(note_id).or_default().push(tag);
            }
            Ok(())
        })
        .map_err(err)?;

    let mut notes = HashMap::new();
    let mut lists: HashMap<String, Vec<String>> = HashMap::new();
    conn.prepare(
        "SELECT id, tab_id, title, content, language, created_at, updated_at, version, is_favorite, favorited_at
         FROM notes ORDER BY created_at DESC, id",
    )
    .and_then(|mut s| {
        let rows = s.query_map([], |r| {
            Ok(LocalNote {
                id: r.get(0)?,
                tab_id: r.get(1)?,
                title: r.get(2)?,
                content: r.get(3)?,
                language: r.get(4)?,
                created_at: r.get(5)?,
                updated_at: r.get(6)?,
                version: r.get(7)?,
                is_favorite: r.get(8)?,
                favorited_at: r.get(9)?,
                tags: Vec::new(),
            })
        })?;
        for row in rows {
            let mut note = row?;
            note.tags = tags_by_note.remove(&note.id).unwrap_or_default();
            lists.entry("all".into()).or_default().push(note.id.clone());
            lists.entry(note.tab_id.clone()).or_default().push(note.id.clone());
            notes.insert(note.id.clone(), note);
        }
        Ok(())
    })
    .map_err(err)?;

    Ok(Some(LocalCopy { user_id: owner, user, tabs, notes, lists }))
}

/// Deletes the copy (sign-out, expired session). Pending changes stay, so
/// what was typed offline survives signing in again.
pub fn wipe(conn: &Connection) -> Result<(), String> {
    clear(conn).map_err(err)
}

// ─── Pending changes (outbox) ────────────────────────────────────────────────

/// `user_id`'s pending changes by note id (JSON as the app saved it).
/// Another user's are never returned.
pub fn drafts(conn: &Connection, user_id: &str) -> Result<HashMap<String, String>, String> {
    conn.prepare("SELECT note_id, draft FROM note_drafts WHERE user_id = ?1")
        .and_then(|mut s| {
            s.query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<HashMap<_, _>>>()
        })
        .map_err(err)
}

/// Keeps (or replaces) `user_id`'s pending change of one note.
pub fn put_draft(conn: &Connection, user_id: &str, note_id: &str, draft: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO note_drafts (user_id, note_id, draft) VALUES (?1, ?2, ?3)
         ON CONFLICT (user_id, note_id) DO UPDATE SET draft = excluded.draft",
        [user_id, note_id, draft],
    )
    .map(|_| ())
    .map_err(err)
}

/// Forgets `user_id`'s pending change of one note (uploaded, or dropped).
pub fn delete_draft(conn: &Connection, user_id: &str, note_id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM note_drafts WHERE user_id = ?1 AND note_id = ?2", [user_id, note_id])
        .map(|_| ())
        .map_err(err)
}

/// Forgets every pending change, of every user (explicit sign-out).
pub fn clear_drafts(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM note_drafts", []).map(|_| ()).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_db;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    /// An open database in a unique temp file, deleted when dropped.
    struct TempDb {
        path: PathBuf,
        conn: Option<Connection>,
    }

    impl TempDb {
        fn new() -> Self {
            let n = COUNTER.fetch_add(1, Ordering::SeqCst);
            let path = std::env::temp_dir().join(format!("notes-local-store-{}-{n}.db", std::process::id()));
            let conn = local_db::open(&path, &[3; 32], true).expect("open");
            TempDb { path, conn: Some(conn) }
        }
        fn conn(&mut self) -> &mut Connection {
            self.conn.as_mut().unwrap()
        }
    }

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(self.conn.take());
            let _ = std::fs::remove_file(&self.path);
        }
    }

    fn page(json: serde_json::Value) -> SyncPage {
        serde_json::from_value(json).expect("valid page")
    }

    fn note(id: &str, tab: &str, title: &str, created: &str, tags: &[&str]) -> serde_json::Value {
        serde_json::json!({
            "id": id, "tabId": tab, "title": title, "content": format!("<p>{title}</p>"),
            "language": "markdown", "createdAt": created, "updatedAt": null, "version": 1,
            "isFavorite": false, "favoritedAt": null, "tagIds": tags,
        })
    }

    fn first_page() -> SyncPage {
        page(serde_json::json!({
            "cursor": 5, "hasMore": false, "reset": false,
            "notes": [note("n1", "t1", "Uno", "2026-01-01T00:00:00Z", &["g1"]),
                      note("n2", "t2", "Dos", "2026-01-02T00:00:00Z", &[])],
            "tabs": [{"id": "t1", "name": "General", "order": 0}, {"id": "t2", "name": "Trabajo", "order": 1}],
            "tags": [{"id": "g1", "name": "importante"}],
            "deleted": {"notes": [], "tabs": [], "tags": []},
        }))
    }

    fn with_profile(db: &mut TempDb, user: &str) {
        save_profile(db.conn(), user, &serde_json::json!({"id": user, "name": "Ana"})).unwrap();
    }

    #[test]
    fn a_synced_page_reads_back_as_the_offline_copy() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");

        assert_eq!(apply(db.conn(), "u1", 0, &first_page()).unwrap(), 5);
        let copy = load(db.conn(), Some("u1")).unwrap().expect("copy");

        assert_eq!(copy.user["name"], "Ana");
        assert_eq!(copy.tabs.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), ["General", "Trabajo"]);
        assert_eq!(copy.notes["n1"].content, "<p>Uno</p>");
        assert_eq!(copy.notes["n1"].tags, vec![LocalTag { id: "g1".into(), name: "importante".into() }]);
        assert_eq!(copy.lists["all"], ["n2", "n1"], "newest first");
        assert_eq!(copy.lists["t1"], ["n1"]);
        assert_eq!(cursor(db.conn(), "u1").unwrap(), 5);
    }

    #[test]
    fn a_later_page_updates_and_deletes() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        apply(db.conn(), "u1", 0, &first_page()).unwrap();

        let mut edited = note("n1", "t2", "Uno editada", "2026-01-01T00:00:00Z", &[]);
        edited["version"] = 2.into();
        apply(db.conn(), "u1", 5, &page(serde_json::json!({
            "cursor": 9, "notes": [edited], "tabs": [], "tags": [],
            "deleted": {"notes": ["n2"], "tabs": ["t1"], "tags": ["g1"]},
        })))
        .unwrap();

        let copy = load(db.conn(), Some("u1")).unwrap().unwrap();
        assert_eq!(copy.notes.len(), 1);
        assert_eq!(copy.notes["n1"].title, "Uno editada");
        assert_eq!(copy.notes["n1"].tab_id, "t2");
        assert!(copy.notes["n1"].tags.is_empty());
        assert_eq!(copy.tabs.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["t2"]);
        assert_eq!(cursor(db.conn(), "u1").unwrap(), 9);
    }

    #[test]
    fn a_reset_empties_the_copy_and_starts_again_from_zero() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        apply(db.conn(), "u1", 0, &first_page()).unwrap();

        let cursor_after = apply(db.conn(), "u1", 5, &page(serde_json::json!({
            "cursor": 999, "reset": true, "notes": [], "tabs": [], "tags": [], "deleted": {},
        })))
        .unwrap();

        assert_eq!(cursor_after, 0);
        assert_eq!(load(db.conn(), Some("u1")).unwrap(), None, "partial until downloaded again");

        apply(db.conn(), "u1", 0, &page(serde_json::json!({
            "cursor": 3, "notes": [], "tabs": [], "tags": [], "deleted": {},
        })))
        .unwrap();
        let copy = load(db.conn(), Some("u1")).unwrap().expect("profile kept");
        assert!(copy.notes.is_empty());
        assert!(copy.tabs.is_empty());
    }

    #[test]
    fn another_users_copy_is_never_read_and_is_wiped_on_their_first_sync() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        apply(db.conn(), "u1", 0, &first_page()).unwrap();

        assert_eq!(load(db.conn(), Some("u2")).unwrap(), None);
        assert_eq!(cursor(db.conn(), "u2").unwrap(), 0);

        apply(db.conn(), "u2", 0, &page(serde_json::json!({
            "cursor": 1, "notes": [], "tabs": [], "tags": [], "deleted": {},
        })))
        .unwrap();
        assert_eq!(load(db.conn(), Some("u1")).unwrap(), None);
        assert_eq!(cursor(db.conn(), "u1").unwrap(), 0);
    }

    #[test]
    fn without_a_saved_profile_there_is_no_copy_to_open() {
        let mut db = TempDb::new();
        apply(db.conn(), "u1", 0, &first_page()).unwrap();

        assert_eq!(load(db.conn(), Some("u1")).unwrap(), None);
    }

    #[test]
    fn a_copy_is_not_offered_until_a_sync_reached_the_end() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        assert_eq!(load(db.conn(), Some("u1")).unwrap(), None, "profile only");

        let mut first = first_page();
        first.has_more = true;
        apply(db.conn(), "u1", 0, &first).unwrap();
        assert_eq!(load(db.conn(), Some("u1")).unwrap(), None, "first of several pages");

        apply(db.conn(), "u1", 5, &page(serde_json::json!({
            "cursor": 6, "hasMore": false, "notes": [], "tabs": [], "tags": [], "deleted": {},
        })))
        .unwrap();
        assert!(load(db.conn(), Some("u1")).unwrap().is_some());
    }

    #[test]
    fn a_page_that_does_not_continue_the_copy_is_refused() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        apply(db.conn(), "u1", 0, &first_page()).unwrap();
        // Signed out and in again meanwhile: the copy starts over from 0.
        wipe(db.conn()).unwrap();

        let late = apply(db.conn(), "u1", 5, &page(serde_json::json!({
            "cursor": 9, "notes": [note("n9", "t1", "Tarde", "2026-01-03T00:00:00Z", &[])],
            "tabs": [], "tags": [], "deleted": {},
        })));

        assert!(late.is_err());
        assert_eq!(cursor(db.conn(), "u1").unwrap(), 0);
    }

    #[test]
    fn pending_changes_are_kept_per_note_and_belong_to_their_user() {
        let mut db = TempDb::new();

        put_draft(db.conn(), "u1", "n1", r#"{"title":"a"}"#).unwrap();
        put_draft(db.conn(), "u1", "n1", r#"{"title":"b"}"#).unwrap();
        put_draft(db.conn(), "u1", "n2", r#"{"pendingDelete":true}"#).unwrap();
        put_draft(db.conn(), "u2", "n1", r#"{"title":"de u2"}"#).unwrap();
        delete_draft(db.conn(), "u1", "n2").unwrap();

        let saved = drafts(db.conn(), "u1").unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved["n1"], r#"{"title":"b"}"#);
        assert_eq!(drafts(db.conn(), "u2").unwrap()["n1"], r#"{"title":"de u2"}"#, "never mixed");
    }

    #[test]
    fn pending_changes_outlive_a_reset_another_user_and_an_expired_session() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        apply(db.conn(), "u1", 0, &first_page()).unwrap();
        put_draft(db.conn(), "u1", "n1", r#"{"title":"sin conexión"}"#).unwrap();

        apply(db.conn(), "u1", 5, &page(serde_json::json!({
            "cursor": 9, "reset": true, "notes": [], "tabs": [], "tags": [], "deleted": {},
        })))
        .unwrap();
        with_profile(&mut db, "u2");
        wipe(db.conn()).unwrap();

        assert_eq!(drafts(db.conn(), "u1").unwrap().len(), 1);
    }

    #[test]
    fn an_explicit_sign_out_forgets_every_pending_change() {
        let mut db = TempDb::new();
        put_draft(db.conn(), "u1", "n1", "{}").unwrap();
        put_draft(db.conn(), "u2", "m1", "{}").unwrap();

        clear_drafts(db.conn()).unwrap();

        assert!(drafts(db.conn(), "u1").unwrap().is_empty());
        assert!(drafts(db.conn(), "u2").unwrap().is_empty());
    }

    #[test]
    fn wipe_leaves_nothing() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        apply(db.conn(), "u1", 0, &first_page()).unwrap();

        wipe(db.conn()).unwrap();

        assert_eq!(load(db.conn(), None).unwrap(), None);
        assert_eq!(cursor(db.conn(), "u1").unwrap(), 0);
    }

    #[test]
    fn a_failed_page_changes_nothing() {
        let mut db = TempDb::new();
        with_profile(&mut db, "u1");
        apply(db.conn(), "u1", 0, &first_page()).unwrap();
        // Make the next page fail half-way: inserting a tag aborts.
        db.conn().execute_batch("CREATE TRIGGER boom BEFORE INSERT ON tags BEGIN SELECT RAISE(ABORT, 'boom'); END;").unwrap();

        let result = apply(db.conn(), "u1", 5, &page(serde_json::json!({
            "cursor": 9, "notes": [], "tabs": [{"id": "t3", "name": "Nueva", "order": 2}],
            "tags": [{"id": "g2", "name": "x"}], "deleted": {"notes": ["n1"]},
        })));

        assert!(result.is_err());
        let copy = load(db.conn(), Some("u1")).unwrap().unwrap();
        assert!(copy.notes.contains_key("n1"));
        assert!(!copy.tabs.iter().any(|t| t.id == "t3"));
        assert_eq!(cursor(db.conn(), "u1").unwrap(), 5);
    }
}
