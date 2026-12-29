import { invoke, convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { defaults, restore, type Saved, type Track, type Provider } from "./model";
export { isTauri };
export async function load(): Promise<Saved> {
  try { return restore(isTauri() ? await invoke("load_state") : JSON.parse(localStorage.getItem("cari-state") ?? "null")); }
  catch { return structuredClone(defaults); }
}
export async function save(state: Saved): Promise<void> {
  if (isTauri()) await invoke("save_state", { state });
  else localStorage.setItem("cari-state", JSON.stringify(state));
}
export async function search(provider: Provider, query: string, base: string, token: string): Promise<Track[]> {
  if (!isTauri()) throw new Error("Online sources are available in the Windows app. This browser is only a UI preview.");
  return invoke("search_tracks", { provider, query, base, token });
}
export async function audioUrl(track: Track, base: string, token: string): Promise<string> {
  if (track.source === "cloudflare") {
    const path: string = await invoke("cache_cloudflare", { base, token, id: track.id });
    return convertFileSrc(path);
  }
  return track.url.startsWith("/") || track.url.startsWith("asset:") ? track.url : convertFileSrc(track.url);
}
export interface Update { status: "current" | "available" | "private"; version: string; url: string | null; message: string }
export async function checkUpdate(feed?: string): Promise<Update> {
  if (!isTauri()) return { status: "private", version: "0.1.0", url: null, message: "Cari is private. Official release checks become available when the repository is public." };
  return invoke("check_update", { feed: feed ?? null });
}
export async function openUrl(url: string): Promise<void> {
  if (isTauri()) { const { openUrl } = await import("@tauri-apps/plugin-opener"); await openUrl(url); }
  else window.open(url, "_blank", "noopener,noreferrer");
}
export async function importMusic(): Promise<Track[]> {
  if (!isTauri()) throw new Error("Import your music in the Windows app.");
  const { open } = await import("@tauri-apps/plugin-dialog");
  const paths = await open({ multiple: true, filters: [{ name: "Music", extensions: ["mp3", "wav", "ogg", "m4a", "flac", "aac"] }] });
  if (!paths) return [];
  return invoke("import_music", { paths: Array.isArray(paths) ? paths : [paths] });
}
export async function mini(enabled: boolean): Promise<void> {
  if (isTauri()) await invoke("set_mini", { enabled });
}
export async function lyrics(track: Track): Promise<{ plain: string; synced: string }> {
  if (track.artist === "Cari sessions") return { plain: "Instrumental\n\nThis original Cari session has no lyrics.\nJust a little room to listen.", synced: "" };
  if (!isTauri()) return { plain: "Lyrics are available in the Windows app.", synced: "" };
  return invoke("get_lyrics", { title: track.title, artist: track.artist });
}
