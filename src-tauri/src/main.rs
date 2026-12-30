#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use cari_core::{self as core, frame, updater, Track};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::Manager;

#[derive(Default)]
struct Downloaded(tokio::sync::Mutex<Option<updater::VerifiedDownload>>);
struct Online {
    art: tokio::sync::Semaphore,
}
impl Default for Online {
    fn default() -> Self {
        Self {
            art: tokio::sync::Semaphore::new(3),
        }
    }
}
fn data_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}
fn cache_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_cache_dir().map_err(|e| e.to_string())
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
    let bytes =
        serde_json::to_vec_pretty(&core::persistent_state(state)).map_err(|e| e.to_string())?;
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
fn online_session(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(cache_path(app)?.join("audius-session"))
}
#[tauri::command]
fn jamendo_available() -> bool {
    core::jamendo::available()
}
#[tauri::command]
async fn jamendo_search(query: String) -> Result<Vec<Track>, String> {
    core::jamendo::search(&query).await
}
#[tauri::command]
async fn jamendo_track(id: String) -> Result<Track, String> {
    core::jamendo::track(&id).await
}
#[tauri::command]
async fn jamendo_prepare(
    player: tauri::State<'_, core::streaming::Player>,
    id: String,
) -> Result<String, String> {
    let url = core::jamendo::stream_url(&id).await?;
    player
        .remote(move |range| {
            let url = url.clone();
            async move { core::jamendo::open_stream(url, &range).await }
        })
        .await
}
#[tauri::command]
async fn audius_trending() -> Result<Vec<Track>, String> {
    core::audius::trending().await
}
#[tauri::command]
async fn audius_search(query: String) -> Result<Vec<Track>, String> {
    core::audius::search(&query).await
}
#[tauri::command]
async fn audius_track(id: String) -> Result<Track, String> {
    core::audius::track(&id).await
}
#[tauri::command]
async fn audius_prepare(
    player: tauri::State<'_, core::streaming::Player>,
    id: String,
) -> Result<String, String> {
    player.audius(&id).await
}
#[tauri::command]
async fn audius_art(
    app: tauri::AppHandle,
    online: tauri::State<'_, Online>,
    url: String,
) -> Result<String, String> {
    let _permit = online
        .art
        .acquire()
        .await
        .map_err(|_| "Session artwork is unavailable.")?;
    core::audius::art(&url, &online_session(&app)?.join("covers")).await
}
#[tauri::command]
async fn cache_cloudflare(
    player: tauri::State<'_, core::streaming::Player>,
    base: String,
    token: String,
    id: String,
) -> Result<String, String> {
    player.cloudflare(&base, &token, &id).await
}
#[tauri::command]
async fn prepare_demo(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let bytes: &[u8] = match name.as_str() {
        "afterglow.wav" => include_bytes!("../../public/audio/afterglow.wav"),
        "blue-hour.wav" => include_bytes!("../../public/audio/blue-hour.wav"),
        "slow-orbit.wav" => include_bytes!("../../public/audio/slow-orbit.wav"),
        "soft-focus.wav" => include_bytes!("../../public/audio/soft-focus.wav"),
        "moonwater.wav" => include_bytes!("../../public/audio/moonwater.wav"),
        "first-light.wav" => include_bytes!("../../public/audio/first-light.wav"),
        _ => return Err("Unknown original Cari session.".into()),
    };
    let dir = cache_path(&app)?.join("audio");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| e.to_string())?;
    let path = dir.join(name);
    if !path.exists() {
        tokio::fs::write(&path, bytes)
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().to_string())
}
#[tauri::command]
async fn import_music(app: tauri::AppHandle, paths: Vec<String>) -> Result<Vec<Track>, String> {
    if paths.len() > 50 {
        return Err("Please import up to 50 files at a time.".into());
    }
    let covers = cache_path(&app)?.join("covers");
    tokio::task::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|path| core::music::read_track(std::path::Path::new(&path), &covers))
            .collect::<Result<Vec<_>, _>>()
    })
    .await
    .map_err(|_| "Music metadata scan stopped unexpectedly.".to_string())?
}
#[tauri::command]
async fn import_folder(
    app: tauri::AppHandle,
    path: String,
) -> Result<core::music::ImportResult, String> {
    if !std::path::Path::new(&path).is_absolute() {
        return Err("Choose an absolute music folder path.".into());
    }
    let covers = cache_path(&app)?.join("covers");
    tokio::task::spawn_blocking(move || {
        core::music::index_folder(std::path::Path::new(&path), &covers)
    })
    .await
    .map_err(|_| "Music folder scan stopped unexpectedly.".to_string())?
}
#[tauri::command]
async fn prepare_local_audio(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let cache = cache_path(&app)?.join("audio");
    tokio::task::spawn_blocking(move || {
        core::music::prepare_local(std::path::Path::new(&path), &cache)
    })
    .await
    .map_err(|_| "Local audio preparation stopped unexpectedly.".to_string())?
}
fn smoke_enabled() -> bool {
    cfg!(feature = "smoke-test") && std::env::args().any(|a| a == "--smoke-test")
}
fn selected_feed(request: Option<String>) -> Result<(String, updater::Policy), String> {
    let request = request.or_else(|| {
        if smoke_enabled() {
            std::env::var("CARI_UPDATE_TEST_FEED").ok()
        } else {
            None
        }
    });
    updater::select_feed(request, smoke_enabled())
}
#[tauri::command]
fn installed_version() -> &'static str {
    core::VERSION
}
#[tauri::command]
async fn check_update(feed: Option<String>) -> Result<core::Update, String> {
    let (feed, policy) = selected_feed(feed)?;
    updater::check(&core::client()?, &feed, &policy)
        .await
        .map(|result| result.0)
}
#[tauri::command]
async fn download_update(
    app: tauri::AppHandle,
    downloaded: tauri::State<'_, Downloaded>,
) -> Result<updater::DownloadSummary, String> {
    let mut slot = downloaded.0.lock().await;
    if let Some(old) = slot.take() {
        let _ = tokio::fs::remove_file(old.path).await;
    }
    let (feed, policy) = selected_feed(None)?;
    let (_, candidate) = updater::check(&core::client()?, &feed, &policy).await?;
    let candidate = candidate.ok_or("There is no newer, verified official update to download.")?;
    let file = updater::download(candidate, &cache_path(&app)?.join("updates"), policy).await?;
    let summary = file.summary();
    *slot = Some(file);
    Ok(summary)
}
#[tauri::command]
async fn download_status(
    downloaded: tauri::State<'_, Downloaded>,
) -> Result<Option<updater::DownloadSummary>, String> {
    Ok(downloaded
        .0
        .lock()
        .await
        .as_ref()
        .map(|file| file.summary()))
}
#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    downloaded: tauri::State<'_, Downloaded>,
) -> Result<(), String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, downloaded);
        Err("In-app installation is supported on Windows only.".into())
    }
    #[cfg(target_os = "windows")]
    {
        let mut slot = downloaded.0.lock().await;
        let file = slot
            .as_ref()
            .ok_or("Download and verify an update before choosing Install & restart.")?;
        if core::version_tuple(&file.version) <= core::version_tuple(core::VERSION) {
            return Err("This update is not newer than the installed Cari.".into());
        }
        updater::verify_file(&file.path, &file.digest)?;
        let current = std::env::current_exe().map_err(|_| "Cannot locate Cari's installation.")?;
        let target = current
            .parent()
            .ok_or("Invalid Cari installation directory.")?;
        let helper = cache_path(&app)?
            .join("updates")
            .join(format!("cari-update-helper-{}.exe", std::process::id()));
        tokio::fs::copy(&current, &helper)
            .await
            .map_err(|_| "Cannot prepare the verified update helper.")?;
        let mut command = std::process::Command::new(helper);
        command
            .arg("--cari-update-helper")
            .arg(&file.path)
            .arg(&file.digest)
            .arg(target);
        if smoke_enabled() {
            command.arg("--smoke-test");
        }
        command
            .spawn()
            .map_err(|_| "Cannot start the update installer helper.")?;
        *slot = None;
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            app.exit(0);
        });
        Ok(())
    }
}
/// No remote URL, frontend path, or downloaded script is executed. The helper
/// receives the already-verified local installer and verifies it a third time.
#[cfg(target_os = "windows")]
fn run_update_helper() -> Option<Result<(), String>> {
    use std::os::windows::process::CommandExt;
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).is_none_or(|arg| arg != "--cari-update-helper") {
        return None;
    }
    Some((|| {
        if args.len() < 5 {
            return Err("Incomplete installer-helper arguments.".into());
        }
        let installer = PathBuf::from(&args[2]);
        let hash = args[3].to_string_lossy();
        let target = PathBuf::from(&args[4]);
        updater::verify_file(&installer, &hash)?;
        std::thread::sleep(std::time::Duration::from_secs(1));
        let result = std::process::Command::new(&installer)
            .arg("/S")
            .raw_arg(format!("/D={}", target.to_string_lossy()))
            .status()
            .map_err(|_| "The Windows setup executable could not start.")?;
        if !result.success() {
            return Err(format!("Windows setup failed with exit status {result}."));
        }
        let mut restart = std::process::Command::new(target.join("cari.exe"));
        if smoke_enabled() {
            restart
                .arg("--smoke-test")
                .env("CARI_SMOKE_PHASE", "updated");
        }
        restart
            .spawn()
            .map_err(|_| "Cari was updated but could not reopen. Start it from the Start menu.")?;
        let _ = std::fs::remove_file(installer);
        Ok(())
    })())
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
fn set_frame(window: tauri::WebviewWindow, background: String) -> Result<(), String> {
    let (r, g, b) = frame::color(&background).ok_or("Unknown background.")?;
    #[cfg(target_os = "windows")]
    frame::set_color(
        window.hwnd().map_err(|e| e.to_string())?.0 as isize,
        (r, g, b),
    );
    window
        .set_background_color(Some(tauri::window::Color(r, g, b, 255)))
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn smoke_config(app: tauri::AppHandle) -> Value {
    json!({"enabled":smoke_enabled(),"version":core::VERSION,"session_directory":if smoke_enabled(){online_session(&app).ok()}else{None},"music_folder":if smoke_enabled(){std::env::var("CARI_MUSIC_TEST_DIR").ok()}else{None},"phase":if smoke_enabled(){std::env::var("CARI_SMOKE_PHASE").unwrap_or_default()}else{String::new()},"feed":if smoke_enabled(){std::env::var("CARI_UPDATE_TEST_FEED").ok()}else{None}})
}
#[tauri::command]
async fn smoke_probe_update(app: tauri::AppHandle, case: String) -> Result<Value, String> {
    if !smoke_enabled()
        || ![
            "wrong-digest",
            "missing-digest",
            "wrong-origin",
            "wrong-redirect",
        ]
        .contains(&case.as_str())
    {
        return Err("Local updater test is disabled.".into());
    }
    let feed = std::env::var("CARI_UPDATE_TEST_FEED").map_err(|_| "No local fixture.")?;
    let (feed, policy) = selected_feed(Some(format!("{}/{case}", feed.trim_end_matches('/'))))?;
    let directory = cache_path(&app)?
        .join("updates")
        .join("negative")
        .join(&case);
    tokio::fs::create_dir_all(&directory)
        .await
        .map_err(|e| e.to_string())?;
    let outcome = async {
        let (_, candidate) = updater::check(&core::client()?, &feed, &policy).await?;
        let file =
            updater::download(candidate.ok_or("No fixture update.")?, &directory, policy).await?;
        Ok::<_, String>(file)
    }
    .await;
    let remaining = std::fs::read_dir(&directory)
        .map(|files| files.count())
        .unwrap_or(0);
    match outcome {
        Err(error) => {
            Ok(json!({"case":case,"refused":true,"remaining_files":remaining,"error":error}))
        }
        Ok(file) => {
            let _ = tokio::fs::remove_file(file.path).await;
            Ok(json!({"case":case,"refused":false,"remaining_files":remaining}))
        }
    }
}
fn proof_path(stage: &str) -> Result<PathBuf, String> {
    let allowed = [
        "setup",
        "ready",
        "home",
        "folder",
        "lyrics",
        "about",
        "cloudflare",
        "audius",
        "update-negative",
        "update-downloaded",
        "install-ready",
        "updated",
        "complete",
        "failure",
    ];
    if !smoke_enabled() || !allowed.contains(&stage) {
        return Err("Local smoke test is not enabled.".into());
    }
    let dir = std::env::var("CARI_PROOF_DIR").map_err(|_| "No smoke proof directory.")?;
    Ok(PathBuf::from(dir).join(stage))
}
#[tauri::command]
async fn smoke_report(stage: String, data: Value) -> Result<(), String> {
    tokio::fs::write(
        proof_path(&stage)?.with_extension("json"),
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
    #[cfg(target_os = "windows")]
    if let Some(result) = run_update_helper() {
        if let Err(error) = result {
            if smoke_enabled() {
                if let Ok(dir) = std::env::var("CARI_PROOF_DIR") {
                    let _ = std::fs::write(
                        PathBuf::from(dir).join("update-install-failed.json"),
                        json!({"error":error}).to_string(),
                    );
                }
            }
        }
        return;
    }
    #[cfg(target_os = "windows")]
    frame::set_app_id();
    let app = tauri::Builder::default()
        .manage(Downloaded::default())
        .manage(Online::default())
        .manage(core::streaming::Player::default())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            // Never restore online media from a previous session, including after a crash.
            let session = online_session(app.handle()).map_err(std::io::Error::other)?;
            if session.exists() {
                std::fs::remove_dir_all(&session)?;
            }
            std::fs::create_dir_all(session)?;
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                let handle = window.hwnd()?.0 as isize;
                frame::set_icons(handle);
                if let Some(color) = frame::color("midnight") {
                    frame::set_color(handle, color);
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            search_tracks,
            jamendo_available,
            jamendo_search,
            jamendo_track,
            jamendo_prepare,
            audius_trending,
            audius_search,
            audius_track,
            audius_prepare,
            audius_art,
            cache_cloudflare,
            prepare_demo,
            import_music,
            import_folder,
            prepare_local_audio,
            installed_version,
            check_update,
            download_update,
            download_status,
            install_update,
            get_lyrics,
            set_mini,
            set_frame,
            smoke_config,
            smoke_probe_update,
            smoke_report,
            smoke_ack
        ])
        .build(tauri::generate_context!())
        .expect("Cari could not start");
    let session = online_session(app.handle()).ok();
    app.run(move |_, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(directory) = &session {
                let _ = std::fs::remove_dir_all(directory);
            }
        }
    });
}
