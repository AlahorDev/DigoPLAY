#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod net;
mod server;
mod store;
mod win;
mod yturl;

use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc::Sender,
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    menu::{CheckMenuItem, MenuBuilder, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, RunEvent, State, Wry,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

const NOTHING: &str = "Nenhuma música tocando";

#[derive(Clone, PartialEq)]
pub struct Status {
    title: String,
    playing: bool,
    video_id: Option<String>,
}

impl Status {
    pub fn has_media(&self) -> bool {
        self.video_id.is_some() || (!self.title.is_empty() && self.title != NOTHING)
    }
}

pub struct App {
    pub base_url: String,
    dir: PathBuf,
    tracks: server::Tracks,
    pub status: Mutex<Status>,
    pub pinned: AtomicBool,
    pub dialog_open: AtomicBool,
    pub list_open: AtomicBool,
    pub island_visible: AtomicBool,
    pub choosing: AtomicBool,
    pub chooser: Mutex<Option<Sender<String>>>,
    last_blur: Mutex<Option<Instant>>,
    meter: audio::Meter,
    notes: Mutex<String>,
    update: Mutex<Option<net::Release>>,
    declined: Mutex<Option<String>>,
    prompting: AtomicBool,
    downloading: AtomicBool,
    play_item: Mutex<Option<MenuItem<Wry>>>,
}

impl App {
    pub fn touch_blur(&self) {
        *self.last_blur.lock().unwrap() = Some(Instant::now());
    }
    pub fn clear_blur(&self) {
        *self.last_blur.lock().unwrap() = None;
    }
    pub fn blurred_within(&self, d: Duration) -> bool {
        self.last_blur.lock().unwrap().is_some_and(|t| t.elapsed() < d)
    }
    pub fn island_enabled(&self) -> bool {
        store::read(&self.dir, store::ISLAND)["enabled"].as_bool().unwrap_or(true)
    }
    /// Sends the song to the island and measures the sound only while needed.
    pub fn sync_island(&self, handle: &AppHandle) {
        let s = self.status.lock().unwrap().clone();
        let visible = self.island_visible.load(SeqCst);
        self.meter.set_active(visible && s.playing);
        js_event(handle, "island", "island:state",
            &json!({ "title": s.title, "isPlaying": s.playing && visible, "videoId": s.video_id }));
    }
    fn notes_snapshot(&self) -> Value {
        let seen = store::read(&self.dir, store::SEEN);
        let notes = self.notes.lock().unwrap().clone();
        let update = self.update.lock().unwrap().clone();
        let mut unread = 0;
        if !notes.is_empty() && seen["notes"] != net::VERSION {
            unread += 1;
        }
        if update.as_ref().is_some_and(|u| seen["update"] != u.version.as_str()) {
            unread += 1;
        }
        json!({
            "currentVersion": net::VERSION,
            "notes": notes,
            "update": update.map(|u| json!({ "version": u.version, "notes": u.notes })),
            "unread": unread,
        })
    }
}

pub fn app(handle: &AppHandle) -> State<'_, App> {
    handle.state::<App>()
}

/// Calls the listeners a page registered through bridge.js.
pub fn js_event(handle: &AppHandle, window: &str, event: &str, payload: &Value) {
    if let Some(w) = handle.get_webview_window(window) {
        let _ = w.eval(format!("window.__digo&&window.__digo({},{payload})", json!(event)));
    }
}

fn player_command(handle: &AppHandle, command: &str) {
    js_event(handle, "player", "player:command", &json!(command));
}

// ---------- Commands used by the screens ----------

#[tauri::command]
fn state_load(a: State<App>) -> Value {
    store::sanitize(&store::read(&a.dir, store::STATE))
}

#[tauri::command]
fn state_save(a: State<App>, state: Value) -> bool {
    store::write(&a.dir, store::STATE, &store::sanitize(&state))
}

#[tauri::command]
async fn search_open(handle: AppHandle, query: String) -> bool {
    win::open_search(&handle, &query);
    true
}

#[tauri::command]
async fn pick_folder(handle: AppHandle) -> Value {
    let a = app(&handle);
    let Some(win) = win::player(&handle) else { return json!({ "canceled": true }) };
    a.dialog_open.store(true, SeqCst);
    let picked = handle.dialog().file()
        .set_title("Selecionar pasta de músicas — DigoPLAY")
        .set_parent(&win)
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok());
    a.dialog_open.store(false, SeqCst);
    win::show_player(&handle);
    let Some(path) = picked else { return json!({ "canceled": true }) };
    match server::scan_folder(&path.to_string_lossy(), &a.tracks) {
        Some(mut found) => {
            found["canceled"] = json!(false);
            found
        }
        None => json!({ "canceled": false, "error": "Não foi possível ler a pasta selecionada." }),
    }
}

