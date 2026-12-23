use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_stronghold::stronghold::Stronghold;

mod local_db;
mod local_store;
mod oauth_loopback;
mod vault;
mod vault_key;

/// Lazily creates and manages the `Stronghold` vault on first access.
///
/// We deliberately do NOT register `tauri_plugin_stronghold` as a Tauri
/// plugin (its `register()` manages `StrongholdCollection` + password-hash
/// fn, not a single `Stronghold` instance). Instead, we instantiate
/// `Stronghold` directly and manage it via `app.manage()` on first use.
/// This avoids a setup-vs-frontend race: the webview can start loading
/// before `setup()` finishes, and `app.state::<Stronghold>()` would panic
/// if the state isn't ready yet.
fn get_stronghold(app: &tauri::AppHandle) -> Result<&Stronghold, String> {
    if let Some(state) = app.try_state::<Stronghold>() {
        return Ok(state.inner());
    }
    // IPC calls can arrive on several threads (Android). Serialize the first
    // open so two calls cannot each generate and store a different key.
    static INIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _init = INIT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(state) = app.try_state::<Stronghold>() {
        return Ok(state.inner());
    }
    let snapshot_path = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("resolve app_local_data_dir: {e}"))?
        .join("stronghold.hold");
    if let Some(parent) = snapshot_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create vault dir: {e}"))?;
    }
    // Per-install key from the OS secure store; no fallback key. If the
    // store is unavailable this errors, the token is not persisted and the
    // session lives in memory only.
    let key = vault_key::obtain_vault_key(&vault_key::OsSecretStore::VAULT)?;
    let sh = vault::open_vault(&snapshot_path, &key)?;
    app.manage(sh);
    Ok(app
        .try_state::<Stronghold>()
        .ok_or_else(|| "failed to manage Stronghold".to_string())?
        .inner())
}

/// The encrypted local notes database, opened on first use. Its key lives in
/// the OS secure store; with no secure store there is no local database.
fn with_local_db<T>(
    app: &tauri::AppHandle,
    f: impl FnOnce(&mut rusqlite::Connection) -> Result<T, String>,
) -> Result<T, String> {
    struct LocalDb(std::sync::Mutex<rusqlite::Connection>);

    static INIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    if app.try_state::<LocalDb>().is_none() {
        let _init = INIT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if app.try_state::<LocalDb>().is_none() {
            let path = app
                .path()
                .app_local_data_dir()
                .map_err(|e| format!("resolve app_local_data_dir: {e}"))?
                .join("notes.db");
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("create data dir: {e}"))?;
            }
            let key = vault_key::obtain_vault_key(&vault_key::OsSecretStore::LOCAL_DB)?;
            let conn = local_db::open(&path, &key.bytes, key.is_new)?;
            app.manage(LocalDb(std::sync::Mutex::new(conn)));
        }
    }
    let db = app.state::<LocalDb>();
    let mut conn = db.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    f(&mut conn)
}

/// Runs `f` on the local database off the async workers (SQLite blocks).
async fn on_local_db<T: Send + 'static>(
    app: tauri::AppHandle,
    f: impl FnOnce(&mut rusqlite::Connection) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || with_local_db(&app, f))
        .await
        .map_err(|e| e.to_string())?
}

/// The change number `user_id`'s local copy is complete up to (0: none yet):
/// the `since` of the next `GET /api/sync`.
#[tauri::command]
async fn local_sync_cursor(app: tauri::AppHandle, user_id: String) -> Result<i64, String> {
    on_local_db(app, move |conn| local_store::cursor(conn, &user_id)).await
}

/// Applies one page of `GET /api/sync?since=<since>` to `user_id`'s local
/// copy, all or nothing, and returns the new cursor (0 after a reset). A page
/// that does not continue the stored cursor is refused.
#[tauri::command]
async fn local_apply_changes(
    app: tauri::AppHandle,
    user_id: String,
    since: i64,
    page: local_store::SyncPage,
) -> Result<i64, String> {
    on_local_db(app, move |conn| local_store::apply(conn, &user_id, since, &page)).await
}

/// Keeps the signed-in user's profile with the local copy, to open offline.
#[tauri::command]
async fn local_save_profile(app: tauri::AppHandle, user_id: String, profile: serde_json::Value) -> Result<(), String> {
    on_local_db(app, move |conn| local_store::save_profile(conn, &user_id, &profile)).await
}

