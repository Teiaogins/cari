# Third-party components

Cari's own code and generated assets: GPL-3.0-only.
No Aeri source code, branding assets, screenshot assets or lyrics service is bundled.
Public screenshots were used only as visual reference.

Dependencies retain their own licenses (see the lockfiles and installed packages):

| Component                                            | License                   | Purpose                                            |
| ---------------------------------------------------- | ------------------------- | -------------------------------------------------- |
| Rust standard library, Tauri, Tauri plugins          | MIT / Apache-2.0          | Native window, dialogs, local API                  |
| React                                                | MIT                       | Original Cari user interface                       |
| Vite, TypeScript, Vitest                             | MIT / Apache-2.0          | Build/type/test tooling                            |
| Lucide                                               | ISC                       | Consistent generic UI icons, not Aeri icons        |
| Manrope / Fontsource Manrope                         | SIL Open Font License 1.1 | Bundled UI typeface                                |
| Reqwest, Tokio, serde, serde_json, url, futures-util | MIT / Apache-2.0          | Networking, files, data                            |
| sha2                                                 | MIT / Apache-2.0          | Cache filenames and release digest verification    |
| lofty                                                | MIT / Apache-2.0          | Local audio tags and properties                    |
| walkdir                                              | MIT / Unlicense           | Bounded recursive music-folder indexing            |
| image                                                | MIT / Apache-2.0          | Safe cover decoding and resizing                   |
| Playwright                                           | Apache-2.0                | Test automation                                    |
| Pillow                                               | HPND                      | Asset generation tool only, not shipped in the app |

Audius, LRCLIB, Cloudflare and GitHub are independent services.
Their names identify source compatibility, not endorsement. Their content is not
relicensed by Cari. Users must have rights to the local/Cloudflare audio they add.

Audius content and artwork remain their creators' work, attributed with an
Audius link in the player/results. They are never bundled. Audius is accessed
only through its public API and unrestricted public stream endpoint, without
credentials. Session-only media/metadata, persistent track IDs only, no offline
downloads. See the Audius Privacy Policy and API Terms linked in README and app.

## Optional Jamendo source

Jamendo API metadata and streaming are subject to
https://devportal.jamendo.com/api_terms_of_use (reviewed 2026-12-30).
Non-commercial use only without a separate agreement. Artists retain their
rights; each track's Creative Commons licence and Jamendo page are linked in
Cari. No Jamendo implementation, logo, design assets or example credentials are
bundled. No offline access or persistent content cache.
