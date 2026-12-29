//! Cari's original local-file and Cloudflare music core.
pub mod audius;
pub mod frame;
pub mod music;
pub mod updater;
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
}
pub fn persistent_state(mut state: Value) -> Value {
    fn ids_only(tracks: &mut Value) {
        if let Some(tracks) = tracks.as_array_mut() {
            for track in tracks {
                if track["source"] == "audius" {
                    *track = serde_json::json!({"id":track["id"],"source":"audius"});
                }
            }
        }
    }
    ids_only(&mut state["library"]);
    if let Some(playlists) = state["playlists"].as_array_mut() {
        for playlist in playlists {
            ids_only(&mut playlist["tracks"]);
        }
    }
    state
}
pub fn client() -> Result<Client, String> {
    Client::builder()
        .user_agent(format!(
            "Cari/{VERSION} (https://github.com/Teiaogins/cari)"
        ))
        .timeout(Duration::from_secs(25))
        // A private source's Bearer token never follows a redirect.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}
pub fn base_url(input: &str) -> Result<Url, String> {
    let mut url = Url::parse(input.trim()).map_err(|_| "Enter a complete Cloudflare HTTPS URL.")?;
    let local = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if (url.scheme() != "https" && !(url.scheme() == "http" && local))
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Use HTTPS, with no credentials, query, or fragment. HTTP is allowed only for local testing.".into());
    }
    if !url.path().ends_with('/') {
        url.set_path(&format!("{}/", url.path()));
    }
    Ok(url)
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
        status if status.is_success() => Ok(response),
        status => Err(format!("The source returned HTTP {}.", status.as_u16())),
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
fn safe_cover(input: &str) -> Option<String> {
    let url = Url::parse(input).ok()?;
    (url.scheme() == "https" && url.username().is_empty() && url.password().is_none())
        .then(|| url.to_string())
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
            .ok_or("The source response is missing its tracks array.")?;
        for track in list {
            let Some(id) = track["id"].as_str() else {
                continue;
            };
            if id.is_empty() || id.len() > 512 {
                continue;
            }
            tracks.push(Track {
                id: id.into(),
                title: track["title"].as_str().unwrap_or("Untitled").into(),
                artist: track["artist"].as_str().unwrap_or("Unknown artist").into(),
                album: track["album"].as_str().map(str::to_string),
                duration_ms: track["duration_ms"].as_u64(),
                mime: track["mime"].as_str().map(str::to_string),
                cover_url: track["cover_url"].as_str().and_then(safe_cover),
                source: "cloudflare".into(),
                url: String::new(),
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
pub fn cache_key(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}
pub async fn cache_audio(
    client: &Client,
    base: &str,
    token: &str,
    id: &str,
    directory: &Path,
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
        return Err("This audio exceeds the 150 MB per-track limit.".into());
    }
    tokio::fs::create_dir_all(directory)
        .await
        .map_err(|e| e.to_string())?;
    let key = cache_key(&format!("{base}|{id}"));
    let path = directory.join(format!("{key}.{ext}"));
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temporary = directory.join(format!("{key}.{nonce}.part"));
    let result = async {
        let mut file = tokio::fs::File::create(&temporary)
            .await
            .map_err(|e| e.to_string())?;
        let mut count = 0u64;
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            count += chunk.len() as u64;
            if count > MAX_AUDIO {
                return Err("This audio exceeds the 150 MB per-track limit.".to_string());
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
        music::prune_cache(directory, &path, 512 * 1024 * 1024);
        Ok(path.to_string_lossy().to_string())
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&temporary).await;
    }
    result
}
pub async fn search(
    client: &Client,
    provider: &str,
    query: &str,
    base: &str,
    token: &str,
) -> Result<Vec<Track>, String> {
    if query.len() > 512 || token.len() > 4096 {
        return Err("This search or token is too long.".into());
    }
    if provider != "cloudflare" {
        return Err("Unknown music source.".into());
    }
    cloudflare_tracks(client, base, token, query.trim()).await
}
#[derive(Debug, Serialize, Deserialize)]
pub struct Update {
    pub status: String,
    pub version: String,
    pub url: Option<String>,
    pub message: String,
}
pub fn version_tuple(input: &str) -> Option<(u64, u64, u64)> {
    let value = input.strip_prefix('v').unwrap_or(input);
    let parts: Vec<_> = value.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    Some((
        parts[0].parse().ok()?,
        parts[1].parse().ok()?,
        parts[2].parse().ok()?,
    ))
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
    #[test]
    fn audius_persistence_keeps_only_ids() {
        let track = serde_json::json!({"id":"abc123","source":"audius","title":"Session only","artist":"Artist","cover_url":"https://example.test/cover.jpg","url":"secret-session-path","duration_ms":3000});
        let saved = persistent_state(
            serde_json::json!({"version":1,"library":[track.clone()],"playlists":[{"id":"list","tracks":[track]}]}),
        );
        let expected = serde_json::json!({"id":"abc123","source":"audius"});
        assert_eq!(saved["library"][0], expected);
        assert_eq!(saved["playlists"][0]["tracks"][0], expected);
        assert!(!saved.to_string().contains("Session only"));
        assert!(!saved.to_string().contains("secret-session-path"));
    }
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
            write!(socket,"HTTP/1.1 {status} OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            request
        });
        (format!("http://{addr}/"), handle)
    }
    #[test]
    fn validates_source_urls() {
        assert!(base_url("https://music.example.com/prefix")
            .unwrap()
            .as_str()
            .ends_with("/prefix/"));
        for bad in [
            "http://music.example.com",
            "file:///etc/passwd",
            "https://user:pass@music.example.com",
            "https://music.example.com?token=x",
        ] {
            assert!(base_url(bad).is_err());
        }
        assert!(base_url("http://127.0.0.1:8000").is_ok());
    }
    #[test]
    fn stable_numeric_versions_only() {
        assert!(version_tuple("v0.10.0") > version_tuple("0.9.0"));
        assert_eq!(version_tuple("1.2.3-beta"), None);
        assert_eq!(version_tuple("1.2"), None);
    }
    #[tokio::test]
    async fn authentication_failure_is_explicit() {
        let (url, server) = fixture("{}", 401, "application/json");
        assert!(
            cloudflare_tracks(&client().unwrap(), &url, "fake-token", "")
                .await
                .unwrap_err()
                .contains("401")
        );
        assert!(server
            .join()
            .unwrap()
            .to_lowercase()
            .contains("authorization: bearer fake-token"));
    }
    #[tokio::test]
    async fn audio_uses_range_and_encodes_ids_not_paths() {
        let (url, server) = fixture("RIFF-test-audio", 206, "audio/wav");
        let dir = std::env::temp_dir().join(format!("cari-audio-{}", std::process::id()));
        let path = cache_audio(&client().unwrap(), &url, "", "../../private file", &dir)
            .await
            .unwrap();
        assert!(Path::new(&path).starts_with(&dir));
        let request = server.join().unwrap();
        assert!(request.to_lowercase().contains("range: bytes=0-"));
        assert!(request.contains("..%2F..%2Fprivate%20file"));
        tokio::fs::remove_dir_all(dir).await.unwrap();
    }
    #[tokio::test]
    async fn refuses_html_audio() {
        let (url, server) = fixture("<h1>Sign in</h1>", 200, "text/html");
        assert!(cache_audio(
            &client().unwrap(),
            &url,
            "",
            "track",
            Path::new("/tmp/cari-unused")
        )
        .await
        .is_err());
        server.join().unwrap();
    }
    #[tokio::test]
    async fn catalog_checks_auth_pagination_nulls_and_query_encoding() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for body in [
                r#"{"name":"Fixture","version":1}"#,
                r#"{"tracks":[{"id":"one","title":"One","artist":null,"duration_ms":null,"cover_url":null}],"cursor":"page two"}"#,
                r#"{"tracks":[{"id":"two","title":"Two","artist":"Someone","duration_ms":123000}],"cursor":null}"#,
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                let mut buffer = [0u8; 16384];
                let n = socket.read(&mut buffer).unwrap();
                requests.push(String::from_utf8_lossy(&buffer[..n]).to_string());
                write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            }
            requests
        });
        let tracks = cloudflare_tracks(
            &client().unwrap(),
            &format!("http://{address}/"),
            "fixture-token",
            "a & b",
        )
        .await
        .unwrap();
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].artist, "Unknown artist");
        assert_eq!(tracks[0].duration_ms, None);
        let requests = server.join().unwrap();
        assert!(requests.iter().all(|r| r
            .to_lowercase()
            .contains("authorization: bearer fixture-token")));
        assert!(requests[1].contains("q=a+%26+b"));
        assert!(requests[2].contains("cursor=page+two"));
    }
}