#[tauri::command]
async fn load_saved_folder(handle: AppHandle) -> Option<Value> {
    let a = app(&handle);
    let state = store::sanitize(&store::read(&a.dir, store::STATE));
    server::scan_folder(state["localFolder"].as_str()?, &a.tracks)
}

#[tauri::command]
async fn get_title(video_id: String) -> Option<String> {
    net::video_title(&video_id)
}

#[tauri::command]
fn window_hide(handle: AppHandle) {
    win::hide_to_island(&handle);
}

#[tauri::command]
fn window_minimize(handle: AppHandle) {
    win::hide_to_island(&handle);
}

#[tauri::command]
fn drag_start(handle: AppHandle) {
    if let Some(w) = win::player(&handle) {
        let _ = w.start_dragging();
    }
}

#[tauri::command]
fn set_list_open(handle: AppHandle, open: bool) {
    let h = handle.clone();
    let _ = handle.run_on_main_thread(move || win::set_list_open(&h, open));
}

#[tauri::command]
fn set_pinned(a: State<App>, pinned: bool) {
    a.pinned.store(pinned, SeqCst);
}

#[tauri::command]
fn island_get_enabled(a: State<App>) -> bool {
    a.island_enabled()
}

#[tauri::command]
fn island_set_enabled(handle: AppHandle, enabled: bool) -> bool {
    let a = app(&handle);
    store::write(&a.dir, store::ISLAND, &json!({ "enabled": enabled }));
    if !enabled {
        win::hide_island(&handle);
    }
    a.island_enabled()
}

#[tauri::command]
fn island_ready(handle: AppHandle) {
    app(&handle).sync_island(&handle);
}

#[tauri::command]
fn island_open(handle: AppHandle) {
    win::show_player(&handle);
}

#[tauri::command]
fn island_command(handle: AppHandle, command: String) {
    if ["togglePlay", "next", "prev"].contains(&command.as_str()) {
        player_command(&handle, &command);
    }
}

#[tauri::command]
fn chooser_choose(a: State<App>, action: String) {
    if let Some(tx) = a.chooser.lock().unwrap().take() {
        let _ = tx.send(action);
    }
}

#[tauri::command]
fn report_status(handle: AppHandle, status: Value) {
    let a = app(&handle);
    let new = Status {
        title: status["title"].as_str().map(|t| store::cut(t, 120)).unwrap_or_else(|| NOTHING.into()),
        playing: status["isPlaying"].as_bool().unwrap_or(false),
        video_id: status["videoId"].as_str().filter(|v| yturl::is_video_id(v)).map(Into::into),
    };
    {
        let mut old = a.status.lock().unwrap();
        if *old == new {
            return;
        }
        *old = new.clone();
    }
    if let Some(tray) = handle.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(store::cut(&format!("DigoPLAY — {}", new.title), 127)));
    }
    if let Some(item) = &*a.play_item.lock().unwrap() {
        let _ = item.set_text(if new.playing { "Pausar (Play / Pausa)" } else { "Play / Pausa" });
    }
    a.sync_island(&handle);
}

#[tauri::command]
fn open_release_url(handle: AppHandle, url: String) -> bool {
    url.starts_with(&format!("https://github.com/{}/", net::REPO))
        && handle.opener().open_url(url, None::<&str>).is_ok()
}

// ---------- Notes (bell) and updates ----------

#[tauri::command]
fn notes_get(a: State<App>) -> Value {
    a.notes_snapshot()
}

#[tauri::command]
fn notes_mark_read(a: State<App>) -> Value {
    let mut seen = store::read(&a.dir, store::SEEN);
    if !seen.is_object() {
        seen = json!({});
    }
    if !a.notes.lock().unwrap().is_empty() {
        seen["notes"] = json!(net::VERSION);
    }
    if let Some(u) = &*a.update.lock().unwrap() {
        seen["update"] = json!(u.version);
    }
    store::write(&a.dir, store::SEEN, &seen);
    a.notes_snapshot()
}

#[tauri::command]
async fn install_update(handle: AppHandle) {
    std::thread::spawn(move || download_and_install(&handle));
}

