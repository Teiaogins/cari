import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  defaults,
  restore,
  persistentState,
  type Saved,
  type Track,
  type Provider,
} from "./model";
import { nativeCover, sourceFor } from "./sources";
import { convertFileSrc } from "@tauri-apps/api/core";
export const AUDIUS_PRIVACY = "https://audius.co/legal/privacy-policy";
export const AUDIUS_TERMS = "https://audius.co/documents/ApiTerms.pdf";
export { isTauri };
export const JAMENDO_TERMS = "https://devportal.jamendo.com/api_terms_of_use";
export async function jamendoAvailable(): Promise<boolean> {
  return isTauri() ? (await invoke("jamendo_available")) === true : false;
}
export async function load(): Promise<Saved> {
  try {
    const state = restore(
      isTauri()
        ? await invoke("load_state")
        : JSON.parse(localStorage.getItem("cari-state") ?? "null"),
    );
    state.library = state.library.map(nativeCover);
    state.playlists = state.playlists.map((p) => ({
      ...p,
      tracks: p.tracks.map(nativeCover),
    }));
    return state;
  } catch {
    return structuredClone(defaults);
  }
}
export async function save(state: Saved): Promise<void> {
  const persisted = persistentState(state);
  if (isTauri()) await invoke("save_state", { state: persisted });
  else localStorage.setItem("cari-state", JSON.stringify(persisted));
}
export async function setFrame(background: Saved["background"]): Promise<void> {
  if (isTauri()) await invoke("set_frame", { background });
}
export async function trending(): Promise<Track[]> {
  if (!isTauri())
    throw new Error(
      "Audius discovery and streaming are available in the Windows app.",
    );
  const tracks = await invoke<Track[]>("audius_trending");
  return Array.isArray(tracks) ? tracks : [];
}
export async function resolveTrack(track: Track): Promise<Track> {
  if (track.source === "jamendo") {
    if (track.url) return track;
    if (!isTauri()) throw new Error("Load Jamendo details in the Windows app.");
    return invoke("jamendo_track", { id: track.id });
  }
  if (track.source !== "audius") return track;
  if (!isTauri()) throw new Error("Play Audius songs in the Windows app.");
  return invoke("audius_track", { id: track.id });
}
const artRequests = new Map<string, Promise<string>>();
export async function sessionCover(url: string): Promise<string> {
  if (!isTauri()) return "";
  let request = artRequests.get(url);
  if (!request) {
    request = invoke<string>("audius_art", { url }).then(convertFileSrc);
    artRequests.set(url, request);
    request.catch(() => artRequests.delete(url));
  }
  return request;
}
export async function search(
  provider: Provider,
  query: string,
  base: string,
  token: string,
  library: Track[] = [],
): Promise<Track[]> {
  return sourceFor(provider).search(query, { base, token, library });
}
export async function audioUrl(
  track: Track,
  base: string,
  token: string,
): Promise<string> {
  return sourceFor(track.source).prepare(track, { base, token, library: [] });
}
export interface Update {
  status: "current" | "available" | "private";
  version: string;
  url: string | null;
  message: string;
}
export interface Download {
  version: string;
  sha256: string;
  bytes: number;
}
export async function version(): Promise<string> {
  return isTauri() ? invoke("installed_version") : "0.1.1";
}
export async function checkUpdate(feed?: string): Promise<Update> {
  if (!isTauri())
    return {
      status: "private",
      version: "0.1.1",
      url: null,
      message:
        "Cari is private. Official release checks become available when the repository is public.",
    };
  return invoke("check_update", { feed: feed ?? null });
}
export async function downloadUpdate(): Promise<Download> {
  if (!isTauri()) throw new Error("Download updates in the Windows app.");
  return invoke("download_update");
}
export async function installUpdate(): Promise<void> {
  if (!isTauri()) throw new Error("Install updates in the Windows app.");
  return invoke("install_update");
}
export async function openUrl(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else window.open(url, "_blank", "noopener,noreferrer");
}
export async function importMusic(): Promise<Track[]> {
  if (!isTauri()) throw new Error("Add your music in the Windows app.");
  const { open } = await import("@tauri-apps/plugin-dialog");
  const paths = await open({
    multiple: true,
    filters: [
      {
        name: "Music",
        extensions: [
          "mp3",
          "wav",
          "ogg",
          "m4a",
          "flac",
          "aac",
          "aiff",
          "aif",
          "opus",
        ],
      },
    ],
  });
  if (!paths) return [];
  const tracks: Track[] = await invoke("import_music", {
    paths: Array.isArray(paths) ? paths : [paths],
  });
  return tracks.map(nativeCover);
}
export interface FolderImport {
  folder: string;
  tracks: Track[];
  skipped: number;
  truncated: boolean;
}
export async function importFolder(
  path?: string,
): Promise<FolderImport | null> {
  if (!isTauri())
    throw new Error("Choose your music folder in the Windows app.");
  if (!path) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose your music folder",
    });
    if (!selected || Array.isArray(selected)) return null;
    path = selected;
  }
  const result: FolderImport = await invoke("import_folder", { path });
  result.tracks = result.tracks.map(nativeCover);
  return result;
}
export async function mini(enabled: boolean): Promise<void> {
  if (isTauri()) await invoke("set_mini", { enabled });
}
export async function lyrics(
  track: Track,
): Promise<{ plain: string; synced: string }> {
  if (track.artist === "Cari sessions")
    return {
      plain:
        "Instrumental\n\nThis original Cari session has no lyrics.\nJust a little room to listen.",
      synced: "",
    };
  if (!isTauri())
    return { plain: "Lyrics are available in the Windows app.", synced: "" };
  return invoke("get_lyrics", { title: track.title, artist: track.artist });
}
