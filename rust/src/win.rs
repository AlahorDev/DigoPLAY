//! Player, island, YouTube search and chooser windows.
use crate::{app, js_event, net, yturl, App};
use serde_json::{json, Value};
use std::sync::{atomic::Ordering::SeqCst, mpsc};
use std::time::Duration;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_opener::OpenerExt;
use webview2_com::{Microsoft::Web::WebView2::Win32::ICoreWebView2_8, SourceChangedEventHandler};
use windows::{
    core::{Interface, PWSTR},
    Win32::{
        Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn},
        UI::WindowsAndMessaging::{
            GetAncestor, GetForegroundWindow, SetWindowPos, ShowWindow, GA_ROOT, HWND_TOPMOST,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE,
        },
    },
};

const PLAYER_W: f64 = 360.0;
const PLAYER_H: f64 = 508.0;
const LIST_EXTRA: f64 = 184.0;
const MARGIN: f64 = 10.0;
const INSET: f64 = 6.0; // .window-shell padding
const RADIUS: f64 = 18.0; // --radius-card
const ISLAND_W: f64 = 220.0;
const ISLAND_H: f64 = 54.0;

// All windows must use the same arguments (they share one WebView2). The player
// keeps playing while hidden, and starts without a click.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion \
--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling \
--disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

fn page(a: &App, name: &str) -> WebviewUrl {
    WebviewUrl::External(Url::parse(&format!("{}/{name}", a.base_url)).expect("local url"))
}

fn bridge(window: &str, data: Value) -> String {
    format!("window.__DIGO_WINDOW__={};window.__DIGO_DATA__={data};\n{}", json!(window), include_str!("bridge.js"))
}

fn open_external(handle: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// One of DigoPLAY's own frameless windows (local pages only).
fn own_window<'a>(handle: &'a AppHandle, label: &str, file: &str, size: (f64, f64), data: Value)
    -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let a = app(handle);
    let (h, base) = (handle.clone(), a.base_url.clone());
    let h2 = handle.clone();
    WebviewWindowBuilder::new(handle, label, page(&a, file))
        .title("DigoPLAY")
        .inner_size(size.0, size.1)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .additional_browser_args(BROWSER_ARGS)
        .initialization_script(bridge(label, data))
        .on_navigation(move |url| {
            if url.as_str().starts_with(&format!("{base}/")) || url.as_str() == "about:blank" {
                return true;
            }
            open_external(&h, url);
            false
        })
        .on_new_window(move |url, _| {
            open_external(&h2, &url);
            NewWindowResponse::Deny
        })
}

/// Clips the window to its rounded card, so the see-through border takes no clicks.
fn clip(win: &WebviewWindow, size: (f64, f64), radius: f64) {
    let (Ok(scale), Ok(hwnd)) = (win.scale_factor(), win.hwnd()) else { return };
    let px = |v: f64| (v * scale).round() as i32;
    unsafe {
        let region = CreateRoundRectRgn(
            px(INSET), px(INSET), px(size.0 - INSET) + 1, px(size.1 - INSET) + 1, px(radius * 2.0), px(radius * 2.0));
        SetWindowRgn(hwnd, Some(region), true);
    }
}

fn no_context_menu(win: &WebviewWindow) {
    let _ = win.with_webview(|w| unsafe {
        if let Ok(settings) = w.controller().CoreWebView2().and_then(|c| c.Settings()) {
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
        }
    });
}

// ---------- Player ----------

pub fn player(handle: &AppHandle) -> Option<WebviewWindow> {
    handle.get_webview_window("player")
}

