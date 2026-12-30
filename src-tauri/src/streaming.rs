//! Session-only, backpressured playback. The WebView consumes a capability URL
//! on loopback; provider URLs/tokens stay native. No audio is written to disk.
use axum::{
    body::{Body, Bytes},
    extract::{Path, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use futures_util::StreamExt;
use std::{collections::VecDeque, future::Future, pin::Pin, sync::Arc};
use tokio::sync::{Mutex, OnceCell, Semaphore};

const MAX_AUDIO: u64 = 150 * 1024 * 1024;
const MAX_PREPARED: usize = 4;
type RemoteOpen = dyn Fn(String) -> Pin<Box<dyn Future<Output = Result<reqwest::Response, String>> + Send>>
    + Send
    + Sync;

#[derive(Clone)]
enum Source {
    Audius(String),
    Cloudflare {
        base: String,
        token: String,
        id: String,
    },
    Remote(Arc<RemoteOpen>),
}
impl Source {
    async fn open(&self, range: &str) -> Result<Opened, String> {
        let response = match self {
            Self::Audius(id) => crate::audius::stream(id, range).await?,
            Self::Cloudflare { base, token, id } => {
                crate::cloudflare_stream(base, token, id, range).await?
            }
            Self::Remote(open) => open(range.to_owned()).await?,
        };
        Opened::new(response, range, matches!(self, Self::Audius(_))).await
    }
}

struct Opened {
    response: reqwest::Response,
    prefix: Vec<Bytes>,
    expected: Option<u64>,
}
impl Opened {
    async fn new(mut response: reqwest::Response, range: &str, mp3: bool) -> Result<Self, String> {
        let expected = validate_response(&response, range)?;
        // Check only the small prefix, never wait for EOF to allow playback.
        let mut prefix = Vec::new();
        let mut signature = Vec::new();
        let needed = if mp3 && range == "bytes=0-" { 3 } else { 1 };
        while signature.len() < needed {
            let chunk = response
                .chunk()
                .await
                .map_err(|_| "The audio connection was interrupted. Try again.")?
                .ok_or("The source returned empty or incomplete audio.")?;
            signature.extend_from_slice(&chunk[..chunk.len().min(3 - signature.len())]);
            prefix.push(chunk);
        }
        if mp3 && range == "bytes=0-" && !crate::audius::mp3_header(&signature) {
            return Err("Audius did not return a valid MP3 stream.".into());
        }
        Ok(Self {
            response,
            prefix,
            expected,
        })
    }

    fn response(self, permit: tokio::sync::OwnedSemaphorePermit, head: bool) -> Response {
        let mut builder = Response::builder().status(self.response.status());
        for name in [
            header::CONTENT_TYPE,
            header::CONTENT_LENGTH,
            header::CONTENT_RANGE,
        ] {
            if let Some(value) = self.response.headers().get(&name) {
                builder = builder.header(name, value);
            }
        }
        builder = builder
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CACHE_CONTROL, "no-store")
            .header("X-Content-Type-Options", "nosniff");
        if head {
            return builder.body(Body::empty()).expect("valid response headers");
        }
        let stream = futures_util::stream::iter(self.prefix.into_iter().map(Ok))
            .chain(self.response.bytes_stream());
        let expected = self.expected;
        let body = futures_util::stream::try_unfold(
            (Box::pin(stream), 0u64, permit),
            move |(mut stream, count, permit)| async move {
                match stream.next().await {
                    Some(chunk) => {
                        let chunk = chunk
                            .map_err(|_| std::io::Error::other("Audio connection interrupted"))?;
                        let count = count.saturating_add(chunk.len() as u64);
                        if count > MAX_AUDIO || expected.is_some_and(|n| count > n) {
                            return Err(std::io::Error::other("Audio exceeds its size limit"));
                        }
                        Ok(Some((chunk, (stream, count, permit))))
                    }
                    None if count == 0 || expected.is_some_and(|n| n != count) => {
                        Err(std::io::Error::other("Incomplete audio stream"))
                    }
                    None => Ok(None),
                }
            },
        );
        builder
            .body(Body::from_stream(body))
            .expect("valid response headers")
    }
}

fn range_parts(range: &str) -> Result<(Option<u64>, Option<u64>), String> {
    let invalid = || "Use one valid audio byte range.".to_string();
    if range.len() > 64 {
        return Err(invalid());
    }
    let (start, end) = range
        .strip_prefix("bytes=")
        .and_then(|s| s.split_once('-'))
        .ok_or_else(invalid)?;
    let number = |s: &str| -> Result<Option<u64>, String> {
        if s.is_empty() {
            Ok(None)
        } else if s.bytes().all(|b| b.is_ascii_digit()) {
            s.parse().map(Some).map_err(|_| invalid())
        } else {
            Err(invalid())
        }
    };
    let (start, end) = (number(start)?, number(end)?);
    if (start.is_none() && end.is_none())
        || (start.is_none() && end == Some(0))
        || matches!((start, end), (Some(a), Some(b)) if a > b)
    {
        return Err(invalid());
    }
    Ok((start, end))
}

fn validate_response(response: &reqwest::Response, range: &str) -> Result<Option<u64>, String> {
    let requested = range_parts(range)?;
    let mime = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|s| s.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim();
    if !matches!(
        mime,
        "audio/mpeg"
            | "audio/mp3"
            | "audio/wav"
            | "audio/x-wav"
            | "audio/wave"
            | "audio/flac"
            | "audio/x-flac"
            | "audio/ogg"
            | "application/ogg"
            | "audio/mp4"
            | "video/mp4"
            | "audio/x-m4a"
            | "audio/aac"
            | "audio/webm"
            | "video/webm"
    ) {
        return Err("The source returned an unsupported audio content type.".into());
    }
    if response
        .headers()
        .get(header::CONTENT_ENCODING)
        .is_some_and(|v| v != "identity")
    {
        return Err("Compressed audio transfers cannot be sought safely.".into());
    }
    let length = response.content_length();
    if response.status() == StatusCode::PARTIAL_CONTENT {
        let value = response
            .headers()
            .get(header::CONTENT_RANGE)
            .and_then(|s| s.to_str().ok())
            .and_then(|s| s.strip_prefix("bytes "))
            .ok_or("The source omitted its audio byte range.")?;
        let (span, total) = value.split_once('/').ok_or("Invalid audio range.")?;
        let (start, end) = span.split_once('-').ok_or("Invalid audio range.")?;
        let parse = |s: &str| {
            s.parse::<u64>()
                .map_err(|_| "Invalid audio range.".to_string())
        };
        let (start, end, total) = (parse(start)?, parse(end)?, parse(total)?);
        let (want_start, want_end) = match requested {
            (Some(start), end) => (
                start,
                end.unwrap_or(total.saturating_sub(1))
                    .min(total.saturating_sub(1)),
            ),
            (None, Some(suffix)) => (total.saturating_sub(suffix), total.saturating_sub(1)),
            _ => unreachable!(),
        };
        if total == 0
            || total > MAX_AUDIO
            || end >= total
            || start > end
            || start != want_start
            || end != want_end
            || length.is_some_and(|n| n != end - start + 1)
        {
            return Err("The source returned an incomplete or oversized audio range.".into());
        }
        Ok(Some(end - start + 1))
    } else if response.status() == StatusCode::OK && requested == (Some(0), None) {
        if length.is_some_and(|n| n == 0 || n > MAX_AUDIO) {
            return Err("This audio is empty or exceeds the 150 MB per-track limit.".into());
        }
        Ok(length)
    } else {
        Err("The source did not honor the audio byte range.".into())
    }
}

struct Entry {
    source: Source,
    first: Mutex<Option<Opened>>,
}
struct Server {
    port: u16,
    entries: Mutex<VecDeque<(String, Arc<Entry>)>>,
    requests: Arc<Semaphore>,
}

/// One native session. Dropping the app ends the listener and all media streams.
#[derive(Default)]
pub struct Player {
    server: OnceCell<Arc<Server>>,
}
impl Player {
    async fn server(&self) -> Result<&Arc<Server>, String> {
        self.server
            .get_or_try_init(|| async {
                let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
                    .await
                    .map_err(|_| "Cannot start Cari's local audio connection.")?;
                let server = Arc::new(Server {
                    port: listener
                        .local_addr()
                        .map_err(|_| "Cannot read the audio port.")?
                        .port(),
                    entries: Mutex::new(VecDeque::new()),
                    requests: Arc::new(Semaphore::new(6)),
                });
                let router = Router::new()
                    .route("/{key}", get(serve))
                    .with_state(server.clone());
                tokio::spawn(async move {
                    let _ = axum::serve(listener, router).await;
                });
                Ok(server)
            })
            .await
    }

    async fn prepare(&self, source: Source) -> Result<String, String> {
        // Network work happens outside the registry lock: rapid Next is not
        // serialized behind the previous song's full download.
        let first = source.open("bytes=0-").await?;
        let server = self.server().await?;
        let key = uuid::Uuid::new_v4().to_string();
        let mut entries = server.entries.lock().await;
        if entries.len() >= MAX_PREPARED {
            entries.pop_front();
        }
        entries.push_back((
            key.clone(),
            Arc::new(Entry {
                source,
                first: Mutex::new(Some(first)),
            }),
        ));
        Ok(format!("http://127.0.0.1:{}/{key}", server.port))
    }

    pub async fn audius(&self, id: &str) -> Result<String, String> {
        // Revalidate public availability on every Play, never authorize from a
        // retained session URL or metadata. Signed URLs never reach JavaScript.
        crate::audius::track(id).await?;
        self.prepare(Source::Audius(id.into())).await
    }

    pub async fn cloudflare(&self, base: &str, token: &str, id: &str) -> Result<String, String> {
        self.prepare(Source::Cloudflare {
            base: base.into(),
            token: token.into(),
            id: id.into(),
        })
        .await
    }

    /// Native source adapter; called for the initial request and every seek.
    /// The adapter MUST validate/pin allowed public destinations and redirects
    /// and forward the supplied Range. Revalidate source eligibility before
    /// registration; never expose this as an arbitrary-URL frontend command.
    pub async fn remote<F, Fut>(&self, open: F) -> Result<String, String>
    where
        F: Fn(String) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<reqwest::Response, String>> + Send + 'static,
    {
        self.prepare(Source::Remote(Arc::new(move |range| Box::pin(open(range)))))
            .await
    }
}

async fn serve(
    State(server): State<Arc<Server>>,
    Path(key): Path<String>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    // Refuse DNS rebinding and cross-site requests, even with a leaked URL.
    let host = format!("127.0.0.1:{}", server.port);
    if headers.get(header::HOST).and_then(|s| s.to_str().ok()) != Some(host.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let origin = headers.get(header::ORIGIN).cloned();
    if origin.as_ref().is_some_and(|s| {
        !matches!(
            s.to_str().unwrap_or(""),
            "http://tauri.localhost"
                | "https://tauri.localhost"
                | "tauri://localhost"
                | "http://localhost:1420"
                | "http://127.0.0.1:1420"
        )
    }) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let entry = server
        .entries
        .lock()
        .await
        .iter()
        .find(|(id, _)| id == &key)
        .map(|(_, entry)| entry.clone());
    let Some(entry) = entry else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let range = match headers.get(header::RANGE) {
        Some(value) => match value.to_str() {
            Ok(s) => s,
            Err(_) => return StatusCode::RANGE_NOT_SATISFIABLE.into_response(),
        },
        None => "bytes=0-",
    };
    if range_parts(range).is_err() {
        return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
    }
    let Ok(permit) = server.requests.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let first = if range == "bytes=0-" && method != Method::HEAD {
        entry.first.lock().await.take()
    } else {
        None
    };
    let opened = match first {
        Some(first) => Ok(first),
        None => entry.source.open(range).await,
    };
    let mut response = match opened {
        Ok(opened) => opened.response(permit, method == Method::HEAD),
        Err(_) => (
            StatusCode::BAD_GATEWAY,
            "Audio connection interrupted. Try playing the song again.",
        )
            .into_response(),
    };
    if let Some(origin) = origin {
        response
            .headers_mut()
            .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        response
            .headers_mut()
            .insert(header::VARY, "Origin".parse().unwrap());
        response.headers_mut().insert(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Length, Content-Range, Accept-Ranges"
                .parse()
                .unwrap(),
        );
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        time::Duration,
    };

    async fn fixture() -> (String, Arc<AtomicUsize>, Arc<Mutex<Vec<HeaderMap>>>) {
        let sent = Arc::new(AtomicUsize::new(0));
        let requests = Arc::new(Mutex::new(Vec::new()));
        let sent_clone = sent.clone();
        let requests_clone = requests.clone();
        let router = Router::new().route(
            "/audio/{id}",
            get(move |headers: HeaderMap| {
                let sent = sent_clone.clone();
                let requests = requests_clone.clone();
                async move {
                    let range = headers.get(header::RANGE).unwrap().to_str().unwrap();
                    let (start, end) = range_parts(range).unwrap();
                    let total = 128 * 1024u64;
                    let start = start.unwrap_or_else(|| total.saturating_sub(end.unwrap()));
                    let end = if range.starts_with("bytes=-") {
                        total - 1
                    } else {
                        end.unwrap_or(total - 1)
                    };
                    requests.lock().await.push(headers);
                    let stream = futures_util::stream::unfold(start, move |position| {
                        let sent = sent.clone();
                        async move {
                            if position > end {
                                return None;
                            }
                            // The tail takes >1 second. Preparing must not wait for it.
                            tokio::time::sleep(Duration::from_millis(25)).await;
                            let size = (end - position + 1).min(2048) as usize;
                            sent.fetch_add(size, Ordering::SeqCst);
                            Some((
                                Ok::<_, std::io::Error>(Bytes::from(vec![7; size])),
                                position + size as u64,
                            ))
                        }
                    });
                    Response::builder()
                        .status(206)
                        .header(header::CONTENT_TYPE, "audio/mpeg")
                        .header(header::CONTENT_LENGTH, end - start + 1)
                        .header(
                            header::CONTENT_RANGE,
                            format!("bytes {start}-{end}/{total}"),
                        )
                        .body(Body::from_stream(stream))
                        .unwrap()
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        (url, sent, requests)
    }

    #[tokio::test]
    async fn starts_before_eof_and_seeks_without_downloading_the_song() {
        let (base, sent, requests) = fixture().await;
        let player = Player::default();
        let url = tokio::time::timeout(
            Duration::from_millis(500),
            player.cloudflare(&base, "fixture-token", "song"),
        )
        .await
        .expect("prepare must not wait for the full song")
        .unwrap();
        assert!(sent.load(Ordering::SeqCst) < 128 * 1024);
        assert!(!url.contains("fixture-token"));
        let client = reqwest::Client::new();
        let mut first = client
            .get(&url)
            .header(header::ORIGIN, "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(first.status(), 206);
        assert_eq!(
            first.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            "http://tauri.localhost"
        );
        assert_eq!(first.headers()[header::CACHE_CONTROL], "no-store");
        assert!(!first.chunk().await.unwrap().unwrap().is_empty());
        drop(first); // Cancel the transfer; Next/seek need not drain it.
        let seek = client
            .get(&url)
            .header(header::RANGE, "bytes=65536-66559")
            .send()
            .await
            .unwrap();
        assert_eq!(seek.status(), 206);
        assert_eq!(
            seek.headers()[header::CONTENT_RANGE],
            "bytes 65536-66559/131072"
        );
        assert_eq!(seek.bytes().await.unwrap().len(), 1024);
        let suffix = client
            .get(&url)
            .header(header::RANGE, "bytes=-1")
            .send()
            .await
            .unwrap();
        assert_eq!(suffix.bytes().await.unwrap().len(), 1);
        let requests = requests.lock().await;
        assert_eq!(requests[0][header::AUTHORIZATION], "Bearer fixture-token");
        assert_eq!(requests[1][header::RANGE], "bytes=65536-66559");
    }

    #[tokio::test]
    async fn refuses_cross_site_unknown_capabilities_and_malformed_ranges() {
        let (base, _, requests) = fixture().await;
        let player = Player::default();
        let url = player.cloudflare(&base, "", "song").await.unwrap();
        let client = reqwest::Client::new();
        assert_eq!(
            client
                .get(&url)
                .header(header::ORIGIN, "https://evil.example")
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        assert_eq!(
            client
                .get(&url)
                .header(header::HOST, "evil.example")
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        for range in [
            "bytes=0-3,8-9",
            "bytes=-",
            "bytes=-0",
            "bytes=20-10",
            "bytes=a-",
            "bytes=18446744073709551616-",
        ] {
            assert_eq!(
                client
                    .get(&url)
                    .header(header::RANGE, range)
                    .send()
                    .await
                    .unwrap()
                    .status(),
                416,
                "{range}"
            );
        }
        let unknown = format!("{}/unknown", url.rsplit_once('/').unwrap().0);
        assert_eq!(client.get(unknown).send().await.unwrap().status(), 404);
        assert_eq!(
            requests.lock().await.len(),
            1,
            "refusals must not contact upstream"
        );
    }

    async fn response(status: u16, headers: &[(&str, &str)]) -> reqwest::Response {
        let mut reply = Response::builder().status(status);
        for (name, value) in headers {
            reply = reply.header(*name, *value);
        }
        let reply = Arc::new(Mutex::new(Some(
            reply.body(Body::from("ID3fixture")).unwrap(),
        )));
        let router = Router::new().route(
            "/",
            get(move || {
                let reply = reply.clone();
                async move { reply.lock().await.take().unwrap() }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        reqwest::Client::new().get(url).send().await.unwrap()
    }

    #[tokio::test]
    async fn validates_mime_size_and_exact_ranges_before_playback() {
        for (status, headers, range) in [
            (200, vec![("content-type", "text/html")], "bytes=0-"),
            (
                200,
                vec![("content-type", "audio/mpeg"), ("content-encoding", "gzip")],
                "bytes=0-",
            ),
            (200, vec![("content-type", "audio/mpeg")], "bytes=1-"),
            (206, vec![("content-type", "audio/mpeg")], "bytes=0-"),
            (
                206,
                vec![
                    ("content-type", "audio/mpeg"),
                    ("content-range", "bytes 0-8/10"),
                ],
                "bytes=0-",
            ),
            (
                206,
                vec![
                    ("content-type", "audio/mpeg"),
                    ("content-range", "bytes 0-9/157286401"),
                ],
                "bytes=0-9",
            ),
            (
                206,
                vec![
                    ("content-type", "audio/mpeg"),
                    ("content-range", "bytes 0-9/10"),
                ],
                "bytes=5-",
            ),
        ] {
            let response = response(status, &headers).await;
            assert!(validate_response(&response, range).is_err(), "{headers:?}");
        }
        let good = response(
            206,
            &[
                ("content-type", "audio/mpeg"),
                ("content-range", "bytes 0-9/10"),
            ],
        )
        .await;
        assert_eq!(validate_response(&good, "bytes=0-").unwrap(), Some(10));
        let bad_mp3 = response(200, &[("content-type", "audio/mpeg")]).await;
        // The valid ID3 prefix is accepted without reading the rest of the file.
        assert!(Opened::new(bad_mp3, "bytes=0-", true).await.is_ok());
    }

    #[tokio::test]
    async fn prepared_capabilities_are_bounded_and_old_urls_expire() {
        let (base, _, _) = fixture().await;
        let player = Player::default();
        let first = player.cloudflare(&base, "", "first").await.unwrap();
        for _ in 0..MAX_PREPARED {
            player.cloudflare(&base, "", "next").await.unwrap();
        }
        assert_eq!(
            player.server().await.unwrap().entries.lock().await.len(),
            MAX_PREPARED
        );
        assert_eq!(reqwest::get(first).await.unwrap().status(), 404);
    }
}
