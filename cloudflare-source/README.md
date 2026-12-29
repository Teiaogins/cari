# Your music on Cloudflare → Cari

A small Cloudflare Worker that streams **music files you own or have permission to host** from your R2 bucket. No ads, no Cari account, no third-party music scraping. A Cloudflare account is needed **to host** this source, not to listen. This folder is independent of the Rust desktop build.

Nothing is deployed automatically. R2 and Workers usage can incur Cloudflare charges; check their current pricing and set usage alerts before deploying.

## 1. Try it locally (no Cloudflare account)

Install Node.js 22.19+ and npm, then in this folder:

```sh
npm ci
npm run check
npm exec -- wrangler r2 object put cari-music/music/song.mp3 --file "/path/to/your/song.mp3" --content-type audio/mpeg --local
npm run dev
```

On Windows, replace the file path with e.g. `"C:\Music\song.mp3"`. `npm run check` runs lint, type checks, local-R2 integration tests and a deployment **dry run**, not a deployment. Local objects are stored under `.wrangler/`; they never upload to Cloudflare.

Open `http://localhost:8787/cari.json` and `http://localhost:8787/tracks` to check the source. In Cari, add a Cloudflare source with base URL `http://localhost:8787` (not a bucket URL). The local server must stay running while listening.

## 2. Put it in your own Cloudflare account

1. Enable R2 in the Cloudflare dashboard.
2. Run `npm exec -- wrangler login`, then `npm exec -- wrangler r2 bucket create cari-music`.
3. In `wrangler.jsonc`, choose a globally unique Worker `name`, set `bucket_name` to your bucket, and optionally change `SOURCE_NAME`. Keep the binding named `MUSIC`. `MUSIC_PREFIX` defaults to `music/`; only files under that prefix are exposed.
4. Upload files with the R2 dashboard using keys such as `music/song.mp3`, or:

   ```sh
   npm exec -- wrangler r2 object put cari-music/music/song.mp3 --file "/path/to/your/song.mp3" --content-type audio/mpeg --remote
   ```

5. **Recommended:** run `npm exec -- wrangler secret put AUTH_TOKEN` and enter a long random token at the prompt. Do not put it in `wrangler.jsonc`, commit it or send it in chat.
6. Run `npm run deploy`. Copy the HTTPS Worker URL Wrangler prints, then use that as the source base URL in Cari. If you set a token, enter the same token in Cari's source settings.

Keep the R2 bucket private: **do not enable its public r2.dev URL or attach a public bucket domain**. Only the Worker should expose the selected prefix. The Worker has read-only routes and does not offer upload/delete operations.

**Without `AUTH_TOKEN`, anyone with the Worker URL can list and play the exposed files.** A token is shared access control, not DRM or a user-account system. HTTPS protects it in transit. To change access, run `wrangler secret put AUTH_TOKEN` again and update your players. Do not put tokens in URLs.

For local token testing, copy `.dev.vars.example` to `.dev.vars`, set the token there and restart `npm run dev`. `.dev.vars` is ignored by git. Browser tabs cannot attach a bearer token; use Cari or a client that can set the `Authorization` header.

## Metadata and supported files

Audio MIME types (`audio/*`) are accepted. Without that metadata, filename extensions `.mp3`, `.flac`, `.m4a`, `.mp4`, `.ogg`, `.opus`, `.wav` and `.aac` are recognized. Actual codec playback depends on Cari/your OS; the Worker passes bytes through without transcoding.

Optional R2 **custom metadata** fields:

| Key | Value |
| --- | --- |
| `title` | Track title (otherwise filename without extension) |
| `artist`, `album` | Display text (otherwise null) |
| `duration_ms` | Nonnegative integer milliseconds (otherwise null) |
| `cover_url` | Public HTTPS image URL (otherwise null) |

Set custom metadata when uploading through an R2-compatible tool. The Worker does **not** parse ID3 tags or discover embedded artwork. Cover URLs must be independently accessible; external cover hosts may log requests. Missing values stay null.

## Cari source protocol (version 1)

Every route accepts optional `Authorization: Bearer <token>`; if the source has a token configured, missing/wrong credentials return `401`.

* `GET /cari.json` → `{"name":"My music","version":1}`
* `GET /tracks?q=&cursor=` → `{"tracks":[{"id":"…","title":"…","artist":null,"album":null,"duration_ms":null,"mime":"audio/mpeg","cover_url":null}],"cursor":null}`
* `GET /audio/{id}` → file bytes; `HEAD` returns audio headers without bytes.

Treat IDs and cursors as opaque. Pass cursors back URL-encoded. Empty `q` lists everything. Search is case-insensitive over title, artist and album. Each request scans **at most 100 bucket objects** under the prefix, then filters the page. A page can contain zero matches **and still have a next cursor**: continue until `cursor` is null, keeping `q` unchanged. This is deliberately a small bucket source, not a full-text index. Concurrent bucket changes can affect pagination.

Audio responses include MIME, size, ETag and `Accept-Ranges: bytes`. Single explicit (`bytes=0-99`), open-ended (`bytes=100-`) and suffix (`bytes=-100`) ranges return `206` with `Content-Range`; malformed, multiple or unsatisfiable ranges return `416`. A stale `If-Range` validator falls back to the full file. `HEAD` ignores Range. No browser CORS is enabled; Cari's native HTTP client does not need it.

## Verify / troubleshoot

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm exec -- wrangler deploy --dry-run
```

The tests use Cloudflare's local workerd runtime and an isolated real R2-compatible local bucket, not a mocked bucket. They cover discovery, metadata, search/pagination, token enforcement, prefix isolation, full/ranged bytes and error cases. They do not exercise a deployed Cloudflare account or live Cari integration.

* Empty library: check the bucket binding, `music/` prefix and supported extension/MIME. Local and remote buckets are separate.
* `401`: set the same bearer token in the player, or remove `AUTH_TOKEN` deliberately if you want public access.
* `404`: IDs belong to this source; upload/move files only after refreshing the library.
* `409`: file changed during a read; retry after upload finishes.
* Upload permissions/billing failures: fix R2/account setup in the Cloudflare dashboard; no Cloudflare credentials are bundled here.

Licensed under the repository's GPL-3.0 license.
