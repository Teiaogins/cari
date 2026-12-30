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

Direction: near-black and quiet. Covers and the logo bring the colour; the logo's mint
marks only the main action and what is playing. One heading per section, no slogans.

## Quantified tokens

- UI: locally bundled Manrope Variable; Segoe UI fallback. Nothing smaller than 11px.
- Type scale: 11 / 12 / 13 / 15 / 19 / 30 px; home panel 42, setup 35, lyrics 26.
- Core grid: 4px, sidebar 208px, header 72px, transport 88px,
  content side margins 32px, album gap 18px, section gap 34–36px.
- Radii: 5–6px thumbnails / 8–12px controls & covers / 18–20px dialogs and home panel.
- Logo colours: mint `--accent` #0dffb5 (text on it #02130d), blue `--blue` #2300ff
  (glows and fills, never text), sky `--sky` #00aaff (focus, loading).
- Text #f3f5fb, secondary #9aa1b5. Surfaces are neutral white fills (`--fill`, `--fill-2`,
  `--fill-3`) at 4 / 7 / 13%.
- Backgrounds: Midnight blue (default, #05060b), Deep sea, Violet night, Pure black. Each sets
  only `--frame`, `--base`, `--panel` and two glows in `src/style.css`; the rest is shared.
- `--frame` is also the native title bar colour. `src-tauri/src/frame.rs` repeats the four
  values and a Rust test compares them with the stylesheet.
- Motion: one curve, `--ease`; 160–500ms entrances for views, covers, queue, dialogs and
  notices. Only `transform` and `opacity` animate. Nothing loops while the app is idle; the
  only loops are the playing bars, the home logo's glow while a song plays, and loading.
  Now Playing's cover light is a 96px copy blurred once and enlarged by the GPU.
  No `backdrop-filter`, WebGL or JavaScript animation loop. Settings > Animations and the
  system's reduced-motion setting turn motion off.
- Artwork: original, consistent geometric landscapes, moons, arches and orbits;
  bright shapes on dark; own text. Generated source in tools/generate_assets.py.
- Identity: Teiaogins' logo, `public/logo.svg`, used as supplied at every size.
  `tools/logo.py` renders the icons and installer pictures from it.
- Song credits: `.source-credit` links to the song on its source, at every width.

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
