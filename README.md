# Cari

A Windows music player in **Rust + Tauri 2**, with all-new code and artwork
inspired by Aeri's public screenshots. GPL-3.0. The repository stays private;
**CI does not publish releases**. The download website comes later.

## Listen, without an account or ads

- Your music folders: recursive indexing, title/artist/album/duration and embedded
  cover tags, instant accent-insensitive search, add files and rescan folder.
  Originals stay where they are. Six original 24-second Cari sessions are included.
- Your Cloudflare library, using Cari's open source-v1 protocol below.
- Audius trending, debounced search, artist/cover credits and signed-out public
  streaming through the same player, queue, seek, EQ and lyrics engine. Gated,
  restricted and non-streamable tracks are filtered; there is no fallback or bypass.
- Home, library, local playlists, reorderable queue, seek, repeat/shuffle, volume,
  mini player, lyrics and local LRC, 10-band EQ on **every** source.
- First-run folder and optional Cloudflare setup, three backdrops, inexpensive
  transform-only ambient motion, reduced-motion support and keyboard controls.
- Official update checks every **3 minutes**, plus Settings → About → Check for
  updates. Download and SHA-256 verification happen in Cari. A **separate
  Install & restart click** runs setup and reopens the app.

Cari has no advertising, account or tracking.
Only add audio you own or have permission to use. LRCLIB supplies optional
lyrics; Cari never uses Aeri's lyrics service.

