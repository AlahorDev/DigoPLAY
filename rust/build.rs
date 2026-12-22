// Every command is declared here so each window only gets the ones listed in
// capabilities/*.json. The YouTube search window gets none.
const COMMANDS: &[&str] = &[
    "state_load", "state_save", "search_open", "pick_folder", "load_saved_folder",
    "check_updates", "open_release_url", "window_hide", "window_minimize",
    "island_get_enabled", "island_set_enabled", "drag_start", "set_list_open",
    "get_title", "set_pinned", "report_status", "notes_get", "notes_mark_read",
    "install_update", "island_ready", "island_open", "island_command", "chooser_choose",
];

fn main() {
    println!("cargo:rerun-if-changed=ui");
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("tauri build failed");
}
