//! Public, signed-out Audius playback. All media belongs in the caller's
//! session-only directory, removed on startup and exit; never persist metadata.
//! No download endpoint, credentials, private streams, or offline mode.
use crate::Track;
use futures_util::StreamExt;
use reqwest::{header, Client, Response, StatusCode};
use serde_json::Value;
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::io::AsyncWriteExt;
use url::{Host, Url};

const API: &str = "https://api.audius.co/v1/";
const MAX_AUDIO: u64 = 150 * 1024 * 1024;
const MAX_JSON: u64 = 2 * 1024 * 1024;
const MAX_ART: u64 = 5 * 1024 * 1024;
// Serialize session writes, including repeated clicks on the same track.
static MEDIA_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|c| c.is_ascii_alphanumeric())
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(a == 0
        || a == 10
        || a == 127
        || a >= 224
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 192 && b == 0 && (c == 0 || c == 2))
        || (a == 192 && b == 88 && c == 99)
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113))
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => public_v4(ip),
        IpAddr::V6(ip) => {
            let s = ip.segments();
            // Global unicast only; reject mapped, NAT64, local, multicast,
            // documentation, Teredo and 6to4 rather than tunnel private IPv4.
            (s[0] & 0xe000) == 0x2000
                && s[0] != 0x2002
                && !(s[0] == 0x2001 && (s[1] < 0x0200 || s[1] == 0x0db8))
                && !(s[0] == 0x3fff && s[1] < 0x1000)
        }
    }
}

fn safe_url(url: &Url) -> Result<(), String> {
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.port_or_known_default() != Some(443)
    {
        return Err("Audius requires public HTTPS URLs without credentials.".into());
    }
    match url.host() {
        Some(Host::Ipv4(ip)) if public_ip(ip.into()) => Ok(()),
        Some(Host::Ipv6(ip)) if public_ip(ip.into()) => Ok(()),
        Some(Host::Domain(host)) => {
            let host = host.trim_end_matches('.').to_ascii_lowercase();
            if !host.contains('.')
                || [
                    "localhost",
                    "local",
                    "internal",
                    "home",
                    "lan",
                    "test",
                    "invalid",
                ]
                .iter()
                .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
            {
                Err("Audius refused a local or private host.".into())
            } else {
                Ok(())
            }
        }
        _ => Err("Audius refused a local or private address.".into()),
    }
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "Audius timed out. Check your connection and try again.".into()
    } else {
        // Do not expose redirected URLs (which can contain provider signatures).
        "Cannot reach Audius. Check your internet connection and try again.".into()
    }
}

fn status_error(status: StatusCode, retry_after: Option<&str>) -> Option<String> {
    match status {
        StatusCode::TOO_MANY_REQUESTS => {
            let wait = retry_after
                .and_then(|s| s.parse::<u64>().ok())
                .map(|s| format!(" Try again in {s} seconds."))
                .unwrap_or_else(|| " Please try again later.".into());
            Some(format!("Audius is rate-limiting requests (429).{wait}"))
        }
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            Some("This Audius track is restricted or unavailable for public streaming.".into())
        }
        StatusCode::NOT_FOUND | StatusCode::GONE => {
            Some("This Audius track is no longer available.".into())
        }
        status if status.is_success() => None,
        status => Some(format!(
            "Audius returned HTTP {}. Try again later.",
            status.as_u16()
        )),
    }
}

