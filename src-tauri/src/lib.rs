mod ai;
mod ai_commands;
mod attachments;
mod backup;
mod backup_commands;
mod capture;
mod clipboard;
mod clipper;
mod clipper_commands;
mod commands;
mod error;
mod export;
mod history;
mod hub;
mod import;
mod index;
mod mcp;
mod migrate;
mod packs;
mod pages;
mod semantic;
mod taskbar_icon;
mod updates;
mod updates_commands;
mod vault;
mod voice;

use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};

/// If set, this folder is opened as the vault on startup (the UI picks it up via
/// `current_vault`). Used by the E2E tests, which can't drive the native folder picker.
const OPEN_VAULT_ENV: &str = "AXIS_OPEN_VAULT";

/// `AXISNotes --mcp --vault <folder>`: serve the vault to Claude over stdio (see `mcp`).
pub fn mcp_main(args: &[String]) -> i32 {
    mcp::main(args)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before any window opens, so the webview finds its storage under the new name.
    migrate::legacy_app_dirs();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(capture::CaptureShortcut::default())
        .manage(commands::AppState::default())
        .manage(commands::DroppedFiles::default())
        .manage(taskbar_icon::TaskbarIconState::default())
        .manage(voice::VoiceState::default())
        .manage(backup_commands::BackupState::default())
        // Vault web pages, shown in a sandboxed frame (see pages.rs).
        .register_uri_scheme_protocol(pages::SCHEME, |ctx, request| {
            let vault = ctx
                .app_handle()
                .state::<commands::AppState>()
                .current()
                .ok();
            pages::respond(vault.as_ref(), &request)
        })
        .setup(|app| {
            ai_commands::manage(app.handle());
            clipper_commands::manage(app.handle());
            // The last custom logo on the taskbar before the page loads (see taskbar_icon).
            taskbar_icon::restore(app.handle());
            if let Ok(path) = std::env::var(OPEN_VAULT_ENV) {
                let state = app.state::<commands::AppState>();
                if let Err(e) = state.open_at_startup(app.handle(), &path) {
                    eprintln!("{OPEN_VAULT_ENV}={path}: {e}");
                }
            }
            backup_commands::start(app.handle());
            Ok(())
        })
        // Files dropped from outside: remember them (only these may be imported), then tell
        // the page where they landed.
        .on_window_event(|window, event| {
            // Closing the main window quits, even while the Agent's window is open.
            if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
                window.app_handle().exit(0);
                return;
            }
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) = event {
                *window.state::<commands::DroppedFiles>().0.lock().unwrap() = paths.clone();
                let _ = window.emit(
                    commands::FILES_DROPPED_EVENT,
                    commands::FilesDropped {
                        x: position.x,
                        y: position.y,
                        count: paths.len(),
                    },
                );
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_vault,
            commands::note_records,
            commands::history_list,
            commands::history_read,
            commands::history_snapshot,
            commands::read_file_bytes,
            export::export_file,
            capture::set_capture_shortcut,
            clipboard::read_clipboard_text,
            voice::voice_support,
            voice::voice_listen_start,
            voice::voice_listen_stop,
            taskbar_icon::set_taskbar_icon,
            commands::create_vault,
            commands::current_vault,
            commands::list_fonts,
            commands::list_tree,
            commands::read_file,
            commands::write_file,
            commands::create_file,
            commands::create_dir,
            commands::save_attachment,
            commands::import_dropped,
            commands::pick_attachments,
            commands::import_study_notes,
            commands::import_image,
            commands::import_font,
            commands::import_skill,
            commands::rename_entry,
            commands::copy_entry,
            commands::trash_entry,
            commands::restore_entries,
            commands::reveal_entry,
            commands::open_in_browser,
            pages::open_web_link,
            commands::search,
            commands::vault_passages,
            commands::list_tags,
            commands::list_property_keys,
            commands::list_notes,
            commands::resolve_link,
            commands::backlinks,
            commands::unlinked_mentions,
            commands::list_axis_files,
            commands::graph,
            commands::list_tasks,
            commands::time_entries,
            commands::inspect_import,
            commands::import_notes,
            commands::list_packs,
            commands::import_pack,
            commands::remove_pack,
            ai_commands::ai_settings,
            ai_commands::ai_save_settings,
            ai_commands::ai_set_key,
            ai_commands::ai_subscription_sign_in,
            ai_commands::ai_subscription_cancel,
            ai_commands::ai_subscription_sign_in_link,
            ai_commands::ai_subscription_disconnect,
            ai_commands::ai_subscription_usage,
            ai_commands::ai_delete_key,
            ai_commands::ai_test_provider,
            ai_commands::ai_list_models,
            ai_commands::ai_plan,
            ai_commands::ai_run,
            ai_commands::ai_cancel,
            ai_commands::ai_log,
            ai_commands::semantic_index,
            ai_commands::semantic_passages,
            mcp::claude_connector_info,
            clipper_commands::clipper_status,
            clipper_commands::clipper_set_enabled,
            clipper_commands::clipper_set_folder,
            clipper_commands::clipper_start_pairing,
            clipper_commands::clipper_cancel_pairing,
            clipper_commands::clipper_revoke,
            clipper_commands::clipper_open_extension_folder,
            updates_commands::updates_settings,
            updates_commands::updates_save_settings,
            updates_commands::updates_check,
            updates_commands::updates_install,
            backup_commands::backup_status,
            backup_commands::backup_save_settings,
            backup_commands::backup_now,
            backup_commands::backup_list,
            backup_commands::backup_restore,
            hub::hub_load,
            hub::hub_save,
            hub::hub_launch,
            hub::hub_apps,
            hub::hub_target_icon,
            hub::hub_custom_icon,
            hub::hub_validate_plugin,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AXISNotes");
}
