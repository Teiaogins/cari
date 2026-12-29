import http from "node:http";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const installer = readFileSync(process.env.CARI_FIXTURE_INSTALLER);
const hash = createHash("sha256").update(installer).digest("hex");
const audio = readFileSync("public/audio/afterglow.wav");
const origin = "http://127.0.0.1:18379";
function release(test) {
  const asset = {
    name: "Cari_0.1.1_x64-setup.exe",
    browser_download_url: `${origin}/updates/${test === "wrong-redirect" ? "redirect" : "Cari_0.1.1_x64-setup.exe"}`,
    digest: `sha256:${test === "wrong-digest" ? "0".repeat(64) : hash}`,
  };
  if (test === "missing-digest") delete asset.digest;
  if (test === "wrong-origin")
    asset.browser_download_url = "http://127.0.0.1:18380/updates/wrong.exe";
  return {
    tag_name: "v0.1.1",
    draft: false,
    prerelease: false,
    html_url: "https://github.com/Teiaogins/cari/releases/tag/v0.1.1",
    assets: [asset],
  };
}
http
  .createServer((req, res) => {
    const path = new URL(req.url, origin).pathname;
    console.log(req.method, path, req.headers.range ?? "");
    const json = (value) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (path === "/latest" || path.startsWith("/latest/"))
      return json(release(path.split("/")[2]));
    if (path === "/updates/redirect") {
      res.writeHead(302, {
        location: "http://127.0.0.1:18380/updates/not-allowed.exe",
      });
      return res.end();
    }
    if (path === "/updates/Cari_0.1.1_x64-setup.exe") {
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": installer.length,
      });
      return res.end(installer);
    }
    if (req.headers.authorization !== "Bearer cari-local-fixture") {
      res.writeHead(401);
      return res.end("Unauthorized");
    }
    if (path === "/source/cari.json")
      return json({ name: "Cari protocol fixture", version: 1 });
    if (path === "/source/tracks")
      return json({
        tracks: [
          {
            id: "fixture-track",
            title: "Source fixture — Afterglow",
            artist: "Cari sessions",
            album: null,
            duration_ms: 24000,
            mime: "audio/wav",
            cover_url: null,
          },
        ],
        cursor: null,
      });
    if (path === "/source/audio/fixture-track") {
      const match = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      const start = match ? Number(match[1]) : 0;
      const end = match?.[2]
        ? Math.min(Number(match[2]), audio.length - 1)
        : audio.length - 1;
      if (start > end || start >= audio.length) {
        res.writeHead(416, { "content-range": `bytes */${audio.length}` });
        return res.end();
      }
      const headers = {
        "content-type": "audio/wav",
        "accept-ranges": "bytes",
        "content-length": String(end - start + 1),
      };
      if (match)
        headers["content-range"] = `bytes ${start}-${end}/${audio.length}`;
      res.writeHead(match ? 206 : 200, headers);
      return res.end(audio.subarray(start, end + 1));
    }
    res.writeHead(404);
    res.end();
  })
  .listen(18379, "127.0.0.1", () =>
    console.log(`Loopback fixtures ready: installer SHA-256 ${hash}`),
  );
