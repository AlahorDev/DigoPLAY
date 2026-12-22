//! Loopback-only HTTP server: the screens (embedded in the .exe) and the audio
//! files of the folder the user picked (only by id, never by path).
//! YouTube's official player needs a real http origin to work.
use serde_json::{json, Value};
use std::{
    cmp::Ordering,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

pub type Tracks = Arc<RwLock<Vec<PathBuf>>>;

const CSP: &str = "default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; \
style-src 'self' 'unsafe-inline'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; \
img-src 'self' data: https://i.ytimg.com https://*.ytimg.com; media-src 'self'; \
connect-src 'self' https://www.youtube.com ipc: http://ipc.localhost";

fn asset(path: &str) -> Option<(&'static [u8], &'static str)> {
    const HTML: &str = "text/html; charset=utf-8";
    const JS: &str = "application/javascript; charset=utf-8";
    Some(match path {
        "/" | "/index.html" => (include_bytes!("../ui/index.html"), HTML),
        "/styles.css" => (include_bytes!("../ui/styles.css"), "text/css; charset=utf-8"),
        "/renderer.js" => (include_bytes!("../ui/renderer.js"), JS),
        "/island.html" => (include_bytes!("../ui/island.html"), HTML),
        "/island.js" => (include_bytes!("../ui/island.js"), JS),
        "/chooser.html" => (include_bytes!("../ui/chooser.html"), HTML),
        "/chooser.js" => (include_bytes!("../ui/chooser.js"), JS),
        "/logo.png" => (include_bytes!("../ui/logo.png"), "image/png"),
        _ => return None,
    })
}

fn audio_mime(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "webm" => "audio/webm",
        "opus" => "audio/opus",
        _ => return None,
    })
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("valid header")
}

/// Starts the server and returns its base URL.
pub fn start(tracks: Tracks) -> String {
    let server = Server::http("127.0.0.1:0").expect("local server");
    let port = server.server_addr().to_ip().expect("ip address").port();
    std::thread::spawn(move || {
        for request in server.incoming_requests() {
            let tracks = tracks.clone();
            std::thread::spawn(move || handle(request, &tracks));
        }
    });
    format!("http://localhost:{port}")
}

fn handle(request: Request, tracks: &Tracks) {
    if !matches!(request.method(), Method::Get | Method::Head) {
        let _ = request.respond(Response::empty(405));
        return;
    }
    let path = request.url().split('?').next().unwrap_or("/").to_string();
    if let Some(id) = path.strip_prefix("/local-audio/") {
        let file = id.parse::<usize>().ok().and_then(|i| tracks.read().unwrap().get(i).cloned());
        serve_audio(request, file);
        return;
    }
    let _ = match asset(&path) {
        Some((data, mime)) => request.respond(
            Response::from_data(data)
                .with_header(header("Content-Type", mime))
                .with_header(header("Cache-Control", "no-store"))
                .with_header(header("Referrer-Policy", "strict-origin-when-cross-origin"))
                .with_header(header("Content-Security-Policy", CSP))
                .with_header(header("X-Content-Type-Options", "nosniff")),
        ),
        None => request.respond(Response::empty(404)),
    };
}

/// "bytes=a-b" → (start, end), both inclusive.
fn parse_range(range: &str, size: u64) -> Option<(u64, u64)> {
    let (a, b) = range.trim().strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = match (a.is_empty(), b.is_empty()) {
        (true, true) => return None,
        (true, false) => (size.saturating_sub(b.parse().ok()?), size.checked_sub(1)?),
        (false, true) => (a.parse().ok()?, size.checked_sub(1)?),
        (false, false) => (a.parse().ok()?, b.parse::<u64>().ok()?.min(size.checked_sub(1)?)),
    };
    (start <= end && start < size).then_some((start, end))
}

