import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  Check,
  CheckCircle2,
  ChevronRight,
  Disc3,
  Download,
  ExternalLink,
  FolderOpen,
  Heart,
  Home,
  Info,
  Library,
  ListMusic,
  LoaderCircle,
  Maximize2,
  Mic2,
  Minus,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import * as api from "./api";
import {
  defaults,
  demos,
  move,
  parseLrc,
  providerNames,
  time,
  searchLocal,
  insideFolder,
  type Playlist,
  type Provider,
  type Saved,
  type Track,
} from "./model";

type View = "home" | "search" | "library" | "playlist" | "playing" | "settings";
const frequencies = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const UPDATE_INTERVAL = 180_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function IconButton({
  label,
  children,
  onClick,
  active = false,
  disabled = false,
  className = "",
}: {
  label: string;
  children: ReactNode;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`icon-button ${active ? "active" : ""} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function Logo() {
  return <img className="logo" src="/logo.svg" alt="" draggable={false} />;
}
function Bars() {
  return (
    <span className="bars" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}
function Cover({
  track,
  className = "",
}: {
  track: Track;
  className?: string;
}) {
  const [sessionArt, setSessionArt] = useState("");
  useEffect(() => {
    let disposed = false;
    setSessionArt("");
    if (track.source === "audius" && track.cover_url)
      void api
        .sessionCover(track.cover_url)
        .then((url) => {
          if (!disposed) setSessionArt(url);
        })
        .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [track.source, track.cover_url]);
  const cover = track.source === "audius" ? sessionArt : track.cover_url;
  return (
    <div className={`cover ${className}`}>
      {cover ? (
        <img
          src={cover}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      ) : (
        <Disc3 />
      )}
    </div>
  );
}
function JamendoCredit({
  track,
  compact = false,
}: {
  track: Track;
  compact?: boolean;
}) {
  const licence = track.license_url?.match(/\/licenses\/([^/]+)\/([^/]+)/);
  return (
    <span className="jamendo-credit">
      <button
        className="source-credit"
        onClick={() => void api.openUrl(track.url)}
        aria-label={`Open ${track.title} on Jamendo`}
      >
        Jamendo <ExternalLink size={10} />
      </button>
      {track.license_url && !compact && (
        <button
          className="source-credit"
          onClick={() => void api.openUrl(track.license_url!)}
          aria-label={`Creative Commons licence for ${track.title}`}
        >
          {licence
            ? `CC ${licence[1].toUpperCase()} ${licence[2]}`
            : "CC licence"}{" "}
          <ExternalLink size={10} />
        </button>
      )}
    </span>
  );
}
export default function App() {
  const [saved, setSaved] = useState<Saved>(structuredClone(defaults));
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("home");
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState<Provider>("local");
  const [jamendoEnabled, setJamendoEnabled] = useState(false);
  useEffect(() => {
    void api
      .jamendoAvailable()
      .then(setJamendoEnabled)
      .catch(() => {});
  }, []);
  const [results, setResults] = useState<Track[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [compact, setCompact] = useState(false);
  const [activePlaylist, setActivePlaylist] = useState("");
  const [playlistName, setPlaylistName] = useState<string | null>(null);
  const [addTo, setAddTo] = useState<Track | null>(null);
  const [setting, setSetting] = useState("appearance");
  const [cfBase, setCfBase] = useState("");
  const [cfToken, setCfToken] = useState("");
  const [update, setUpdate] = useState<api.Update | null>(null);
  const [checking, setChecking] = useState(false);
  const [appVersion, setAppVersion] = useState("0.1.1");
  const [downloaded, setDownloaded] = useState<api.Download | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [listLimit, setListLimit] = useState(200);
  const [lyric, setLyric] = useState({ plain: "", synced: "" });
  const [mood, setMood] = useState("For you");
  const [discover, setDiscover] = useState<Track[]>([]);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverError, setDiscoverError] = useState("");
  const [detailsBusy, setDetailsBusy] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const generation = useRef(0);
  const searchGeneration = useRef(0);
  const context = useRef<AudioContext | null>(null);
  const filters = useRef<BiquadFilterNode[]>([]);
  const analyser = useRef<AnalyserNode | null>(null);
  const objectUrl = useRef<string | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const playbackRef = useRef({ queue, repeat, shuffle });
  playbackRef.current = { queue, repeat, shuffle };
  const smokeStarted = useRef(false);

  useEffect(() => {
    void Promise.all([api.load(), api.version().catch(() => "0.1.1")]).then(
      ([s, version]) => {
        setSaved(s);
        setAppVersion(version);
        setCfBase(s.cloudflare);
        setReady(true);
      },
    );
  }, []);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      void api
        .save(saved)
        .catch(() =>
          setError(
            "Your changes could not be saved. Check available disk space.",
          ),
        );
    }, 250);
    return () => clearTimeout(timer);
  }, [saved, ready]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(""), 4500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const change = <K extends keyof Saved>(key: K, value: Saved[K]) =>
    setSaved((s) => ({ ...s, [key]: value }));
  const fail = (e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
    setBusy(false);
  };
  async function loadDiscover() {
    setDiscoverBusy(true);
    setDiscoverError("");
    try {
      setDiscover(await api.trending());
    } catch (e) {
      setDiscoverError(String(e instanceof Error ? e.message : e));
    } finally {
      setDiscoverBusy(false);
    }
  }
  useEffect(() => {
    if (ready && saved.setup) void loadDiscover();
  }, [ready, saved.setup]);
  async function loadSavedDetails() {
    const visible =
      view === "playlist"
        ? (saved.playlists.find((p) => p.id === activePlaylist)?.tracks ?? [])
        : saved.library;
    const refs = visible
      .filter((t) => ["audius", "jamendo"].includes(t.source) && !t.url)
      .slice(0, 20);
    if (!refs.length) return;
    setDetailsBusy(true);
    const found = new Map<string, Track>();
    try {
      // Bounded and sequential: reload only user-saved IDs, never crawl a catalog.
      for (const track of refs)
        found.set(track.id, await api.resolveTrack(track));
    } catch (e) {
      fail(e);
    } finally {
      setSaved((s) => ({
        ...s,
        library: s.library.map((t) => found.get(t.id) ?? t),
        playlists: s.playlists.map((p) => ({
          ...p,
          tracks: p.tracks.map((t) => found.get(t.id) ?? t),
        })),
      }));
      setDetailsBusy(false);
    }
  }
  useEffect(() => {
    if (view === "library" || view === "playlist") void loadSavedDetails();
  }, [view, activePlaylist]);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      setUpdate(await api.checkUpdate());
    } catch (e) {
      setUpdate({
        status: "private",
        version: "0.1.1",
        url: null,
        message: `Could not check: ${String(e)}`,
      });
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    if (!ready) return;
    void check();
    const t = setInterval(() => void check(), UPDATE_INTERVAL);
    return () => clearInterval(t);
  }, [ready, check]);
  useEffect(() => {
    if (audio.current) audio.current.volume = saved.volume;
  }, [saved.volume]);
  useEffect(() => {
    filters.current.forEach((f, i) => {
      f.gain.value = saved.eq[i];
    });
  }, [saved.eq]);
  useEffect(() => {
    if (!current || view !== "playing") return;
    let disposed = false;
    setLyric({ plain: "Finding lyrics…", synced: "" });
    void api
      .lyrics(current)
      .then((l) => {
        if (!disposed) setLyric(l);
      })
      .catch(() => {
        if (!disposed)
          setLyric({
            plain:
              "No lyrics found for this track.\n\nYou can open an .lrc file below.",
            synced: "",
          });
      });
    return () => {
      disposed = true;
    };
  }, [current, view]);
  useEffect(() => {
    setListLimit(200);
    if (view === "search" && provider === "local")
      setResults(searchLocal([...saved.library, ...demos], query));
  }, [view, provider, query, saved.library]);
  useEffect(() => {
    if (view !== "search" || !["audius", "jamendo"].includes(provider)) return;
    const ticket = ++searchGeneration.current;
    if (query.trim().length < 2) {
      setResults([]);
      setBusy(false);
      return;
    }
    const timer = setTimeout(() => {
      setBusy(true);
      setError("");
      void api
        .search(provider, query, "", "")
        .then((tracks) => {
          if (ticket === searchGeneration.current) setResults(tracks);
        })
        .catch((e) => {
          if (ticket === searchGeneration.current) fail(e);
        })
        .finally(() => {
          if (ticket === searchGeneration.current) setBusy(false);
        });
    }, 500);
    return () => {
      clearTimeout(timer);
      ++searchGeneration.current;
    };
  }, [view, provider, query]);
  function connectEq() {
    if (!audio.current) return;
    if (!context.current) {
      const ctx = new AudioContext();
      context.current = ctx;
      const source = ctx.createMediaElementSource(audio.current);
      filters.current = frequencies.map((hz, i) => {
        const f = ctx.createBiquadFilter();
        f.type = "peaking";
        f.frequency.value = hz;
        f.Q.value = 1;
        f.gain.value = saved.eq[i];
        return f;
      });
      let prev: AudioNode = source;
      for (const filter of filters.current) {
        prev.connect(filter);
        prev = filter;
      }
      analyser.current = ctx.createAnalyser();
      analyser.current.fftSize = 512;
      prev.connect(analyser.current);
      analyser.current.connect(ctx.destination);
    }
    void context.current.resume();
  }
  async function play(track: Track, rest?: Track[]) {
    const ticket = ++generation.current;
    setError("");
    setBusy(true);
    setPosition(0);
    setDuration(track.duration_ms ?? 0);
    audio.current?.pause();
    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }
    setPlaying(false);
    setCurrent(track);
    if (rest) setQueue(rest);
    try {
      {
        track = await api.resolveTrack(track);
        if (ticket !== generation.current) return;
        setCurrent(track);
        setDuration(track.duration_ms ?? 0);
        let url = await api.audioUrl(track, saved.cloudflare, cfToken);
        // WebKit's media pipeline cannot stream all custom URI schemes. Windows
        // uses the range-capable asset.localhost HTTP handler without this copy.
        if (url.startsWith("asset:")) {
          const response = await fetch(url);
          if (!response.ok)
            throw new Error(
              `Local audio could not be opened (${response.status}).`,
            );
          const blob = await response.blob();
          if (ticket !== generation.current) return;
          url = URL.createObjectURL(blob);
          objectUrl.current = url;
        }
        if (ticket !== generation.current) return;
        if (!audio.current) return;
        audio.current.src = url;
        connectEq();
        await audio.current.play();
        setPlaying(true);
        setBusy(false);
      }
    } catch (e) {
      if (ticket === generation.current) fail(e);
    }
  }
  function advance(ignoreRepeat = false) {
    const s = playbackRef.current;
    if (!ignoreRepeat && s.repeat && currentRef.current) {
      void play(currentRef.current);
      return;
    }
    if (!s.queue.length) {
      setPlaying(false);
      return;
    }
    const index = s.shuffle ? Math.floor(Math.random() * s.queue.length) : 0;
    void play(
      s.queue[index],
      s.queue.filter((_, i) => i !== index),
    );
  }
  function toggle() {
    if (!current) {
      void play(demos[0], demos.slice(1));
      return;
    }
    if (playing) {
      audio.current?.pause();
      setPlaying(false);
    } else {
      connectEq();
      void audio.current
        ?.play()
        .then(() => setPlaying(true))
        .catch(fail);
    }
  }
  function seek(ms: number) {
    if (audio.current) audio.current.currentTime = ms / 1000;
    setPosition(ms);
  }
  function like(track: Track) {
    const exists = saved.library.some((t) => t.id === track.id);
    change(
      "library",
      exists
        ? saved.library.filter((t) => t.id !== track.id)
        : [...saved.library, track],
    );
    setNotice(exists ? "Removed from your library" : "Saved to your library");
  }
  async function runSearch(e?: { preventDefault(): void }) {
    e?.preventDefault();
    const ticket = ++searchGeneration.current;
    setView("search");
    setBusy(true);
    setError("");
    setResults([]);
    try {
      const tracks = await api.search(
        provider,
        query,
        saved.cloudflare,
        cfToken,
        saved.library,
      );
      if (ticket === searchGeneration.current) {
        setResults(tracks);
        setBusy(false);
      }
    } catch (e) {
      if (ticket === searchGeneration.current) fail(e);
    }
  }
  async function doImport() {
    try {
      const tracks = await api.importMusic();
      setSaved((s) => ({
        ...s,
        library: [
          ...s.library.filter((t) => !tracks.some((n) => n.id === t.id)),
          ...tracks,
        ],
      }));
      if (tracks.length)
        setNotice(
          `Added ${tracks.length} track${tracks.length === 1 ? "" : "s"} to your library`,
        );
    } catch (e) {
      fail(e);
    }
  }
  function applyFolder(result: api.FolderImport) {
    setSaved((s) => ({
      ...s,
      music_folder: result.folder,
      library: [
        ...s.library.filter(
          (t) => t.source !== "local" || !insideFolder(t.url, result.folder),
        ),
        ...result.tracks,
      ].slice(0, 5000),
    }));
    setNotice(
      `${result.tracks.length} tracks indexed${result.skipped ? ` · ${result.skipped} unreadable skipped` : ""}${result.truncated ? " · 5,000-track limit reached" : ""}`,
    );
  }
  async function doImportFolder(path?: string) {
    setScanning(true);
    setSetupError("");
    try {
      const result = await api.importFolder(path);
      if (result) applyFolder(result);
    } catch (e) {
      if (!saved.setup)
        setSetupError(String(e instanceof Error ? e.message : e));
      else fail(e);
    } finally {
      setScanning(false);
    }
  }
  async function finishSetup() {
    setSetupBusy(true);
    setSetupError("");
    try {
      if (cfBase.trim())
        await api.search("cloudflare", "", cfBase.trim(), cfToken);
      setSaved((s) => ({
        ...s,
        setup: true,
        cloudflare: cfBase.trim().replace(/\/+$/, ""),
      }));
    } catch (e) {
      setSetupError(String(e instanceof Error ? e.message : e));
    } finally {
      setSetupBusy(false);
    }
  }
  function createPlaylist(e: { preventDefault(): void }) {
    e.preventDefault();
    if (!playlistName?.trim()) return;
    const p: Playlist = {
      id: crypto.randomUUID(),
      name: playlistName.trim().slice(0, 80),
      tracks: [],
    };
    change("playlists", [...saved.playlists, p]);
    setActivePlaylist(p.id);
    setPlaylistName(null);
    setView("playlist");
  }
  async function toggleMini() {
    try {
      await api.mini(!compact);
      setCompact(!compact);
    } catch (e) {
      fail(e);
    }
  }
  const liked = (t: Track) => saved.library.some((s) => s.id === t.id);
  const selectedPlaylist = saved.playlists.find((p) => p.id === activePlaylist);
  const lyricLines = parseLrc(lyric.synced);
  const activeLine = lyricLines.reduce(
    (acc, line, i) => (line.at <= position ? i : acc),
    -1,
  );
  useEffect(() => {
    document.querySelector(".lyric-line.current")?.scrollIntoView({
      block: "center",
      behavior: saved.motion ? "smooth" : "instant",
    });
  }, [activeLine, saved.motion]);
  useEffect(() => {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const selector =
      'button:not(:disabled), input:not(:disabled), [tabindex="0"]';
    dialog
      .querySelector<HTMLElement>(
        '[autofocus], input:not([type="file"]), button',
      )
      ?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && saved.setup) {
        setPlaylistName(null);
        setAddTo(null);
      }
      if (e.key !== "Tab") return;
      const all = [...dialog.querySelectorAll<HTMLElement>(selector)].filter(
        (x) => x.offsetParent !== null,
      );
      const first = all[0],
        last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, [ready, saved.setup, playlistName === null, addTo?.id]);

  useEffect(() => {
    if (ready) void api.setFrame(saved.background).catch(() => {});
  }, [ready, saved.background]);
  // This opt-in, local-only smoke path operates the same visible controls as a person.
  // It is never enabled by a URL or remotely supplied content.
  useEffect(() => {
    if (!ready || !api.isTauri() || smokeStarted.current) return;
    smokeStarted.current = true;
    void (async () => {
      const config = await invoke<{
        enabled: boolean;
        feed: string | null;
        version: string;
        phase: string;
        music_folder: string | null;
        session_directory: string | null;
      }>("smoke_config");
      if (!config.enabled) return;
      const click = (id: string) => {
        const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
        if (!el) throw new Error(`Missing smoke control: ${id}`);
        el.click();
      };
      const report = async (stage: string, data: unknown) => {
        await invoke("smoke_report", { stage, data });
        for (let i = 0; i < 120; i++) {
          if (await invoke("smoke_ack", { stage })) return;
          await wait(250);
        }
        throw new Error(`Screenshot acknowledgement timed out for ${stage}`);
      };
      try {
        const target = (selector: string) => {
          const element = document.querySelector<HTMLElement>(selector)!;
          element.scrollIntoView({ block: "center", behavior: "instant" });
          const rect = element.getBoundingClientRect();
          return {
            client_x: rect.x + rect.width / 2,
            client_y: rect.y + rect.height / 2,
            viewport_width: window.innerWidth,
            viewport_height: window.innerHeight,
          };
        };
        await wait(500);
        if (config.phase === "updated") {
          setView("settings");
          setSetting("about");
          await wait(800);
          await report("updated", {
            version: await api.version(),
            visible_version: document.querySelector(
              '[data-testid="installed-version"]',
            )?.textContent,
            reopened_after_installer: true,
          });
          await invoke("smoke_report", {
            stage: "complete",
            data: { ok: true, version: await api.version() },
          });
          return;
        }
        let folderResult: api.FolderImport | null = null;
        if (config.music_folder) {
          folderResult = await api.importFolder(config.music_folder);
          if (!folderResult)
            throw new Error("The music fixture was not indexed.");
          applyFolder(folderResult);
          await wait(400);
        }
        await report("setup", {
          first_run: true,
          ...target('[data-testid="finish-setup"]'),
          note: "The Windows harness physically clicks this visible control.",
        });
        document
          .querySelector<HTMLElement>('[data-testid="finish-setup"]')
          ?.click();
        await wait(400);
        await report("ready", target('[data-testid="play-demo-0"]'));
        await wait(2500);
        const a = audio.current!;
        if (a.paused || a.currentTime < 1)
          throw new Error(
            `Signed-out demo did not advance: ${JSON.stringify({ current_time: a.currentTime, paused: a.paused, media_error: a.error?.message, ready_state: a.readyState, context: context.current?.state, src: a.currentSrc })}`,
          );
        const signal = () => {
          const data = new Float32Array(512);
          analyser.current?.getFloatTimeDomainData(data);
          return Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length);
        };
        const rms = signal();
        if (rms < 0.0001)
          throw new Error(
            "The demo clock advanced but the decoded audio graph was silent. Playback is not proven.",
          );
        document
          .querySelector("main")
          ?.scrollTo({ top: 0, behavior: "instant" });
        await report("home", {
          signed_out: true,
          paused: a.paused,
          current_time: a.currentTime,
          duration: a.duration,
          decoded_signal_rms: rms,
          track: "Afterglow",
          source: "bundled original WAV",
          note: "Decoded graph signal, not a claim about physical speakers.",
        });
        if (folderResult) {
          const track = folderResult.tracks.find(
            (t) => t.title === "Midnight windows",
          );
          if (
            !track ||
            track.artist !== "Cari fixture artist" ||
            track.album !== "Own music fixture" ||
            !track.cover_url
          )
            throw new Error(
              `Folder tags/cover missing: ${JSON.stringify(folderResult)}`,
            );
          await play(track);
          setView("library");
          await wait(2200);
          if (a.paused || a.currentTime < 1 || signal() < 0.0001)
            throw new Error(
              "Indexed music fixture did not decode and advance.",
            );
          const beforeSeek = a.currentTime;
          seek(10000);
          await wait(700);
          if (a.currentTime < 10)
            throw new Error("Indexed audio seek did not advance.");
          await report("folder", {
            tracks: folderResult.tracks,
            skipped: folderResult.skipped,
            signed_out: true,
            decoded_signal_rms: signal(),
            current_time: a.currentTime,
            before_seek: beforeSeek,
            seek_ms: 10000,
            files_indexed_in_place: true,
          });
        }
        await play(demos[0]);
        click("now-playing");
        await wait(600);
        await report("lyrics", { instrumental: true });
        click("settings");
        await wait(250);
        click("settings-about");
        await wait(300);
        click("check-updates");
        await wait(1200);
        const fixtureUpdate = config.feed
          ? await api.checkUpdate(config.feed)
          : null;
        if (fixtureUpdate && fixtureUpdate.status !== "available")
          throw new Error("Local update feed did not offer the fixture update");
        if (fixtureUpdate)
          setUpdate({
            ...fixtureUpdate,
            message: `LOCAL TEST FEED (not a published release). ${fixtureUpdate.message}`,
          });
        await wait(150);
        await report("about", {
          fixture_update: fixtureUpdate,
          interval_ms: UPDATE_INTERVAL,
          clicked_settings_check: true,
          visible_update:
            document.querySelector(".update-card")?.textContent ?? null,
        });
        if (config.feed) {
          click("settings-sources");
          await wait(250);
          const fields =
            document.querySelectorAll<HTMLInputElement>(".field-label input");
          const setter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          )!.set!;
          for (const [field, value] of [
            [fields[0], config.feed.replace(/\/latest$/, "/source")],
            [fields[1], "cari-local-fixture"],
          ] as const) {
            setter.call(field, value);
            field.dispatchEvent(new Event("input", { bubbles: true }));
            await wait(100);
          }
          const connect = [
            ...document.querySelectorAll<HTMLButtonElement>("button"),
          ].find((b) => b.textContent?.includes("Test & save source"));
          if (!connect) throw new Error("Missing source connect button");
          connect.click();
          await wait(700);
          if (
            !document
              .querySelector(".toast")
              ?.textContent?.includes("connected")
          )
            throw new Error(
              "Cloudflare fixture did not connect through Settings",
            );
          document
            .querySelector<HTMLButtonElement>(
              ".sidebar nav button:nth-child(2)",
            )!
            .click();
          await wait(200);
          [
            ...document.querySelectorAll<HTMLButtonElement>(
              ".source-tabs button",
            ),
          ]
            .find((b) => b.textContent === "Cloudflare")!
            .click();
          await wait(150);
          document
            .querySelector<HTMLButtonElement>(".search-action button")!
            .click();
          await wait(700);
          document.querySelector<HTMLButtonElement>(".track-main")?.click();
          await wait(2300);
          const sourceAudio = audio.current!;
          if (
            sourceAudio.paused ||
            sourceAudio.currentTime < 1 ||
            !(
              sourceAudio.currentSrc.includes("asset") ||
              sourceAudio.currentSrc.startsWith("blob:")
            )
          )
            throw new Error(
              `Cloudflare fixture audio did not play through the native cache: ${sourceAudio.currentSrc}`,
            );
          const sourceRms = signal();
          if (sourceRms < 0.0001)
            throw new Error(
              "The source audio clock advanced but the decoded graph was silent.",
            );
          await report("cloudflare", {
            signed_out: true,
            paused: sourceAudio.paused,
            current_time: sourceAudio.currentTime,
            duration: sourceAudio.duration,
            decoded_signal_rms: sourceRms,
            media_url: sourceAudio.currentSrc,
            native_cache: true,
            protocol: "Cari source v1",
            authorization: "fixture Bearer token; no real credentials",
            range: "bytes=0-",
            source: "local protocol stand-in, not deployed Cloudflare",
          });
        }
        const onlineProof: {
          signed_out: boolean;
          query: string;
          search_results: number;
          tracks: Record<string, unknown>[];
          proven: boolean;
          error?: string;
          note: string;
        } = {
          signed_out: true,
          query: "chill",
          search_results: 0,
          tracks: [],
          proven: false,
          note: "Live Audius API and session cache; no account, cookies, key or saved audio. Decoded signal is not physical speaker proof.",
        };
        try {
          const candidates = await api.search(
            "audius",
            onlineProof.query,
            "",
            "",
          );
          onlineProof.search_results = candidates.length;
          if (candidates.length < 3)
            throw new Error(
              "Audius returned fewer than three streamable search results.",
            );
          let nextProven = false;
          for (const [i, song] of candidates.slice(0, 3).entries()) {
            if (i !== 1 || !nextProven)
              await play(song, candidates.slice(i + 1));
            await wait(2800);
            const media = audio.current!;
            const beforeSeek = media.currentTime;
            const advanced =
              !media.paused && beforeSeek > 1 && signal() > 0.0001;
            const seekTo = Math.min(12, Math.max(2, media.duration / 2));
            seek(seekTo * 1000);
            await wait(900);
            const seekProven =
              Number.isFinite(seekTo) && media.currentTime >= seekTo;
            onlineProof.tracks.push({
              id: song.id,
              current_time: media.currentTime,
              before_seek: beforeSeek,
              seek_seconds: seekTo,
              seek_proven: seekProven,
              decoded_signal_rms: signal(),
              advanced,
              source: "audius",
              session_cache: true,
              media_error: media.error
                ? { code: media.error.code, message: media.error.message }
                : null,
              visible_error:
                document.querySelector('[role="alert"]')?.textContent ?? null,
            });
            if (i === 0 && advanced) {
              document
                .querySelector<HTMLButtonElement>('[aria-label="Next track"]')!
                .click();
              for (let n = 0; n < 180; n++) {
                if (
                  currentRef.current?.id === candidates[1].id &&
                  !media.paused &&
                  media.currentTime > 1
                ) {
                  nextProven = true;
                  break;
                }
                await wait(500);
              }
              onlineProof.tracks[0].next_proven = nextProven;
            }
          }
          onlineProof.proven =
            nextProven &&
            onlineProof.tracks.every(
              (t) => t.advanced === true && t.seek_proven === true,
            );
        } catch (e) {
          onlineProof.error = String(e);
        }
        setView("playing");
        await wait(500);
        await report("audius", {
          ...onlineProof,
          session_directory: config.session_directory,
        });
        const negativeResults = [];
        for (const name of [
          "wrong-digest",
          "missing-digest",
          "wrong-origin",
          "wrong-redirect",
        ]) {
          const result = await invoke<{
            refused: boolean;
            remaining_files: number;
          }>("smoke_probe_update", { case: name });
          if (!result.refused || result.remaining_files !== 0)
            throw new Error(`Unsafe fixture accepted: ${name}`);
          negativeResults.push(result);
        }
        setView("settings");
        setSetting("about");
        await wait(400);
        await report("update-negative", { cases: negativeResults });
        click("download-update");
        for (let i = 0; i < 180; i++) {
          if (document.querySelector('[data-testid="install-update"]')) break;
          await wait(500);
        }
        const download = await invoke<api.Download | null>("download_status");
        if (!download || download.version === config.version)
          throw new Error("The update was not downloaded and verified.");
        await report("update-downloaded", {
          ...download,
          separate_install_click_required: true,
          installed_version: await api.version(),
        });
        await report("install-ready", target('[data-testid="install-update"]'));
      } catch (e) {
        await invoke("smoke_report", {
          stage: "failure",
          data: { error: String(e) },
        });
      }
    })();
  }, [ready]); // Deliberately runs once; screenshots inspect the live application.

  function rows(tracks: Track[], empty: string) {
    if (!tracks.length)
      return (
        <div className="empty">
          <Music2 />
          <h3>{empty}</h3>
          <p>Find something you love, or bring your own music.</p>
          <button
            className="button"
            onClick={() => {
              setView("search");
              document.querySelector<HTMLInputElement>("#search")?.focus();
            }}
          >
            Find music <ChevronRight size={16} />
          </button>
        </div>
      );
    return (
      <div className="track-list">
        {tracks.slice(0, listLimit).map((t, i) => (
          <div
            className={`track-row ${current?.id === t.id ? "selected" : ""}`}
            key={`${t.id}-${i}`}
          >
            <button
              className="track-main"
              onClick={() => void play(t, tracks.slice(i + 1))}
              aria-label={`Play ${t.title}`}
            >
              <span className="track-number">
                {current?.id === t.id && playing ? <Bars /> : i + 1}
              </span>
              <Cover track={t} />
              <span className="track-text">
                <strong>{t.title}</strong>
                <small>{t.artist}</small>
              </span>
            </button>
            <span className="album-column">
              {t.source === "jamendo" ? (
                <JamendoCredit track={t} />
              ) : t.source === "audius" ? (
                <button
                  className="source-credit"
                  onClick={() => void api.openUrl(t.url || "https://audius.co")}
                >
                  Audius <ExternalLink size={10} />
                </button>
              ) : (
                (t.album ?? providerNames[t.source])
              )}
            </span>
            <span className="duration">{time(t.duration_ms)}</span>
            <IconButton
              label={liked(t) ? `Unsave ${t.title}` : `Save ${t.title}`}
              active={liked(t)}
              onClick={() => like(t)}
            >
              <Heart size={17} fill={liked(t) ? "currentColor" : "none"} />
            </IconButton>
            <IconButton
              label={`Queue ${t.title}`}
              onClick={() => {
                setQueue((q) => [...q, t]);
                setNotice("Added to queue");
              }}
            >
              <Plus size={17} />
            </IconButton>
            <IconButton
              label={`Add ${t.title} to playlist`}
              onClick={() => setAddTo(t)}
            >
              <MoreHorizontal size={18} />
            </IconButton>
          </div>
        ))}
        {tracks.length > listLimit && (
          <button
            className="button load-more"
            onClick={() => setListLimit((n) => n + 200)}
          >
            Show more · {listLimit} of {tracks.length}
          </button>
        )}
      </div>
    );
  }
  const nav = (id: View, title: string, icon: ReactNode, testid?: string) => (
    <button
      data-testid={testid}
      className={`nav-item ${view === id ? "selected" : ""}`}
      onClick={() => setView(id)}
    >
      {icon}
      <span>{title}</span>
      {id === "settings" && update?.status === "available" && (
        <span className="update-dot" />
      )}
    </button>
  );
  if (!ready)
    return (
      <div className="loading">
        <LoaderCircle className="spin" />
        <span>Opening Cari…</span>
      </div>
    );
  return (
    <div
      className={`app ${saved.background} ${saved.motion ? "motion" : ""} ${compact ? "mini" : ""} ${playing ? "is-playing" : ""}`}
    >
      <div className="ambient" aria-hidden="true" />
      {view === "playing" && current && !compact && (
        <div className="cover-light" aria-hidden="true" key={current.id}>
          <Cover track={current} />
        </div>
      )}
      <audio
        ref={audio}
        crossOrigin="anonymous"
        data-testid="audio"
        onTimeUpdate={() =>
          setPosition((audio.current?.currentTime ?? 0) * 1000)
        }
        onLoadedMetadata={() =>
          setDuration((audio.current?.duration ?? 0) * 1000)
        }
        onEnded={() => advance()}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onError={() => {
          setBusy(false);
          setPlaying(false);
          setError(
            "This audio file could not be played. The file may be missing, unsupported, or the source unavailable.",
          );
        }}
      />
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <span>
            Cari<span className="brand-period">.</span>
          </span>
          <span className="preview-label">preview</span>
        </div>
        <nav aria-label="Main">
          {nav("home", "Home", <Home size={19} />)}
          {nav("search", "Search", <Search size={19} />)}
          {nav("library", "Your library", <Library size={19} />)}
        </nav>
        <div className="sidebar-label">
          <span>Your playlists</span>
          <IconButton
            label="Create playlist"
            onClick={() => setPlaylistName("")}
          >
            <Plus size={16} />
          </IconButton>
        </div>
        <div className="playlist-nav">
          {saved.playlists.length ? (
            saved.playlists.map((p) => (
              <button
                className={`nav-item ${view === "playlist" && activePlaylist === p.id ? "selected" : ""}`}
                key={p.id}
                onClick={() => {
                  setView("playlist");
                  setActivePlaylist(p.id);
                }}
              >
                <ListMusic size={17} />
                <span>{p.name}</span>
              </button>
            ))
          ) : (
            <button
              className="first-playlist"
              onClick={() => setPlaylistName("")}
            >
              A place for your favorites.
              <br />
              <span>
                Make your first playlist <Plus size={13} />
              </span>
            </button>
          )}
        </div>
        <div className="sidebar-bottom">
          <div className="private-note">
            <CheckCircle2 size={16} />
            <span>
              Your music. Your PC.<small>No Cari account needed.</small>
            </span>
          </div>
          {nav("settings", "Settings", <Settings size={18} />, "settings")}
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <IconButton label="Go home" onClick={() => setView("home")}>
            <ArrowLeft size={18} />
          </IconButton>
          <form className="search-box" onSubmit={(e) => void runSearch(e)}>
            <Search size={17} />
            <input
              id="search"
              aria-label="Search music"
              placeholder="Search songs, artists and albums"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => {
                if (view !== "search") setView("search");
              }}
            />
            <kbd>↵</kbd>
          </form>
          <span className="local-badge">
            <span /> No account
          </span>
          <IconButton label="Now playing" onClick={() => setView("playing")}>
            <AudioLines size={19} />
          </IconButton>
        </header>
        <main className={view === "playing" ? "playing-main" : ""}>
          {error && (
            <div role="alert" className="error-banner">
              <Info size={18} />
              <span>{error}</span>
              <IconButton label="Dismiss error" onClick={() => setError("")}>
                <X size={16} />
              </IconButton>
            </div>
          )}
          {view === "home" && (
            <>
              <section className="hero">
                <div>
                  <h1>
                    Make yourself at home<span className="heading-dot">.</span>
                  </h1>
                  <p>Free songs from Audius, or your own files.</p>
                  <button
                    className="button primary"
                    onClick={() => {
                      const songs = discover.length ? discover : demos;
                      void play(songs[0], songs.slice(1));
                    }}
                  >
                    <Play size={16} fill="currentColor" /> Play something
                  </button>
                </div>
                <div className="hero-logo">
                  <Logo />
                </div>
              </section>
              <div className="mood-tabs">
                {["For you", "Focus", "Unwind", "Late night"].map((m) => (
                  <button
                    className={mood === m ? "selected" : ""}
                    key={m}
                    onClick={() => setMood(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <section
                className="audius-discovery"
                data-testid="audius-discovery"
              >
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">Independent sounds, wide open</p>
                    <h2>Trending on Audius</h2>
                    <p>Free to stream. No account. Yours to discover.</p>
                  </div>
                  <button
                    className="text-button"
                    disabled={discoverBusy}
                    onClick={() => void loadDiscover()}
                  >
                    <RefreshCw
                      size={14}
                      className={discoverBusy ? "spin" : ""}
                    />
                    {discoverBusy ? "Finding music…" : "Refresh"}
                  </button>
                </div>
                {discover.length > 0 ? (
                  <div className="album-grid">
                    {discover.slice(0, 5).map((t, i) => (
                      <div className="discovery-card" key={t.id}>
                        <button
                          className="album-card"
                          onClick={() => void play(t, discover.slice(i + 1))}
                        >
                          <div className="album-art">
                            <Cover track={t} />
                            <span className="art-play">
                              <Play size={22} fill="currentColor" />
                            </span>
                          </div>
                          <strong>{t.title}</strong>
                          <small>{t.artist}</small>
                        </button>
                        <button
                          className="source-credit"
                          onClick={() =>
                            void api.openUrl(t.url || "https://audius.co")
                          }
                        >
                          Audius <ExternalLink size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="discovery-status">
                    {discoverBusy ? (
                      <LoaderCircle className="spin" size={18} />
                    ) : (
                      <AudioLines size={18} />
                    )}
                    <span>
                      {discoverBusy
                        ? "Finding independent music…"
                        : discoverError || "No streamable tracks right now."}
                    </span>
                  </div>
                )}
              </section>
              <section>
                <div className="section-heading">
                  <div>
                    <h2>
                      {mood === "For you"
                        ? "Find your flow"
                        : mood === "Focus"
                          ? "A little less noise"
                          : mood === "Unwind"
                            ? "Let the day go"
                            : "The quiet hours"}
                    </h2>
                    <p>
                      Original instrumental sessions, ready offline. No ads, no
                      sign-in.
                    </p>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => void play(demos[0], demos.slice(1))}
                  >
                    Play all <Play size={14} fill="currentColor" />
                  </button>
                </div>
                <div className="album-grid">
                  {(mood === "Focus"
                    ? [demos[2], demos[3], demos[1], demos[4], demos[0]]
                    : mood === "Unwind"
                      ? [demos[4], demos[0], demos[3], demos[5], demos[1]]
                      : mood === "Late night"
                        ? [demos[1], demos[4], demos[2], demos[0], demos[3]]
                        : demos.slice(0, 5)
                  ).map((t) => (
                    <button
                      className="album-card"
                      key={t.id}
                      data-testid={
                        t.id === demos[0].id ? "play-demo-0" : undefined
                      }
                      onClick={() =>
                        void play(
                          t,
                          demos.filter((x) => x.id !== t.id),
                        )
                      }
                    >
                      <div className="album-art">
                        <Cover track={t} />
                        <span className="art-play">
                          <Play size={22} fill="currentColor" />
                        </span>
                        <span className="art-label">CARI SESSIONS</span>
                      </div>
                      <strong>{t.title}</strong>
                      <small>Original · Instrumental</small>
                    </button>
                  ))}
                </div>
              </section>
              <section className="home-lower">
                <div className="recent-section">
                  <div className="section-heading">
                    <div>
                      <h2>A soft place to land</h2>
                      <p>Your next few minutes, sorted.</p>
                    </div>
                    <IconButton
                      label="Play sessions"
                      onClick={() => void play(demos[0], demos.slice(1))}
                    >
                      <Play size={17} />
                    </IconButton>
                  </div>
                  <div className="mix-grid">
                    {demos.map((t, i) => (
                      <button
                        className="mix-item"
                        key={t.id}
                        onClick={() => void play(t, demos.slice(i + 1))}
                      >
                        <Cover track={t} />
                        <span>
                          <strong>{t.title}</strong>
                          <small>{t.artist}</small>
                        </span>
                        <span className="mix-time">{time(t.duration_ms)}</span>
                        <Play size={16} className="mix-play" />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="bring-music">
                  <span className="import-symbol">
                    <FolderOpen size={23} />
                  </span>
                  <h3>Bring your own favorites.</h3>
                  <p>
                    Keep your files close. Your library and playlists stay on
                    this PC.
                  </p>
                  <button className="button" onClick={() => void doImport()}>
                    Add music <Plus size={16} />
                  </button>
                  <small>MP3, WAV, FLAC, OGG & more</small>
                </div>
              </section>
              <section className="source-strip">
                <div>
                  <AudioLines size={20} />
                  <span>
                    <strong>More music, your way</strong>
                    <small>
                      Your own files, beautifully organized. Your Cloudflare
                      library, a connection away.
                    </small>
                  </span>
                </div>
                <button
                  className="text-button"
                  onClick={() => setView("search")}
                >
                  Explore sources <ChevronRight size={16} />
                </button>
              </section>
            </>
          )}
          {view === "search" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">Follow a feeling</p>
                  <h1>Find your next favorite.</h1>
                </div>
              </div>
              <div className="source-tabs" aria-label="Music source">
                {(
                  [
                    "local",
                    "audius",
                    ...(jamendoEnabled ? ["jamendo"] : []),
                    "cloudflare",
                  ] as Provider[]
                ).map((p) => (
                  <button
                    className={p === provider ? "selected" : ""}
                    key={p}
                    onClick={() => {
                      ++searchGeneration.current;
                      setBusy(false);
                      setProvider(p);
                      setResults([]);
                      setError("");
                    }}
                  >
                    {providerNames[p]}
                  </button>
                ))}
              </div>
              <div className="source-explanation">
                <Info size={17} />
                <span>
                  {provider === "cloudflare"
                    ? "Your own catalog, served with Cari's open Cloudflare source. Set its URL in Settings → Sources."
                    : provider === "jamendo"
                      ? "Independent music on Jamendo · Free, non-commercial streaming. Artist and Creative Commons licence on every song. No offline downloads. Search filters as you type."
                      : provider === "audius"
                        ? "Independent music on Audius. Signed-out, session-only streaming · No offline downloads. Search filters automatically after you type."
                        : "Instantly find songs, artists and albums in your indexed folders and saved music."}
                </span>
              </div>
              <form
                className="search-action"
                onSubmit={(e) => void runSearch(e)}
              >
                <span>
                  {provider === "cloudflare" && !query.trim()
                    ? "Leave the search empty to browse your catalog."
                    : provider === "local"
                      ? `${results.length} matches · Filters as you type`
                      : "Type above, then press Enter or Search."}
                </span>
                <button
                  className="button primary"
                  disabled={busy}
                  type="submit"
                >
                  {busy ? (
                    <LoaderCircle size={16} className="spin" />
                  ) : (
                    <Search size={16} />
                  )}{" "}
                  Search
                </button>
              </form>
              {busy && (
                <div className="empty">
                  <LoaderCircle className="spin" />
                  <p>Looking for your music…</p>
                </div>
              )}
              {!busy && rows(results, "What are you in the mood for?")}
            </>
          )}
          {view === "library" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">Kept close</p>
                  <h1>
                    Your library<span className="heading-dot">.</span>
                  </h1>
                  <p>{saved.library.length} tracks · Indexed on this PC</p>
                </div>
                <div className="library-actions">
                  <button className="button" onClick={() => void doImport()}>
                    <Plus size={17} /> Add files
                  </button>
                  <button
                    className="button primary"
                    disabled={scanning}
                    onClick={() => void doImportFolder()}
                  >
                    {scanning ? (
                      <LoaderCircle className="spin" size={17} />
                    ) : (
                      <FolderOpen size={17} />
                    )}{" "}
                    Add folder
                  </button>
                </div>
              </div>
              {saved.music_folder && (
                <div className="folder-summary">
                  <span title={saved.music_folder}>
                    <FolderOpen size={15} />
                    {saved.music_folder}
                  </span>
                  <button
                    className="text-button"
                    disabled={scanning}
                    onClick={() => void doImportFolder(saved.music_folder)}
                  >
                    <RefreshCw size={14} className={scanning ? "spin" : ""} />
                    {scanning ? "Scanning…" : "Rescan folder"}
                  </button>
                </div>
              )}
              {saved.library.some(
                (t) => ["audius", "jamendo"].includes(t.source) && !t.url,
              ) && (
                <button
                  className="text-button details-loader"
                  disabled={detailsBusy}
                  onClick={() => void loadSavedDetails()}
                >
                  {detailsBusy
                    ? "Loading saved Audius details…"
                    : "Load next saved Audius details"}{" "}
                  <RefreshCw size={13} />
                </button>
              )}
              {rows(saved.library, "Your favorites live here.")}
            </>
          )}
          {view === "playlist" && selectedPlaylist && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">Your playlist</p>
                  <h1>{selectedPlaylist.name}</h1>
                  <p>
                    {selectedPlaylist.tracks.length} tracks · Playlist saved on
                    this PC
                  </p>
                </div>
                <button
                  className="button primary"
                  disabled={!selectedPlaylist.tracks.length}
                  onClick={() =>
                    void play(
                      selectedPlaylist.tracks[0],
                      selectedPlaylist.tracks.slice(1),
                    )
                  }
                >
                  <Play size={17} fill="currentColor" /> Play
                </button>
              </div>
              {selectedPlaylist.tracks.some(
                (t) => ["audius", "jamendo"].includes(t.source) && !t.url,
              ) && (
                <button
                  className="text-button details-loader"
                  disabled={detailsBusy}
                  onClick={() => void loadSavedDetails()}
                >
                  {detailsBusy
                    ? "Loading saved Audius details…"
                    : "Load next saved Audius details"}{" "}
                  <RefreshCw size={13} />
                </button>
              )}
              {rows(selectedPlaylist.tracks, "Start with one good song.")}
              {selectedPlaylist.tracks.length > 0 && (
                <div className="playlist-edit">
                  <h3>Manage playlist</h3>
                  {selectedPlaylist.tracks.map((t, i) => (
                    <div key={`${t.id}-${i}`}>
                      <span>{t.title}</span>
                      <IconButton
                        label={`Remove ${t.title} from playlist`}
                        onClick={() =>
                          change(
                            "playlists",
                            saved.playlists.map((p) =>
                              p.id === selectedPlaylist.id
                                ? {
                                    ...p,
                                    tracks: p.tracks.filter((_, n) => n !== i),
                                  }
                                : p,
                            ),
                          )
                        }
                      >
                        <X size={15} />
                      </IconButton>
                    </div>
                  ))}
                </div>
              )}
              <button
                className="text-button danger"
                onClick={() => {
                  change(
                    "playlists",
                    saved.playlists.filter((p) => p.id !== activePlaylist),
                  );
                  setView("library");
                }}
              >
                Delete playlist
              </button>
            </>
          )}
          <div className={`now-playing ${view !== "playing" ? "hidden" : ""}`}>
            {current ? (
              <>
                <div className="now-art">
                  <Cover track={current} />
                  <div className="now-meta">
                    <p>
                      {current.source === "jamendo" ? (
                        <JamendoCredit track={current} />
                      ) : current.source === "audius" ? (
                        <button
                          className="source-credit"
                          onClick={() =>
                            void api.openUrl(current.url || "https://audius.co")
                          }
                        >
                          Streaming from Audius <ExternalLink size={12} />
                        </button>
                      ) : (
                        providerNames[current.source]
                      )}
                    </p>
                    <h1>{current.title}</h1>
                    <h3>{current.artist}</h3>
                    <div>
                      <IconButton
                        label={
                          liked(current)
                            ? "Unsave current track"
                            : "Save current track"
                        }
                        active={liked(current)}
                        onClick={() => like(current)}
                      >
                        <Heart
                          size={20}
                          fill={liked(current) ? "currentColor" : "none"}
                        />
                      </IconButton>
                      <button
                        className="text-button"
                        onClick={() => setAddTo(current)}
                      >
                        Add to playlist <Plus size={16} />
                      </button>
                    </div>
                  </div>
                </div>
                <div className="lyrics-pane">
                  <span className="lyrics-heading">
                    <Mic2 size={16} /> Lyrics
                  </span>
                  {lyricLines.length ? (
                    <div className="synced-lyrics">
                      {lyricLines.map((l, i) => (
                        <button
                          className={`lyric-line ${i === activeLine ? "current" : ""} ${i < activeLine ? "past" : ""}`}
                          key={`${l.at}-${i}`}
                          onClick={() => seek(l.at)}
                        >
                          {l.text || "♪"}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div
                      className={`plain-lyrics ${current.artist === "Cari sessions" ? "instrumental" : ""}`}
                    >
                      {lyric.plain}
                    </div>
                  )}
                  <label className="text-button lrc-import">
                    Open .lrc file <FolderOpen size={15} />
                    <input
                      type="file"
                      accept=".lrc,text/plain"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f && f.size < 1_000_000)
                          void f
                            .text()
                            .then((text) =>
                              setLyric({ plain: "", synced: text }),
                            );
                      }}
                    />
                  </label>
                  <small>
                    Lyrics via LRCLIB when available; supplied by its
                    contributors.
                  </small>
                </div>
              </>
            ) : (
              <div className="empty">
                <Disc3 size={40} />
                <h2>Something good is a play away.</h2>
                <button
                  className="button primary"
                  onClick={() => void play(demos[0], demos.slice(1))}
                >
                  <Play size={16} /> Play a Cari session
                </button>
              </div>
            )}
          </div>
          {view === "settings" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">Make it yours</p>
                  <h1>
                    Settings<span className="heading-dot">.</span>
                  </h1>
                </div>
              </div>
              <div className="settings-tabs">
                {["appearance", "sources", "equalizer", "about"].map((s) => (
                  <button
                    key={s}
                    data-testid={`settings-${s}`}
                    className={setting === s ? "selected" : ""}
                    onClick={() => setSetting(s)}
                  >
                    {s[0].toUpperCase() + s.slice(1)}
                  </button>
                ))}
              </div>
              {setting === "appearance" && (
                <section className="settings-section">
                  <h2>A background for your mood</h2>
                  <p>The same quiet space, in a different light.</p>
                  <Backgrounds
                    selected={saved.background}
                    select={(x) => change("background", x)}
                  />
                  <div className="setting-row">
                    <div>
                      <strong>Moving background</strong>
                      <p>
                        A slow drift, not a distraction. Honors reduced-motion
                        settings.
                      </p>
                    </div>
                    <button
                      className={`switch ${saved.motion ? "on" : ""}`}
                      role="switch"
                      aria-label="Moving background"
                      aria-checked={saved.motion}
                      onClick={() => change("motion", !saved.motion)}
                    >
                      <span />
                    </button>
                  </div>
                </section>
              )}
              {setting === "sources" && (
                <section className="settings-section">
                  <h2>Your Cloudflare library</h2>
                  <p>
                    Connect a source you control. The companion worker lives in{" "}
                    <code>cloudflare-source/</code>.
                  </p>
                  <label className="field-label">
                    Source URL
                    <input
                      type="url"
                      placeholder="https://music.example.workers.dev"
                      value={cfBase}
                      onChange={(e) => setCfBase(e.target.value)}
                    />
                  </label>
                  <label className="field-label">
                    Bearer token{" "}
                    <span>optional · kept in memory for this session only</span>
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="Leave empty for a public catalog"
                      value={cfToken}
                      onChange={(e) => setCfToken(e.target.value)}
                    />
                  </label>
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        await api.search("cloudflare", "", cfBase, cfToken);
                        change("cloudflare", cfBase.replace(/\/+$/, ""));
                        setNotice("Cloudflare source connected");
                      } catch (e) {
                        fail(e);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {busy ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <Check size={16} />
                    )}{" "}
                    Test & save source
                  </button>
                  <div className="source-policy">
                    <h3>Your music, without the noise</h3>
                    <p>
                      Cari plays your own music files and your Cloudflare
                      library. No advertising, no Cari account and no listening
                      analytics.
                    </p>
                    <p>
                      Your optional source token stays in memory for this
                      session. Only add audio you own or have permission to use.
                    </p>
                  </div>
                </section>
              )}
              {setting === "equalizer" && (
                <section className="settings-section">
                  <div className="section-heading">
                    <div>
                      <h2>Shape the sound</h2>
                      <p>
                        10-band equalizer · Local files and Cloudflare audio
                        only.
                      </p>
                    </div>
                    <button
                      className="text-button"
                      onClick={() => change("eq", Array(10).fill(0))}
                    >
                      Reset <RefreshCw size={14} />
                    </button>
                  </div>
                  <div className="eq">
                    {frequencies.map((f, i) => (
                      <label key={f}>
                        <span>
                          {saved.eq[i] > 0 ? "+" : ""}
                          {saved.eq[i]} dB
                        </span>
                        <input
                          type="range"
                          min="-12"
                          max="12"
                          step="1"
                          aria-label={`${f} Hz`}
                          value={saved.eq[i]}
                          onChange={(e) =>
                            change(
                              "eq",
                              saved.eq.map((v, n) =>
                                n === i ? Number(e.target.value) : v,
                              ),
                            )
                          }
                        />
                        <small>{f >= 1000 ? `${f / 1000}k` : f}</small>
                      </label>
                    ))}
                  </div>
                  <p className="muted">
                    Applies to every source in Cari, including your original
                    sessions.
                  </p>
                </section>
              )}
              {setting === "about" && (
                <section className="settings-section about">
                  <div className="about-brand">
                    <Logo />
                    <div>
                      <h2>Cari</h2>
                      <p data-testid="installed-version">
                        Version {appVersion} · Windows preview
                      </p>
                    </div>
                  </div>
                  <p>
                    A quiet place for your music. A new Rust desktop app, with a
                    web-based interface.
                    <br />
                    No Cari account. No ads in Cari. Your library stays with
                    you.
                  </p>
                  <div className="update-card">
                    <div>
                      <h3>
                        {checking
                          ? "Checking for updates…"
                          : update?.status === "available"
                            ? `Cari ${update.version} is available`
                            : "Official Cari updates"}
                      </h3>
                      <p>
                        {update?.message ??
                          "Checks Cari's own official GitHub releases."}
                      </p>
                      <small>
                        Automatic check every 3 minutes · Nothing installs
                        without you.
                      </small>
                    </div>
                    <button
                      className="button"
                      data-testid="check-updates"
                      disabled={checking}
                      onClick={() => void check()}
                    >
                      <RefreshCw size={16} className={checking ? "spin" : ""} />{" "}
                      Check for updates
                    </button>
                  </div>
                  {update?.status === "available" && !downloaded && (
                    <button
                      className="button primary"
                      data-testid="download-update"
                      disabled={downloading}
                      onClick={async () => {
                        setDownloading(true);
                        setError("");
                        try {
                          setDownloaded(await api.downloadUpdate());
                        } catch (e) {
                          fail(e);
                        } finally {
                          setDownloading(false);
                        }
                      }}
                    >
                      {downloading ? (
                        <LoaderCircle className="spin" size={16} />
                      ) : (
                        <Download size={16} />
                      )}
                      {downloading
                        ? "Downloading & verifying…"
                        : `Download Cari ${update.version}`}
                    </button>
                  )}
                  {downloaded && (
                    <div className="verified-update">
                      <CheckCircle2 size={21} />
                      <div>
                        <strong>Cari {downloaded.version} verified</strong>
                        <p>
                          {(downloaded.bytes / 1024 / 1024).toFixed(1)} MB ·
                          SHA-256 matches the official release
                        </p>
                        <code>{downloaded.sha256}</code>
                      </div>
                      <button
                        className="button primary"
                        data-testid="install-update"
                        disabled={installing}
                        onClick={async () => {
                          setInstalling(true);
                          setError("");
                          try {
                            await api.installUpdate();
                            setNotice(
                              "Installing Cari. Your player will reopen.",
                            );
                          } catch (e) {
                            setInstalling(false);
                            fail(e);
                          }
                        }}
                      >
                        Install & restart <RefreshCw size={15} />
                      </button>
                    </div>
                  )}
                  <div className="about-links">
                    <button
                      className="text-button"
                      onClick={() =>
                        void api.openUrl("https://github.com/Teiaogins/cari")
                      }
                    >
                      Source on GitHub <ExternalLink size={14} />
                    </button>
                    <span>GPL-3.0 · Original Cari code and artwork</span>
                  </div>
                  <p className="fine-print">
                    Visual inspiration: Aeri's public screenshots. No Aeri code,
                    assets, or lyrics service are included. Updates cannot be
                    fetched signed out while this repository is private. Update
                    verification trusts Cari's GitHub account and TLS, not a
                    separate signing key. Installers are unsigned; Windows may
                    show SmartScreen.
                  </p>
                  <div className="audius-legal">
                    {jamendoEnabled && (
                      <div>
                        <strong>
                          Jamendo · Free, non-commercial streaming
                        </strong>
                        <p>
                          Cari sends your searches and playback requests to
                          Jamendo only when you select it. Jamendo and its
                          artwork servers receive your IP address. Cari collects
                          no telemetry. No offline access or downloads. Saved
                          songs keep IDs only; details reload online. Jamendo
                          availability and rate limits apply.
                        </p>
                        <button
                          className="text-button"
                          onClick={() => void api.openUrl(api.JAMENDO_TERMS)}
                        >
                          Jamendo API Terms <ExternalLink size={12} />
                        </button>
                      </div>
                    )}
                    <strong>Audius · Independent music, streamed online</strong>
                    <p>
                      Audio, artwork and metadata are cached only for this
                      session. No offline downloads. Saved songs and playlists
                      keep only track IDs and reload details online. Audius
                      availability and rate limits apply.
                    </p>
                    <button
                      className="text-button"
                      onClick={() => void api.openUrl(api.AUDIUS_PRIVACY)}
                    >
                      Audius Privacy Policy <ExternalLink size={12} />
                    </button>
                    <button
                      className="text-button"
                      onClick={() => void api.openUrl(api.AUDIUS_TERMS)}
                    >
                      Audius API Terms <ExternalLink size={12} />
                    </button>
                  </div>
                </section>
              )}
            </>
          )}
        </main>
      </div>
      {queueOpen && (
        <aside className="queue-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Keep the feeling</p>
              <h2>
                Up next <span>{queue.length}</span>
              </h2>
            </div>
            <IconButton label="Close queue" onClick={() => setQueueOpen(false)}>
              <X size={19} />
            </IconButton>
          </div>
          {current && (
            <div className="queue-current">
              <Cover track={current} />
              <span>
                <small>Now playing</small>
                <strong>{current.title}</strong>
                <small>{current.artist}</small>
              </span>
              <AudioLines size={18} />
            </div>
          )}
          <div className="queue-list">
            {queue.length ? (
              queue.map((t, i) => (
                <div className="queue-item" key={`${t.id}-${i}`}>
                  <button onClick={() => void play(t, queue.slice(i + 1))}>
                    <Cover track={t} />
                    <span>
                      <strong>{t.title}</strong>
                      <small>{t.artist}</small>
                    </span>
                  </button>
                  <IconButton
                    label={`Move ${t.title} up`}
                    disabled={i === 0}
                    onClick={() => setQueue(move(queue, i, -1))}
                  >
                    <ArrowUp size={14} />
                  </IconButton>
                  <IconButton
                    label={`Move ${t.title} down`}
                    disabled={i === queue.length - 1}
                    onClick={() => setQueue(move(queue, i, 1))}
                  >
                    <ArrowDown size={14} />
                  </IconButton>
                  <IconButton
                    label={`Remove ${t.title} from queue`}
                    onClick={() => setQueue(queue.filter((_, n) => n !== i))}
                  >
                    <X size={14} />
                  </IconButton>
                </div>
              ))
            ) : (
              <div className="empty">
                <ListMusic />
                <h3>All caught up.</h3>
                <p>Add a song with the + beside it.</p>
              </div>
            )}
          </div>
          <button className="text-button" onClick={() => setQueue([])}>
            Clear queue
          </button>
        </aside>
      )}
      <footer className="player">
        <div className="seek-track">
          <input
            aria-label="Seek"
            type="range"
            min="0"
            max={Math.max(1, duration)}
            value={Math.min(position, duration || 1)}
            onChange={(e) => seek(Number(e.target.value))}
            disabled={!current}
            style={
              {
                "--progress": `${duration ? (position / duration) * 100 : 0}%`,
              } as React.CSSProperties
            }
          />
        </div>
        <div className="player-track">
          <button
            data-testid="now-playing"
            aria-label="Open now playing"
            onClick={() => setView("playing")}
          >
            {current ? (
              <Cover track={current} />
            ) : (
              <span className="empty-cover">
                <Music2 size={22} />
              </span>
            )}
            <span>
              <strong>{current?.title ?? "Nothing playing yet"}</strong>
              <small>
                {current?.artist ?? "Find something that feels like you"}
              </small>
            </span>
          </button>
          {current?.source === "jamendo" && (
            <span className="transport-credit">
              <JamendoCredit track={current} compact />
            </span>
          )}
          {current?.source === "audius" && (
            <button
              className="source-credit transport-credit"
              aria-label="Open this song on Audius"
              onClick={() =>
                void api.openUrl(current.url || "https://audius.co")
              }
            >
              Audius <ExternalLink size={10} />
            </button>
          )}
          {current && (
            <IconButton
              label={liked(current) ? "Unsave track" : "Save track"}
              active={liked(current)}
              onClick={() => like(current)}
            >
              <Heart
                size={18}
                fill={liked(current) ? "currentColor" : "none"}
              />
            </IconButton>
          )}
        </div>
        <div className="transport">
          <IconButton
            label="Shuffle"
            active={shuffle}
            onClick={() => setShuffle(!shuffle)}
          >
            <Shuffle size={17} />
          </IconButton>
          <IconButton
            label="Restart track"
            disabled={!current}
            onClick={() => seek(0)}
          >
            <SkipBack size={20} fill="currentColor" />
          </IconButton>
          <IconButton
            label={playing ? "Pause" : "Play"}
            className="main-play"
            onClick={toggle}
          >
            {busy && current ? (
              <LoaderCircle size={22} className="spin" />
            ) : playing ? (
              <Pause size={22} fill="currentColor" />
            ) : (
              <Play size={22} fill="currentColor" />
            )}
          </IconButton>
          <IconButton
            label="Next track"
            disabled={!queue.length}
            onClick={() => advance(true)}
          >
            <SkipForward size={20} fill="currentColor" />
          </IconButton>
          <IconButton
            label="Repeat current track"
            active={repeat}
            onClick={() => setRepeat(!repeat)}
          >
            <Repeat size={17} />
          </IconButton>
        </div>
        <div className="player-right">
          <span className="play-time" data-testid="play-time">
            {time(position)}
            <span> / {time(duration)}</span>
          </span>
          <Volume2 size={16} />
          <input
            type="range"
            aria-label="Volume"
            min="0"
            max="1"
            step="0.01"
            value={saved.volume}
            onChange={(e) => change("volume", Number(e.target.value))}
          />
          <IconButton
            label="Lyrics"
            active={view === "playing"}
            onClick={() => setView(view === "playing" ? "home" : "playing")}
          >
            <Mic2 size={17} />
          </IconButton>
          <IconButton
            label="Queue"
            active={queueOpen}
            onClick={() => setQueueOpen(!queueOpen)}
          >
            <ListMusic size={19} />
          </IconButton>
          <IconButton
            label={compact ? "Exit mini player" : "Mini player"}
            onClick={() => void toggleMini()}
          >
            {compact ? <Maximize2 size={17} /> : <Minus size={17} />}
          </IconButton>
        </div>
      </footer>
      {notice && (
        <div className="toast" role="status">
          <CheckCircle2 size={17} />
          {notice}
        </div>
      )}
      {!saved.setup && (
        <div className="modal-scrim">
          <section
            className="setup modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="setup-title"
          >
            <div className="setup-top">
              <Logo />
              <span>Cari · Make yourself at home</span>
              <span>01 / 01</span>
            </div>
            <p className="eyebrow">A space that sounds like you</p>
            <h1 id="setup-title">
              Hello, good listener<span className="heading-dot">.</span>
            </h1>
            <p>
              Pick your backdrop. Bring your favorites.
              <br />
              No Cari account, no ads in the app. Just a little room to listen.
            </p>
            <Backgrounds
              selected={saved.background}
              select={(x) => change("background", x)}
            />
            <div className="setup-sources">
              <div className="setup-folder">
                <span>
                  <FolderOpen size={19} />
                  <span>
                    <strong>
                      {saved.music_folder
                        ? "Your music folder is ready"
                        : "Where does your music live?"}
                    </strong>
                    <small>
                      {saved.music_folder
                        ? `${saved.library.length} tracks indexed · Files stay where they are`
                        : "Choose a folder, or start with the included Cari sessions."}
                    </small>
                  </span>
                </span>
                <button
                  className="button"
                  data-testid="choose-music-folder"
                  disabled={scanning}
                  onClick={() => void doImportFolder()}
                >
                  {scanning ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : (
                    <Plus size={15} />
                  )}{" "}
                  {saved.music_folder ? "Change folder" : "Choose folder"}
                </button>
              </div>
              <label className="setup-cloudflare">
                Cloudflare address{" "}
                <span>optional · add a protected source later in Settings</span>
                <input
                  type="url"
                  aria-label="Setup Cloudflare address"
                  placeholder="https://your-music.example.workers.dev"
                  value={cfBase}
                  onChange={(e) => setCfBase(e.target.value)}
                />
              </label>
            </div>
            {setupError && (
              <div className="error-banner" role="alert">
                <Info size={16} />
                {setupError}
              </div>
            )}
            <div className="setup-foot">
              <span>
                <CheckCircle2 size={15} /> Your library stays on this PC
              </span>
              <button
                className="button primary"
                data-testid="finish-setup"
                disabled={setupBusy || scanning}
                onClick={() => void finishSetup()}
              >
                {setupBusy ? "Connecting…" : "Let's listen"}{" "}
                <ChevronRight size={17} />
              </button>
            </div>
            <p className="fine-print">
              Your files stay in their original folder. Background, music folder
              and Cloudflare connection can all be changed later. No account
              needed. Opening Now Playing looks up lyrics using the song title
              and artist on LRCLIB.
            </p>
            <div className="setup-online-note">
              Online discovery uses Audius, with session-only streaming and no
              offline downloads.
              <span>
                <button onClick={() => void api.openUrl(api.AUDIUS_PRIVACY)}>
                  Audius Privacy Policy <ExternalLink size={10} />
                </button>
                <button onClick={() => void api.openUrl(api.AUDIUS_TERMS)}>
                  Audius API Terms <ExternalLink size={10} />
                </button>
              </span>
            </div>
          </section>
        </div>
      )}
      {playlistName !== null && (
        <div className="modal-scrim">
          <form
            className="modal small-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="playlist-title"
            onSubmit={createPlaylist}
          >
            <IconButton
              label="Close dialog"
              onClick={() => setPlaylistName(null)}
            >
              <X size={18} />
            </IconButton>
            <ListMusic size={28} />
            <h2 id="playlist-title">Give it a name.</h2>
            <p>A little collection, all yours.</p>
            <input
              autoFocus
              aria-label="Playlist name"
              maxLength={80}
              placeholder="Songs for the way home"
              value={playlistName}
              onChange={(e) => setPlaylistName(e.target.value)}
            />
            <button
              className="button primary"
              disabled={!playlistName.trim()}
              type="submit"
            >
              Create playlist <Plus size={16} />
            </button>
          </form>
        </div>
      )}
      {addTo && (
        <div className="modal-scrim">
          <section
            className="modal small-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-title"
          >
            <IconButton label="Close dialog" onClick={() => setAddTo(null)}>
              <X size={18} />
            </IconButton>
            <h2 id="add-title">Add to a playlist</h2>
            <p>{addTo.title}</p>
            {saved.playlists.length ? (
              saved.playlists.map((p) => (
                <button
                  className="playlist-choice"
                  key={p.id}
                  onClick={() => {
                    change(
                      "playlists",
                      saved.playlists.map((x) =>
                        x.id === p.id
                          ? { ...x, tracks: [...x.tracks, addTo] }
                          : x,
                      ),
                    );
                    setAddTo(null);
                    setNotice(`Added to ${p.name}`);
                  }}
                >
                  <ListMusic size={18} />
                  {p.name}
                  <Plus size={16} />
                </button>
              ))
            ) : (
              <p>Create a playlist from the sidebar first.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
function Backgrounds({
  selected,
  select,
}: {
  selected: Saved["background"];
  select: (v: Saved["background"]) => void;
}) {
  return (
    <div className="backgrounds">
      {(
        [
          { key: "midnight", name: "Midnight blue" },
          { key: "mist", name: "Deep sea" },
          { key: "dusk", name: "Violet night" },
          { key: "black", name: "Pure black" },
        ] as const
      ).map((b) => (
        <button
          className={`background-choice ${selected === b.key ? "selected" : ""}`}
          aria-pressed={selected === b.key}
          onClick={() => select(b.key)}
          key={b.key}
        >
          <span className={`background-swatch ${b.key}`}>
            {selected === b.key && (
              <span>
                <Check size={17} />
              </span>
            )}
          </span>
          <strong>{b.name}</strong>
        </button>
      ))}
    </div>
  );
}
