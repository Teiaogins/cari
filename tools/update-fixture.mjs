import http from "node:http";
const release = { tag_name: "v9.9.9", draft: false, prerelease: false, html_url: "https://github.com/Teiaogins/cari/releases/tag/v9.9.9", assets: [{ name: "Cari_fixture_setup.exe", browser_download_url: "https://github.com/Teiaogins/cari/releases/download/v9.9.9/Cari_fixture_setup.exe" }] };
http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(release)); }).listen(18379, "127.0.0.1", () => console.log("Local update fixture: 18379"));
