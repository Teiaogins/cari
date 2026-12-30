//! Local, user-selected music. Files are indexed in place; only the current audio
//! is copied into the bounded playback cache. Covers are resized before caching.
use crate::{cache_key, Track};
use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::Accessor,
};
use serde::Serialize;
use std::{io::Cursor, path::Path};
use walkdir::WalkDir;

const MAX_FILE: u64 = 150 * 1024 * 1024;
pub const MAX_TRACKS: usize = 5000;
#[derive(Serialize)]
pub struct ImportResult {
    pub folder: String,
    pub tracks: Vec<Track>,
    pub skipped: usize,
    pub truncated: bool,
}
pub fn supported(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| {
            [
                "mp3", "wav", "ogg", "m4a", "flac", "aac", "aiff", "aif", "opus",
            ]
            .contains(&ext.to_ascii_lowercase().as_str())
        })
}
pub fn file_key(path: &Path, metadata: &std::fs::Metadata) -> String {
    cache_key(&format!(
        "{}|{}|{:?}",
        path.to_string_lossy(),
        metadata.len(),
        metadata.modified().ok()
    ))
}
fn cover(bytes: &[u8], directory: &Path, key: &str) -> Option<String> {
    if bytes.len() > 5 * 1024 * 1024 {
        return None;
    }
    let path = directory.join(format!("{key}.jpg"));
    if path.exists() {
        return Some(path.to_string_lossy().to_string());
    }
    let reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let (width, height) = reader.into_dimensions().ok()?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 16_777_216 {
        return None;
    }
    let resized = image::load_from_memory(bytes)
        .ok()?
        .thumbnail(512, 512)
        .to_rgb8();
    std::fs::create_dir_all(directory).ok()?;
    resized
        .save_with_format(&path, image::ImageFormat::Jpeg)
        .ok()?;
    Some(path.to_string_lossy().to_string())
}
pub fn read_track(path: &Path, covers: &Path) -> Result<Track, String> {
    if !supported(path) {
        return Err("Unsupported music format.".into());
    }
    let path = path
        .canonicalize()
        .map_err(|_| "This music file no longer exists.")?;
    let metadata = path.metadata().map_err(|_| "Cannot read the music file.")?;
    if !metadata.is_file() || metadata.len() > MAX_FILE {
        return Err("Each audio file must be a regular file of at most 150 MB.".into());
    }
    let tagged = Probe::open(&path)
        .map_err(|_| "Cannot open this music file.")?
        .read()
        .map_err(|_| "This file has invalid or unsupported audio metadata.")?;
    let key = file_key(&path, &metadata);
    let title = tagged
        .tags()
        .iter()
        .find_map(|t| t.title().map(|v| v.to_string()))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            path.file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string()
        });
    let artist = tagged
        .tags()
        .iter()
        .find_map(|t| t.artist().map(|v| v.to_string()))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Unknown artist".into());
    let album = tagged
        .tags()
        .iter()
        .find_map(|t| t.album().map(|v| v.to_string()));
    let cover_url = tagged
        .tags()
        .iter()
        .flat_map(|t| t.pictures())
        .find_map(|p| cover(p.data(), covers, &key));
    Ok(Track {
        id: format!("local-{key}"),
        title,
        artist,
        album,
        duration_ms: Some(
            tagged
                .properties()
                .duration()
                .as_millis()
                .min(u128::from(u64::MAX)) as u64,
        ),
        mime: None,
        cover_url,
        license_url: None,
        source: "local".into(),
        url: path.to_string_lossy().to_string(),
    })
}
pub fn index_folder(folder: &Path, covers: &Path) -> Result<ImportResult, String> {
    let folder = folder
        .canonicalize()
        .map_err(|_| "Choose an existing music folder.")?;
    if !folder.is_dir() {
        return Err("Choose a folder, not a file.".into());
    }
    let mut tracks = Vec::new();
    let mut skipped = 0;
    let mut truncated = false;
    for entry in WalkDir::new(&folder)
        .follow_links(false)
        .max_depth(16)
        .into_iter()
        .filter_entry(|e| !e.file_name().to_string_lossy().starts_with('.') || e.depth() == 0)
    {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        if !entry.file_type().is_file() || !supported(entry.path()) {
            continue;
        }
        if tracks.len() >= MAX_TRACKS {
            truncated = true;
            break;
        }
        match read_track(entry.path(), covers) {
            Ok(track) => tracks.push(track),
            Err(_) => skipped += 1,
        }
    }
    tracks.sort_by_cached_key(|t| {
        (
            t.artist.to_lowercase(),
            t.album.clone().unwrap_or_default().to_lowercase(),
            t.title.to_lowercase(),
        )
    });
    Ok(ImportResult {
        folder: folder.to_string_lossy().to_string(),
        tracks,
        skipped,
        truncated,
    })
}
pub fn prepare_local(path: &Path, cache: &Path) -> Result<String, String> {
    if !path.is_absolute() || !supported(path) {
        return Err("This is not an indexed music file.".into());
    }
    let path = path
        .canonicalize()
        .map_err(|_| "The music file was moved or deleted. Rescan its folder.")?;
    let metadata = path.metadata().map_err(|_| "Cannot read the music file.")?;
    if !metadata.is_file() || metadata.len() > MAX_FILE {
        return Err("This audio file is unsupported or exceeds 150 MB.".into());
    }
    std::fs::create_dir_all(cache).map_err(|_| "Cannot create the audio cache.")?;
    let extension = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let destination = cache.join(format!("{}.{}", file_key(&path, &metadata), extension));
    if !destination.exists() {
        std::fs::copy(&path, &destination)
            .map_err(|_| "Cannot prepare the local music file. Check available disk space.")?;
    }
    prune_cache(cache, &destination, 512 * 1024 * 1024);
    Ok(destination.to_string_lossy().to_string())
}
pub fn prune_cache(directory: &Path, keep: &Path, limit: u64) {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    let mut files: Vec<_> = entries
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            if !m.is_file() || e.path().extension().is_some_and(|x| x == "part") {
                return None;
            }
            Some((e.path(), m.len(), m.modified().ok()))
        })
        .collect();
    let mut size: u64 = files.iter().map(|f| f.1).sum();
    files.sort_by_key(|f| f.2);
    for (path, length, _) in files {
        if size <= limit {
            break;
        }
        if path != keep && std::fs::remove_file(path).is_ok() {
            size = size.saturating_sub(length);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_embedded_title_artist_album_and_cover() {
        fn frame(id: &[u8], body: &[u8]) -> Vec<u8> {
            [id, &(body.len() as u32).to_be_bytes(), &[0, 0], body].concat()
        }
        let mut frames = Vec::new();
        for (id, text) in [
            (b"TIT2", "Midnight windows"),
            (b"TPE1", "Cari fixture artist"),
            (b"TALB", "Own music fixture"),
        ] {
            frames.extend(frame(id, &[&[0u8], text.as_bytes()].concat()));
        }
        frames.extend(frame(
            b"APIC",
            &[
                b"\0image/png\0\x03\0".as_slice(),
                include_bytes!("../icons/icon.png"),
            ]
            .concat(),
        ));
        let n = frames.len();
        let id3 = [
            b"ID3\x03\0\0".as_slice(),
            &[
                (n >> 21) as u8 & 127,
                (n >> 14) as u8 & 127,
                (n >> 7) as u8 & 127,
                n as u8 & 127,
            ],
            &frames,
        ]
        .concat();
        let mut wav = include_bytes!("../../public/audio/afterglow.wav").to_vec();
        wav.extend(b"id3 ");
        wav.extend((id3.len() as u32).to_le_bytes());
        wav.extend(&id3);
        if id3.len() % 2 != 0 {
            wav.push(0);
        }
        let length = (wav.len() - 8) as u32;
        wav[4..8].copy_from_slice(&length.to_le_bytes());
        let dir = std::env::temp_dir().join(format!("cari-tags-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("not-the-title.wav");
        std::fs::write(&file, wav).unwrap();
        let track = read_track(&file, &dir.join("covers")).unwrap();
        assert_eq!(track.title, "Midnight windows");
        assert_eq!(track.artist, "Cari fixture artist");
        assert_eq!(track.album.as_deref(), Some("Own music fixture"));
        assert!(Path::new(track.cover_url.as_deref().unwrap()).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn supported_formats_do_not_allow_arbitrary_files() {
        assert!(supported(Path::new("track.FLAC")));
        assert!(!supported(Path::new("secret.txt")));
        assert!(!supported(Path::new("music.mp3.exe")));
    }
    #[test]
    fn reads_original_wav_properties_and_resizes_own_art() {
        let dir = std::env::temp_dir().join(format!("cari-metadata-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let wav = dir.join("Original session.wav");
        std::fs::write(&wav, include_bytes!("../../public/audio/afterglow.wav")).unwrap();
        let t = read_track(&wav, &dir.join("covers")).unwrap();
        assert_eq!(t.title, "Original session");
        assert_eq!(t.duration_ms, Some(24000));
        let art = cover(
            include_bytes!("../icons/icon.png"),
            &dir.join("covers"),
            "own-art",
        )
        .unwrap();
        let image = image::open(art).unwrap();
        assert!(image.width() <= 512 && image.height() <= 512);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn folder_scan_is_recursive_and_skips_invalid_music() {
        let dir = std::env::temp_dir().join(format!("cari-folder-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("nested")).unwrap();
        std::fs::write(
            dir.join("nested/song.wav"),
            include_bytes!("../../public/audio/afterglow.wav"),
        )
        .unwrap();
        std::fs::write(dir.join("bad.mp3"), "not audio").unwrap();
        std::fs::write(dir.join("notes.txt"), "not music").unwrap();
        let result = index_folder(&dir, &dir.join("covers")).unwrap();
        assert_eq!(result.tracks.len(), 1);
        assert_eq!(result.skipped, 1);
        let audio = prepare_local(Path::new(&result.tracks[0].url), &dir.join("cache")).unwrap();
        assert!(Path::new(&audio).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