fn serve_audio(request: Request, file: Option<PathBuf>) {
    let opened = file.and_then(|p| Some((audio_mime(&p)?, File::open(&p).ok()?)));
    let Some((mime, mut file)) = opened else {
        let _ = request.respond(Response::empty(404));
        return;
    };
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let range = request.headers().iter().find(|h| h.field.equiv("Range")).map(|h| h.value.to_string());
    let mut headers = vec![
        header("Accept-Ranges", "bytes"),
        header("Content-Type", mime),
        header("Cache-Control", "no-store"),
    ];
    let (status, start, length) = match range {
        None => (200, 0, size),
        Some(r) => match parse_range(&r, size) {
            Some((start, end)) => {
                headers.push(header("Content-Range", &format!("bytes {start}-{end}/{size}")));
                (206, start, end - start + 1)
            }
            None => {
                let _ = request.respond(
                    Response::empty(416).with_header(header("Content-Range", &format!("bytes */{size}"))),
                );
                return;
            }
        },
    };
    if file.seek(SeekFrom::Start(start)).is_err() {
        let _ = request.respond(Response::empty(404));
        return;
    }
    let response = Response::new(StatusCode(status), headers, file.take(length), Some(length as usize), None)
        .with_chunked_threshold(usize::MAX);
    let _ = request.respond(response);
}

/// "2 - b" before "10 - a", ignoring case.
fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    let (mut x, mut y) = (a.as_str(), b.as_str());
    loop {
        let digits = |s: &str| s.bytes().take_while(u8::is_ascii_digit).count();
        let (dx, dy) = (digits(x), digits(y));
        if dx > 0 && dy > 0 {
            let (nx, ny) = (x[..dx].trim_start_matches('0'), y[..dy].trim_start_matches('0'));
            let ord = nx.len().cmp(&ny.len()).then_with(|| nx.cmp(ny));
            if ord != Ordering::Equal {
                return ord;
            }
            (x, y) = (&x[dx..], &y[dy..]);
            continue;
        }
        match (x.chars().next(), y.chars().next()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(p), Some(q)) if p == q => (x, y) = (&x[p.len_utf8()..], &y[q.len_utf8()..]),
            (Some(p), Some(q)) => return p.cmp(&q),
        }
    }
}

/// Lists the songs of a folder and makes only them playable.
pub fn scan_folder(folder: &str, tracks: &Tracks) -> Option<Value> {
    let name = |p: &Path| p.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let mut files: Vec<PathBuf> = std::fs::read_dir(folder).ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| audio_mime(p).is_some() && p.is_file())
        .collect();
    files.sort_by(|a, b| natural_cmp(&name(a), &name(b)));
    let list: Vec<Value> = files.iter().enumerate().map(|(i, p)| json!({
        "id": i.to_string(),
        "title": p.file_stem().unwrap_or_default().to_string_lossy(),
        "url": format!("/local-audio/{i}"),
    })).collect();
    *tracks.write().unwrap() = files;
    let folder_name = Some(name(Path::new(folder))).filter(|n| !n.is_empty()).unwrap_or_else(|| folder.into());
    Some(json!({ "folderPath": folder, "folderName": folder_name, "tracks": list }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn order_and_ranges() {
        let mut v = vec!["10 b", "2 a", "Ábc", "abc", "1 z"];
        v.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(v, ["1 z", "2 a", "10 b", "abc", "Ábc"]);
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
    }
    #[test]
    fn serves_files() {
        let dir = std::env::temp_dir().join("digoplay-test-audio");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.mp3"), vec![7u8; 100_000]).unwrap();
        let tracks = Tracks::default();
        let scan = scan_folder(dir.to_str().unwrap(), &tracks).unwrap();
        assert_eq!(scan["tracks"][0]["title"], "a");
        let base = start(tracks).replace("localhost", "127.0.0.1");
        let mut r = ureq::get(format!("{base}/local-audio/0")).header("Range", "bytes=10-50009").call().unwrap();
        assert_eq!(r.status(), 206);
        assert_eq!(r.headers()["content-length"], "50000");
        assert_eq!(r.body_mut().read_to_vec().unwrap().len(), 50_000);
        assert!(ureq::get(format!("{base}/index.html")).call().is_ok());
        assert!(ureq::get(format!("{base}/../Cargo.toml")).call().is_err());
        assert!(ureq::get(format!("{base}/local-audio/9")).call().is_err());
    }
}
