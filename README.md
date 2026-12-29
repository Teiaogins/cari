# Cari

A new Windows music player in **Rust + Tauri 2**, with an original, calm interface
inspired by Aeri's public screenshots. No Aeri source code or assets are used.
GPL-3.0. Private development repository; **nothing in CI publishes a release**.

## What works in this preview

- Home, search, local library, playlists, queue/reordering, seek, shuffle/repeat,
  volume, first-run background choice, optional ambient motion and mini player.
- Six original 24-second instrumental sessions bundled for signed-out/offline playback.
- Import MP3, WAV, FLAC, OGG, AAC and M4A files (codec support depends on WebView2).
  Imports are copied into Cari's app-data directory; filenames become titles.
- YouTube / YouTube Music public search and links → **official embedded player**.
- Spotify track links → public metadata → YouTube search; free-text searches are
  YouTube matches, **not a signed-out Spotify catalog API**.
- Deezer public metadata search / track links → candidate YouTube matches.
  Match title/artist may differ; review results. No Spotify/Deezer audio is decrypted.
- Your own Cloudflare catalog through the open Cari source v1 protocol.
- LRCLIB lyrics where available; local LRC import; timed lyrics seek.
  No request goes to Aeri's lyrics service.
- 10-band Web Audio EQ for local and Cloudflare audio (not the embedded player).
- Automatic official-release check **every 180,000ms**, plus Settings → About →
  Check for updates. Available updates open Cari's own release page; installer
  installation is manual, never silent or automatic.

## Honest source and distribution limits

**Cari itself contains no ads and needs no Cari account. YouTube may still show ads,
ask for sign-in, block an embed, or reject this environment. Ad-free, signed-out
YouTube playback is not guaranteed.** There is no ad blocker, extraction, DRM
removal, signature deciphering, private Spotify/Deezer playback, or login bypass.
Public metadata endpoints can change or rate-limit; errors are displayed plainly.

The repository remains **private**, so outsiders cannot fetch its official
GitHub releases signed out. No token is bundled. Update behavior is exercised
against a loopback stand-in feed in the explicit local smoke test, not described
as a published release. A fixture update does not correspond to a downloadable file.
Installer binaries are **unsigned**, so SmartScreen can warn. No code-signing key
or updater signing key has been configured. Website work comes later.

## Run and check

Requirements: Node 22, stable Rust, Windows 10/11 with Microsoft C++ Build Tools
and WebView2. Linux development additionally needs Tauri's WebKitGTK 4.1 packages.

```sh
npm ci
npm run dev                 # browser UI preview; native sources require the app
npm run tauri dev           # native desktop development
npm run build
npm test
npx playwright install chromium
npm run test:e2e
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features
cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features -- -D warnings
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
npm run tauri build         # Windows: portable executable and NSIS setup .exe
```

GitHub Actions runs browser tests, Rust tests and lint, compiles the Windows .exe,
and launches the real executable on Windows. `Cari-Windows-x64` includes:
the portable executable, installer, desktop screenshots, signed-out demo playback
JSON and the **separate, truthful YouTube probe outcome**. It does not treat a
blocked YouTube embed as proof of working playback. Artifacts expire after 30 days.
The Windows smoke test uses an isolated empty app profile, no browser cookies,
no credentials, a local release stand-in and visible app controls.

## Data and connection security

- Library/settings: `%APPDATA%/com.cari.player/library.json`, atomically replaced;
  corrupt JSON is preserved as a `.corrupt` backup.
- Imported music: app-data `audio/`; Cloudflare downloads: app-cache `audio/`.
  Each track is capped at 150 MB. Cache files remain on disk; no automatic quota
  management yet. Removing a library entry does **not** delete the imported copy.
- Cloudflare token is **memory-only**, lost on restart; no token in a URL or state.
  Native requests attach Bearer authorization. Redirects are refused so a source
  cannot redirect the token to another server. Artwork URLs never receive it.
- HTTPS only for source URLs except loopback HTTP for tests. Remote iframe pages
  have no Tauri capabilities. No arbitrary shell command or remote updater execution.
- No analytics. Public source queries and optional lyrics go to those services;
  remote cover images are fetched directly without the Cloudflare token.

## Cloudflare source protocol v1

See `cloudflare-source/` for the separately developed companion.

```text
GET {base}/cari.json       -> {"name":"My music","version":1}
GET {base}/tracks?q=&cursor=
                          -> {"tracks":[{"id":"…","title":"…","artist":"…",
                              "album":null,"duration_ms":null,"mime":"audio/mpeg",
                              "cover_url":null}],"cursor":null}
GET {base}/audio/{id}      -> audio file; HTTP Range support
```

Unknown fields are null. Empty `q` lists all tracks. Optional
`Authorization: Bearer <token>` on all three; wrong/missing required token → 401.
Cari follows cursors with bounds (20 pages / 2,000 tracks). Native audio download
uses `Range: bytes=0-`, then the local WebView asset protocol handles seeking.
This preview downloads a full track before playback; it is not low-latency
remote streaming. IDs are URL-encoded, never used as local paths.

## Original assets and contributions

All session compositions, SVG covers and the waveform icon are new Cari work.
Rebuild them with `uv run --with pillow python tools/generate_assets.py`.
Manrope is bundled through Fontsource under its SIL Open Font License.
Dependency licenses remain with their respective owners; see `THIRD_PARTY.md`.
See `DESIGN.md` for visual direction and `CONTRIBUTING.md` for development rules.