#[tauri::command]
async fn check_updates(handle: AppHandle) -> Value {
    let a = app(&handle);
    let answer = |status: &str, message: String| json!({
        "status": status, "currentVersion": net::VERSION, "message": message,
    });
    if a.downloading.load(SeqCst) {
        return answer("downloading", "A atualização já está sendo baixada...".into());
    }
    match net::latest_release() {
        Ok(r) if net::is_newer(&r.version, net::VERSION) => {
            let mut res = answer("available", format!("Nova versão v{} disponível!", r.version));
            res["latestVersion"] = json!(r.version);
            if is_installed() {
                offer_update(&handle, r, true);
            } else {
                res["releaseUrl"] = json!(r.page);
                set_update(&handle, r);
            }
            res
        }
        Ok(_) => answer("up-to-date", format!("Você já está na versão mais recente (v{}).", net::VERSION)),
        Err(net::NetError::Status(404)) => answer("none", format!("Nenhuma release publicada ainda (v{}).", net::VERSION)),
        Err(net::NetError::Status(code)) => answer("error", format!("Não foi possível verificar agora (HTTP {code}).")),
        Err(net::NetError::Offline) => answer("error", "Sem conexão para verificar atualizações.".into()),
        Err(net::NetError::Invalid) => answer("error", "Resposta inválida ao verificar atualizações.".into()),
    }
}

fn set_update(handle: &AppHandle, release: net::Release) {
    let a = app(handle);
    *a.update.lock().unwrap() = Some(release);
    js_event(handle, "player", "notes:changed", &a.notes_snapshot());
}

fn update_status(handle: &AppHandle, message: &str) {
    js_event(handle, "player", "update:status", &json!(message));
}

/// Asks "Quer atualizar agora?" without blocking the caller.
fn offer_update(handle: &AppHandle, release: net::Release, clicked: bool) {
    let a = app(handle);
    set_update(handle, release.clone());
    let declined = a.declined.lock().unwrap().as_deref() == Some(release.version.as_str());
    if (declined && !clicked) || a.downloading.load(SeqCst) || a.prompting.swap(true, SeqCst) {
        return;
    }
    let handle = handle.clone();
    std::thread::spawn(move || {
        let a = app(&handle);
        let mut notes = store::cut(&release.notes, 700);
        if !notes.is_empty() {
            notes = format!("Novidades:\n\n{notes}\n\n");
        }
        a.dialog_open.store(true, SeqCst);
        let yes = handle.dialog()
            .message(format!("Nova versão v{} disponível!\n\n{notes}Quer atualizar agora? O DigoPLAY vai baixar a atualização, fechar, instalar e abrir de novo sozinho.", release.version))
            .title("DigoPLAY")
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom("Sim, atualizar".into(), "Não".into()))
            .blocking_show();
        a.dialog_open.store(false, SeqCst);
        a.prompting.store(false, SeqCst);
        if yes {
            download_and_install(&handle);
        } else {
            *a.declined.lock().unwrap() = Some(release.version);
            update_status(&handle, "Atualização adiada.");
        }
    });
}

fn download_and_install(handle: &AppHandle) {
    let a = app(handle);
    let Some(release) = a.update.lock().unwrap().clone() else { return };
    if !is_installed() {
        let _ = handle.opener().open_url(release.page, None::<&str>);
        return;
    }
    if a.downloading.swap(true, SeqCst) {
        return;
    }
    update_status(handle, "Baixando atualização... 0%");
    let setup = net::download(&release, |pct| update_status(handle, &format!("Baixando atualização... {pct}%")));
    // /S = silent, /R = open DigoPLAY again at the end
    let started = setup.is_some_and(|path| {
        update_status(handle, "Instalando atualização...");
        std::thread::sleep(Duration::from_millis(800));
        std::process::Command::new(path).args(["/S", "/R", "/UPDATE"]).spawn().is_ok()
    });
    if started {
        handle.exit(0);
    } else {
        a.downloading.store(false, SeqCst);
        update_status(handle, "Erro ao baixar a atualização. Tente novamente.");
    }
}

fn background_checks(handle: AppHandle) {
    std::thread::spawn(move || {
        let a = app(&handle);
        *a.notes.lock().unwrap() = net::release_notes(net::VERSION);
        js_event(&handle, "player", "notes:changed", &a.notes_snapshot());
        if !is_installed() {
            return;
        }
        std::thread::sleep(Duration::from_secs(10));
        loop {
            if let Ok(r) = net::latest_release() {
                if net::is_newer(&r.version, net::VERSION) {
                    offer_update(&handle, r, false);
                }
            }
            std::thread::sleep(Duration::from_secs(4 * 60 * 60));
        }
    });
}

// ---------- Start with Windows ----------

