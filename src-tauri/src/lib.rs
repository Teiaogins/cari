//! Cari's original source adapters. No stream extraction, DRM removal, or ad filtering.
use futures_util::StreamExt;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{path::Path, time::Duration};
use tokio::io::AsyncWriteExt;
use url::Url;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const OFFICIAL_FEED: &str = "https://api.github.com/repos/Teiaogins/cari/releases/latest";
const MAX_AUDIO: u64 = 150 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub mime: Option<String>,
    pub cover_url: Option<String>,
    pub source: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_id: Option<String>,
}

pub fn client() -> Result<Client, String> {
    Client::builder()
        .user_agent(format!(
            "Cari/{VERSION} (https://github.com/Teiaogins/cari)"
        ))
        .timeout(Duration::from_secs(25))
        // Bearer tokens must never follow a source's redirect to another host.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}

pub fn base_url(input: &str) -> Result<Url, String> {
    let mut u = Url::parse(input.trim()).map_err(|_| "Enter a complete Cloudflare HTTPS URL.")?;
    let local = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if (u.scheme() != "https" && !(u.scheme() == "http" && local))
        || u.host_str().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err("Use HTTPS, with no credentials, query, or fragment. HTTP is allowed only for local testing.".into());
    }
    if !u.path().ends_with('/') {
        u.set_path(&format!("{}/", u.path()));
    }
    Ok(u)
}

