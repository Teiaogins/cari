import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  defaults,
  demos,
  move,
  parseLrc,
  restore,
  time,
  searchLocal,
  insideFolder,
  persistentState,
} from "../src/model";
describe("local library and playback model", () => {
  it("persists only Audius IDs, never session metadata or cache paths", () => {
    const song = {
      ...demos[0],
      id: "abc123",
      source: "audius" as const,
      title: "Session title",
      artist: "Session artist",
      url: "https://audius.co/artist/song",
      cover_url: "https://art.example/song.jpg",
    };
    const state = {
      ...defaults,
      library: [song],
      playlists: [{ id: "mine", name: "Mine", tracks: [song] }],
    };
    const persisted = persistentState(state) as any;
    expect(persisted.library).toEqual([{ id: "abc123", source: "audius" }]);
    expect(persisted.playlists[0].tracks).toEqual(persisted.library);
    expect(JSON.stringify(persisted)).not.toContain("Session title");
    const restored = restore(persisted);
    expect(restored.library[0].id).toBe("abc123");
    expect(restored.library[0].url).toBe("");
    expect(restored.playlists[0].tracks[0].title).toBe("Audius track");
  });
  it("restores safe defaults from corrupt data", () => {
    expect(restore(null)).toEqual(defaults);
    expect(restore({ volume: 9, background: "bad", eq: [1] }).volume).toBe(1);
    expect(restore({ background: "bad" }).background).toBe("midnight");
    expect(restore({ background: "black" }).background).toBe("black");
    expect(restore({ background: "mist" }).background).toBe("mist");
    expect(restore({ volume: NaN }).volume).toBe(0.65);
  });
  it("keeps only valid tracks and playlists", () => {
    const s = restore({
      library: [demos[0], {}, null],
      playlists: [{ id: "x", name: "Mine", tracks: [demos[1], {}] }, {}],
    });
    expect(s.library).toHaveLength(1);
    expect(s.playlists[0].tracks).toHaveLength(1);
  });
  it("keeps settings and clamps all equalizer bands", () => {
    const s = restore({
      setup: true,
      motion: false,
      background: "midnight",
      eq: [99, -99, NaN, 1, 2, 3, 4, 5, 6, 7],
    });
    expect(s.eq.slice(0, 3)).toEqual([12, -12, 0]);
    expect(s.background).toBe("midnight");
    expect(s.motion).toBe(false);
  });
  it("reorders a queue without mutating it", () => {
    const list = ["a", "b", "c"];
    expect(move(list, 1, -1)).toEqual(["b", "a", "c"]);
    expect(list).toEqual(["a", "b", "c"]);
    expect(move(list, 0, -1)).toEqual(list);
  });
  it("parses multiple LRC timestamps and sorts lines", () => {
    expect(
      parseLrc("[ar:Someone]\n[00:03.50]Later\n[00:01.20][00:02.00]Again"),
    ).toEqual([
      { at: 1200, text: "Again" },
      { at: 2000, text: "Again" },
      { at: 3500, text: "Later" },
    ]);
  });
  it("formats unknown and long durations", () => {
    expect(time(null)).toBe("0:00");
    expect(time(-3)).toBe("0:00");
    expect(time(125000)).toBe("2:05");
  });
  it("searches normalized title, artist and album without duplicate IDs", () => {
    const t = {
      ...demos[0],
      title: "Lumière",
      artist: "Écho",
      album: "Blue windows",
    };
    expect(searchLocal([t, t, demos[1]], "lumiere echo windows")).toEqual([t]);
    expect(searchLocal([t], "missing")).toEqual([]);
  });
  it("matches folder boundaries and Windows extended paths for rescanning", () => {
    expect(insideFolder("\\\\?\\C:\\Music\\song.mp3", "c:\\music")).toBe(true);
    expect(insideFolder("C:\\MusicExtra\\song.mp3", "C:\\Music")).toBe(false);
    expect(restore({ music_folder: "C:\\Music" }).music_folder).toBe(
      "C:\\Music",
    );
  });
  it("ships only Cari's own offline originals", () => {
    expect(demos).toHaveLength(6);
    expect(
      demos.every(
        (t) =>
          t.artist === "Cari sessions" &&
          t.source === "local" &&
          t.duration_ms === 24000,
      ),
    ).toBe(true);
  });
  it("does not assign PowerShell's read-only automatic variables in Windows proof", () => {
    const script = readFileSync("tools/windows-smoke.ps1", "utf8");
    expect(script).not.toMatch(
      /\$(?:HOME|HOST|PID|PSHOME|PSVersionTable|ExecutionContext)\s*=/i,
    );
  });
});
