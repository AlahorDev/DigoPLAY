//! Saved state (volume, "Minha lista", folder) and small JSON settings.
use crate::yturl::{is_playlist_id, is_video_id};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}};

const MAX_QUEUE_ITEMS: usize = 500;
pub const STATE: &str = "mini-player-state.json";
pub const ISLAND: &str = "ilha.json";
pub const SEEN: &str = "notas-lidas.json";

/// First run: brings list, volume and settings from the Electron version.
pub fn import_old(dir: &Path) {
    let _ = fs::create_dir_all(dir);
    let Some(roaming) = std::env::var_os("APPDATA") else { return };
    let old = PathBuf::from(roaming).join("digoplay");
    for name in [STATE, ISLAND, SEEN] {
        let target = dir.join(name);
        if !target.exists() {
            let _ = fs::copy(old.join(name), target);
        }
    }
}

pub fn read(dir: &Path, name: &str) -> Value {
    fs::read_to_string(dir.join(name)).ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null)
}

pub fn write(dir: &Path, name: &str, value: &Value) -> bool {
    let tmp = dir.join(format!("{name}.tmp"));
    fs::write(&tmp, value.to_string()).and_then(|_| fs::rename(&tmp, dir.join(name))).is_ok()
}

pub fn cut(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

pub fn sanitize(raw: &Value) -> Value {
    let volume = raw["volume"].as_f64().map(|v| v.round().clamp(0.0, 100.0) as i64).unwrap_or(80);
    let queue: Vec<Value> = raw["queue"].as_array().map(|items| {
        items.iter().filter_map(|it| {
            let id = it["videoId"].as_str().filter(|i| is_video_id(i))?;
            let title = it["title"].as_str().map(|t| cut(t, 200)).filter(|t| !t.is_empty())
                .unwrap_or_else(|| format!("Vídeo {id}"));
            Some(json!({ "videoId": id, "title": title }))
        }).take(MAX_QUEUE_ITEMS).collect()
    }).unwrap_or_default();
    let index = |k: &str| raw[k].as_u64().unwrap_or(0);
    let current = index("currentIndex").min(queue.len().saturating_sub(1) as u64);
    let playlist = raw["playlistId"].as_str().filter(|p| is_playlist_id(p));
    let folder = raw["localFolder"].as_str().map(str::trim).filter(|f| !f.is_empty() && f.len() <= 1024);
    let mode = match raw["mode"].as_str() {
        Some("playlist") if playlist.is_some() => "playlist",
        Some("local") if folder.is_some() => "local",
        _ => "queue",
    };
    json!({
        "volume": volume,
        "muted": raw["muted"].as_bool().unwrap_or(false),
        "mode": mode,
        "queue": queue,
        "currentIndex": current,
        "playlistId": playlist,
        "playlistIndex": index("playlistIndex"),
        "localFolder": folder,
        "localIndex": index("localIndex"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sanitizes() {
        let d = sanitize(&Value::Null);
        assert_eq!(d["volume"], 80);
        assert_eq!(d["mode"], "queue");
        let s = sanitize(&json!({"volume": 300, "mode": "local", "currentIndex": 9,
            "queue": [{"videoId": "dQw4w9WgXcQ", "title": " a "}, {"videoId": "x"}]}));
        assert_eq!(s["volume"], 100);
        assert_eq!(s["mode"], "queue");
        assert_eq!(s["currentIndex"], 0);
        assert_eq!(s["queue"].as_array().unwrap().len(), 1);
    }
}
