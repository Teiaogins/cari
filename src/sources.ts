import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { demos, searchLocal, type Provider, type Track } from "./model";
export interface SourceContext {
  base: string;
  token: string;
  library: Track[];
}
/** New sources implement this contract; the audio engine, EQ, seek, lyrics,
 * queue and UI do not need a provider-specific playback path.
 * Errors reject with a human-readable message. There is no automatic fallback.
 */
export interface AudioSource {
  readonly id: Provider;
  search(query: string, context: SourceContext): Promise<Track[]>;
  prepare(track: Track, context: SourceContext): Promise<string>;
}
const local: AudioSource = {
  id: "local",
  search: async (query, context) =>
    searchLocal([...context.library, ...demos], query),
  prepare: async (track) => {
    if (!isTauri()) return track.url;
    const path: string = track.url.startsWith("/audio/")
      ? await invoke("prepare_demo", { name: track.url.split("/").pop() })
      : await invoke("prepare_local_audio", { path: track.url });
    return convertFileSrc(path);
  },
};
const cloudflare: AudioSource = {
  id: "cloudflare",
  search: async (query, context) => {
    if (!isTauri())
      throw new Error(
        "Connect your Cloudflare source in the Windows app. This browser is only a UI preview.",
      );
    return invoke("search_tracks", {
      provider: "cloudflare",
      query,
      base: context.base,
      token: context.token,
    });
  },
  prepare: async (track, context) => {
    return invoke("cache_cloudflare", {
      base: context.base,
      token: context.token,
      id: track.id,
    });
  },
};
const audius: AudioSource = {
  id: "audius",
  search: async (query) => {
    if (!isTauri())
      throw new Error(
        "Search Audius in the Windows app. This browser is only a UI preview.",
      );
    return invoke("audius_search", { query });
  },
  prepare: async (track) => {
    if (!isTauri()) throw new Error("Play Audius songs in the Windows app.");
    return invoke("audius_prepare", { id: track.id });
  },
};
const jamendo: AudioSource = {
  id: "jamendo",
  search: async (query) => {
    if (!isTauri()) throw new Error("Search Jamendo in the Windows app.");
    return invoke("jamendo_search", { query });
  },
  prepare: async (track) => {
    if (!isTauri()) throw new Error("Play Jamendo songs in the Windows app.");
    return invoke("jamendo_prepare", { id: track.id });
  },
};
const registry: Record<Provider, AudioSource> = {
  local,
  cloudflare,
  audius,
  jamendo,
};
export function sourceFor(id: Provider): AudioSource {
  const source = registry[id];
  if (!source) throw new Error("This music source is not supported by Cari.");
  return source;
}
export function nativeCover(track: Track): Track {
  if (
    !isTauri() ||
    !track.cover_url ||
    /^(https?:|asset:|\/art\/)/.test(track.cover_url)
  )
    return track;
  return { ...track, cover_url: convertFileSrc(track.cover_url) };
}