/// Resolve and validate *every* hop, then pin those exact public addresses in
/// reqwest. A hostname-only redirect policy is not enough against DNS rebinding.
/// No ambient proxies, cookies, authorization headers or redirect forwarding.
async fn get(mut url: Url, range: bool) -> Result<Response, String> {
    for hop in 0..=5 {
        safe_url(&url)?;
        let host = url.host_str().ok_or("Audius URL is missing a host.")?;
        let addresses: Vec<SocketAddr> = match url.host() {
            Some(Host::Ipv4(ip)) => vec![SocketAddr::new(ip.into(), 443)],
            Some(Host::Ipv6(ip)) => vec![SocketAddr::new(ip.into(), 443)],
            _ => tokio::time::timeout(
                Duration::from_secs(10),
                tokio::net::lookup_host((host, 443)),
            )
            .await
            .map_err(|_| "Audius DNS lookup timed out. Try again.")?
            .map_err(|_| "Cannot find Audius. Check your internet connection.")?
            .collect(),
        };
        if addresses.is_empty() || addresses.iter().any(|a| !public_ip(a.ip())) {
            return Err("Audius refused a host resolving to a private or local address.".into());
        }
        let client = Client::builder()
            .user_agent(concat!("Cari/", env!("CARGO_PKG_VERSION")))
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(180))
            .resolve_to_addrs(host, &addresses)
            .build()
            .map_err(|_| "Cannot initialize Audius HTTPS playback.")?;
        let mut request = client
            .get(url.clone())
            .header(header::ACCEPT_ENCODING, "identity");
        if range {
            request = request.header(header::RANGE, "bytes=0-");
        }
        let response = request.send().await.map_err(network_error)?;
        if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            if hop == 5 {
                return Err("Audius redirected too many times (maximum 5).".into());
            }
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("Audius returned an invalid redirect.")?;
            url = url
                .join(location)
                .map_err(|_| "Audius returned an invalid redirect URL.")?;
            continue;
        }
        if let Some(error) = status_error(
            response.status(),
            response
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok()),
        ) {
            return Err(error);
        }
        return Ok(response);
    }
    Err("Audius redirected too many times.".into())
}

fn endpoint(path: &str) -> Result<Url, String> {
    let mut url = Url::parse(API)
        .and_then(|u| u.join(path))
        .map_err(|_| "Invalid Audius endpoint.")?;
    url.query_pairs_mut().append_pair("app_name", "Cari");
    Ok(url)
}

fn mime(response: &Response) -> &str {
    response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
}

async fn bytes(response: Response, limit: u64) -> Result<Vec<u8>, String> {
    if response.content_length().is_some_and(|n| n > limit) {
        return Err("Audius response exceeds the allowed size.".into());
    }
    let mut result = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(network_error)?;
        if (result.len() as u64).saturating_add(chunk.len() as u64) > limit {
            return Err("Audius response exceeds the allowed size.".into());
        }
        result.extend_from_slice(&chunk);
    }
    Ok(result)
}

async fn metadata(url: Url) -> Result<Value, String> {
    let response = get(url, false).await?;
    if response.status() != StatusCode::OK || mime(&response) != "application/json" {
        return Err("Audius returned an unexpected metadata response.".into());
    }
    serde_json::from_slice(&bytes(response, MAX_JSON).await?)
        .map_err(|_| "Audius returned invalid metadata.".into())
}

fn playable(v: &Value) -> bool {
    // Fail closed on missing public access flags. Download restrictions do not
    // imply a stream restriction: only the public stream is ever requested.
    v["is_streamable"] == true
        && v["is_stream_gated"] == false
        && v["is_available"] != false
        && v["is_delete"] != true
        && v["is_unlisted"] != true
        && v["is_scheduled_release"] != true
        && v["is_restricted"] != true
        && v["is_private"] != true
        && v["user"]["is_available"] != false
        && v["user"]["is_deactivated"] != true
        && v["stream_conditions"].is_null()
        && v["allowed_api_keys"]
            .as_array()
            .is_none_or(|a| a.is_empty())
        && v["access"]["stream"] != false
}

