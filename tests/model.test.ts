import { describe, expect, it } from "vitest";
import { defaults, demos, move, parseLrc, restore, time, youtubeId } from "../src/model";
describe("local library and playback model", () => {
  it("restores safe defaults from corrupt data", () => { expect(restore(null)).toEqual(defaults); expect(restore({ volume: 9, background: "bad", eq: [1] }).volume).toBe(1); expect(restore({ volume: NaN }).volume).toBe(.65); });
  it("keeps only valid tracks and playlists", () => { const s = restore({ library: [demos[0], {}, null], playlists: [{ id: "x", name: "Mine", tracks: [demos[1], {}] }, {}] }); expect(s.library).toHaveLength(1); expect(s.playlists[0].tracks).toHaveLength(1); });
  it("keeps settings and clamps all equalizer bands", () => { const s = restore({ setup: true, motion: false, background: "midnight", eq: [99, -99, NaN, 1, 2, 3, 4, 5, 6, 7] }); expect(s.eq.slice(0,3)).toEqual([12, -12, 0]); expect(s.background).toBe("midnight"); expect(s.motion).toBe(false); });
  it("reorders a queue without mutating it", () => { const list = ["a", "b", "c"]; expect(move(list, 1, -1)).toEqual(["b", "a", "c"]); expect(list).toEqual(["a", "b", "c"]); expect(move(list, 0, -1)).toEqual(list); });
  it("parses multiple LRC timestamps and sorts lines", () => { expect(parseLrc("[ar:Someone]\n[00:03.50]Later\n[00:01.20][00:02.00]Again")).toEqual([{ at:1200,text:"Again" }, { at:2000,text:"Again" }, { at:3500,text:"Later" }]); });
  it("formats unknown and long durations", () => { expect(time(null)).toBe("0:00"); expect(time(-3)).toBe("0:00"); expect(time(125000)).toBe("2:05"); });
  it("recognizes only real YouTube domains", () => { expect(youtubeId("https://youtu.be/jfKfPfyJRdk")).toBe("jfKfPfyJRdk"); expect(youtubeId("https://youtube.com.evil.com/watch?v=jfKfPfyJRdk")).toBeNull(); });
  it("ships only Cari's own offline originals", () => { expect(demos).toHaveLength(6); expect(demos.every(t => t.artist === "Cari sessions" && t.source === "local" && t.duration_ms === 24000)).toBe(true); });
});
