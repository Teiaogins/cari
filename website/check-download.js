// Fetches the installer set in public/config.js and checks it is a real one.
import { readFile } from "node:fs/promises";

const source = await readFile(
  new URL("public/config.js", import.meta.url),
  "utf8",
);
const window = {};
new Function("window", source)(window);
const { url, size } = window.CARI_DOWNLOAD;

const response = await fetch(url);
const file = new Uint8Array(await response.arrayBuffer());
const actual = `${Math.round(file.length / 1e6)} MB`;
const problems = [];
if (!response.ok) problems.push(`the address answered ${response.status}`);
if (file[0] !== 0x4d || file[1] !== 0x5a) {
  problems.push("the file is not a Windows program");
}
if (actual !== size) {
  problems.push(`the file is ${actual}, but config.js says ${size}`);
}

if (problems.length) {
  console.error(`Download is not right: ${problems.join("; ")}. ${url}`);
  process.exit(1);
}
console.log(`Download works: ${file.length} bytes (${actual}). ${url}`);