fn mapped(v: &Value) -> Option<Track> {
    if !playable(v) {
        return None;
    }
    let id = v["id"].as_str().filter(|id| valid_id(id))?;
    // Attribution only, never used as a media URL. set_path cannot replace the
    // official origin even if a provider response contains a malicious path.
    let mut attribution = Url::parse("https://audius.co/").ok()?;
    attribution.set_path(
        v["permalink"]
            .as_str()
            .filter(|s| s.starts_with('/') && s.len() <= 2048)
            .unwrap_or("/"),
    );
    let cover_url = ["480x480", "150x150", "1000x1000"]
        .iter()
        .filter_map(|size| v["artwork"][*size].as_str())
        .find_map(|s| Url::parse(s).ok().filter(|u| safe_url(u).is_ok()))
        .map(|u| u.to_string());
    Some(Track {
        id: id.into(),
        title: v["title"]
            .as_str()
            .unwrap_or("Untitled")
            .chars()
            .take(1024)
            .collect(),
        artist: v["user"]["name"]
            .as_str()
            .or_else(|| v["user"]["handle"].as_str())
            .unwrap_or("Unknown artist")
            .chars()
            .take(1024)
            .collect(),
        album: None,
        duration_ms: v["duration"].as_u64().and_then(|n| n.checked_mul(1000)),
        mime: Some("audio/mpeg".into()),
        cover_url,
        source: "audius".into(),
        // Never retain provider-signed URLs; prepare uses the public endpoint.
        url: attribution.to_string(),
    })
}

async fn listing(url: Url) -> Result<Vec<Track>, String> {
    let data = metadata(url).await?;
    let items = data["data"]
        .as_array()
        .ok_or("Audius returned an invalid track list.")?;
    let mut seen = std::collections::HashSet::new();
    Ok(items
        .iter()
        .take(30)
        .filter_map(mapped)
        .filter(|t| seen.insert(t.id.clone()))
        .collect())
}

pub async fn trending() -> Result<Vec<Track>, String> {
    let mut url = endpoint("tracks/trending")?;
    url.query_pairs_mut().append_pair("limit", "25");
    listing(url).await
}

pub async fn search(query: &str) -> Result<Vec<Track>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("Keep Audius searches to 200 characters or fewer.".into());
    }
    let mut url = endpoint("tracks/search")?;
    url.query_pairs_mut()
        .append_pair("query", query)
        .append_pair("limit", "25");
    listing(url).await
}

pub async fn track(id: &str) -> Result<Track, String> {
    if !valid_id(id) {
        return Err("Invalid Audius track ID.".into());
    }
    let data = metadata(endpoint(&format!("tracks/{id}"))?).await?;
    let result = mapped(&data["data"])
        .ok_or("This Audius track is not available for unrestricted public streaming.")?;
    if result.id != id {
        return Err("Audius returned a different track ID.".into());
    }
    Ok(result)
}

struct PartialFile(PathBuf);
impl Drop for PartialFile {
    fn drop(&mut self) {
        // Runs on failure and cancellation too; the file handle is dropped first.
        let _ = std::fs::remove_file(&self.0);
    }
}

fn mp3_header(bytes: &[u8]) -> bool {
    bytes.starts_with(b"ID3")
        || (bytes.len() >= 3
            && bytes[0] == 0xff
            && bytes[1] & 0xe0 == 0xe0
            && bytes[1] & 0x18 != 0x08
            && bytes[1] & 0x06 != 0
            && bytes[2] & 0xf0 != 0xf0
            && bytes[2] & 0x0c != 0x0c)
}