/// Installed by the setup (which leaves its uninstaller next to the .exe).
fn is_installed() -> bool {
    !cfg!(debug_assertions)
        && std::env::current_exe().is_ok_and(|p| p.with_file_name("uninstall.exe").exists())
}

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

fn autostart_enabled() -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(RUN_KEY)
        .is_ok_and(|k| k.get_value::<String, _>("DigoPLAY").is_ok())
}

fn set_autostart(on: bool) {
    let Ok((key, _)) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(RUN_KEY) else { return };
    if on {
        if let Ok(exe) = std::env::current_exe() {
            let _ = key.set_value("DigoPLAY", &format!("\"{}\"", exe.display()));
        }
    } else {
        let _ = key.delete_value("DigoPLAY");
    }
}

/// "Iniciar com o Windows" as it was in the Electron version (None = never used),
/// removing its entry, which would point to a program that no longer exists.
fn old_autostart_choice() -> Option<bool> {
    let old = PathBuf::from(std::env::var_os("APPDATA")?).join("digoplay").join("autostart-configurado");
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey_with_flags(RUN_KEY, winreg::enums::KEY_READ | winreg::enums::KEY_WRITE).ok()?;
    let had = key.delete_value("electron.app.DigoPLAY").is_ok();
    (had || old.exists()).then_some(had)
}

// ---------- Tray ----------

fn create_tray(handle: &AppHandle) -> tauri::Result<()> {
    let play = MenuItem::with_id(handle, "play", "Play / Pausa", true, None::<&str>)?;
    let auto = CheckMenuItem::with_id(handle, "auto", "Iniciar com o Windows", is_installed(),
        is_installed() && autostart_enabled(), None::<&str>)?;
    let menu = MenuBuilder::new(handle)
        .text("open", "Abrir")
        .item(&play)
        .text("next", "Próxima")
        .separator()
        .item(&auto)
        .text("update", "Verificar atualizações")
        .separator()
        .text("quit", "Sair")
        .build()?;
    *app(handle).play_item.lock().unwrap() = Some(play);
    TrayIconBuilder::with_id("main")
        .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?)
        .tooltip("DigoPLAY")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |h, event| match event.id().as_ref() {
            "open" => win::show_player(h),
            "play" => player_command(h, "togglePlay"),
            "next" => player_command(h, "next"),
            "auto" => set_autostart(auto.is_checked().unwrap_or(false)),
            "update" => {
                win::show_player(h);
                player_command(h, "checkUpdates");
            }
            "quit" => h.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                win::toggle_player(tray.app_handle());
            }
        })
        .build(handle)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|h, _, _| win::show_player(h)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            state_load, state_save, search_open, pick_folder, load_saved_folder, check_updates,
            open_release_url, window_hide, window_minimize, island_get_enabled, island_set_enabled,
            drag_start, set_list_open, get_title, set_pinned, report_status, notes_get,
            notes_mark_read, install_update, island_ready, island_open, island_command, chooser_choose,
        ])
        .setup(|tauri_app| {
            let handle = tauri_app.handle().clone();
            let dir = handle.path().app_data_dir()?;
            store::import_old(&dir);
            let tracks = server::Tracks::default();
            let for_meter = handle.clone();
            handle.manage(App {
                base_url: server::start(tracks.clone()),
                tracks,
                status: Mutex::new(Status { title: NOTHING.into(), playing: false, video_id: None }),
                pinned: Default::default(),
                dialog_open: Default::default(),
                list_open: Default::default(),
                island_visible: Default::default(),
                choosing: Default::default(),
                chooser: Default::default(),
                last_blur: Default::default(),
                meter: audio::Meter::new(move |bars, bass| {
                    js_event(&for_meter, "island", "island:spectrum", &json!({ "bars": bars, "bass": bass }));
                }),
                notes: Default::default(),
                update: Default::default(),
                declined: Default::default(),
                prompting: Default::default(),
                downloading: Default::default(),
                play_item: Default::default(),
                dir: dir.clone(),
            });
            // On by default the first time the installed app runs
            let flag = dir.join("autostart-configurado");
            if is_installed() && !flag.exists() {
                set_autostart(old_autostart_choice().unwrap_or(true));
                let _ = std::fs::write(flag, "1");
            }
            create_tray(&handle)?;
            win::create_player(&handle)?;
            background_checks(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("DigoPLAY failed to start")
        .run(|_, event| {
            // Lives in the tray: only "Sair" (or an update) ends it
            if let RunEvent::ExitRequested { api, code: None, .. } = event {
                api.prevent_exit();
            }
        });
}