/// The local copy (profile, spaces, notes, lists), or `null` when there is
/// none for `user_id` (or for anyone, when `user_id` is omitted).
#[tauri::command]
async fn local_load_copy(
    app: tauri::AppHandle,
    user_id: Option<String>,
) -> Result<Option<local_store::LocalCopy>, String> {
    on_local_db(app, move |conn| local_store::load(conn, user_id.as_deref())).await
}

/// `user_id`'s pending changes (note id → JSON).
#[tauri::command]
async fn local_drafts(app: tauri::AppHandle, user_id: String) -> Result<HashMap<String, String>, String> {
    on_local_db(app, move |conn| local_store::drafts(conn, &user_id)).await
}

/// Keeps the pending change of one note.
#[tauri::command]
async fn local_put_draft(app: tauri::AppHandle, user_id: String, note_id: String, draft: String) -> Result<(), String> {
    on_local_db(app, move |conn| local_store::put_draft(conn, &user_id, &note_id, &draft)).await
}

/// Forgets `user_id`'s pending change of one note.
#[tauri::command]
async fn local_delete_draft(app: tauri::AppHandle, user_id: String, note_id: String) -> Result<(), String> {
    on_local_db(app, move |conn| local_store::delete_draft(conn, &user_id, &note_id)).await
}

/// Forgets every pending change (explicit sign-out).
#[tauri::command]
async fn local_clear_drafts(app: tauri::AppHandle) -> Result<(), String> {
    on_local_db(app, |conn| local_store::clear_drafts(conn)).await
}

/// Empties the local database (sign-out).
#[tauri::command]
async fn local_wipe(app: tauri::AppHandle) -> Result<(), String> {
    on_local_db(app, |conn| local_store::wipe(conn)).await
}

