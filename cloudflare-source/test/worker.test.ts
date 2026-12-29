import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import worker, { type Env as SourceEnv } from "../src";

declare global {
  // Cloudflare uses this ambient namespace for typed environment bindings.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cloudflare {
    interface Env extends SourceEnv { MUSIC: R2Bucket }
  }
}

const bytes = "0123456789";
const text = async (response: Response) => new TextDecoder().decode(await response.arrayBuffer());
const id = (key: string) => btoa(key).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const get = (path: string, init?: RequestInit, overrides?: Partial<SourceEnv>) =>
  worker.fetch(new Request(`https://music.example${path}`, init), { ...env, ...overrides });

beforeEach(async () => {
  const page = await env.MUSIC.list();
  await Promise.all(page.objects.map(o => env.MUSIC.delete(o.key)));
  await env.MUSIC.put("music/song.mp3", bytes, {
    httpMetadata: { contentType: "audio/mpeg" },
    customMetadata: { title: "Blue Night", artist: "Cari Test", album: "Local", duration_ms: "123000" },
  });
  await env.MUSIC.put("music/untagged.flac", "flac");
  await env.MUSIC.put("music/readme.txt", "not music");
  await env.MUSIC.put("private/secret.mp3", "not exposed");
});

describe("Cari source protocol on a local R2 bucket", () => {
  it("advertises the configured source without requiring an account", async () => {
    const result = await get("/cari.json", undefined, { SOURCE_NAME: "My collection" });
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ name: "My collection", version: 1 });
  });

  it("lists only audio inside the music prefix with stable opaque IDs", async () => {
    const result = await get("/tracks?q=&cursor=");
    expect(await result.json()).toEqual({
      tracks: [
        { id: id("music/song.mp3"), title: "Blue Night", artist: "Cari Test", album: "Local",
          duration_ms: 123000, mime: "audio/mpeg", cover_url: null },
        { id: id("music/untagged.flac"), title: "untagged", artist: null, album: null,
          duration_ms: null, mime: "audio/flac", cover_url: null },
      ],
      cursor: null,
    });
  });

  it.each(["blue", "CARI TEST", "local"])("searches title, artist and album: %s", async q => {
    const result = await (await get(`/tracks?q=${encodeURIComponent(q)}`)).json() as any;
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0].title).toBe("Blue Night");
  });

  it("keeps pagination cursors even when a filtered page is empty", async () => {
    await Promise.all(Array.from({ length: 102 }, (_, i) => env.MUSIC.put(`music/a${String(i).padStart(3, "0")}.mp3`, bytes)));
    let cursor: string | null = null;
    const found: string[] = [];
    let pages = 0;
    do {
      const result = await (await get(`/tracks?q=blue&cursor=${encodeURIComponent(cursor ?? "")}`)).json() as any;
      found.push(...result.tracks.map((t: any) => t.title));
      cursor = result.cursor;
      pages++;
    } while (cursor && pages < 5);
    expect(pages).toBe(2);
    expect(found).toEqual(["Blue Night"]);
  });

  it("returns full bytes and safe streaming headers", async () => {
    const result = await get(`/audio/${id("music/song.mp3")}`);
    expect(result.status).toBe(200);
    expect(result.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(result.headers.get("Accept-Ranges")).toBe("bytes");
    expect(result.headers.get("Content-Length")).toBe("10");
    expect(result.headers.get("ETag")).toBeTruthy();
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await text(result)).toBe(bytes);
  });

  it.each([
    ["bytes=2-5", "2345", "bytes 2-5/10"],
    ["bytes=7-", "789", "bytes 7-9/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=8-99", "89", "bytes 8-9/10"],
    ["bytes=-99", bytes, "bytes 0-9/10"],
    ["bytes=0-0", "0", "bytes 0-0/10"],
  ])("serves %s", async (range, expected, contentRange) => {
    const result = await get(`/audio/${id("music/song.mp3")}`, { headers: { Range: range } });
    expect(result.status).toBe(206);
    expect(result.headers.get("Content-Range")).toBe(contentRange);
    expect(result.headers.get("Content-Length")).toBe(String(expected.length));
    expect(await text(result)).toBe(expected);
  });

  it.each(["bytes=10-", "bytes=5-2", "bytes=-0", "bytes=-", "bytes=0-1,4-5", "items=0-2", "bytes=999999999999999999999-"])(
    "rejects malformed or unsatisfiable ranges: %s", async range => {
      const result = await get(`/audio/${id("music/song.mp3")}`, { headers: { Range: range } });
      expect(result.status).toBe(416);
      expect(result.headers.get("Content-Range")).toBe("bytes */10");
      expect(await text(result)).toBe("");
    },
  );

  it("returns full bytes if If-Range is stale, and partial bytes if it matches", async () => {
    const path = `/audio/${id("music/song.mp3")}`;
    const head = await get(path, { method: "HEAD", headers: { Range: "bytes=0-1" } });
    expect(head.status).toBe(200);
    expect(head.headers.get("Content-Length")).toBe("10");
    expect(await text(head)).toBe("");
    const stale = await get(path, { headers: { Range: "bytes=0-1", "If-Range": '"old"' } });
    expect(stale.status).toBe(200);
    expect(await text(stale)).toBe(bytes);
    const match = await get(path, { headers: { Range: "bytes=0-1", "If-Range": head.headers.get("ETag")! } });
    expect(match.status).toBe(206);
    expect(await text(match)).toBe("01");
  });

  it.each(["/cari.json", "/tracks", `/audio/${id("music/song.mp3")}`])(
    "requires the optional bearer token on %s", async path => {
      const overrides = { AUTH_TOKEN: "test-token-not-a-secret" };
      expect((await get(path, undefined, overrides)).status).toBe(401);
      expect((await get(path, { headers: { Authorization: "Bearer wrong" } }, overrides)).status).toBe(401);
      const allowed = await get(path, { headers: { Authorization: "Bearer test-token-not-a-secret" } }, overrides);
      expect(allowed.status).toBe(200);
      await text(allowed);
    },
  );

  it.each(["!!!", id("private/secret.mp3"), id("music/readme.txt"), id("music/missing.mp3")])(
    "does not expose invalid, nonaudio or outside-prefix objects: %s", async key => {
      expect((await get(`/audio/${key}`)).status).toBe(404);
    },
  );

  it("supports Unicode object keys and sanitizes optional metadata", async () => {
    await env.MUSIC.put("music/夜.mp3", bytes, {
      customMetadata: { duration_ms: "-5", cover_url: "javascript:alert(1)" },
    });
    const page = await (await get("/tracks")).json() as any;
    const song = page.tracks.find((t: any) => t.title === "夜");
    expect(song.duration_ms).toBeNull();
    expect(song.cover_url).toBeNull();
    expect(await text(await get(`/audio/${song.id}`))).toBe(bytes);
  });

  it("handles empty files, unknown routes, disallowed methods, and oversized search", async () => {
    await env.MUSIC.put("music/empty.mp3", "");
    expect((await get(`/audio/${id("music/empty.mp3")}`, { headers: { Range: "bytes=0-" } })).status).toBe(416);
    expect((await get("/unknown")).status).toBe(404);
    expect((await get("/tracks", { method: "POST" })).status).toBe(405);
    expect((await get(`/tracks?q=${"x".repeat(201)}`)).status).toBe(400);
  });
});