fn audio_size(response: &Response) -> Result<Option<u64>, String> {
    if !matches!(mime(response), "audio/mpeg" | "audio/mp3") {
        return Err("Audius did not return MP3 audio.".into());
    }
    let length = response.content_length();
    let expected = match response.status() {
        StatusCode::OK => length,
        StatusCode::PARTIAL_CONTENT => {
            let value = response
                .headers()
                .get(header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .ok_or("Audius omitted its audio byte range.")?;
            let (end, total) = value
                .strip_prefix("bytes 0-")
                .and_then(|s| s.split_once('/'))
                .ok_or("Audius returned an incomplete audio range.")?;
            let end = end
                .parse::<u64>()
                .map_err(|_| "Invalid Audius audio range.")?;
            let total = total
                .parse::<u64>()
                .map_err(|_| "Invalid Audius audio size.")?;
            if total == 0 || end.checked_add(1) != Some(total) || length.is_some_and(|n| n != total)
            {
                return Err("Audius returned an incomplete audio range.".into());
            }
            Some(total)
        }
        _ => return Err("Audius returned an unexpected audio response.".into()),
    };
    if expected.is_some_and(|n| n == 0 || n > MAX_AUDIO) {
        return Err("This Audius track exceeds Cari's 150 MB session limit or is empty.".into());
    }
    Ok(expected)
}

/// Refresh authorization/availability even on a session cache hit. The caller
/// must never expose this cache as an export, download, or offline collection.
pub async fn prepare(id: &str, session: &Path) -> Result<String, String> {
    track(id).await?;
    let _lock = MEDIA_LOCK.lock().await;
    tokio::fs::create_dir_all(session)
        .await
        .map_err(|_| "Cannot create Audius session cache.")?;
    let path = session.join(format!("audius-{id}.mp3"));
    if let Ok(info) = tokio::fs::symlink_metadata(&path).await {
        if info.file_type().is_file() && info.len() > 0 && info.len() <= MAX_AUDIO {
            return Ok(path.to_string_lossy().into_owned());
        }
        return Err("Invalid Audius session cache file. Restart Cari to clear it.".into());
    }
    let response = get(endpoint(&format!("tracks/{id}/stream"))?, true).await?;
    let expected = audio_size(&response)?;
    let partial = PartialFile(session.join(format!("audius-{id}.part")));
    // Refuse symlinks or unexpected leftovers rather than truncating anything.
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&partial.0)
        .await
        .map_err(|_| "Cannot create Audius session audio. Restart Cari.")?;
    let mut stream = response.bytes_stream();
    let mut total = 0u64;
    let mut prefix = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(network_error)?;
        total = total
            .checked_add(chunk.len() as u64)
            .ok_or("Audius audio is too large.")?;
        if total > MAX_AUDIO {
            return Err("This Audius track exceeds Cari's 150 MB session limit.".into());
        }
        prefix.extend_from_slice(&chunk[..chunk.len().min(16usize.saturating_sub(prefix.len()))]);
        file.write_all(&chunk)
            .await
            .map_err(|_| "Cannot write Audius session audio. Check free disk space.")?;
    }
    if total == 0 || expected.is_some_and(|n| n != total) || !mp3_header(&prefix) {
        return Err("Audius audio was empty, incomplete, or not a valid MP3 stream.".into());
    }
    file.flush()
        .await
        .map_err(|_| "Cannot finish Audius session audio.")?;
    drop(file);
    tokio::fs::rename(&partial.0, &path)
        .await
        .map_err(|_| "Cannot finish Audius session audio.")?;
    Ok(path.to_string_lossy().into_owned())
}

