export type Provider = "local" | "cloudflare" | "audius" | "jamendo";
export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number | null;
  cover_url: string | null;
  source: Provider;
  url: string;
  mime?: string | null;
  license_url?: string | null;
}
export interface Playlist {
  id: string;
  name: string;
  tracks: Track[];
}
export interface Saved {
  version: 1;
  setup: boolean;
  background: "midnight" | "mist" | "dusk" | "black";
  motion: boolean;
  volume: number;
  library: Track[];
  playlists: Playlist[];
  cloudflare: string;
  music_folder: string;
  eq: number[];
}
export const defaults: Saved = {
  version: 1,
  setup: false,
  background: "midnight",
  motion: true,
  volume: 0.65,
  library: [],
  playlists: [],
  cloudflare: "",
  music_folder: "",
  eq: Array(10).fill(0) as number[],
};
export const demos: Track[] = [
  {
    id: "cari-afterglow",
    title: "Afterglow",
    artist: "Cari sessions",
    album: "A little room to listen",
    duration_ms: 24000,
    source: "local",
    url: "/audio/afterglow.wav",
    cover_url: "/art/afterglow.svg",
  },
  {
    id: "cari-blue-hour",
    title: "Blue hour",
    artist: "Cari sessions",
    album: "A little room to listen",
    duration_ms: 24000,
    source: "local",
    url: "/audio/blue-hour.wav",
    cover_url: "/art/blue-hour.svg",
  },
  {
    id: "cari-slow-orbit",
    title: "Slow orbit",
    artist: "Cari sessions",
    album: "A little room to listen",
    duration_ms: 24000,
    source: "local",
    url: "/audio/slow-orbit.wav",
    cover_url: "/art/slow-orbit.svg",
  },
  {
    id: "cari-soft-focus",
    title: "Soft focus",
    artist: "Cari sessions",
    album: "A little room to listen",
    duration_ms: 24000,
    source: "local",
    url: "/audio/soft-focus.wav",
    cover_url: "/art/soft-focus.svg",
  },
  {
    id: "cari-moonwater",
    title: "Moonwater",
    artist: "Cari sessions",
    album: "A little room to listen",
    duration_ms: 24000,
    source: "local",
    url: "/audio/moonwater.wav",
    cover_url: "/art/moonwater.svg",
  },
  {
    id: "cari-first-light",
    title: "First light",
    artist: "Cari sessions",
    album: "A little room to listen",
    duration_ms: 24000,
    source: "local",
    url: "/audio/first-light.wav",
    cover_url: "/art/first-light.svg",
  },
];
export const providerNames: Record<Provider, string> = {
  local: "On this PC",
  cloudflare: "Cloudflare",
  audius: "Audius",
  jamendo: "Jamendo",
};
export function time(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "0:00";
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export function restore(value: unknown): Saved {
  if (!value || typeof value !== "object") return structuredClone(defaults);
  const v = value as Partial<Saved>;
  return {
    ...structuredClone(defaults),
    setup: v.setup === true,
    background: ["midnight", "mist", "dusk", "black"].includes(
      v.background ?? "",
    )
      ? v.background!
      : "midnight",
    motion: v.motion !== false,
    volume:
      typeof v.volume === "number" && Number.isFinite(v.volume)
        ? Math.max(0, Math.min(1, v.volume))
        : defaults.volume,
    library: Array.isArray(v.library)
      ? v.library.map(restoreTrack).filter(validTrack)
      : [],
    playlists: Array.isArray(v.playlists)
      ? v.playlists
          .filter(
            (p) =>
              p &&
              typeof p.id === "string" &&
              typeof p.name === "string" &&
              Array.isArray(p.tracks),
          )
          .map((p) => ({
            ...p,
            tracks: p.tracks.map(restoreTrack).filter(validTrack),
          }))
      : [],
    cloudflare: typeof v.cloudflare === "string" ? v.cloudflare : "",
    music_folder: typeof v.music_folder === "string" ? v.music_folder : "",
    eq:
      Array.isArray(v.eq) && v.eq.length === 10
        ? v.eq.map((x) =>
            Number.isFinite(x) ? Math.max(-12, Math.min(12, x)) : 0,
          )
        : defaults.eq,
  };
}
function restoreTrack(value: unknown): unknown {
  if (
    value &&
    typeof value === "object" &&
    ["audius", "jamendo"].includes((value as Track).source) &&
    typeof (value as Track).id === "string"
  )
    return {
      id: (value as Track).id,
      source: (value as Track).source,
      title: `${providerNames[(value as Track).source]} track`,
      artist: "Online details load when needed",
      album: null,
      duration_ms: null,
      cover_url: null,
      url: "",
    };
  return value;
}
/** Online sources keep only track IDs across sessions. No audio, cover URL,
 * metadata or session cache path goes into playlists/library on disk. */
export function persistentState(state: Saved): unknown {
  const ref = (t: Track) =>
    ["audius", "jamendo"].includes(t.source)
      ? { id: t.id, source: t.source }
      : t;
  return {
    ...state,
    library: state.library.map(ref),
    playlists: state.playlists.map((p) => ({
      ...p,
      tracks: p.tracks.map(ref),
    })),
  };
}
function validTrack(t: unknown): t is Track {
  if (!t || typeof t !== "object") return false;
  const x = t as Track;
  return (
    typeof x.id === "string" &&
    typeof x.title === "string" &&
    typeof x.artist === "string" &&
    typeof x.url === "string" &&
    Object.keys(providerNames).includes(x.source)
  );
}
export function move<T>(list: T[], from: number, delta: number): T[] {
  const to = from + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}
export interface Lyric {
  at: number;
  text: string;
}
export function parseLrc(text: string): Lyric[] {
  const lines: Lyric[] = [];
  for (const line of text.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d{2}(?:\.\d{1,3})?)\]/g)];
    const words = line.replace(/\[[^\]]+\]/g, "").trim();
    for (const stamp of stamps)
      lines.push({
        at: (Number(stamp[1]) * 60 + Number(stamp[2])) * 1000,
        text: words,
      });
  }
  return lines.sort((a, b) => a.at - b.at);
}
const index = new WeakMap<Track, string>();
const normalized = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
export function searchLocal(tracks: Track[], query: string): Track[] {
  const words = normalized(query).trim().split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    let text = index.get(track);
    if (!text) {
      text = normalized(`${track.title} ${track.artist} ${track.album ?? ""}`);
      index.set(track, text);
    }
    return words.every((word) => text!.includes(word));
  });
}
export function insideFolder(path: string, folder: string): boolean {
  const normalize = (value: string) => {
    value = value
      .replace(/\\/g, "/")
      .replace(/^\/\/\?\//, "")
      .replace(/\/+$/, "");
    return /^[A-Za-z]:/.test(value) ? value.toLowerCase() : value;
  };
  return Boolean(folder) && normalize(path).startsWith(`${normalize(folder)}/`);
}