/// Saves the refresh token in the encrypted Stronghold vault.
#[tauri::command]
async fn save_token(app: tauri::AppHandle, token: String) -> Result<(), String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_save(sh, vault::VAULT_KEY_REFRESH_TOKEN, &token)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Loads the refresh token from the encrypted Stronghold vault.
/// Returns `None` if no token has been persisted yet.
#[tauri::command]
async fn load_token(app: tauri::AppHandle) -> Result<Option<String>, String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_load(sh, vault::VAULT_KEY_REFRESH_TOKEN)
            .map(|opt| opt.and_then(|b| String::from_utf8(b).ok()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Deletes the refresh token from the encrypted Stronghold vault.
/// Idempotent — never errors on a missing entry.
#[tauri::command]
async fn delete_token(app: tauri::AppHandle) -> Result<(), String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_delete(sh, vault::VAULT_KEY_REFRESH_TOKEN)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Saves the JSON map of unsynced note drafts in the encrypted vault.
#[tauri::command]
async fn save_note_drafts(app: tauri::AppHandle, drafts: String) -> Result<(), String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_save(sh, vault::VAULT_KEY_NOTE_DRAFTS, &drafts)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Loads the JSON map of unsynced note drafts, or `None` when there are none.
#[tauri::command]
async fn load_note_drafts(app: tauri::AppHandle) -> Result<Option<String>, String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_load(sh, vault::VAULT_KEY_NOTE_DRAFTS)
            .map(|opt| opt.and_then(|b| String::from_utf8(b).ok()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Deletes every note draft (explicit logout). Idempotent.
#[tauri::command]
async fn delete_note_drafts(app: tauri::AppHandle) -> Result<(), String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_delete(sh, vault::VAULT_KEY_NOTE_DRAFTS)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Saves the offline copy (profile, spaces, notes) in the encrypted vault.
#[tauri::command]
async fn save_offline_cache(app: tauri::AppHandle, cache: String) -> Result<(), String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_save(sh, vault::VAULT_KEY_OFFLINE_CACHE, &cache)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Loads the offline copy, or `None` when there is none.
#[tauri::command]
async fn load_offline_cache(app: tauri::AppHandle) -> Result<Option<String>, String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_load(sh, vault::VAULT_KEY_OFFLINE_CACHE)
            .map(|opt| opt.and_then(|b| String::from_utf8(b).ok()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Deletes the offline copy (logout, account deletion). Idempotent.
#[tauri::command]
async fn delete_offline_cache(app: tauri::AppHandle) -> Result<(), String> {
    // The encrypted snapshot is rewritten on every write: keep that
    // blocking work off the async workers and the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let sh = get_stronghold(&app)?;
        vault::vault_delete(sh, vault::VAULT_KEY_OFFLINE_CACHE)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Called by the frontend when the user chooses "Minimize to tray".
/// Hides the window so the process keeps running in the system tray.
#[tauri::command]
fn hide_to_tray(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        window.hide().unwrap_or(());
    }
}

/// Called by the frontend when the user explicitly chooses "Close completely".
/// Sets the exit flag so ExitRequested doesn't prevent the shutdown.
#[tauri::command]
fn exit_app(app: tauri::AppHandle, should_exit: tauri::State<Arc<AtomicBool>>) {
    should_exit.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let should_exit = Arc::new(AtomicBool::new(false));
    let should_exit_for_run = should_exit.clone();
    let builder = tauri::Builder::default();

    // Must be registered before other plugins so Linux/Windows can forward
    // deep links from a second spawned process to the already-running app.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // Bring the window to front when a second instance is launched.
            if let Some(window) = app.get_webview_window("main") {
                window.show().ok();
                window.set_focus().ok();
            }
        }));

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(should_exit)
        .invoke_handler(tauri::generate_handler![
            save_token,
            load_token,
            delete_token,
            save_note_drafts,
            load_note_drafts,
            delete_note_drafts,
            save_offline_cache,
            load_offline_cache,
            delete_offline_cache,
            local_sync_cursor,
            local_apply_changes,
            local_save_profile,
            local_load_copy,
            local_wipe,
            local_drafts,
            local_put_draft,
            local_delete_draft,
            local_clear_drafts,
            hide_to_tray,
            exit_app,
            oauth_loopback::start_oauth_loopback
        ])
        .setup(move |app| {
            // Windows (WebView2), macOS (WKWebView) and Android (the keyboard) spell
            // check editable text with the system dictionaries. WebKitGTK has it off:
            // turn it on for Spanish and English. Dictionaries that aren't installed
            // are skipped.
            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                window.with_webview(|webview| {
                    use webkit2gtk::{WebContextExt, WebViewExt};
                    if let Some(context) = webview.inner().context() {
                        context.set_spell_checking_enabled(true);
                        context.set_spell_checking_languages(&["es_ES", "en_US"]);
                    }
                })?;
            }

            // Stronghold vault is lazily initialised by `get_stronghold()` on
            // first command invocation — no eager registration needed here.

            // Register deep-link schemes so `notes://...` opens this executable.
            // macOS handles this via Info.plist (no manual registration needed).
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all()?;
            }

            #[cfg(desktop)]
            {
                use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};

                let quit_i = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
                let show_i = MenuItem::with_id(app, "show", "Mostrar", true, None::<&str>)?;
                let separator = PredefinedMenuItem::separator(app)?;

                let menu = Menu::with_items(app, &[&show_i, &separator, &quit_i])?;

                let _tray = tauri::tray::TrayIconBuilder::new()
                    .icon(app.default_window_icon().unwrap().clone())
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(move |app_handle, event| match event.id.as_ref() {
                        "quit" => {
                            // Tray "Salir" bypasses the dialog and exits directly
                            if let Some(s) = app_handle.try_state::<Arc<AtomicBool>>() {
                                s.store(true, Ordering::SeqCst);
                            }
                            app_handle.exit(0);
                        }
                        "show" => {
                            if let Some(window) = app_handle.get_webview_window("main") {
                                window.show().unwrap();
                                window.set_focus().unwrap();
                            }
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray_handle, event| {
                        if let tauri::tray::TrayIconEvent::Click {
                            button: tauri::tray::MouseButton::Left,
                            ..
                        } = event
                        {
                            let app = tray_handle.app_handle();
                            if let Some(window) = app.get_webview_window("main") {
                                window.show().unwrap();
                                window.set_focus().unwrap();
                            }
                        }
                    })
                    .build(app)?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |_app_handle, event| match event {
            RunEvent::ExitRequested { api: _api, .. } => {
                // Don't exit when the window closes — keep running in tray.
                // exit_app command sets should_exit=true so the process can exit.
                if !should_exit_for_run.load(Ordering::SeqCst) {
                    _api.prevent_exit();
                }
            }
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { api: _api, .. },
                ..
            } => {
                // Desktop-only: keep the window alive in the system tray and
                // emit the React-side CloseDialog event. Android uses its own
                // back-stack lifecycle and never receives this event, so
                // guarding it out keeps the mobile binary small and avoids
                // referencing the platform-specific "main" window contract.
                #[cfg(desktop)]
                {
                    if label == "main" && !should_exit_for_run.load(Ordering::SeqCst) {
                        _api.prevent_close();
                        if _app_handle.get_webview_window("main").is_some() {
                            _app_handle.emit("close-requested-dialog", ()).unwrap_or(());
                        }
                    }
                }
                #[cfg(not(desktop))]
                {
                    let _ = label; // silence unused-warning on mobile
                }
            }
            _ => {}
        });
}