Audius uses no API key, login or cookies in Cari. Its API and content nodes see
your music requests. Read the [Audius Privacy Policy](https://audius.co/legal/privacy-policy)
and [API Terms](https://audius.co/documents/ApiTerms.pdf), also linked in setup and
Settings → About. Audius audio, artwork and metadata last only for the current
session. No downloads or offline Audius songs. Saved songs/playlists keep only
track IDs, then reload details online when shown or played (20 saved IDs per
explicit detail-load batch). Rate limits (429) and offline failures are visible.

## Run and check

Requirements: Node 22, stable Rust (1.88+), Windows 10/11 with C++ Build Tools and
WebView2. Linux development additionally needs Tauri's WebKitGTK 4.1 packages.

```sh
npm ci
npm run dev                     # browser UI preview
npm run tauri dev               # actual native desktop app
npm run format:check
npm run build && npm test
npx playwright install chromium
npm run test:e2e
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features
cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features -- -D warnings
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
npm run tauri build             # Windows: exe + NSIS setup.exe
```

The browser preview plays the bundled sessions; folder, source and updater
operations need the native app. Error states say so rather than pretending.
MP3, WAV, OGG, M4A, FLAC, AAC, AIFF and Opus can be indexed; actual decoding
depends on the system WebView2 codecs. Invalid files are skipped and counted.
Scans do not follow symlinks, skip hidden directories and stop at depth 16 /
5,000 valid tracks. Metadata without a title falls back to the filename.
The UI renders rows in batches of 200 with Show more. Search covers the full index.

## Windows CI evidence and distribution

Actions runs formatting, type/build checks, model/browser tests, Rust tests and
Clippy, then builds the **normal** Windows executable and NSIS installer.
The `Cari-Windows-x64` artifact contains:

- `windows-dist/`: normal distribution binaries, **without** `smoke-test`.
- `windows-proof/`: screenshots and JSON from the actual installed Rust/WebView2
  app: signed-out decoded audio (media time + RMS), real folder tags/cover and
  seek, authenticated source-v1 playback, and in-app update refusal/install/restart.
  `audius.json` separately records live signed-out search, three songs' decoded
  playback, seek and next. A runner/network failure is reported as **not proven**,
  not silently treated as working playback.

The update proof uses separately compiled smoke-only versions 0.1.1 and 0.1.2,
an isolated empty profile, original music and a loopback release/source server.
The verified good installer must actually install and reopen version 0.1.2.
Wrong digest, missing digest, wrong initial origin and wrong redirect origin must
all be refused with no executable left in their download folders. These are
**local fixtures**, not published releases or a deployed Cloudflare account.
Decoded signal is not physical-speaker proof. No target-PC FPS measurement is claimed.
Artifacts expire after 30 days. No public release is created.

## Update trust boundary

Normal builds accept **only** Cari's official GitHub release API:
`https://api.github.com/repos/Teiaogins/cari/releases/latest`.
They cannot activate a fixture via environment variables, command-line flags or
frontend input: loopback policy is compiled only under the `smoke-test` feature.
Never distribute fixture builds as the normal app.

Only a newer stable version with a setup.exe asset and GitHub's `sha256:` digest
is offered. The initial URL must be Cari's own GitHub release; all redirects are
checked against the documented HTTPS GitHub asset hosts. Downloads are bounded
to 256 MB. Missing/mismatched digests refuse installation and delete the file.
One verification function runs after download, before install, and in the
detached helper. The frontend cannot submit an executable path. No bundled token
or private key exists.

**This trusts Cari's GitHub account and TLS, not an independent signing key. A
compromised GitHub account could publish a malicious update.** Installers are
unsigned, so Windows SmartScreen may warn. While this repository is private,
signed-out official updates are unavailable; no token is put in the app.

## Data and connections

- Library/settings: `%APPDATA%/com.cari.player/library.json`, atomic replacement;
  corrupt JSON is preserved as a `.corrupt` backup. Playlists and index stay on PC.
- Music is indexed in place, not moved. The current track is copied into the
  app-cache `audio/` directory for safe WebView access. Local and source tracks
  are capped at 150 MB. Old audio cache entries are pruned to 512 MB; a currently
  playing Windows-locked file can survive until a later prune.
- Embedded covers: at most 5 MB / 16 megapixels, resized to 512 px JPEG in
  app-cache `covers/`. Removing a library entry does not delete original music.
- Audius media goes into a separate bounded `audius-session/` cache, removed at
  normal app exit and always cleared before a new session (also clears crash
  leftovers). A single-instance guard prevents two Cari windows sharing it.
  WebView2 runs in private mode so browser media/art caches do not persist.
  Audius metadata is never serialized; native and frontend persistence both
  reduce Audius entries to `{id, source}`. Playback revalidates public availability
  online even on a session cache hit. No cached track can be exported or played
  offline through Cari.
- Audius API, audio and artwork URLs require HTTPS. Every redirect is checked,
  resolved and pinned to public addresses, with no credentials, cookies or
  ambient proxy. Responses are size/MIME bounded. Streams are prepared in full
  before playback (150 MB maximum), then seek locally; not instant streaming.
- Cloudflare URL is saved; its optional Bearer token stays **only in memory**.
  No token is placed in a URL, artwork request or saved state. Native source
  redirects are disabled so they cannot forward the token to another origin.
- Source URLs require HTTPS, except loopback for tests. No remote frame has app
  privileges. Remote covers are loaded without a source token. Search queries
  reach only the selected source; optional lyrics reach LRCLIB.
- No telemetry. No remote code is loaded into the app.

## Source interface

`src/sources.ts` defines `AudioSource`: `search(query, {base, token, library})`
returns typed tracks; `prepare(track, context)` resolves to an asset media URL
or rejects with a visible human-readable error. `sourceFor(id)` selects the
adapter. There is **no silent fallback**. The shared HTML audio / Web Audio engine
handles play, pause, queue, EQ, analyser, lyrics and millisecond seek on every
source. Adding an authorized source does not need a provider-specific player.

### Cloudflare source protocol v1

The separately developed companion is in `cloudflare-source/` (separate PR).

```text
GET {base}/cari.json       -> {"name":"My music","version":1}
GET {base}/tracks?q=&cursor=
                          -> {"tracks":[{"id":"…","title":"…","artist":"…",
                              "album":null,"duration_ms":null,"mime":"audio/mpeg",
                              "cover_url":null}],"cursor":null}
GET {base}/audio/{id}      -> file with HTTP Range support
```

Unknown fields are null; empty `q` lists all tracks. Optional
`Authorization: Bearer <token>` on all three; wrong/missing required token → 401.
Cari follows cursors up to 20 pages / 2,000 tracks. It downloads the full track
with `Range: bytes=0-`, then seeks locally; this is not low-latency remote
streaming. IDs are URL-encoded, never used as local paths.

## Original assets and contributions

The logo is Teiaogins' own design, redrawn as a vector with the same shapes.
`uv run --with pillow --with playwright python tools/logo.py` rebuilds every size
of it (app, taskbar, desktop, installer). All session compositions and covers are
new Cari work; rebuild them with `uv run python tools/generate_assets.py`.
Manrope is bundled with its OFL license. Dependency licenses remain with their
owners; see `THIRD_PARTY.md`, `DESIGN.md` and `CONTRIBUTING.md`.

## Jamendo (optional registered, non-commercial source)

Cari's owner must register **Cari's own app** at https://devportal.jamendo.com,
using one developer account and a unique Client ID for this app. Set the
repository's **GitHub Actions secret `JAMENDO_CLIENT_ID`** to that ID. Never use a
client secret, password, OAuth token, or someone else's example Client ID.
For a local native build, supply `JAMENDO_CLIENT_ID` in the build environment.
Do not put credentials in a committed file or in frontend/Vite variables.

The ID is compiled into the native app; it identifies this distributed app and
must not be treated as a confidential authentication secret. Cari never sends it
to the frontend, logs provider URLs/errors containing it, or persists it in user
state. A missing or malformed ID disables Jamendo and hides its source tab.

The Windows workflow provides the secret **only outside pull-request events**.
Fork PRs and first-party PRs get no ID. An owner can run the existing
`workflow_dispatch` build on a reviewed branch for live verification; this does
not publish a release. A secret added later requires a new trusted build.

Jamendo search is debounced 500 ms and uses the documented `/v3.0/tracks/` API
with MP3 streaming (`audio`, never `audiodownload` or `/file`). The artist,
Jamendo page backlink and Creative Commons licence accompany each result.
Every Play revalidates availability and licence online, then uses the same
range-capable native streaming transport as Audius/Cloudflare. No complete-song
download, offline feature or persistent audio cache. Only IDs survive in saved
songs/playlists; online details reload when needed.

Cari inserts no advertising and does not remove or bypass provider ads.
Jamendo's API is free only for **non-commercial use**; paid/ad-supported use
requires separate permission. Jamendo reserves the right to change its API,
insert ads or withdraw access. Terms: https://devportal.jamendo.com/api_terms_of_use
and API: https://developer.jamendo.com/v3.0/tracks.

**Verification limit:** no registered Client ID was available during development.
The Jamendo unit/contract/browser tests use clearly labelled fake metadata and
Cari's original WAV, not borrowed credentials or live Jamendo audio. Live search,
Windows Jamendo playback and the approximately 2-second start target remain
unverified until the owner provides the ID and a trusted build is exercised.
