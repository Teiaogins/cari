# Cari — a little room to listen

## Surface and operating loop

This is a repeated-use Windows **app**, not the later download website.
First run: choose a backdrop and music folder, optionally connect Cloudflare → play an original or search →
keep a favorite in the local library/playlist → manage up next → adjust preferences.
Home combines Audius discovery with immediately playable original sessions. Search explains source limitations
before playback. Now playing puts cover and lyrics side by side. Settings separates
appearance, connection details, universal audio EQ and verified in-app updates.

## Direction and references

Mood: calm, soft, music-first; warm enough to feel lived in, quiet enough for daily use.
References inspected 2026-12-29:

- Aeri's **public** home screenshot at `aerimusic.app/img/app/home-tall-1440.webp`:
  dense left navigation; airy translucent gray/teal surfaces; small cover-led rows;
  bottom transport; album cards are the color. No repository source or assets read.
- Aeri's public now-playing screenshot on aerimusic.app:
  left artwork, right large lyrics, dim atmospheric backdrop and quiet controls.
- Cal.com/Notion's soft-consumer app principles, from the design-anchor library:
  filled surface changes rather than outlines; restrained radii; orientation-first nav.

Direction since 0.1.1 (requested by Teiaogins): the whole app is dark, and the logo's
own mint, electric blue and sky blue are the only interface accents. Covers bring
every other colour. This replaces the earlier gray-green mist and pale mint.

## Quantified tokens

- UI: locally bundled Manrope Variable 400/500/600/700/800; Segoe UI fallback.
- Type scale: 10 / 11 / 12 / 13 / 15 / 19 / 30 px; home panel 38, setup 35, lyrics 26.
- Core grid: 4px, sidebar 208px, header 74px, transport 88px,
  content side margins 35px, album gap 18px, section gap 28–31px.
- Radii: 5px artwork thumbnails / 8–10px controls & covers / 18px dialogs and home panel.
- Backgrounds: Midnight blue (default), Deep sea, Violet night, Pure black. Each sets only
  `--frame`, `--base`, `--panel` and two glows in `src/style.css`; the rest is shared.
- `--frame` is also the native title bar colour. `src-tauri/src/frame.rs` repeats the four
  values and a Rust test compares them with the stylesheet.
- Text #f1f5ff, secondary #9aa8c7, action mint #23f5b4 with #03140f text, focus #45bcff.
  Surfaces are translucent blue-white fills (`--fill`, `--fill-2`, `--fill-3`).
- Elevation: 8–30px soft shadows only for artwork, dialog and drawer.
- Motion: only `transform` and `opacity` animate. Ambient drift 24s, logo glow while a song
  plays, three small bars on the playing row. Now Playing's cover light is a 96px copy blurred
  once and enlarged by the GPU. No `backdrop-filter`, WebGL or JavaScript animation loop.
  Reduced-motion turns all of it off.
- Artwork: original, consistent geometric landscapes, moons, arches and orbits;
  bright shapes on dark; own text. Generated source in tools/generate_assets.py.
- Identity: Teiaogins' hexagon, cross and star, drawn once in `tools/logo.py`; 16–24 px icons
  use fewer, larger shapes. The background is always transparent.

## Accessibility and performance

Named native controls, visible keyboard focus, dialog Tab containment and Escape,
text labels for sources, explicit failures instead of pretend successes.
Minimum app window 760×600; narrow preview also reflows to a compact rail.
Every source uses the same direct audio graph, so EQ, lyrics, seek and visuals
work consistently. Source interfaces never silently fall back to another service.
Audius cards/results and Now Playing have a linked source credit. Artwork is
fetched natively into a session-only cache; missing art gets the quiet disc fallback.
Test screenshots cover home, setup, playing and mini player. Windows CI captures
the actual Rust/WebView2 process separately. No hardware FPS claim is made without
testing the requester's UHD 630 machine.
