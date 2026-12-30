//! Registered, non-commercial Jamendo streaming. No account access, download
//! endpoint, persistent metadata, or offline media. Only the app's own Client ID.
use crate::Track;
use futures_util::StreamExt;
use reqwest::{header, Client, Response, StatusCode};
use serde_json::Value;
use std::{net::SocketAddr, time::Duration};
use url::Url;

const MAX_JSON: usize = 2 * 1024 * 1024;

fn configured(value: Option<&str>) -> Option<&str> {
    value
        .filter(|s| !s.is_empty() && s.len() <= 128 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
}
pub fn available() -> bool {
    configured(option_env!("JAMENDO_CLIENT_ID")).is_some()
}
fn client_id() -> Result<&'static str, String> {
    configured(option_env!("JAMENDO_CLIENT_ID"))
        .ok_or_else(|| "Jamendo is not configured in this build of Cari.".into())
}
fn raw_id(id: &str) -> Result<&str, String> {
    id.strip_prefix("jamendo-")
        .filter(|s| !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit()))
        .ok_or_else(|| "Invalid Jamendo track ID.".into())
}
fn safe_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.port_or_known_default() == Some(443)
        && url
            .host_str()
            .is_some_and(|h| h == "jamendo.com" || h.ends_with(".jamendo.com"))
}
fn status_error(status: StatusCode) -> Option<String> {
    match status {
        StatusCode::TOO_MANY_REQUESTS => {
            Some("Jamendo is rate-limiting requests (429). Please try again later.".into())
        }
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            Some("Jamendo access is unavailable. Check the app's registered Client ID.".into())
        }
        StatusCode::NOT_FOUND | StatusCode::GONE => {
            Some("This Jamendo song is no longer available.".into())
        }
        s if s.is_success() => None,
        s => Some(format!(
            "Jamendo returned HTTP {}. Please try again later.",
            s.as_u16()
        )),
    }
}
async fn get(mut url: Url, range: Option<&str>) -> Result<Response, String> {
    for hop in 0..=5 {
        if !safe_url(&url) {
            return Err("Jamendo refused an untrusted media address.".into());
        }
        let host = url.host_str().ok_or("Invalid Jamendo host.")?;
        let addresses: Vec<SocketAddr> =
            tokio::time::timeout(Duration::from_secs(8), tokio::net::lookup_host((host, 443)))
                .await
                .map_err(|_| "Jamendo DNS lookup timed out.")?
                .map_err(|_| "Cannot find Jamendo. Check your connection.")?
                .collect();
        if addresses.is_empty() || addresses.iter().any(|a| !crate::audius::public_ip(a.ip())) {
            return Err("Jamendo refused a private or local destination.".into());
        }
        let client = Client::builder()
            .user_agent(concat!("Cari/", env!("CARGO_PKG_VERSION")))
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(if range.is_some() { 180 } else { 15 }))
            .resolve_to_addrs(host, &addresses)
            .build()
            .map_err(|_| "Cannot initialize Jamendo networking.")?;
        let mut request = client
            .get(url.clone())
            .header(header::ACCEPT_ENCODING, "identity");
        if let Some(range) = range {
            request = request.header(header::RANGE, range);
        }
        let response = request
            .send()
            .await
            .map_err(|_| "Cannot reach Jamendo. Check your connection and try again.")?;
        if response.status().is_redirection() {
            // API credentials never follow a redirect, even to another Jamendo host.
            if range.is_none() || hop == 5 {
                return Err("Jamendo returned an unexpected redirect.".into());
            }
            url = response
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| url.join(s).ok())
                .ok_or("Jamendo returned an invalid redirect.")?;
            continue;
        }
        if let Some(error) = status_error(response.status()) {
            return Err(error);
        }
        return Ok(response);
    }
    Err("Jamendo redirected too many times.".into())
}
fn endpoint(id: &str) -> Result<Url, String> {
    let mut url = Url::parse("https://api.jamendo.com/v3.0/tracks/").expect("static endpoint");
    url.query_pairs_mut()
        .append_pair("client_id", id)
        .append_pair("format", "json")
        .append_pair("limit", "25")
        .append_pair("type", "single albumtrack")
        .append_pair("audioformat", "mp32");
    Ok(url)
}
fn results(value: &Value) -> Result<&Vec<Value>, String> {
    if value["headers"]["status"] != "success" || value["headers"]["code"] != 0 {
        return Err("Jamendo could not complete this request. Please try again later or check the app's Client ID.".into());
    }
    value["results"]
        .as_array()
        .ok_or_else(|| "Jamendo returned an invalid track list.".into())
}
async fn metadata(url: Url) -> Result<Value, String> {
    let response = get(url, None).await?;
    let mime = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !mime
        .split(';')
        .next()
        .is_some_and(|s| s.trim() == "application/json")
        || response
            .content_length()
            .is_some_and(|n| n > MAX_JSON as u64)
    {
        return Err("Jamendo returned unexpected metadata.".into());
    }
    let mut data = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "Jamendo metadata was interrupted.")?;
        if data.len() + chunk.len() > MAX_JSON {
            return Err("Jamendo metadata is too large.".into());
        }
        data.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&data).map_err(|_| "Jamendo returned invalid JSON.".into())
}
fn media_url(value: &Value) -> Option<Url> {
    Url::parse(value["audio"].as_str()?).ok().filter(safe_url)
}
fn license(value: &Value) -> Option<String> {
    let mut url = Url::parse(value["license_ccurl"].as_str()?).ok()?;
    // Jamendo still returns http links in some metadata. Attribution links are
    // normalized to HTTPS; no remote media URL is upgraded or guessed.
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str()? != "creativecommons.org"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !url.path().starts_with("/licenses/")
    {
        return None;
    }
    url.set_scheme("https").ok()?;
    url.set_fragment(None);
    Some(url.into())
}
fn mapped(value: &Value) -> Option<Track> {
    let id = value["id"].as_str()?;
    raw_id(&format!("jamendo-{id}")).ok()?;
    media_url(value)?;
    let license_url = license(value)?;
    let text = |key: &str| {
        value[key]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.chars().take(1024).collect::<String>())
    };
    let title = text("name")?;
    let artist = text("artist_name")?;
    Some(Track {
        id: format!("jamendo-{id}"),
        title,
        artist,
        album: text("album_name"),
        duration_ms: value["duration"].as_u64().and_then(|n| n.checked_mul(1000)),
        mime: Some("audio/mpeg".into()),
        cover_url: value["image"]
            .as_str()
            .and_then(|s| Url::parse(s).ok())
            .filter(safe_url)
            .map(String::from),
        source: "jamendo".into(),
        url: format!("https://www.jamendo.com/track/{id}"),
        license_url: Some(license_url),
    })
}
pub async fn search(query: &str) -> Result<Vec<Track>, String> {
    let id = client_id()?;
    let query = query.trim();
    if query.chars().count() < 2 {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("Keep Jamendo searches to 200 characters or fewer.".into());
    }
    let mut url = endpoint(id)?;
    url.query_pairs_mut().append_pair("search", query);
    let data = metadata(url).await?;
    Ok(results(&data)?.iter().take(25).filter_map(mapped).collect())
}
async fn item(id: &str) -> Result<Value, String> {
    let raw = raw_id(id)?;
    let mut url = endpoint(client_id()?)?;
    url.query_pairs_mut().append_pair("id", raw);
    let data = metadata(url).await?;
    let value = results(&data)?
        .first()
        .ok_or("This Jamendo song is no longer available.")?;
    if mapped(value).is_none_or(|t| t.id != id) {
        return Err("This Jamendo song is not available for public streaming.".into());
    }
    Ok(value.clone())
}
pub async fn track(id: &str) -> Result<Track, String> {
    mapped(&item(id).await?).ok_or_else(|| "This Jamendo song is unavailable.".into())
}
/// Fresh availability + licence validation on every Play. URLs remain native.
pub async fn stream_url(id: &str) -> Result<Url, String> {
    media_url(&item(id).await?).ok_or_else(|| "This Jamendo stream is unavailable.".into())
}
pub async fn open_stream(url: Url, range: &str) -> Result<Response, String> {
    get(url, Some(range)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn song() -> Value {
        json!({"id":"123","name":"Original fixture","artist_name":"Fixture artist",
            "album_name":"","duration":42,"audio":"https://prod-1.storage.jamendo.com/stream?trackid=123",
            "image":"https://usercontent.jamendo.com/cover.jpg",
            "license_ccurl":"http://creativecommons.org/licenses/by-nc-sa/3.0/",
            "audiodownload_allowed":false})
    }
    #[test]
    fn missing_and_malformed_client_ids_disable_source() {
        for id in [
            None,
            Some(""),
            Some(" a"),
            Some("https://example.com"),
            Some("line\n"),
        ] {
            assert!(configured(id).is_none());
        }
        assert!(configured(Some("registeredClient123")).is_some());
    }
    #[test]
    fn maps_stream_not_download_and_includes_credit_and_license() {
        let track = mapped(&song()).unwrap();
        assert_eq!(track.id, "jamendo-123");
        assert_eq!(track.url, "https://www.jamendo.com/track/123");
        assert_eq!(
            track.license_url.as_deref(),
            Some("https://creativecommons.org/licenses/by-nc-sa/3.0/")
        );
        assert_eq!(track.duration_ms, Some(42000));
        assert_eq!(track.album, None);
        assert!(!serde_json::to_string(&track)
            .unwrap()
            .contains("storage.jamendo"));
    }
    #[test]
    fn rejects_missing_or_untrusted_streams_licenses_and_ids() {
        for (field, bad) in [
            ("audio", ""),
            ("audio", "http://prod-1.storage.jamendo.com/a"),
            ("audio", "https://jamendo.com.evil.example/a"),
            ("audio", "https://127.0.0.1/a"),
            ("audio", "https://user@jamendo.com/a"),
            ("audio", "https://jamendo.com:8443/a"),
            ("license_ccurl", ""),
            ("license_ccurl", "https://evil.example/licenses/by/4.0/"),
            ("id", "../bad"),
            ("artist_name", ""),
        ] {
            let mut value = song();
            value[field] = bad.into();
            assert!(mapped(&value).is_none(), "{field}: {bad}");
        }
    }
    #[test]
    fn api_errors_do_not_expose_credentials_or_provider_messages() {
        let value =
            json!({"headers":{"status":"failed","code":5,"error_message":"credential-secret"}});
        assert!(!results(&value).unwrap_err().contains("credential-secret"));
        assert!(status_error(StatusCode::TOO_MANY_REQUESTS)
            .unwrap()
            .contains("429"));
    }
    #[test]
    fn requests_include_registered_id_and_encoded_query_not_downloads() {
        let mut url = endpoint("fixtureOnly").unwrap();
        url.query_pairs_mut().append_pair("search", "jazz & soul");
        let pairs: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(
            pairs.get("client_id").map(|s| s.as_ref()),
            Some("fixtureOnly")
        );
        assert_eq!(pairs.get("audioformat").map(|s| s.as_ref()), Some("mp32"));
        assert_eq!(pairs.get("search").map(|s| s.as_ref()), Some("jazz & soul"));
        assert!(!url.path().contains("file"));
    }
}
