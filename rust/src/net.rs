//! Internet: video titles, release notes and updates from GitHub.
use crate::{store::cut, yturl::is_video_id};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{io::{Read, Write}, path::PathBuf, time::Duration};

pub const REPO: &str = "AlahorDev/DigoPLAY";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub enum NetError {
    Status(u16),
    Offline,
    Invalid,
}

fn agent(seconds: Option<u64>) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_global(seconds.map(Duration::from_secs))
        .user_agent(format!("DigoPLAY/{VERSION}"))
        .build()
        .into()
}

fn get_json(url: &str) -> Result<Value, NetError> {
    let mut res = agent(Some(10)).get(url).call().map_err(|e| match e {
        ureq::Error::StatusCode(code) => NetError::Status(code),
        _ => NetError::Offline,
    })?;
    let body = res.body_mut().read_to_string().map_err(|_| NetError::Offline)?;
    serde_json::from_str(&body).map_err(|_| NetError::Invalid)
}

/// Title through YouTube's public oEmbed endpoint (no key).
pub fn video_title(id: &str) -> Option<String> {
    if !is_video_id(id) {
        return None;
    }
    let url = format!("https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D{id}");
    get_json(&url).ok()?["title"].as_str().map(|t| cut(t, 200))
}

/// NOTAS.md (markdown) as plain text.
fn clean_notes(body: &str) -> String {
    let text: String = body.replace('\r', "").chars().filter(|c| !matches!(c, '*' | '#' | '`')).collect();
    let mut out = String::new();
    let mut blank = 0;
    for line in text.lines().map(str::trim) {
        blank = if line.is_empty() { blank + 1 } else { 0 };
        if blank < 2 {
            out.push_str(line);
            out.push('\n');
        }
    }
    cut(&out, 3000)
}

pub fn release_notes(version: &str) -> String {
    get_json(&format!("https://api.github.com/repos/{REPO}/releases/tags/v{version}"))
        .ok()
        .and_then(|d| d["body"].as_str().map(clean_notes))
        .unwrap_or_default()
}

#[derive(Clone)]
pub struct Release {
    pub version: String,
    pub notes: String,
    pub page: String,
    installer: Option<(String, String)>, // url, sha256
}

pub fn latest_release() -> Result<Release, NetError> {
    let d = get_json(&format!("https://api.github.com/repos/{REPO}/releases/latest"))?;
    let version = d["tag_name"].as_str().unwrap_or("").trim_start_matches(['v', 'V']).to_string();
    let prefix = format!("https://github.com/{REPO}/releases/download/");
    let installer = d["assets"].as_array().and_then(|assets| assets.iter().find_map(|a| {
        let name = a["name"].as_str()?.to_lowercase();
        let url = a["browser_download_url"].as_str()?;
        let hash = a["digest"].as_str()?.strip_prefix("sha256:")?;
        (name.ends_with(".exe") && name.contains("setup") && url.starts_with(&prefix))
            .then(|| (url.to_string(), hash.to_lowercase()))
    }));
    Ok(Release {
        version,
        notes: clean_notes(d["body"].as_str().unwrap_or("")),
        page: format!("https://github.com/{REPO}/releases/latest"),
        installer,
    })
}

pub fn is_newer(a: &str, b: &str) -> bool {
    let parts = |v: &str| -> Vec<u32> {
        let mut p: Vec<u32> = v.split('.').take(3)
            .map(|n| n.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0))
            .collect();
        p.resize(3, 0);
        p
    };
    parts(a) > parts(b)
}

/// Downloads the installer and only returns it when the checksum GitHub
/// published for the file matches.
pub fn download(release: &Release, progress: impl Fn(u64)) -> Option<PathBuf> {
    let (url, expected) = release.installer.as_ref()?;
    let mut res = agent(None).get(url).call().ok()?;
    let total: u64 = res.headers().get("content-length")?.to_str().ok()?.parse().ok()?;
    let dir = std::env::temp_dir().join("DigoPLAY-atualizacao");
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("DigoPLAY-setup.exe");
    let mut file = std::fs::File::create(&path).ok()?;
    let mut hasher = Sha256::new();
    let mut reader = res.body_mut().as_reader();
    let mut buf = vec![0u8; 64 * 1024];
    let (mut done, mut last) = (0u64, u64::MAX);
    loop {
        let n = reader.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n]).ok()?;
        hasher.update(&buf[..n]);
        done += n as u64;
        let pct = (done * 100 / total.max(1)).min(100);
        if pct != last {
            last = pct;
            progress(pct);
        }
    }
    file.sync_all().ok()?;
    drop(file);
    let hash: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if &hash != expected {
        let _ = std::fs::remove_file(&path);
        return None;
    }
    Some(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions_and_notes() {
        assert!(is_newer("2.0.1", "2.0.0"));
        assert!(is_newer("1.0.10", "1.0.9"));
        assert!(!is_newer("1.0.11", "2.0.0"));
        assert!(!is_newer("2.0.0", "2.0.0"));
        assert_eq!(clean_notes("# Oi\r\n\r\n\r\n\r\n**a**"), "Oi\n\na");
    }
}
