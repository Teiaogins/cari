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

Three directions considered: misty cover-led gray/teal; all-navy technical player;
warm monochrome listening room. The first serves the requested Aeri-like feel.
Deliberate Cari deviation: own waveform identity, original geometric session art,
warm mint action fill, no copied icon/mascot, content or wording.

## Quantified tokens

- UI: locally bundled Manrope Variable 400/500/600/700/800; Segoe UI fallback.
- Type scale: 10 / 11 / 12 / 15 / 19 / 30 px; setup headline 35; lyrics 26.
- Core grid: 4px, sidebar 208px, header 74px, transport 88px,
  content side margins 35px, album gap 18px, section gap 28–31px.
- Radii: 5px artwork thumbnails / 8–10px controls & covers / 18px dialogs.
  Filled rounded surfaces, never outlined rounded cards. Focus outline is a state.
- Dark value ladder: ground #1c272b; neutral base #29383c; raised #35484c;
  secondary text #abb9bb; body #d0dbdc; primary text #edf3f3.
- Dominant value contrast, supported by low-chroma cool/green neutrals.
  Mint action fill #d8eee5; dark green text #213e36. Art owns other hues.
- Elevation: tinted 8–30px soft shadows only for artwork, dialog and drawer.
- Motion: hover 160–200ms; ambient transform drift 24s, no animated blur,
  no WebGL, no continuous JS animation loop. Reduced-motion fully disables it.
- Artwork: original, consistent geometric landscapes, moons, arches and orbits;
  muted dusk palette; own text. Generated source in tools/generate_assets.py.
- Identity: original rounded waveform symbol; Cari wordmark and period.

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