/// Optional native artwork fetch, so the frontend need not contact arbitrary
/// artwork hosts directly. Return a local path; session lifetime only.
pub async fn art(url: &str, session: &Path) -> Result<String, String> {
    let url = Url::parse(url).map_err(|_| "Invalid Audius artwork URL.")?;
    safe_url(&url)?;
    let _lock = MEDIA_LOCK.lock().await;
    let response = get(url.clone(), false).await?;
    let format = match mime(&response) {
        "image/jpeg" => image::ImageFormat::Jpeg,
        "image/png" => image::ImageFormat::Png,
        "image/webp" => image::ImageFormat::WebP,
        _ => return Err("Audius artwork is not a supported image.".into()),
    };
    if response.status() != StatusCode::OK {
        return Err("Audius returned incomplete artwork.".into());
    }
    let data = bytes(response, MAX_ART).await?;
    if image::guess_format(&data).ok() != Some(format) {
        return Err("Audius artwork has an invalid image format.".into());
    }
    let (width, height) = image::ImageReader::with_format(std::io::Cursor::new(&data), format)
        .into_dimensions()
        .map_err(|_| "Audius artwork is invalid.")?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 16_000_000 {
        return Err("Audius artwork exceeds the 16 megapixel limit.".into());
    }
    use sha2::{Digest, Sha256};
    let key = format!("{:x}", Sha256::digest(url.as_str().as_bytes()));
    let extension = match format {
        image::ImageFormat::Jpeg => "jpg",
        image::ImageFormat::Png => "png",
        _ => "webp",
    };
    tokio::fs::create_dir_all(session)
        .await
        .map_err(|_| "Cannot create Audius artwork cache.")?;
    let path = session.join(format!("audius-art-{key}.{extension}"));
    // Repeated fetches are deliberate: never extend a cache beyond the session.
    if let Ok(info) = tokio::fs::symlink_metadata(&path).await {
        if !info.file_type().is_file() {
            return Err("Invalid Audius artwork cache file.".into());
        }
        return Ok(path.to_string_lossy().into_owned());
    }
    let partial = PartialFile(session.join(format!("audius-art-{key}.part")));
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&partial.0)
        .await
        .map_err(|_| "Cannot create Audius artwork cache file.")?;
    file.write_all(&data)
        .await
        .map_err(|_| "Cannot write Audius artwork.")?;
    file.flush()
        .await
        .map_err(|_| "Cannot finish Audius artwork.")?;
    drop(file);
    tokio::fs::rename(&partial.0, &path)
        .await
        .map_err(|_| "Cannot finish Audius artwork.")?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn public_track() -> Value {
        json!({
            "id":"JNXQ74Z", "title":"Club Sounds", "duration":3529,
            "is_streamable":true, "is_stream_gated":false, "is_available":true,
            "is_downloadable":false, "is_download_gated":true,
            "stream_conditions":null, "allowed_api_keys":null,
            "user":{"name":"Fer Bronckers", "handle":"FerBronckers"},
            "permalink":"/FerBronckers/club-sounds",
            "artwork":{"480x480":"https://v.monophonic.digital/content/art/480x480.jpg"},
            "stream":{"url":"https://example.com/signed?signature=do-not-retain"}
        })
    }

    #[test]
    fn current_public_schema_maps_without_download_or_signed_url() {
        let t = mapped(&public_track()).unwrap();
        assert_eq!(t.id, "JNXQ74Z");
        assert_eq!(t.artist, "Fer Bronckers");
        assert_eq!(t.duration_ms, Some(3_529_000));
        assert_eq!(t.source, "audius");
        assert_eq!(t.mime.as_deref(), Some("audio/mpeg"));
        assert_eq!(t.url, "https://audius.co/FerBronckers/club-sounds");
        assert!(t.cover_url.unwrap().ends_with("480x480.jpg"));
    }

    #[test]
    fn filters_restricted_and_incomplete_metadata() {
        for key in [
            "is_stream_gated",
            "is_delete",
            "is_unlisted",
            "is_scheduled_release",
            "is_restricted",
            "is_private",
        ] {
            let mut v = public_track();
            v[key] = json!(true);
            assert!(mapped(&v).is_none(), "{key}");
        }
        for key in ["is_streamable", "is_available"] {
            let mut v = public_track();
            v[key] = json!(false);
            assert!(mapped(&v).is_none(), "{key}");
        }
        let mut v = public_track();
        v.as_object_mut().unwrap().remove("is_stream_gated");
        assert!(mapped(&v).is_none());
        let mut v = public_track();
        v["stream_conditions"] = json!({"tip_user_id":1});
        assert!(mapped(&v).is_none());
        let mut v = public_track();
        v["allowed_api_keys"] = json!(["private-client"]);
        assert!(mapped(&v).is_none());
    }

    #[test]
    fn rejects_unsafe_urls_and_addresses() {
        for value in [
            "http://example.com/x",
            "https://user:pass@example.com/x",
            "https://localhost/x",
            "https://foo.local/x",
            "https://foo.internal/x",
            "https://127.0.0.1/x",
            "https://2130706433/x",
            "https://10.1.2.3/x",
            "https://169.254.169.254/x",
            "https://100.64.0.1/x",
            "https://[::1]/x",
            "https://[::ffff:127.0.0.1]/x",
            "https://[fc00::1]/x",
            "https://[2002:7f00:1::]/x",
            "https://example.com:8443/x",
        ] {
            assert!(safe_url(&Url::parse(value).unwrap()).is_err(), "{value}");
        }
        assert!(safe_url(&Url::parse("https://api.audius.co/v1/tracks").unwrap()).is_ok());
        assert!(!public_ip("192.168.1.1".parse().unwrap()));
        assert!(public_ip("8.8.8.8".parse().unwrap()));
        assert!(public_ip("2606:4700:4700::1111".parse().unwrap()));
    }

    #[test]
    fn rate_limit_and_offline_errors_are_actionable() {
        assert!(status_error(StatusCode::TOO_MANY_REQUESTS, Some("42"))
            .unwrap()
            .contains("42 seconds"));
        assert!(
            status_error(StatusCode::TOO_MANY_REQUESTS, Some("tomorrow"))
                .unwrap()
                .contains("later")
        );
        assert!(status_error(StatusCode::FORBIDDEN, None)
            .unwrap()
            .contains("restricted"));
        assert!(status_error(StatusCode::OK, None).is_none());
    }

    #[test]
    fn ids_and_headers_are_not_paths_or_html() {
        for id in ["", "../abc", "abc/def", "a?b", "a%2fb", "é"] {
            assert!(!valid_id(id), "{id}");
        }
        assert!(valid_id("JNXQ74Z"));
        assert!(mp3_header(b"ID3\x04"));
        assert!(mp3_header(&[0xff, 0xfb, 0x90]));
        assert!(!mp3_header(b"<html>bad gateway"));
    }

    #[tokio::test]
    async fn invalid_inputs_fail_before_network() {
        assert!(prepare("../x", Path::new("/unused")).await.is_err());
        assert!(track("x/y").await.is_err());
        assert!(search("  ").await.unwrap().is_empty());
        assert!(search(&"x".repeat(201)).await.is_err());
        assert!(art("https://127.0.0.1/x", Path::new("/unused"))
            .await
            .is_err());
    }

    async fn fixture_response(status: &str, headers: &str) -> Response {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let reply = format!("HTTP/1.1 {status}\r\nConnection: close\r\n{headers}\r\n");
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            let _ = stream.read(&mut request).await;
            stream.write_all(reply.as_bytes()).await.unwrap();
        });
        // Only this deterministic test fixture uses HTTP; production get()
        // always validates HTTPS and public DNS before making any connection.
        Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{addr}"))
            .send()
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn audio_mime_size_and_complete_range_are_required() {
        let valid = fixture_response(
            "206 Partial Content",
            "Content-Type: audio/mpeg\r\nContent-Length: 10\r\nContent-Range: bytes 0-9/10\r\n",
        )
        .await;
        assert_eq!(audio_size(&valid).unwrap(), Some(10));
        for (status, headers) in [
            (
                "200 OK",
                "Content-Type: text/html\r\nContent-Length: 10\r\n",
            ),
            (
                "200 OK",
                "Content-Type: audio/mpeg\r\nContent-Length: 157286401\r\n",
            ),
            (
                "200 OK",
                "Content-Type: audio/mpeg\r\nContent-Length: 0\r\n",
            ),
            (
                "206 Partial Content",
                "Content-Type: audio/mpeg\r\nContent-Range: bytes 5-9/10\r\n",
            ),
            (
                "206 Partial Content",
                "Content-Type: audio/mpeg\r\nContent-Range: bytes 0-8/10\r\n",
            ),
            (
                "206 Partial Content",
                "Content-Type: audio/mpeg\r\nContent-Length: 9\r\nContent-Range: bytes 0-9/10\r\n",
            ),
        ] {
            let response = fixture_response(status, headers).await;
            assert!(audio_size(&response).is_err(), "{headers}");
        }
    }

    #[tokio::test]
    async fn bounded_body_refuses_oversized_chunked_json() {
        let response = fixture_response(
            "200 OK",
            "Transfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n",
        )
        .await;
        assert!(bytes(response, 4).await.is_err());
    }
}
