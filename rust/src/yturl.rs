use serde_json::{json, Value};
use url::Url;

#[derive(Clone, Debug, PartialEq)]
pub struct Media {
    pub video_id: Option<String>,
    pub playlist_id: Option<String>,
}

impl Media {
    pub fn to_json(&self) -> Value {
        match &self.playlist_id {
            Some(p) => json!({ "type": "playlist", "playlistId": p, "videoId": self.video_id }),
            None => json!({ "type": "video", "videoId": self.video_id }),
        }
    }
}

fn id_chars(s: &str) -> bool {
    s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
pub fn is_video_id(s: &str) -> bool {
    s.len() == 11 && id_chars(s)
}
pub fn is_playlist_id(s: &str) -> bool {
    (10..=128).contains(&s.len()) && id_chars(s)
}

/// Video or playlist of an official YouTube URL, or None.
pub fn parse(raw: &str) -> Option<Media> {
    if raw.len() > 2048 {
        return None;
    }
    let url = Url::parse(raw.trim()).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = url.host_str()?.to_lowercase();
    if !["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].contains(&host.as_str()) {
        return None;
    }
    let param = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
    let playlist_id = param("list").filter(|l| is_playlist_id(l));
    let parts: Vec<&str> = url.path().split('/').filter(|p| !p.is_empty()).collect();
    let video_id = if host == "youtu.be" {
        parts.first().map(|s| s.to_string())
    } else if url.path() == "/watch" {
        param("v")
    } else if parts.len() > 1 && ["shorts", "embed", "live"].contains(&parts[0]) {
        Some(parts[1].to_string())
    } else {
        None
    }
    .filter(|v| is_video_id(v));

    if video_id.is_none() && playlist_id.is_none() {
        return None;
    }
    Some(Media { video_id, playlist_id })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn links() {
        let v = |u: &str| parse(u).and_then(|m| m.video_id);
        assert_eq!(v("https://www.youtube.com/watch?v=dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(v("https://youtu.be/dQw4w9WgXcQ?t=3").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(v("https://www.youtube.com/shorts/dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert!(parse("https://evil.com/watch?v=dQw4w9WgXcQ").is_none());
        assert!(parse("https://www.youtube.com/results?search_query=abc").is_none());
        let p = parse("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890").unwrap();
        assert!(p.playlist_id.is_some() && p.video_id.is_some());
    }
}