pub fn create_player(handle: &AppHandle) -> tauri::Result<()> {
    let win = own_window(handle, "player", "index.html", (PLAYER_W, PLAYER_H), Value::Null)
        .always_on_top(true)
        .build()?;
    clip(&win, (PLAYER_W, PLAYER_H), RADIUS);
    no_context_menu(&win);
    let h = handle.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide_to_island(&h);
        }
        WindowEvent::ScaleFactorChanged { .. } => {
            if let Some(w) = player(&h) {
                clip(&w, (PLAYER_W, player_height(&h)), RADIUS);
            }
        }
        WindowEvent::Focused(false) => {
            app(&h).touch_blur();
            let h = h.clone();
            // Focus also moves between the window and its own page: only a click
            // outside DigoPLAY hides it.
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(80));
                let a = app(&h);
                let Some(w) = player(&h) else { return };
                let Ok(hwnd) = w.hwnd() else { return };
                if unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) } == hwnd {
                    a.clear_blur();
                } else if !a.pinned.load(SeqCst) && !a.dialog_open.load(SeqCst) {
                    hide_to_island(&h);
                }
            });
        }
        _ => {}
    });
    Ok(())
}

fn player_height(handle: &AppHandle) -> f64 {
    PLAYER_H + if app(handle).list_open.load(SeqCst) { LIST_EXTRA } else { 0.0 }
}

/// Hides the player, however that was asked, and leaves the island in its place.
pub fn hide_to_island(handle: &AppHandle) {
    if let Some(w) = player(handle) {
        let _ = w.hide();
    }
    let handle = handle.clone();
    std::thread::spawn(move || show_island(&handle));
}

fn player_visible(handle: &AppHandle) -> bool {
    player(handle).is_some_and(|w| w.is_visible().unwrap_or(false))
}

pub fn show_player(handle: &AppHandle) {
    hide_island(handle);
    let Some(win) = player(handle) else { return };
    position_near_tray(handle, &win);
    let _ = win.show();
    let _ = win.set_focus();
}

pub fn toggle_player(handle: &AppHandle) {
    // Clicking the tray icon blurs (and hides) the window right before the click
    if app(handle).blurred_within(Duration::from_millis(220)) {
        return;
    }
    if player_visible(handle) {
        hide_to_island(handle);
    } else {
        show_player(handle);
    }
}

