#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use cari_core::{self as core, Track};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::Manager;

fn data_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}
#[tauri::command]
async fn load_state(app: tauri::AppHandle) -> Result<Value, String> {
    let path = data_path(&app)?.join("library.json");
    if !path.exists() {
        return Ok(Value::Null);
    }
    let bytes = tokio::fs::read(&path).await.map_err(|e| e.to_string())?;
    match serde_json::from_slice(&bytes) {
        Ok(v) => Ok(v),
        Err(_) => {
            let backup = path.with_extension(format!(
                "{}.corrupt",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs()
            ));
            tokio::fs::rename(path, backup)
                .await
                .map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
    }
}
#[tauri::command]
async fn save_state(app: tauri::AppHandle, state: Value) -> Result<(), String> {
    if state["version"] != 1 {
        return Err("Unknown library format.".into());
    }
    let bytes = serde_json::to_vec_pretty(&state).map_err(|e| e.to_string())?;
    if bytes.len() > 5 * 1024 * 1024 {
        return Err("The library exceeds 5 MB. Remove some saved items.".into());
    }
    let dir = data_path(&app)?;
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| e.to_string())?;
    let temp = dir.join("library.json.tmp");
    tokio::fs::write(&temp, bytes)
        .await
        .map_err(|e| e.to_string())?;
    tokio::fs::rename(temp, dir.join("library.json"))
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn search_tracks(
    provider: String,
    query: String,
    base: String,
    token: String,
) -> Result<Vec<Track>, String> {
    core::search(&core::client()?, &provider, &query, &base, &token).await
}
#[tauri::command]
async fn cache_cloudflare(
    app: tauri::AppHandle,
    base: String,
    token: String,
    id: String,
) -> Result<String, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("audio");
    core::cache_audio(&core::client()?, &base, &token, &id, &dir).await
}
#[tauri::command]
async fn import_music(app: tauri::AppHandle, paths: Vec<String>) -> Result<Vec<Track>, String> {
    if paths.len() > 50 {
        return Err("Please import up to 50 files at a time.".into());
    }
    let dir = data_path(&app)?.join("audio");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| e.to_string())?;
    let mut tracks = Vec::new();
    for path in paths {
        let path = PathBuf::from(path);
        if !path.is_absolute() {
            return Err("Only files selected from your PC can be imported.".into());
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        if !["mp3", "wav", "ogg", "m4a", "flac", "aac"].contains(&ext.as_str()) {
            return Err("Unsupported audio extension.".into());
        }
        let meta = tokio::fs::metadata(&path)
            .await
            .map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.len() > 150 * 1024 * 1024 {
            return Err("Each audio file must be a regular file, at most 150 MB.".into());
        }
        let key = core::cache_key(&format!("{}|{}", path.to_string_lossy(), meta.len()));
        let destination = dir.join(format!("{key}.{ext}"));
        tokio::fs::copy(&path, &destination)
            .await
            .map_err(|e| e.to_string())?;
        tracks.push(Track {
            id: format!("local-{key}"),
            title: path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string(),
            artist: "On this PC".into(),
            album: None,
            duration_ms: None,
            mime: None,
            cover_url: None,
            source: "local".into(),
            url: destination.to_string_lossy().to_string(),
            video_id: None,
        });
    }
    Ok(tracks)
}
fn smoke_enabled() -> bool {
    std::env::args().any(|a| a == "--smoke-test")
}
#[tauri::command]
async fn check_update(feed: Option<String>) -> Result<core::Update, String> {
    let feed = match feed {
        Some(u) if smoke_enabled() => {
            let parsed = url::Url::parse(&u).map_err(|e| e.to_string())?;
            if parsed.scheme() != "http"
                || !matches!(parsed.host_str(), Some("127.0.0.1" | "localhost"))
            {
                return Err("Test update feeds must be loopback HTTP.".into());
            }
            u
        }
        Some(_) => {
            return Err(
                "Custom update feeds are only allowed in the explicit local smoke test.".into(),
            )
        }
        None => core::OFFICIAL_FEED.into(),
    };
    core::check_update(&core::client()?, &feed).await
}
#[tauri::command]
async fn get_lyrics(title: String, artist: String) -> Result<Value, String> {
    core::lyrics(&core::client()?, &title, &artist).await
}
#[tauri::command]
fn set_mini(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    if enabled {
        window
            .set_min_size(Some(tauri::LogicalSize::new(360., 90.)))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::LogicalSize::new(430., 100.))
            .map_err(|e| e.to_string())?;
    } else {
        window
            .set_size(tauri::LogicalSize::new(1280., 850.))
            .map_err(|e| e.to_string())?;
        window
            .set_min_size(Some(tauri::LogicalSize::new(760., 600.)))
            .map_err(|e| e.to_string())?;
    }
    window.set_always_on_top(enabled).map_err(|e| e.to_string())
}
#[tauri::command]
fn smoke_config() -> Value {
    json!({"enabled":smoke_enabled(),"feed":if smoke_enabled(){std::env::var("CARI_UPDATE_TEST_FEED").ok()}else{None}})
}
fn proof_path(stage: &str) -> Result<PathBuf, String> {
    if !smoke_enabled()
        || !["home", "lyrics", "about", "youtube", "complete", "failure"].contains(&stage)
    {
        return Err("Local smoke test is not enabled.".into());
    }
    let dir = std::env::var("CARI_PROOF_DIR").map_err(|_| "No smoke proof directory.")?;
    Ok(PathBuf::from(dir).join(stage))
}
#[tauri::command]
async fn smoke_report(stage: String, data: Value) -> Result<(), String> {
    let path = proof_path(&stage)?.with_extension("json");
    tokio::fs::write(
        path,
        serde_json::to_vec_pretty(&data).map_err(|e| e.to_string())?,
    )
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
fn smoke_ack(stage: String) -> Result<bool, String> {
    Ok(proof_path(&stage)?.with_extension("ack").exists())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            search_tracks,
            cache_cloudflare,
            import_music,
            check_update,
            get_lyrics,
            set_mini,
            smoke_config,
            smoke_report,
            smoke_ack
        ])
        .run(tauri::generate_context!())
        .expect("Cari could not start");
}
