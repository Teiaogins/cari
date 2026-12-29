//! One verification boundary for Cari updates. Trust anchor: Cari's official
//! GitHub account over TLS + its API-provided SHA-256 asset digest. This is not
//! an independent signing key and cannot defend a compromised GitHub account.
use crate::{version_tuple, Update, VERSION};
use futures_util::StreamExt;
use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::io::AsyncWriteExt;
use url::Url;

const MAX_INSTALLER: u64 = 256 * 1024 * 1024;
#[derive(Clone, Debug)]
pub enum Policy {
    Official,
    #[cfg(any(test, feature = "smoke-test"))]
    Fixture {
        origin: String,
    },
}
pub fn select_feed(
    request: Option<String>,
    smoke_enabled: bool,
) -> Result<(String, Policy), String> {
    if let Some(feed) = request {
        #[cfg(feature = "smoke-test")]
        if smoke_enabled {
            let url = Url::parse(&feed).map_err(|_| "Invalid local test feed.")?;
            if url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
                && credentials_absent(&url)
            {
                return Ok((
                    feed,
                    Policy::Fixture {
                        origin: url.origin().ascii_serialization(),
                    },
                ));
            }
        }
        let _ = (feed, smoke_enabled);
        return Err("Custom update feeds are not available in a normal Cari build.".into());
    }
    Ok((crate::OFFICIAL_FEED.into(), Policy::Official))
}
#[derive(Debug)]
pub struct Candidate {
    pub version: String,
    pub url: String,
    pub digest: String,
}
#[derive(Debug)]
pub struct VerifiedDownload {
    pub path: PathBuf,
    pub version: String,
    pub digest: String,
    pub bytes: u64,
}
#[derive(Debug, Serialize)]
pub struct DownloadSummary {
    pub version: String,
    pub sha256: String,
    pub bytes: u64,
}
impl VerifiedDownload {
    pub fn summary(&self) -> DownloadSummary {
        DownloadSummary {
            version: self.version.clone(),
            sha256: self.digest.clone(),
            bytes: self.bytes,
        }
    }
}
fn digest(value: &str) -> Result<String, String> {
    let hash = value
        .strip_prefix("sha256:")
        .ok_or("The official release is missing a SHA-256 digest. Installation refused.")?;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("The release has an invalid SHA-256 digest. Installation refused.".into());
    }
    Ok(hash.to_ascii_lowercase())
}
fn credentials_absent(url: &Url) -> bool {
    url.username().is_empty() && url.password().is_none() && url.fragment().is_none()
}
pub fn allowed_download(url: &Url, policy: &Policy, redirect: bool) -> bool {
    if !credentials_absent(url) {
        return false;
    }
    #[cfg(any(test, feature = "smoke-test"))]
    if let Policy::Fixture { origin } = policy {
        return url.scheme() == "http"
            && url.origin().ascii_serialization() == *origin
            && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
            && url.path().starts_with("/updates/");
    }
    let _ = policy;
    if url.scheme() != "https" || url.port_or_known_default() != Some(443) {
        return false;
    }
    match url.host_str() {
        Some("github.com") => {
            url.path().starts_with("/Teiaogins/cari/releases/download/") && url.query().is_none()
        }
        Some(
            "release-assets.githubusercontent.com"
            | "objects.githubusercontent.com"
            | "github-releases.githubusercontent.com",
        ) => redirect,
        _ => false,
    }
}
pub fn parse_release(
    value: &Value,
    installed: &str,
    policy: &Policy,
) -> Result<(Update, Option<Candidate>), String> {
    let tag = value["tag_name"]
        .as_str()
        .ok_or("The release has no version.")?;
    let version =
        version_tuple(tag).ok_or("Only stable semantic-version updates are supported.")?;
    let current = version_tuple(installed).ok_or("Invalid installed version.")?;
    if value["draft"] == true || value["prerelease"] == true {
        return Err("Draft and prerelease updates are refused.".into());
    }
    if version <= current {
        return Ok((
            Update {
                status: "current".into(),
                version: installed.into(),
                url: None,
                message: "You're on the latest official Cari version.".into(),
            },
            None,
        ));
    }
    let release_url = value["html_url"]
        .as_str()
        .ok_or("The release has no URL.")?;
    let url = Url::parse(release_url).map_err(|_| "Invalid release URL.")?;
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || url.host_str() != Some("github.com")
        || !credentials_absent(&url)
        || !url.path().starts_with("/Teiaogins/cari/releases/tag/")
        || url.query().is_some()
    {
        return Err("Refusing an update outside Cari's official GitHub releases.".into());
    }
    let asset = value["assets"]
        .as_array()
        .and_then(|assets| {
            assets.iter().find(|asset| {
                asset["name"].as_str().is_some_and(|name| {
                    name.ends_with("-setup.exe") || name.ends_with("_setup.exe")
                })
            })
        })
        .ok_or("The release has no supported Windows setup installer.")?;
    let download = asset["browser_download_url"]
        .as_str()
        .ok_or("The installer has no download URL.")?;
    let asset_url = Url::parse(download).map_err(|_| "Invalid installer URL.")?;
    if !allowed_download(&asset_url, policy, false) {
        return Err("Refusing an installer outside the allowed GitHub release origin.".into());
    }
    let hash = digest(asset["digest"].as_str().unwrap_or(""))?;
    let version = tag.trim_start_matches('v').to_string();
    Ok((Update { status: "available".into(), version: version.clone(), url: Some(url.to_string()), message: "Download inside Cari, verify against the official release's SHA-256, then choose Install & restart. The installer is unsigned; Windows may warn.".into() },
        Some(Candidate { version, url: asset_url.to_string(), digest: hash })))
}
pub async fn check(
    client: &Client,
    feed: &str,
    policy: &Policy,
) -> Result<(Update, Option<Candidate>), String> {
    let response = client
        .get(feed)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "The official update feed could not be reached.")?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok((Update { status: "private".into(), version: VERSION.into(), url: None, message: "Cari is private or has no official release yet. Signed-out updates are unavailable; no token is bundled.".into() }, None));
    }
    parse_release(&crate::json(response).await?, VERSION, policy)
}
/// Used after download, immediately before installation, and again by the
/// detached installer helper. A mismatch removes the suspect file.
pub fn verify_file(path: &Path, expected: &str) -> Result<u64, String> {
    let result = (|| {
        if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Missing or invalid update digest. Installation refused.".to_string());
        }
        let mut file = std::fs::File::open(path)
            .map_err(|_| "The verified installer is missing.".to_string())?;
        let length = file
            .metadata()
            .map_err(|_| "Installer metadata could not be read.".to_string())?
            .len();
        if !(1024..=MAX_INSTALLER).contains(&length) {
            return Err("Invalid installer size.".into());
        }
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 64 * 1024];
        let mut first = true;
        loop {
            let count = file
                .read(&mut buffer)
                .map_err(|_| "Installer verification failed while reading.".to_string())?;
            if count == 0 {
                break;
            }
            if first {
                if count < 2 || &buffer[..2] != b"MZ" {
                    return Err("The update is not a Windows executable.".into());
                }
                first = false;
            }
            hash.update(&buffer[..count]);
        }
        if format!("{:x}", hash.finalize()) != expected.to_ascii_lowercase() {
            return Err("SHA-256 mismatch. The update was deleted and will not run.".into());
        }
        Ok(length)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(path);
    }
    result
}
pub async fn download(
    candidate: Candidate,
    directory: &Path,
    policy: Policy,
) -> Result<VerifiedDownload, String> {
    if version_tuple(&candidate.version).ok_or("Invalid update version.")?
        <= version_tuple(VERSION).ok_or("Invalid installed version.")?
    {
        return Err("Only versions newer than the installed Cari can be downloaded.".into());
    }
    let url = Url::parse(&candidate.url).map_err(|_| "Invalid update URL.")?;
    if !allowed_download(&url, &policy, false) {
        return Err("The installer download origin was refused.".into());
    }
    let redirect_policy = policy.clone();
    let client = Client::builder()
        .user_agent(format!("Cari/{VERSION}"))
        .timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= 5
                || !allowed_download(attempt.url(), &redirect_policy, true)
            {
                attempt.error("Update redirect left the allowed GitHub asset origins")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| "The secure update downloader could not start.")?;
    tokio::fs::create_dir_all(directory)
        .await
        .map_err(|_| "Cannot create the update cache.")?;
    let path = directory.join(format!("Cari-{}-setup.exe", candidate.version));
    let partial = path.with_extension("exe.part");
    let result = async {
        let response = client
            .get(url)
            .send()
            .await
            .map_err(|_| "The update download or redirect origin was refused.")?;
        if !response.status().is_success() || !allowed_download(response.url(), &policy, true) {
            return Err(
                "The installer response came from an invalid origin or failed.".to_string(),
            );
        }
        if response
            .content_length()
            .is_some_and(|length| length > MAX_INSTALLER)
        {
            return Err("The update exceeds 256 MB.".into());
        }
        let mut file = tokio::fs::File::create(&partial)
            .await
            .map_err(|_| "Cannot write the update cache.")?;
        let mut stream = response.bytes_stream();
        let mut count = 0u64;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| "The update download was interrupted.")?;
            count += chunk.len() as u64;
            if count > MAX_INSTALLER {
                return Err("The update exceeds 256 MB.".to_string());
            }
            file.write_all(&chunk)
                .await
                .map_err(|_| "Cannot write the update download.")?;
        }
        file.flush()
            .await
            .map_err(|_| "Cannot finish the update download.")?;
        drop(file);
        let bytes = verify_file(&partial, &candidate.digest)?;
        tokio::fs::rename(&partial, &path)
            .await
            .map_err(|_| "Cannot finalize the verified update.")?;
        Ok(VerifiedDownload {
            path: path.clone(),
            version: candidate.version,
            digest: candidate.digest,
            bytes,
        })
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&partial).await;
        let _ = tokio::fs::remove_file(&path).await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(not(feature = "smoke-test"))]
    #[test]
    fn normal_build_cannot_activate_a_fixture_even_with_smoke_input() {
        for flag in [false, true] {
            assert!(select_feed(Some("http://127.0.0.1:18379/latest".into()), flag).is_err());
            assert_eq!(select_feed(None, flag).unwrap().0, crate::OFFICIAL_FEED);
        }
    }
    use std::io::Write;
    fn release() -> Value {
        serde_json::json!({"tag_name":"v9.9.9","draft":false,"prerelease":false,"html_url":"https://github.com/Teiaogins/cari/releases/tag/v9.9.9","assets":[{"name":"Cari_9.9.9_x64-setup.exe","browser_download_url":"https://github.com/Teiaogins/cari/releases/download/v9.9.9/Cari_9.9.9_x64-setup.exe","digest":format!("sha256:{}","a".repeat(64))}]})
    }
    #[test]
    fn only_new_stable_versions_are_offered() {
        assert!(parse_release(&release(), "9.9.9", &Policy::Official)
            .unwrap()
            .1
            .is_none());
        let mut v = release();
        v["prerelease"] = true.into();
        assert!(parse_release(&v, "0.1.0", &Policy::Official).is_err());
    }
    #[test]
    fn missing_digest_and_wrong_origin_are_refused() {
        let mut v = release();
        v["assets"][0]["digest"] = Value::Null;
        assert!(parse_release(&v, "0.1.0", &Policy::Official)
            .unwrap_err()
            .contains("digest"));
        let mut v = release();
        v["assets"][0]["browser_download_url"] = "https://evil.test/Cari-setup.exe".into();
        assert!(parse_release(&v, "0.1.0", &Policy::Official).is_err());
    }
    #[test]
    fn redirects_must_stay_on_documented_https_github_asset_hosts() {
        for allowed in [
            "https://release-assets.githubusercontent.com/a?token=delivery",
            "https://objects.githubusercontent.com/a",
        ] {
            assert!(allowed_download(
                &Url::parse(allowed).unwrap(),
                &Policy::Official,
                true
            ));
            assert!(!allowed_download(
                &Url::parse(allowed).unwrap(),
                &Policy::Official,
                false
            ));
        }
        for bad in [
            "http://release-assets.githubusercontent.com/a",
            "https://release-assets.githubusercontent.com.evil.test/a",
            "https://user@objects.githubusercontent.com/a",
            "https://github.com/Other/cari/releases/download/v1/a.exe",
        ] {
            assert!(!allowed_download(
                &Url::parse(bad).unwrap(),
                &Policy::Official,
                true
            ));
        }
    }
    #[test]
    fn mismatch_deletes_the_file_and_good_digest_verifies() {
        let path = std::env::temp_dir().join(format!("cari-update-{}.exe", std::process::id()));
        let mut bytes = vec![0u8; 2048];
        bytes[..2].copy_from_slice(b"MZ");
        std::fs::write(&path, &bytes).unwrap();
        let good = format!("{:x}", Sha256::digest(&bytes));
        assert_eq!(verify_file(&path, &good).unwrap(), 2048);
        assert!(verify_file(&path, &"0".repeat(64)).is_err());
        assert!(!path.exists());
    }
    #[tokio::test]
    async fn loopback_download_is_verified_and_mismatch_is_removed() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let mut bytes = vec![0u8; 2048];
        bytes[..2].copy_from_slice(b"MZ");
        let hash = format!("{:x}", Sha256::digest(&bytes));
        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let _ = socket.read(&mut buf);
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bytes.len()
                )
                .unwrap();
                socket.write_all(&bytes).unwrap();
            }
        });
        let dir = std::env::temp_dir().join(format!("cari-update-download-{}", std::process::id()));
        let origin = format!("http://{address}");
        let candidate = Candidate {
            version: "9.9.9".into(),
            url: format!("{origin}/updates/good.exe"),
            digest: hash,
        };
        let downloaded = download(
            candidate,
            &dir,
            Policy::Fixture {
                origin: origin.clone(),
            },
        )
        .await
        .unwrap();
        assert!(downloaded.path.exists());
        let bad = Candidate {
            version: "9.9.8".into(),
            url: format!("{origin}/updates/bad.exe"),
            digest: "0".repeat(64),
        };
        assert!(download(bad, &dir, Policy::Fixture { origin })
            .await
            .is_err());
        assert!(!dir.join("Cari-9.9.8-setup.exe.part").exists());
        assert!(!dir.join("Cari-9.9.8-setup.exe").exists());
        server.join().unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }
}