fn position_near_tray(handle: &AppHandle, win: &WebviewWindow) {
    let rect = handle.tray_by_id("main").and_then(|t| t.rect().ok().flatten()).map(|r| {
        let p: PhysicalPosition<f64> = r.position.to_physical(1.0);
        let s: PhysicalSize<f64> = r.size.to_physical(1.0);
        (p.x, p.y, s.width, s.height)
    });
    let monitor = rect
        .and_then(|(x, y, w, h)| handle.monitor_from_point(x + w / 2.0, y + h / 2.0).ok().flatten())
        .or_else(|| handle.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let (ax, ay) = (area.position.x as f64, area.position.y as f64);
    let (aw, ah) = (area.size.width as f64, area.size.height as f64);
    let (w, h, m) = (PLAYER_W * scale, player_height(handle) * scale, MARGIN * scale);

    let (x, y) = match rect {
        Some((tx, ty, tw, th)) if tw > 0.0 && th > 0.0 => {
            let y = if ty >= ay + ah - 4.0 {
                ay + ah - h - m // taskbar at the bottom
            } else if ty + th <= ay + 4.0 {
                ay + m // at the top
            } else {
                ty + th / 2.0 - h / 2.0 // at a side
            };
            (tx + tw / 2.0 - w / 2.0, y)
        }
        _ => (ax + aw - w - m, ay + ah - h - m),
    };
    let x = x.min(ax + aw - w - m).max(ax + m);
    let y = y.min(ay + ah - h - m).max(ay + m);
    let _ = win.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
}

/// The list opens upwards, since the window sits near the tray. Main thread only.
pub fn set_list_open(handle: &AppHandle, open: bool) {
    let a = app(handle);
    if a.list_open.swap(open, SeqCst) == open {
        return;
    }
    let Some(win) = player(handle) else { return };
    let (Ok(pos), Ok(size), Ok(scale)) = (win.outer_position(), win.outer_size(), win.scale_factor()) else { return };
    let height = player_height(handle);
    let new_h = (height * scale).round() as i32;
    let mut y = pos.y - (new_h - size.height as i32);
    if let Ok(Some(m)) = win.current_monitor() {
        let area = m.work_area();
        y = y.min(area.position.y + area.size.height as i32 - new_h).max(area.position.y);
    }
    let _ = win.set_size(LogicalSize::new(PLAYER_W, height));
    let _ = win.set_position(PhysicalPosition::new(pos.x, y));
    clip(&win, (PLAYER_W, height), RADIUS);
}

// ---------- Island ----------

/// Do not call on the main thread (creating a window there would block).
fn show_island(handle: &AppHandle) {
    let a = app(handle);
    if player_visible(handle) || !a.island_enabled() || !a.status.lock().unwrap().has_media() {
        return;
    }
    let win = match handle.get_webview_window("island") {
        Some(w) => w,
        None => {
            let built = own_window(handle, "island", "island.html", (ISLAND_W, ISLAND_H), Value::Null)
                .always_on_top(true)
                .focused(false)
                .build();
            let Ok(w) = built else { return };
            no_context_menu(&w);
            w
        }
    };
    if let Ok(Some(m)) = handle.primary_monitor() {
        let (area, scale) = (m.work_area(), m.scale_factor());
        let x = area.position.x as f64 + (area.size.width as f64 - ISLAND_W * scale) / 2.0;
        let y = area.position.y as f64 + 4.0 * scale;
        let _ = win.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
    }
    clip(&win, (ISLAND_W, ISLAND_H), (ISLAND_H - INSET * 2.0) / 2.0);
    if let Ok(hwnd) = win.hwnd() {
        // Shown without taking the focus from what the person is doing
        unsafe {
            let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        a.island_visible.store(true, SeqCst);
    }
    if player_visible(handle) {
        return hide_island(handle); // reopened in the meantime
    }
    a.sync_island(handle);
}

pub fn hide_island(handle: &AppHandle) {
    let a = app(handle);
    a.island_visible.store(false, SeqCst);
    if let Some(hwnd) = handle.get_webview_window("island").and_then(|w| w.hwnd().ok()) {
        unsafe { let _ = ShowWindow(hwnd, SW_HIDE); }
    }
    a.sync_island(handle);
}

// ---------- YouTube search ----------

/// YouTube's own page, muted and with no access to DigoPLAY's commands.
/// Do not call on the main thread.
pub fn open_search(handle: &AppHandle, query: &str) {
    let query: String = query.trim().chars().take(200).collect();
    let mut url = Url::parse("https://www.youtube.com/").expect("url");
    if !query.is_empty() {
        url.set_path("/results");
        url.query_pairs_mut().append_pair("search_query", &query);
    }
    if let Some(win) = handle.get_webview_window("search") {
        let _ = win.navigate(url);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    app(handle).choosing.store(false, SeqCst);
    let (h, h2) = (handle.clone(), handle.clone());
    let built = WebviewWindowBuilder::new(handle, "search", WebviewUrl::External(url))
        .title("Buscar no YouTube — DigoPLAY")
        .inner_size(960.0, 680.0)
        .min_inner_size(640.0, 480.0)
        .center()
        .additional_browser_args(BROWSER_ARGS)
        .on_navigation(move |url| {
            if yturl::parse(url.as_str()).is_some() {
                candidate(&h, url.as_str());
                return false;
            }
            true
        })
        .on_new_window(move |url, _| {
            if yturl::parse(url.as_str()).is_some() {
                candidate(&h2, url.as_str());
            } else if matches!(url.host_str(), Some("youtube.com" | "www.youtube.com")) {
                if let Some(w) = h2.get_webview_window("search") {
                    let _ = w.navigate(url);
                }
            }
            NewWindowResponse::Deny
        })
        .build();
    let Ok(win) = built else { return };
    let h = handle.clone();
    let _ = win.with_webview(move |w| unsafe {
        let Ok(core) = w.controller().CoreWebView2() else { return };
        if let Ok(core8) = core.cast::<ICoreWebView2_8>() {
            let _ = core8.SetIsMuted(true);
        }
        // Clicking a result changes the address without loading a new page
        let handler = SourceChangedEventHandler::create(Box::new(move |sender, _| {
            if let Some(sender) = sender {
                let mut raw = PWSTR::null();
                if sender.Source(&mut raw).is_ok() {
                    candidate(&h, &webview2_com::take_pwstr(raw));
                }
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_SourceChanged(&handler, &mut token);
    });
}

/// A video was clicked: play now, add to "Minha lista" and keep searching, or cancel.
fn candidate(handle: &AppHandle, url: &str) {
    let Some(media) = yturl::parse(url) else { return };
    if app(handle).choosing.swap(true, SeqCst) {
        return;
    }
    let handle = handle.clone();
    std::thread::spawn(move || {
        choose_media(&handle, media);
        std::thread::sleep(Duration::from_millis(400));
        app(&handle).choosing.store(false, SeqCst);
    });
}

fn choose_media(handle: &AppHandle, media: yturl::Media) {
    let is_playlist = media.playlist_id.is_some();
    let title = media.video_id.as_deref().and_then(net::video_title);
    let mut choices = vec![json!({
        "label": if is_playlist { "▶  Tocar playlist" } else { "▶  Tocar agora" },
        "action": "play",
        "default": media.video_id.is_none(),
    })];
    if media.video_id.is_some() {
        choices.push(json!({
            "label": if is_playlist { "+  Adicionar este vídeo" } else { "+  Adicionar à lista" },
            "action": "add", "style": "primary", "default": true,
        }));
    }
    choices.push(json!({ "label": "Cancelar", "action": "cancel", "style": "cancel" }));
    let data = json!({
        "title": title.clone().unwrap_or_else(|| if is_playlist { "Playlist selecionada" } else { "Vídeo selecionado" }.into()),
        "detail": if is_playlist {
            "Esse vídeo faz parte de uma playlist. Tocar a playlist inteira ou adicionar só este vídeo à \"Minha lista\"?"
        } else {
            "Tocar agora ou adicionar à \"Minha lista\" e continuar pesquisando?"
        },
        "choices": choices,
    });
    let Some(search) = handle.get_webview_window("search") else { return };
    let action = show_chooser(handle, &search, data).unwrap_or_else(|| "cancel".into());

    if action == "play" {
        let _ = search.close();
        std::thread::sleep(Duration::from_millis(60));
        js_event(handle, "player", "media:selected", &media.to_json());
        show_player(handle);
        return;
    }
    if action == "add" {
        js_event(handle, "player", "list:add", &json!({ "videoId": media.video_id, "title": title }));
    }
    if search.url().is_ok_and(|u| yturl::parse(u.as_str()).is_some()) {
        let _ = search.eval("history.back()");
    }
}

fn show_chooser(handle: &AppHandle, parent: &WebviewWindow, data: Value) -> Option<String> {
    let size = (460.0, 200.0);
    let (tx, rx) = mpsc::channel();
    *app(handle).chooser.lock().unwrap() = Some(tx.clone());
    let win = own_window(handle, "chooser", "chooser.html", size, data)
        .parent(parent).ok()?
        .on_page_load(|w, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                let _ = w.show();
                let _ = w.set_focus();
            }
        })
        .build().ok()?;
    if let (Ok(p), Ok(ps), Ok(s)) = (parent.outer_position(), parent.outer_size(), win.outer_size()) {
        let _ = win.set_position(PhysicalPosition::new(
            p.x + (ps.width as i32 - s.width as i32) / 2,
            p.y + (ps.height as i32 - s.height as i32) / 2,
        ));
    }
    clip(&win, size, RADIUS);
    no_context_menu(&win);
    win.on_window_event(move |e| {
        if matches!(e, WindowEvent::Destroyed) {
            let _ = tx.send("cancel".into());
        }
    });
    let _ = parent.set_enabled(false);
    let action = rx.recv().ok();
    let _ = parent.set_enabled(true); // before closing, so the focus returns to it
    let _ = win.destroy();
    let _ = parent.set_focus();
    action
}
