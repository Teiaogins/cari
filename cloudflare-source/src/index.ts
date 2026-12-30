export interface Env {
  MUSIC: R2Bucket;
  SOURCE_NAME?: string;
  MUSIC_PREFIX?: string;
  AUTH_TOKEN?: string;
}

const audioTypes: Record<string, string> = {
  mp3: "audio/mpeg", flac: "audio/flac", m4a: "audio/mp4", mp4: "audio/mp4",
  ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", aac: "audio/aac",
};

function mime(object: R2Object): string | null {
  const stored = object.httpMetadata?.contentType;
  return stored?.startsWith("audio/") ? stored
    : audioTypes[object.key.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

function idFor(key: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(key)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function keyFor(id: string, prefix: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  try {
    const bytes = Uint8Array.from(atob(id.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const key = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return key.startsWith(prefix) && key.length > prefix.length && idFor(key) === id ? key : null;
  } catch {
    return null;
  }
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });
}

function track(object: R2Object) {
  const meta = object.customMetadata ?? {};
  const duration = meta.duration_ms ? Number(meta.duration_ms) : NaN;
  let cover: string | null = null;
  try {
    const url = new URL(meta.cover_url);
    if (url.protocol === "https:") cover = url.href;
  } catch { /* No usable cover was supplied. */ }
  return {
    id: idFor(object.key),
    title: meta.title || object.key.split("/").pop()!.replace(/\.[^.]+$/, ""),
    artist: meta.artist || null,
    album: meta.album || null,
    duration_ms: Number.isSafeInteger(duration) && duration >= 0 ? duration : null,
    mime: mime(object),
    cover_url: cover,
  };
}

/** Parse a single byte range. Multiple or unsatisfiable ranges are rejected. */
function byteRange(value: string, size: number): { offset: number; length: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) ||
      (last !== null && !Number.isSafeInteger(last))) return null;
  if (first === null) {
    if (!last) return null;
    const length = Math.min(last, size);
    return { offset: size - length, length };
  }
  if (first >= size || (last !== null && last < first)) return null;
  return { offset: first, length: Math.min(last ?? size - 1, size - 1) - first + 1 };
}

async function audio(request: Request, env: Env, id: string, prefix: string): Promise<Response> {
  const key = keyFor(id, prefix);
  if (!key) return json({ error: "Track not found" }, 404);
  const object = await env.MUSIC.head(key);
  if (!object || !mime(object)) return json({ error: "Track not found" }, 404);
  const headers = new Headers({
    "Content-Type": mime(object)!,
    "Content-Length": String(object.size),
    "Accept-Ranges": "bytes",
    "ETag": object.httpEtag,
    "Last-Modified": object.uploaded.toUTCString(),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  // RFC 9110: Range is only evaluated for GET, not HEAD.
  let range: { offset: number; length: number } | undefined;
  const rangeHeader = request.headers.get("Range");
  const ifRange = request.headers.get("If-Range");
  const rangeMatches = !ifRange || ifRange === object.httpEtag ||
    ifRange === object.uploaded.toUTCString();
  if (request.method === "GET" && rangeHeader && rangeMatches) {
    const parsed = byteRange(rangeHeader, object.size);
    if (!parsed) {
      headers.set("Content-Range", `bytes */${object.size}`);
      headers.set("Content-Length", "0");
      return new Response(null, { status: 416, headers });
    }
    range = parsed;
    headers.set("Content-Length", String(range.length));
    headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  }
  if (request.method === "HEAD") return new Response(null, { headers });
  // Avoid returning mismatched bytes/headers if an upload changes between head and get.
  const result = await env.MUSIC.get(key, { range, onlyIf: { etagMatches: object.etag } });
  if (!result) return json({ error: "Track not found" }, 404);
  if (!("body" in result)) return json({ error: "Track changed; retry the request" }, 409);
  return new Response(result.body, { status: range ? 206 : 200, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (env.AUTH_TOKEN && request.headers.get("Authorization") !== `Bearer ${env.AUTH_TOKEN}`) {
      return json({ error: "Unauthorized" }, 401, { "WWW-Authenticate": 'Bearer realm="Cari"' });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "Method not allowed" }, 405, { Allow: "GET, HEAD" });
    }
    const url = new URL(request.url);
    const prefix = env.MUSIC_PREFIX ?? "music/";
    if (url.pathname === "/cari.json") {
      return json({ name: env.SOURCE_NAME || "My music", version: 1 });
    }
    if (url.pathname === "/tracks") {
      const cursor = url.searchParams.get("cursor") || undefined;
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      if (q.length > 200 || (cursor?.length ?? 0) > 4096) return json({ error: "Query too long" }, 400);
      let page: R2Objects;
      try {
        const options: R2ListOptions = { prefix, cursor, limit: 100, include: ["customMetadata", "httpMetadata"] };
        page = await env.MUSIC.list(options);
      } catch (error) {
        // R2 rejects opaque cursors it did not issue. Never reflect provider errors.
        if (cursor) return json({ error: "Invalid cursor" }, 400);
        throw error;
      }
      const tracks = page.objects.filter(o => mime(o)).map(track)
        .filter(t => !q || `${t.title} ${t.artist ?? ""} ${t.album ?? ""}`.toLowerCase().includes(q));
      return json({ tracks, cursor: page.truncated ? page.cursor : null });
    }
    if (url.pathname.startsWith("/audio/")) {
      return audio(request, env, url.pathname.slice("/audio/".length), prefix);
    }
    return json({ error: "Not found" }, 404);
  },
};