fn endpoint(base: &Url, path: &str) -> Result<Url, String> {
    base.join(path).map_err(|e| e.to_string())
}
fn authed(client: &Client, url: Url, token: &str) -> reqwest::RequestBuilder {
    let request = client.get(url);
    if token.is_empty() {
        request
    } else {
        request.bearer_auth(token)
    }
}
async fn checked(response: reqwest::Response) -> Result<reqwest::Response, String> {
    match response.status() {
        StatusCode::UNAUTHORIZED => {
            Err("The source rejected your token (401). Check Settings → Sources.".into())
        }
        StatusCode::TOO_MANY_REQUESTS => {
            Err("This source is rate-limiting requests. Please try again later.".into())
        }
        s if s.is_success() => Ok(response),
        s => Err(format!(
            "The source returned HTTP {}. No sign-in or source restrictions are bypassed.",
            s.as_u16()
        )),
    }
}
async fn bounded_bytes(response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        if body.len().saturating_add(chunk.len()) > limit {
            return Err("The source response is too large.".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}
async fn json(response: reqwest::Response) -> Result<Value, String> {
    serde_json::from_slice(&bounded_bytes(checked(response).await?, 4 * 1024 * 1024).await?)
        .map_err(|_| "The source did not return valid JSON.".into())
}

pub async fn cloudflare_tracks(
    client: &Client,
    base: &str,
    token: &str,
    query: &str,
) -> Result<Vec<Track>, String> {
    let base = base_url(base)?;
    let manifest = json(
        authed(client, endpoint(&base, "cari.json")?, token)
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await?;
    if manifest["version"].as_u64() != Some(1) || manifest["name"].as_str().is_none() {
        return Err(
            "This is not a Cari source v1 (expected cari.json with name and version: 1).".into(),
        );
    }
    let mut tracks = Vec::new();
    let mut cursor = String::new();
    let mut seen = std::collections::HashSet::new();
    // Bound an untrusted source, including repeating or cyclic cursors.
    for _ in 0..20 {
        let mut url = endpoint(&base, "tracks")?;
        url.query_pairs_mut()
            .append_pair("q", query)
            .append_pair("cursor", &cursor);
        let page = json(
            authed(client, url, token)
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await?;
        let list = page["tracks"]
            .as_array()
            .ok_or("The source's tracks response is missing its tracks array.")?;
        for t in list {
            let Some(id) = t["id"].as_str() else { continue };
            if id.is_empty() || id.len() > 512 {
                continue;
            }
            let cover_url = t["cover_url"].as_str().and_then(safe_cover);
            tracks.push(Track {
                id: id.into(),
                title: t["title"].as_str().unwrap_or("Untitled").into(),
                artist: t["artist"].as_str().unwrap_or("Unknown artist").into(),
                album: t["album"].as_str().map(str::to_string),
                duration_ms: t["duration_ms"].as_u64(),
                mime: t["mime"].as_str().map(str::to_string),
                cover_url,
                source: "cloudflare".into(),
                url: String::new(),
                video_id: None,
            });
            if tracks.len() >= 2000 {
                return Ok(tracks);
            }
        }
        cursor = page["cursor"].as_str().unwrap_or_default().to_string();
        if cursor.is_empty() || !seen.insert(cursor.clone()) {
            break;
        }
    }
    Ok(tracks)
}
fn safe_cover(input: &str) -> Option<String> {
    let u = Url::parse(input).ok()?;
    (u.scheme() == "https" && u.username().is_empty() && u.password().is_none())
        .then(|| u.to_string())
}
pub fn cache_key(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}
pub async fn cache_audio(
    client: &Client,
    base: &str,
    token: &str,
    id: &str,
    dir: &Path,
) -> Result<String, String> {
    if id.is_empty() || id.len() > 512 {
        return Err("Invalid track ID.".into());
    }
    let base = base_url(base)?;
    let mut url = endpoint(&base, "audio/")?;
    url.path_segments_mut()
        .map_err(|_| "Invalid source URL.")?
        .pop_if_empty()
        .push(id);
    let response = checked(
        authed(client, url, token)
            .header(reqwest::header::RANGE, "bytes=0-")
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await?;
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("");
    let ext = match mime {
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        "audio/flac" | "audio/x-flac" => "flac",
        "audio/ogg" | "application/ogg" => "ogg",
        "audio/mp4" | "video/mp4" | "audio/x-m4a" => "m4a",
        "audio/aac" => "aac",
        "audio/webm" | "video/webm" => "webm",
        _ => return Err("The source returned an unsupported audio content type.".into()),
    };
    if response.content_length().is_some_and(|len| len > MAX_AUDIO) {
        return Err("This audio file exceeds Cari's 150 MB per-track limit.".into());
    }
    tokio::fs::create_dir_all(dir)
        .await
        .map_err(|e| e.to_string())?;
    let key = cache_key(&format!("{base}|{id}"));
    let path = dir.join(format!("{key}.{ext}"));
    // A unique temporary file prevents simultaneous clicks from writing over each other.
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temporary = dir.join(format!("{key}.{nonce}.part"));
    let result = async {
        let mut file = tokio::fs::File::create(&temporary)
            .await
            .map_err(|e| e.to_string())?;
        let mut count: u64 = 0;
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            count += chunk.len() as u64;
            if count > MAX_AUDIO {
                return Err("This audio file exceeds Cari's 150 MB per-track limit.".to_string());
            }
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        }
        if count == 0 {
            return Err("The source returned an empty audio file.".into());
        }
        file.flush().await.map_err(|e| e.to_string())?;
        drop(file);
        tokio::fs::rename(&temporary, &path)
            .await
            .map_err(|e| e.to_string())?;
        Ok(path.to_string_lossy().to_string())
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&temporary).await;
    }
    result
}

pub fn video_id(input: &str) -> Option<String> {
    let u = Url::parse(input).ok()?;
    if !u.username().is_empty() || u.password().is_some() || u.scheme() != "https" {
        return None;
    }
    let id = match u.host_str()? {
        "youtu.be" => u.path().trim_start_matches('/').to_string(),
        "youtube.com" | "www.youtube.com" | "music.youtube.com" | "m.youtube.com" => {
            if let Some(v) = u.query_pairs().find(|(k, _)| k == "v") {
                v.1.to_string()
            } else {
                let mut parts = u.path_segments()?;
                match parts.next()? {
                    "shorts" | "embed" => parts.next()?.to_string(),
                    _ => return None,
                }
            }
        }
        _ => return None,
    };
    (id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
    .then_some(id)
}
fn text(value: &Value) -> String {
    if let Some(s) = value["simpleText"].as_str() {
        return s.into();
    }
    value["runs"]
        .as_array()
        .map(|runs| runs.iter().filter_map(|r| r["text"].as_str()).collect())
        .unwrap_or_default()
}
fn duration(input: &str) -> Option<u64> {
    if input.is_empty() {
        return None;
    }
    let mut seconds = 0u64;
    for part in input.split(':') {
        seconds = seconds
            .checked_mul(60)?
            .checked_add(part.parse::<u64>().ok()?)?;
    }
    seconds.checked_mul(1000)
}
pub fn parse_search(html: &str, source: &str) -> Result<Vec<Track>, String> {
    let data = ["var ytInitialData = ", "ytInitialData = ", "window[\"ytInitialData\"] = "].iter()
        .find_map(|marker| html.find(marker).map(|n| &html[n + marker.len()..]))
        .ok_or("YouTube did not return public search results. It may be unavailable, rate-limited, or require consent in this region.")?;
    let value: Value = serde_json::Deserializer::from_str(data)
        .into_iter()
        .next()
        .ok_or("YouTube returned no search data.")?
        .map_err(|_| "YouTube's public results format changed.")?;
    let mut tracks = Vec::new();
    collect_videos(&value, source, &mut tracks);
    let mut seen = std::collections::HashSet::new();
    tracks.retain(|t| seen.insert(t.id.clone()));
    tracks.truncate(30);
    Ok(tracks)
}
fn collect_videos(value: &Value, source: &str, tracks: &mut Vec<Track>) {
    if let Some(r) = value.get("videoRenderer") {
        if let Some(id) = r["videoId"].as_str().filter(|id| {
            id.len() == 11
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        }) {
            tracks.push(Track {
                id: format!("youtube-{id}"),
                title: text(&r["title"]),
                artist: text(&r["ownerText"]),
                album: None,
                duration_ms: duration(&text(&r["lengthText"])),
                mime: None,
                cover_url: Some(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")),
                source: source.into(),
                url: format!("https://www.youtube.com/watch?v={id}"),
                video_id: Some(id.into()),
            });
        }
    }
    match value {
        Value::Array(items) => {
            for item in items {
                collect_videos(item, source, tracks);
            }
        }
        Value::Object(items) => {
            for item in items.values() {
                collect_videos(item, source, tracks);
            }
        }
        _ => {}
    }
}
async fn youtube_search(client: &Client, query: &str, source: &str) -> Result<Vec<Track>, String> {
    if let Some(id) = video_id(query) {
        let response = client
            .get("https://www.youtube.com/oembed")
            .query(&[
                ("url", format!("https://www.youtube.com/watch?v={id}")),
                ("format", "json".into()),
            ])
            .send()
            .await;
        let metadata = match response {
            Ok(r) => json(r).await.unwrap_or(Value::Null),
            Err(_) => Value::Null,
        };
        return Ok(vec![Track {
            id: format!("youtube-{id}"),
            title: metadata["title"].as_str().unwrap_or(&id).into(),
            artist: metadata["author_name"].as_str().unwrap_or("YouTube").into(),
            album: None,
            duration_ms: None,
            mime: None,
            cover_url: Some(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")),
            source: source.into(),
            url: query.into(),
            video_id: Some(id),
        }]);
    }
    let response = checked(
        client
            .get("https://www.youtube.com/results")
            .query(&[("search_query", query)])
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await?;
    let body = bounded_bytes(response, 8 * 1024 * 1024).await?;
    parse_search(&String::from_utf8_lossy(&body), source)
}
fn service_track_id(query: &str, host: &str) -> Option<String> {
    let u = Url::parse(query).ok()?;
    if u.scheme() != "https"
        || u.host_str()? != host
        || !u.username().is_empty()
        || u.password().is_some()
    {
        return None;
    }
    let parts: Vec<_> = u.path_segments()?.collect();
    let pos = parts.iter().position(|p| *p == "track")?;
    let id = parts.get(pos + 1)?;
    (!id.is_empty() && id.len() < 64 && id.bytes().all(|b| b.is_ascii_alphanumeric()))
        .then(|| id.to_string())
}
pub async fn search(
    client: &Client,
    provider: &str,
    query: &str,
    base: &str,
    token: &str,
) -> Result<Vec<Track>, String> {
    let query = query.trim();
    if query.len() > 512 || token.len() > 4096 {
        return Err("This search or token is too long.".into());
    }
    if provider == "cloudflare" {
        return cloudflare_tracks(client, base, token, query).await;
    }
    if query.is_empty() {
        return Err("Enter a song, artist, or supported track link.".into());
    }
    match provider {
        "youtube" | "youtube_music" => youtube_search(client, query, provider).await,
        "spotify" => {
            let phrase = if let Some(id) = service_track_id(query, "open.spotify.com") {
                let response = json(
                    client
                        .get("https://open.spotify.com/oembed")
                        .query(&[("url", format!("https://open.spotify.com/track/{id}"))])
                        .send()
                        .await
                        .map_err(|e| e.to_string())?,
                )
                .await?;
                response["title"]
                    .as_str()
                    .ok_or("Spotify did not return public metadata for this track.")?
                    .to_string()
            } else if query.starts_with("http") {
                return Err("Paste a full https://open.spotify.com/track/… link. Playlists and short links are not supported.".into());
            } else {
                query.to_string()
            };
            youtube_search(client, &phrase, "spotify").await
        }
        "deezer" => {
            let metadata = if let Some(id) = service_track_id(query, "www.deezer.com")
                .or_else(|| service_track_id(query, "deezer.com"))
            {
                let u = format!("https://api.deezer.com/track/{id}");
                vec![json(client.get(u).send().await.map_err(|e| e.to_string())?).await?]
            } else if query.starts_with("http") {
                return Err("Paste a full https://www.deezer.com/track/… link. Short links and playlists are not supported.".into());
            } else {
                let r = json(
                    client
                        .get("https://api.deezer.com/search")
                        .query(&[("q", query), ("limit", "5")])
                        .send()
                        .await
                        .map_err(|e| e.to_string())?,
                )
                .await?;
                r["data"]
                    .as_array()
                    .cloned()
                    .ok_or("Deezer did not return public search metadata.")?
            };
            let futures = metadata.iter().take(5).map(|m| {
                let phrase = format!(
                    "{} {} audio",
                    m["artist"]["name"].as_str().unwrap_or(""),
                    m["title"].as_str().unwrap_or("")
                );
                async move {
                    youtube_search(client, &phrase, "deezer")
                        .await
                        .map(|ts| ts.into_iter().next())
                }
            });
            let mut tracks = Vec::new();
            for result in futures_util::future::join_all(futures).await {
                if let Some(t) = result? {
                    tracks.push(t);
                }
            }
            if tracks.is_empty() {
                return Err("No public Deezer metadata or YouTube matches were found.".into());
            }
            Ok(tracks)
        }
        _ => Err("Unknown source.".into()),
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Update {
    pub status: String,
    pub version: String,
    pub url: Option<String>,
    pub message: String,
}
pub fn version_tuple(input: &str) -> Option<(u64, u64, u64)> {
    let v = input.strip_prefix('v').unwrap_or(input);
    let parts: Vec<_> = v.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    Some((
        parts[0].parse().ok()?,
        parts[1].parse().ok()?,
        parts[2].parse().ok()?,
    ))
}
pub fn release_update(value: &Value, current: &str) -> Result<Update, String> {
    let tag = value["tag_name"]
        .as_str()
        .ok_or("The release has no version.")?;
    let available =
        version_tuple(tag).ok_or("The release version is not a stable semantic version.")?;
    if value["draft"] == true || value["prerelease"] == true {
        return Err("Draft and prerelease updates are not installed.".into());
    }
    if available <= version_tuple(current).ok_or("Invalid current version.")? {
        return Ok(Update {
            status: "current".into(),
            version: current.into(),
            url: None,
            message: "You're on the latest official Cari version.".into(),
        });
    }
    let url = value["html_url"]
        .as_str()
        .ok_or("The release has no official URL.")?;
    let u = Url::parse(url).map_err(|_| "Invalid release URL.")?;
    if u.scheme() != "https"
        || u.host_str() != Some("github.com")
        || !u.username().is_empty()
        || u.password().is_some()
        || !u.path().starts_with("/Teiaogins/cari/releases/tag/")
    {
        return Err("Refusing an update outside Cari's official GitHub releases.".into());
    }
    let has_installer = value["assets"].as_array().is_some_and(|assets| {
        assets.iter().any(|a| {
            a["name"].as_str().is_some_and(|n| n.ends_with(".exe"))
                && a["browser_download_url"]
                    .as_str()
                    .and_then(|s| Url::parse(s).ok())
                    .is_some_and(|a| {
                        a.scheme() == "https"
                            && a.host_str() == Some("github.com")
                            && a.path().starts_with("/Teiaogins/cari/releases/download/")
                            && a.username().is_empty()
                            && a.password().is_none()
                    })
        })
    });
    if !has_installer {
        return Err("The latest release has no official Windows installer yet.".into());
    }
    Ok(Update { status: "available".into(), version: tag.trim_start_matches('v').into(), url: Some(u.to_string()), message: "Open Cari's official release to download and run the Windows installer. Cari never runs an unsigned download automatically.".into() })
}
pub async fn check_update(client: &Client, feed: &str) -> Result<Update, String> {
    let response = client
        .get(feed)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(Update { status: "private".into(), version: VERSION.into(), url: None, message: "Cari is private or has no official release yet. Signed-out update checks become available after a public release; no token is bundled.".into() });
    }
    release_update(&json(response).await?, VERSION)
}

pub async fn lyrics(client: &Client, title: &str, artist: &str) -> Result<Value, String> {
    if title.len() > 512 || artist.len() > 512 {
        return Err("Track metadata is too long.".into());
    }
    let response = client
        .get("https://lrclib.net/api/get")
        .query(&[("track_name", title), ("artist_name", artist)])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(
            serde_json::json!({"plain":"No lyrics found for this track.\n\nYou can open an .lrc file below.","synced":""}),
        );
    }
    let value = json(response).await?;
    Ok(
        serde_json::json!({"plain":value["plainLyrics"].as_str().unwrap_or("No lyrics found."),"synced":value["syncedLyrics"].as_str().unwrap_or("")}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    fn fixture(body: &str, status: u16, mime: &str) -> (String, std::thread::JoinHandle<String>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let body = body.to_string();
        let mime = mime.to_string();
        let handle = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 16384];
            let n = socket.read(&mut buffer).unwrap();
            let request = String::from_utf8_lossy(&buffer[..n]).to_string();
            write!(socket, "HTTP/1.1 {status} OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            request
        });
        (format!("http://{addr}/"), handle)
    }
    fn release(tag: &str) -> Value {
        serde_json::json!({"tag_name":tag,"draft":false,"prerelease":false,"html_url":format!("https://github.com/Teiaogins/cari/releases/tag/{tag}"),"assets":[{"name":"Cari_setup.exe","browser_download_url":format!("https://github.com/Teiaogins/cari/releases/download/{tag}/Cari_setup.exe")}]})
    }
    #[test]
    fn source_urls_are_validated() {
        assert!(base_url("https://music.example.com/prefix")
            .unwrap()
            .as_str()
            .ends_with("/prefix/"));
        for bad in [
            "http://music.example.com",
            "file:///etc/passwd",
            "https://user:pass@music.example.com",
            "https://music.example.com?token=x",
            "https://music.example.com#x",
        ] {
            assert!(base_url(bad).is_err(), "{bad}");
        }
        assert!(base_url("http://127.0.0.1:8000").is_ok());
    }
    #[test]
    fn known_youtube_urls() {
        for value in [
            "https://youtu.be/jfKfPfyJRdk",
            "https://music.youtube.com/watch?v=jfKfPfyJRdk",
            "https://youtube.com/shorts/jfKfPfyJRdk",
        ] {
            assert_eq!(video_id(value).as_deref(), Some("jfKfPfyJRdk"));
        }
        for value in [
            "https://youtube.com.evil.test/watch?v=jfKfPfyJRdk",
            "https://evil.test/watch?v=jfKfPfyJRdk",
            "https://youtu.be/../x",
            "https://name@youtube.com/watch?v=jfKfPfyJRdk",
        ] {
            assert_eq!(video_id(value), None);
        }
    }
    #[test]
    fn parses_public_results_without_player_deciphering() {
        let html = r#"var ytInitialData = {"contents":[{"videoRenderer":{"videoId":"jfKfPfyJRdk","title":{"runs":[{"text":"Night"},{"text":" song"}]},"ownerText":{"runs":[{"text":"Artist"}]},"lengthText":{"simpleText":"1:02:03"}}}]}; other scripts"#;
        let tracks = parse_search(html, "youtube").unwrap();
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].title, "Night song");
        assert_eq!(tracks[0].duration_ms, Some(3723000));
        assert!(parse_search("consent required", "youtube").is_err());
    }
    #[test]
    fn search_deduplicates_and_ignores_invalid_ids() {
        let html = r#"ytInitialData = {"x":[{"videoRenderer":{"videoId":"jfKfPfyJRdk"}},{"videoRenderer":{"videoId":"jfKfPfyJRdk"}},{"videoRenderer":{"videoId":"bad"}}]}"#;
        assert_eq!(parse_search(html, "youtube_music").unwrap().len(), 1);
    }
    #[test]
    fn durations_handle_unknown_and_overflow() {
        assert_eq!(duration(""), None);
        assert_eq!(duration("3:05"), Some(185000));
        assert_eq!(duration("99999999999999999999:00"), None);
    }
    #[test]
    fn metadata_links_reject_other_services() {
        assert_eq!(
            service_track_id(
                "https://open.spotify.com/track/Ab123?si=hello",
                "open.spotify.com"
            )
            .as_deref(),
            Some("Ab123")
        );
        assert_eq!(
            service_track_id(
                "https://open.spotify.com.evil.test/track/Ab123",
                "open.spotify.com"
            ),
            None
        );
    }
    #[test]
    fn update_compares_numbers_not_strings() {
        assert_eq!(
            release_update(&release("v0.10.0"), "0.9.0").unwrap().status,
            "available"
        );
        assert_eq!(
            release_update(&release("v0.1.0"), "0.1.0").unwrap().status,
            "current"
        );
        assert_eq!(version_tuple("v0.2.0-beta"), None);
    }
    #[test]
    fn update_rejects_unofficial_downloads_and_prereleases() {
        let mut v = release("v9.0.0");
        v["html_url"] = Value::String("https://github.com/evil/cari/releases/tag/v9.0.0".into());
        assert!(release_update(&v, "0.1.0").is_err());
        let mut v = release("v9.0.0");
        v["assets"][0]["browser_download_url"] = Value::String("https://evil.test/Cari.exe".into());
        assert!(release_update(&v, "0.1.0").is_err());
        let mut v = release("v9.0.0");
        v["prerelease"] = Value::Bool(true);
        assert!(release_update(&v, "0.1.0").is_err());
    }
    #[tokio::test]
    async fn update_feed_fixture_and_private_response() {
        let (url, server) = fixture(&release("v9.9.9").to_string(), 200, "application/json");
        assert_eq!(
            check_update(&client().unwrap(), &url).await.unwrap().status,
            "available"
        );
        server.join().unwrap();
        let (url, server) = fixture("{}", 404, "application/json");
        assert_eq!(
            check_update(&client().unwrap(), &url).await.unwrap().status,
            "private"
        );
        server.join().unwrap();
    }
    #[tokio::test]
    async fn authentication_failure_is_explicit() {
        let (url, server) = fixture("{}", 401, "application/json");
        let err = cloudflare_tracks(&client().unwrap(), &url, "fake-test-token", "")
            .await
            .unwrap_err();
        assert!(err.contains("401"));
        assert!(server
            .join()
            .unwrap()
            .to_lowercase()
            .contains("authorization: bearer fake-test-token"));
    }
    #[tokio::test]
    async fn audio_download_uses_range_and_never_uses_track_id_as_a_path() {
        let (url, server) = fixture("RIFF-test-audio", 206, "audio/wav");
        let dir = std::env::temp_dir().join(format!("cari-test-{}", std::process::id()));
        let path = cache_audio(
            &client().unwrap(),
            &url,
            "fake-token",
            "../../private file",
            &dir,
        )
        .await
        .unwrap();
        assert!(Path::new(&path).starts_with(&dir));
        assert!(path.ends_with(".wav"));
        let request = server.join().unwrap();
        assert!(request.to_lowercase().contains("range: bytes=0-"));
        assert!(request.contains("..%2F..%2Fprivate%20file"));
        tokio::fs::remove_dir_all(dir).await.unwrap();
    }
    #[tokio::test]
    async fn rejects_html_as_audio() {
        let (url, server) = fixture("<h1>Sign in</h1>", 200, "text/html");
        assert!(cache_audio(
            &client().unwrap(),
            &url,
            "",
            "track",
            Path::new("/tmp/cari-unused")
        )
        .await
        .unwrap_err()
        .contains("content type"));
        server.join().unwrap();
    }
    #[test]
    fn cover_urls_do_not_allow_script_or_credentials() {
        assert_eq!(safe_cover("javascript:alert(1)"), None);
        assert_eq!(safe_cover("https://token@image.test/a"), None);
        assert!(safe_cover("https://image.test/a").is_some());
    }
    #[test]
    fn cache_keys_do_not_contain_paths_or_tokens() {
        let key = cache_key("../../path?token=hello");
        assert_eq!(key.len(), 64);
        assert!(key.bytes().all(|b| b.is_ascii_hexdigit()));
    }
    #[tokio::test]
    async fn catalog_checks_manifest_auth_pagination_nulls_and_search_encoding() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for body in [
                r#"{"name":"Fixture library","version":1}"#,
                r#"{"tracks":[{"id":"first","title":"One","artist":null,"album":null,"duration_ms":null,"mime":null,"cover_url":null}],"cursor":"page two"}"#,
                r#"{"tracks":[{"id":"second","title":"Two","artist":"Someone","duration_ms":123000}],"cursor":null}"#,
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                let mut buffer = [0u8; 16384];
                let n = socket.read(&mut buffer).unwrap();
                requests.push(String::from_utf8_lossy(&buffer[..n]).to_string());
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            requests
        });
        let tracks = cloudflare_tracks(
            &client().unwrap(),
            &format!("http://{addr}/"),
            "fixture-token",
            "a & b",
        )
        .await
        .unwrap();
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].artist, "Unknown artist");
        assert_eq!(tracks[0].duration_ms, None);
        assert_eq!(tracks[1].duration_ms, Some(123000));
        let requests = server.join().unwrap();
        assert!(requests.iter().all(|r| r
            .to_lowercase()
            .contains("authorization: bearer fixture-token")));
        assert!(requests[1].contains("q=a+%26+b"));
        assert!(requests[2].contains("cursor=page+two"));
    }
}
