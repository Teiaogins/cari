import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, AudioLines, Check, CheckCircle2, ChevronRight, Disc3, Download, ExternalLink, FolderOpen, Heart, Home, Info, Library, ListMusic, LoaderCircle, Maximize2, Mic2, Minus, MoreHorizontal, Music2, Pause, Play, Plus, RefreshCw, Repeat, Search, Settings, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Sparkles, Volume2, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import * as api from "./api";
import { defaults, demos, move, parseLrc, providerNames, time, type Playlist, type Provider, type Saved, type Track } from "./model";

type View = "home" | "search" | "library" | "playlist" | "playing" | "settings";
const frequencies = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const UPDATE_INTERVAL = 180_000;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
function IconButton({ label, children, onClick, active = false, disabled = false, className = "" }: { label: string; children: ReactNode; onClick?: () => void; active?: boolean; disabled?: boolean; className?: string }) {
  return <button type="button" title={label} aria-label={label} aria-pressed={active} className={`icon-button ${active ? "active" : ""} ${className}`} onClick={onClick} disabled={disabled}>{children}</button>;
}
function Cover({ track, className = "" }: { track: Track; className?: string }) {
  return <div className={`cover ${className}`}>{track.cover_url ? <img src={track.cover_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = "none"; }} /> : <Disc3 />}</div>;
}
export default function App() {
  const [saved, setSaved] = useState<Saved>(structuredClone(defaults));
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("home");
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState<Provider>("youtube");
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
  const [lyric, setLyric] = useState({ plain: "", synced: "" });
  const [mood, setMood] = useState("For you");
  const audio = useRef<HTMLAudioElement>(null);
  const generation = useRef(0);
  const searchGeneration = useRef(0);
  const context = useRef<AudioContext | null>(null);
  const filters = useRef<BiquadFilterNode[]>([]);
  const yt = useRef<any>(null);
  const playerHost = useRef<HTMLDivElement>(null);
  const currentRef = useRef(current); currentRef.current = current;
  const playbackRef = useRef({ queue, repeat, shuffle }); playbackRef.current = { queue, repeat, shuffle };
  const smokeStarted = useRef(false);

  useEffect(() => { void api.load().then(s => { setSaved(s); setCfBase(s.cloudflare); setReady(true); }); }, []);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => { void api.save(saved).catch(() => setError("Your changes could not be saved. Check available disk space.")); }, 250);
    return () => clearTimeout(timer);
  }, [saved, ready]);
  useEffect(() => { if (notice) { const t = setTimeout(() => setNotice(""), 4500); return () => clearTimeout(t); } }, [notice]);
  const change = <K extends keyof Saved>(key: K, value: Saved[K]) => setSaved(s => ({ ...s, [key]: value }));
  const fail = (e: unknown) => { setError(e instanceof Error ? e.message : String(e)); setBusy(false); };
  const check = useCallback(async () => {
    setChecking(true);
    try { setUpdate(await api.checkUpdate()); } catch (e) { setUpdate({ status: "private", version: "0.1.0", url: null, message: `Could not check: ${String(e)}` }); }
    finally { setChecking(false); }
  }, []);
  useEffect(() => { if (!ready) return; void check(); const t = setInterval(() => void check(), UPDATE_INTERVAL); return () => clearInterval(t); }, [ready, check]);
  useEffect(() => { if (audio.current) audio.current.volume = saved.volume; yt.current?.setVolume?.(saved.volume * 100); }, [saved.volume]);
  useEffect(() => { filters.current.forEach((f, i) => { f.gain.value = saved.eq[i]; }); }, [saved.eq]);
  useEffect(() => {
    if (!current) return;
    let disposed = false; setLyric({ plain: "Finding lyrics…", synced: "" });
    void api.lyrics(current).then(l => { if (!disposed) setLyric(l); }).catch(() => { if (!disposed) setLyric({ plain: "No lyrics found for this track.\n\nYou can open an .lrc file below.", synced: "" }); });
    return () => { disposed = true; };
  }, [current]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (yt.current?.getCurrentTime) {
        setPosition((yt.current.getCurrentTime() || 0) * 1000);
        setDuration((yt.current.getDuration() || 0) * 1000);
      }
    }, 500);
    return () => clearInterval(timer);
  }, []);
  function connectEq() {
    if (!audio.current) return;
    if (!context.current) {
      const ctx = new AudioContext(); context.current = ctx;
      const source = ctx.createMediaElementSource(audio.current);
      filters.current = frequencies.map((hz, i) => { const f = ctx.createBiquadFilter(); f.type = "peaking"; f.frequency.value = hz; f.Q.value = 1; f.gain.value = saved.eq[i]; return f; });
      let prev: AudioNode = source; for (const filter of filters.current) { prev.connect(filter); prev = filter; } prev.connect(ctx.destination);
    }
    void context.current.resume();
  }
  async function play(track: Track, rest?: Track[]) {
    const ticket = ++generation.current;
    setError(""); setBusy(true); setPosition(0); setDuration(track.duration_ms ?? 0);
    audio.current?.pause(); yt.current?.destroy?.(); yt.current = null; setPlaying(false); setCurrent(track);
    if (rest) setQueue(rest);
    try {
      if (track.video_id) {
        setView("playing");
        if (!(window as any).YT?.Player) {
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error("YouTube's player could not load. Check your connection.")), 15000);
            (window as any).onYouTubeIframeAPIReady = () => { clearTimeout(timeout); resolve(); };
            const old = document.querySelector("#youtube-api"); old?.remove();
            const script = document.createElement("script"); script.id = "youtube-api"; script.src = "https://www.youtube.com/iframe_api";
            script.onerror = () => { clearTimeout(timeout); reject(new Error("YouTube is unavailable on this connection.")); }; document.head.appendChild(script);
          });
        }
        if (ticket !== generation.current) return;
        await wait(40);
        if (!playerHost.current) throw new Error("The YouTube player is not ready. Try again.");
        const slot = document.createElement("div"); playerHost.current.replaceChildren(slot);
        yt.current = new (window as any).YT.Player(slot, {
          width: "100%", height: "100%", videoId: track.video_id,
          host: "https://www.youtube-nocookie.com",
          playerVars: { playsinline: 1, origin: window.location.origin },
          events: {
            onReady: (e: any) => { e.target.setVolume(saved.volume * 100); e.target.playVideo(); setBusy(false); },
            onStateChange: (e: any) => { setPlaying(e.data === 1); if (e.data === 0) advance(); },
            onError: (e: any) => { setBusy(false); setPlaying(false); setError(`YouTube playback failed (code ${e.data}). This video may require sign-in, disallow embeds, or be unavailable here. Cari does not bypass these restrictions.`); },
          },
        });
      } else {
        const url = await api.audioUrl(track, saved.cloudflare, cfToken);
        if (ticket !== generation.current) return;
        if (!audio.current) return;
        audio.current.src = url; connectEq(); await audio.current.play(); setPlaying(true); setBusy(false);
      }
    } catch (e) { if (ticket === generation.current) fail(e); }
  }
  function advance() {
    const s = playbackRef.current;
    if (s.repeat && currentRef.current) { void play(currentRef.current); return; }
    if (!s.queue.length) { setPlaying(false); return; }
    const index = s.shuffle ? Math.floor(Math.random() * s.queue.length) : 0;
    void play(s.queue[index], s.queue.filter((_, i) => i !== index));
  }
  function toggle() {
    if (!current) { void play(demos[0], demos.slice(1)); return; }
    if (current.video_id) { if (playing) yt.current?.pauseVideo(); else yt.current?.playVideo(); }
    else if (playing) { audio.current?.pause(); setPlaying(false); }
    else { connectEq(); void audio.current?.play().then(() => setPlaying(true)).catch(fail); }
  }
  function seek(ms: number) { if (current?.video_id) yt.current?.seekTo(ms / 1000, true); else if (audio.current) audio.current.currentTime = ms / 1000; setPosition(ms); }
  function like(track: Track) {
    const exists = saved.library.some(t => t.id === track.id);
    change("library", exists ? saved.library.filter(t => t.id !== track.id) : [...saved.library, track]);
    setNotice(exists ? "Removed from your library" : "Saved to your library");
  }
  async function runSearch(e?: { preventDefault(): void }) {
    e?.preventDefault(); const ticket = ++searchGeneration.current;
    setView("search"); setBusy(true); setError(""); setResults([]);
    try {
      const tracks = provider === "local" ? [...demos, ...saved.library].filter(t => `${t.title} ${t.artist}`.toLowerCase().includes(query.toLowerCase())) : await api.search(provider, query, saved.cloudflare, cfToken);
      if (ticket === searchGeneration.current) { setResults(tracks); setBusy(false); }
    } catch (e) { if (ticket === searchGeneration.current) fail(e); }
  }
  async function doImport() {
    try { const tracks = await api.importMusic(); setSaved(s => ({ ...s, library: [...s.library.filter(t => !tracks.some(n => n.id === t.id)), ...tracks] })); if (tracks.length) setNotice(`Added ${tracks.length} track${tracks.length === 1 ? "" : "s"} to your library`); } catch (e) { fail(e); }
  }
  function createPlaylist(e: { preventDefault(): void }) {
    e.preventDefault(); if (!playlistName?.trim()) return;
    const p: Playlist = { id: crypto.randomUUID(), name: playlistName.trim().slice(0, 80), tracks: [] };
    change("playlists", [...saved.playlists, p]); setActivePlaylist(p.id); setPlaylistName(null); setView("playlist");
  }
  async function toggleMini() { try { await api.mini(!compact); setCompact(!compact); } catch (e) { fail(e); } }
  const liked = (t: Track) => saved.library.some(s => s.id === t.id);
  const selectedPlaylist = saved.playlists.find(p => p.id === activePlaylist);
  const lyricLines = parseLrc(lyric.synced);
  const activeLine = lyricLines.reduce((acc, line, i) => line.at <= position ? i : acc, -1);
  useEffect(() => { document.querySelector(".lyric-line.current")?.scrollIntoView({ block: "center", behavior: saved.motion ? "smooth" : "instant" }); }, [activeLine, saved.motion]);
  useEffect(() => {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const selector = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]';
    dialog.querySelector<HTMLElement>('[autofocus], input:not([type="file"]), button')?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && saved.setup) { setPlaylistName(null); setAddTo(null); }
      if (e.key !== "Tab") return;
      const all = [...dialog.querySelectorAll<HTMLElement>(selector)].filter(x => x.offsetParent !== null);
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus(); };
  }, [ready, saved.setup, playlistName === null, addTo?.id]);

  // This opt-in, local-only smoke path operates the same visible controls as a person.
  // It is never enabled by a URL or remotely supplied content.
  useEffect(() => {
    if (!ready || !api.isTauri() || smokeStarted.current) return;
    smokeStarted.current = true;
    void (async () => {
      const config = await invoke<{ enabled: boolean; feed: string | null }>("smoke_config"); if (!config.enabled) return;
      const click = (id: string) => { const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`); if (!el) throw new Error(`Missing smoke control: ${id}`); el.click(); };
      const report = async (stage: string, data: unknown) => {
        await invoke("smoke_report", { stage, data });
        for (let i = 0; i < 120; i++) { if (await invoke("smoke_ack", { stage })) return; await wait(250); }
        throw new Error(`Screenshot acknowledgement timed out for ${stage}`);
      };
      try {
        await wait(500); document.querySelector<HTMLElement>('[data-testid="finish-setup"]')?.click(); await wait(400);
        click("play-demo-0"); await wait(2500);
        const a = audio.current!;
        if (a.paused || a.currentTime < 1) throw new Error(`Signed-out demo did not advance: ${a.currentTime}`);
        await report("home", { signed_out: true, paused: a.paused, current_time: a.currentTime, duration: a.duration, track: "Afterglow", source: "bundled original WAV" });
        click("now-playing"); await wait(600); await report("lyrics", { instrumental: true });
        click("settings"); await wait(250); click("settings-about"); await wait(300);
        const fixtureUpdate = config.feed ? await api.checkUpdate(config.feed) : null;
        if (fixtureUpdate && fixtureUpdate.status !== "available") throw new Error("Local update feed did not offer the fixture update");
        if (fixtureUpdate) setUpdate(fixtureUpdate);
        await report("about", { fixture_update: fixtureUpdate, interval_ms: UPDATE_INTERVAL });
        // A live, cookie-free official embed is attempted separately; failures are evidence, not hidden.
        await play({ id: "youtube-jfKfPfyJRdk", title: "Signed-out YouTube playback probe", artist: "YouTube official embedded player", album: null, source: "youtube", url: "https://www.youtube.com/watch?v=jfKfPfyJRdk", video_id: "jfKfPfyJRdk", duration_ms: null, cover_url: null });
        await wait(15000);
        const ytTime = yt.current?.getCurrentTime?.() ?? 0;
        await report("youtube", { signed_out: true, current_time: ytTime, proven: ytTime > 1 && yt.current?.getPlayerState?.() === 1, player_state: yt.current?.getPlayerState?.() ?? null, visible_error: document.querySelector('[role="alert"]')?.textContent ?? null, note: "Official embedded player; no ad blocking or protected-stream extraction." });
        await invoke("smoke_report", { stage: "complete", data: { ok: true } });
      } catch (e) { await invoke("smoke_report", { stage: "failure", data: { error: String(e) } }); }
    })();
  }, [ready]); // Deliberately runs once; screenshots inspect the live application.

  function rows(tracks: Track[], empty: string) {
    if (!tracks.length) return <div className="empty"><Music2 /><h3>{empty}</h3><p>Find something you love, or bring your own music.</p><button className="button" onClick={() => { setView("search"); document.querySelector<HTMLInputElement>("#search")?.focus(); }}>Find music <ChevronRight size={16} /></button></div>;
    return <div className="track-list">{tracks.map((t, i) => <div className={`track-row ${current?.id === t.id ? "selected" : ""}`} key={`${t.id}-${i}`}>
      <button className="track-main" onClick={() => void play(t, tracks.slice(i + 1))} aria-label={`Play ${t.title}`}><span className="track-number">{current?.id === t.id && playing ? <AudioLines size={15} /> : i + 1}</span><Cover track={t} /><span className="track-text"><strong>{t.title}</strong><small>{t.artist}</small></span></button>
      <span className="album-column">{t.album ?? providerNames[t.source]}</span><span className="duration">{time(t.duration_ms)}</span>
      <IconButton label={liked(t) ? `Unsave ${t.title}` : `Save ${t.title}`} active={liked(t)} onClick={() => like(t)}><Heart size={17} fill={liked(t) ? "currentColor" : "none"} /></IconButton>
      <IconButton label={`Queue ${t.title}`} onClick={() => { setQueue(q => [...q, t]); setNotice("Added to queue"); }}><Plus size={17} /></IconButton>
      <IconButton label={`Add ${t.title} to playlist`} onClick={() => setAddTo(t)}><MoreHorizontal size={18} /></IconButton>
    </div>)}</div>;
  }
  const nav = (id: View, title: string, icon: ReactNode, testid?: string) => <button data-testid={testid} className={`nav-item ${view === id ? "selected" : ""}`} onClick={() => setView(id)}>{icon}<span>{title}</span>{id === "settings" && update?.status === "available" && <span className="update-dot" />}</button>;
  if (!ready) return <div className="loading"><LoaderCircle className="spin" /><span>Opening Cari…</span></div>;
  return <div className={`app ${saved.background} ${saved.motion ? "motion" : ""} ${compact ? "mini" : ""}`}>
    <div className="ambient" aria-hidden="true" />
    <audio ref={audio} data-testid="audio" onTimeUpdate={() => setPosition((audio.current?.currentTime ?? 0) * 1000)} onLoadedMetadata={() => setDuration((audio.current?.duration ?? 0) * 1000)} onEnded={advance} onPause={() => { if (!current?.video_id) setPlaying(false); }} onPlay={() => setPlaying(true)} onError={() => { setBusy(false); setPlaying(false); setError("This audio file could not be played. The file may be missing, unsupported, or the source unavailable."); }} />
    <aside className="sidebar">
      <div className="brand"><span className="brand-symbol"><AudioLines size={22} strokeWidth={2.5} /></span><span>Cari<span className="brand-period">.</span></span><span className="preview-label">preview</span></div>
      <nav aria-label="Main">{nav("home", "Home", <Home size={19} />)}{nav("search", "Search", <Search size={19} />)}{nav("library", "Your library", <Library size={19} />)}</nav>
      <div className="sidebar-label"><span>Your playlists</span><IconButton label="Create playlist" onClick={() => setPlaylistName("")}><Plus size={16} /></IconButton></div>
      <div className="playlist-nav">{saved.playlists.length ? saved.playlists.map(p => <button className={`nav-item ${view === "playlist" && activePlaylist === p.id ? "selected" : ""}`} key={p.id} onClick={() => { setView("playlist"); setActivePlaylist(p.id); }}><ListMusic size={17} /><span>{p.name}</span></button>) : <button className="first-playlist" onClick={() => setPlaylistName("")}>A place for your favorites.<br /><span>Make your first playlist <Plus size={13} /></span></button>}</div>
      <div className="sidebar-bottom"><div className="private-note"><CheckCircle2 size={16} /><span>Your music. Your PC.<small>No Cari account needed.</small></span></div>{nav("settings", "Settings", <Settings size={18} />, "settings")}</div>
    </aside>
    <div className="workspace">
      <header className="topbar"><IconButton label="Go home" onClick={() => setView("home")}><ArrowLeft size={18} /></IconButton><form className="search-box" onSubmit={e => void runSearch(e)}><Search size={17} /><input id="search" aria-label="Search music" placeholder="Search songs, artists, or paste a link" value={query} onChange={e => setQuery(e.target.value)} onFocus={() => { if (view !== "search") setView("search"); }} /><kbd>↵</kbd></form><span className="local-badge"><span /> No account</span><IconButton label="Now playing" onClick={() => setView("playing")}><AudioLines size={19} /></IconButton></header>
      <main className={view === "playing" ? "playing-main" : ""}>
        {error && <div role="alert" className="error-banner"><Info size={18} /><span>{error}</span><IconButton label="Dismiss error" onClick={() => setError("")}><X size={16} /></IconButton></div>}
        {view === "home" && <>
          <div className="page-heading"><div><p className="eyebrow">A little room to listen</p><h1>Make yourself at home<span className="heading-dot">.</span></h1></div><span className="session-mark"><Sparkles size={15} /> Just press play</span></div>
          <div className="mood-tabs">{["For you", "Focus", "Unwind", "Late night"].map(m => <button className={mood === m ? "selected" : ""} key={m} onClick={() => setMood(m)}>{m}</button>)}</div>
          <section><div className="section-heading"><div><h2>{mood === "For you" ? "Find your flow" : mood === "Focus" ? "A little less noise" : mood === "Unwind" ? "Let the day go" : "The quiet hours"}</h2><p>Original instrumental sessions, ready offline. No ads, no sign-in.</p></div><button className="text-button" onClick={() => void play(demos[0], demos.slice(1))}>Play all <Play size={14} fill="currentColor" /></button></div>
            <div className="album-grid">{(mood === "Focus" ? [demos[2], demos[3], demos[1], demos[4], demos[0]] : mood === "Unwind" ? [demos[4], demos[0], demos[3], demos[5], demos[1]] : mood === "Late night" ? [demos[1], demos[4], demos[2], demos[0], demos[3]] : demos.slice(0, 5)).map(t => <button className="album-card" key={t.id} data-testid={t.id === demos[0].id ? "play-demo-0" : undefined} onClick={() => void play(t, demos.filter(x => x.id !== t.id))}><div className="album-art"><Cover track={t} /><span className="art-play"><Play size={22} fill="currentColor" /></span><span className="art-label">CARI SESSIONS</span></div><strong>{t.title}</strong><small>Original · Instrumental</small></button>)}</div>
          </section>
          <section className="home-lower"><div className="recent-section"><div className="section-heading"><div><h2>A soft place to land</h2><p>Your next few minutes, sorted.</p></div><IconButton label="Play sessions" onClick={() => void play(demos[0], demos.slice(1))}><Play size={17} /></IconButton></div><div className="mix-grid">{demos.map((t, i) => <button className="mix-item" key={t.id} onClick={() => void play(t, demos.slice(i + 1))}><Cover track={t} /><span><strong>{t.title}</strong><small>{t.artist}</small></span><span className="mix-time">{time(t.duration_ms)}</span><Play size={16} className="mix-play" /></button>)}</div></div><div className="bring-music"><span className="import-symbol"><FolderOpen size={23} /></span><h3>Bring your own favorites.</h3><p>Keep your files close. Your library and playlists stay on this PC.</p><button className="button" onClick={() => void doImport()}>Add music <Plus size={16} /></button><small>MP3, WAV, FLAC, OGG & more</small></div></section>
          <section className="source-strip"><div><AudioLines size={20} /><span><strong>More music, your way</strong><small>Search YouTube, match Spotify & Deezer, or connect your Cloudflare library.</small></span></div><button className="text-button" onClick={() => setView("search")}>Explore sources <ChevronRight size={16} /></button></section>
        </>}
        {view === "search" && <>
          <div className="page-heading"><div><p className="eyebrow">Follow a feeling</p><h1>Find your next favorite.</h1></div></div>
          <div className="source-tabs" aria-label="Music source">{(["youtube", "youtube_music", "spotify", "deezer", "cloudflare", "local"] as Provider[]).map(p => <button className={p === provider ? "selected" : ""} key={p} onClick={() => { setProvider(p); setResults([]); setError(""); }}>{providerNames[p]}</button>)}</div>
          <div className="source-explanation"><Info size={17} /><span>{provider === "spotify" || provider === "deezer" ? `${providerNames[provider]} links and searches find metadata, then offer a YouTube match. Locked streams are never decrypted. Check the title and artist before playing.` : provider === "cloudflare" ? "Your own catalog, served with Cari's open Cloudflare source. Set its URL in Settings → Sources." : provider === "local" ? "Search your saved music and the original Cari sessions." : "Uses YouTube's official embedded player. YouTube may show ads or require sign-in; Cari cannot guarantee ad-free or signed-out playback for every video."}</span></div>
          <form className="search-action" onSubmit={e => void runSearch(e)}><span>{provider === "cloudflare" && !query.trim() ? "Leave the search empty to browse your catalog." : "Type above, then press Enter or Search."}</span><button className="button primary" disabled={busy} type="submit">{busy ? <LoaderCircle size={16} className="spin" /> : <Search size={16} />} Search</button></form>
          {busy && <div className="empty"><LoaderCircle className="spin" /><p>Looking for your music…</p></div>}
          {!busy && rows(results, "What are you in the mood for?")}
        </>}
        {view === "library" && <><div className="page-heading"><div><p className="eyebrow">Kept close</p><h1>Your library<span className="heading-dot">.</span></h1><p>{saved.library.length} tracks · Saved on this PC</p></div><button className="button primary" onClick={() => void doImport()}><Plus size={17} /> Add music</button></div>{rows(saved.library, "Your favorites live here.")}</>}
        {view === "playlist" && selectedPlaylist && <><div className="page-heading"><div><p className="eyebrow">Your playlist</p><h1>{selectedPlaylist.name}</h1><p>{selectedPlaylist.tracks.length} tracks · Only on this PC</p></div><button className="button primary" disabled={!selectedPlaylist.tracks.length} onClick={() => void play(selectedPlaylist.tracks[0], selectedPlaylist.tracks.slice(1))}><Play size={17} fill="currentColor" /> Play</button></div>{rows(selectedPlaylist.tracks, "Start with one good song.")}{selectedPlaylist.tracks.length > 0 && <div className="playlist-edit"><h3>Manage playlist</h3>{selectedPlaylist.tracks.map((t, i) => <div key={`${t.id}-${i}`}><span>{t.title}</span><IconButton label={`Remove ${t.title} from playlist`} onClick={() => change("playlists", saved.playlists.map(p => p.id === selectedPlaylist.id ? { ...p, tracks: p.tracks.filter((_, n) => n !== i) } : p))}><X size={15} /></IconButton></div>)}</div>}<button className="text-button danger" onClick={() => { change("playlists", saved.playlists.filter(p => p.id !== activePlaylist)); setView("library"); }}>Delete playlist</button></>}
        <div className={`now-playing ${view !== "playing" ? current?.video_id ? "floating-youtube" : "hidden" : ""}`}>
          {current ? <><div className="now-art"><Cover track={current} /><div className="now-meta"><p>{providerNames[current.source]}</p><h1>{current.title}</h1><h3>{current.artist}</h3><div><IconButton label={liked(current) ? "Unsave current track" : "Save current track"} active={liked(current)} onClick={() => like(current)}><Heart size={20} fill={liked(current) ? "currentColor" : "none"} /></IconButton><button className="text-button" onClick={() => setAddTo(current)}>Add to playlist <Plus size={16} /></button></div></div><div ref={playerHost} className={`youtube-host ${!current.video_id ? "hidden" : ""}`} /><p className={`youtube-note ${!current.video_id ? "hidden" : ""}`}>Official YouTube player · Ads and account requirements are controlled by YouTube.</p></div><div className="lyrics-pane"><span className="lyrics-heading"><Mic2 size={16} /> Lyrics</span>{lyricLines.length ? <div className="synced-lyrics">{lyricLines.map((l, i) => <button className={`lyric-line ${i === activeLine ? "current" : ""} ${i < activeLine ? "past" : ""}`} key={`${l.at}-${i}`} onClick={() => seek(l.at)}>{l.text || "♪"}</button>)}</div> : <div className={`plain-lyrics ${current.artist === "Cari sessions" ? "instrumental" : ""}`}>{lyric.plain}</div>}<label className="text-button lrc-import">Open .lrc file <FolderOpen size={15} /><input type="file" accept=".lrc,text/plain" onChange={e => { const f = e.target.files?.[0]; if (f && f.size < 1_000_000) void f.text().then(text => setLyric({ plain: "", synced: text })); }} /></label><small>Lyrics via LRCLIB when available; supplied by its contributors.</small></div></> : <div className="empty"><Disc3 size={40} /><h2>Something good is a play away.</h2><button className="button primary" onClick={() => void play(demos[0], demos.slice(1))}><Play size={16} /> Play a Cari session</button></div>}
        </div>
        {view === "settings" && <><div className="page-heading"><div><p className="eyebrow">Make it yours</p><h1>Settings<span className="heading-dot">.</span></h1></div></div><div className="settings-tabs">{["appearance", "sources", "equalizer", "about"].map(s => <button key={s} data-testid={`settings-${s}`} className={setting === s ? "selected" : ""} onClick={() => setSetting(s)}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div>
          {setting === "appearance" && <section className="settings-section"><h2>A background for your mood</h2><p>The same quiet space, in a different light.</p><Backgrounds selected={saved.background} select={x => change("background", x)} /><div className="setting-row"><div><strong>Moving background</strong><p>A slow drift, not a distraction. Honors reduced-motion settings.</p></div><button className={`switch ${saved.motion ? "on" : ""}`} role="switch" aria-label="Moving background" aria-checked={saved.motion} onClick={() => change("motion", !saved.motion)}><span /></button></div></section>}
          {setting === "sources" && <section className="settings-section"><h2>Your Cloudflare library</h2><p>Connect a source you control. The companion worker lives in <code>cloudflare-source/</code>.</p><label className="field-label">Source URL<input type="url" placeholder="https://music.example.workers.dev" value={cfBase} onChange={e => setCfBase(e.target.value)} /></label><label className="field-label">Bearer token <span>optional · kept in memory for this session only</span><input type="password" autoComplete="off" placeholder="Leave empty for a public catalog" value={cfToken} onChange={e => setCfToken(e.target.value)} /></label><button className="button primary" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await api.search("cloudflare", "", cfBase, cfToken); change("cloudflare", cfBase.replace(/\/+$/, "")); setNotice("Cloudflare source connected"); } catch (e) { fail(e); } finally { setBusy(false); } }}>{busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} Test & save source</button><div className="source-policy"><h3>How online sources work</h3><p>YouTube and YouTube Music use the official embedded player. Spotify and Deezer supply metadata to find a YouTube match, not their protected audio. No accounts are stored by Cari.</p><p>Cari has no advertising. YouTube can still show its own ads, block embeds, or ask you to sign in. No restrictions are bypassed.</p></div></section>}
          {setting === "equalizer" && <section className="settings-section"><div className="section-heading"><div><h2>Shape the sound</h2><p>10-band equalizer · Local files and Cloudflare audio only.</p></div><button className="text-button" onClick={() => change("eq", Array(10).fill(0))}>Reset <RefreshCw size={14} /></button></div><div className="eq">{frequencies.map((f, i) => <label key={f}><span>{saved.eq[i] > 0 ? "+" : ""}{saved.eq[i]} dB</span><input type="range" min="-12" max="12" step="1" aria-label={`${f} Hz`} value={saved.eq[i]} onChange={e => change("eq", saved.eq.map((v, n) => n === i ? Number(e.target.value) : v))} /><small>{f >= 1000 ? `${f / 1000}k` : f}</small></label>)}</div><p className="muted">YouTube audio stays inside its official player and cannot be equalized here.</p></section>}
          {setting === "about" && <section className="settings-section about"><div className="about-brand"><span className="brand-symbol"><AudioLines size={32} /></span><div><h2>Cari</h2><p>Version 0.1.0 · Windows preview</p></div></div><p>A quiet place for your music. A new Rust desktop app, with a web-based interface.<br />No Cari account. No ads in Cari. Your library stays with you.</p><div className="update-card"><div><h3>{checking ? "Checking for updates…" : update?.status === "available" ? `Cari ${update.version} is available` : "Official Cari updates"}</h3><p>{update?.message ?? "Checks Cari's own official GitHub releases."}</p><small>Automatic check every 3 minutes · Nothing installs without you.</small></div><button className="button" data-testid="check-updates" disabled={checking} onClick={() => void check()}><RefreshCw size={16} className={checking ? "spin" : ""} /> Check for updates</button></div>{update?.url && <button className="button primary" onClick={() => void api.openUrl(update.url!)}>Open official release <ExternalLink size={16} /></button>}<div className="about-links"><button className="text-button" onClick={() => void api.openUrl("https://github.com/Teiaogins/cari")}>Source on GitHub <ExternalLink size={14} /></button><span>GPL-3.0 · Original Cari code and artwork</span></div><p className="fine-print">Visual inspiration: Aeri's public screenshots. No Aeri code, assets, or lyrics service are included. Spotify and Deezer matches play through YouTube. YouTube controls its ads and availability. Updates cannot be fetched signed out while this repository is private. Installers are currently unsigned; Windows may show SmartScreen.</p></section>}
        </>}
      </main>
    </div>
    {queueOpen && <aside className="queue-panel"><div className="section-heading"><div><p className="eyebrow">Keep the feeling</p><h2>Up next <span>{queue.length}</span></h2></div><IconButton label="Close queue" onClick={() => setQueueOpen(false)}><X size={19} /></IconButton></div>{current && <div className="queue-current"><Cover track={current} /><span><small>Now playing</small><strong>{current.title}</strong><small>{current.artist}</small></span><AudioLines size={18} /></div>}<div className="queue-list">{queue.length ? queue.map((t, i) => <div className="queue-item" key={`${t.id}-${i}`}><button onClick={() => void play(t, queue.slice(i + 1))}><Cover track={t} /><span><strong>{t.title}</strong><small>{t.artist}</small></span></button><IconButton label={`Move ${t.title} up`} disabled={i === 0} onClick={() => setQueue(move(queue, i, -1))}><ArrowUp size={14} /></IconButton><IconButton label={`Move ${t.title} down`} disabled={i === queue.length - 1} onClick={() => setQueue(move(queue, i, 1))}><ArrowDown size={14} /></IconButton><IconButton label={`Remove ${t.title} from queue`} onClick={() => setQueue(queue.filter((_, n) => n !== i))}><X size={14} /></IconButton></div>) : <div className="empty"><ListMusic /><h3>All caught up.</h3><p>Add a song with the + beside it.</p></div>}</div><button className="text-button" onClick={() => setQueue([])}>Clear queue</button></aside>}
    <footer className="player"><div className="seek-track"><input aria-label="Seek" type="range" min="0" max={Math.max(1, duration)} value={Math.min(position, duration || 1)} onChange={e => seek(Number(e.target.value))} disabled={!current} style={{ "--progress": `${duration ? position / duration * 100 : 0}%` } as React.CSSProperties} /></div><div className="player-track"><button data-testid="now-playing" aria-label="Open now playing" onClick={() => setView("playing")}>{current ? <Cover track={current} /> : <span className="empty-cover"><Music2 size={22} /></span>}<span><strong>{current?.title ?? "Nothing playing yet"}</strong><small>{current?.artist ?? "Find something that feels like you"}</small></span></button>{current && <IconButton label={liked(current) ? "Unsave track" : "Save track"} active={liked(current)} onClick={() => like(current)}><Heart size={18} fill={liked(current) ? "currentColor" : "none"} /></IconButton>}</div><div className="transport"><IconButton label="Shuffle" active={shuffle} onClick={() => setShuffle(!shuffle)}><Shuffle size={17} /></IconButton><IconButton label="Restart track" disabled={!current} onClick={() => seek(0)}><SkipBack size={20} fill="currentColor" /></IconButton><IconButton label={playing ? "Pause" : "Play"} className="main-play" onClick={toggle}>{busy && current ? <LoaderCircle size={22} className="spin" /> : playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}</IconButton><IconButton label="Next track" disabled={!queue.length} onClick={advance}><SkipForward size={20} fill="currentColor" /></IconButton><IconButton label="Repeat current track" active={repeat} onClick={() => setRepeat(!repeat)}><Repeat size={17} /></IconButton></div><div className="player-right"><span className="play-time" data-testid="play-time">{time(position)}<span> / {time(duration)}</span></span><Volume2 size={16} /><input type="range" aria-label="Volume" min="0" max="1" step="0.01" value={saved.volume} onChange={e => change("volume", Number(e.target.value))} /><IconButton label="Lyrics" active={view === "playing"} onClick={() => setView(view === "playing" ? "home" : "playing")}><Mic2 size={17} /></IconButton><IconButton label="Queue" active={queueOpen} onClick={() => setQueueOpen(!queueOpen)}><ListMusic size={19} /></IconButton><IconButton label={compact ? "Exit mini player" : "Mini player"} onClick={() => void toggleMini()}>{compact ? <Maximize2 size={17} /> : <Minus size={17} />}</IconButton></div></footer>
    {notice && <div className="toast" role="status"><CheckCircle2 size={17} />{notice}</div>}
    {!saved.setup && <div className="modal-scrim"><section className="setup modal" role="dialog" aria-modal="true" aria-labelledby="setup-title"><div className="setup-top"><span className="brand-symbol"><AudioLines size={28} /></span><span>Cari · Make yourself at home</span><span>01 / 01</span></div><p className="eyebrow">A space that sounds like you</p><h1 id="setup-title">Hello, good listener<span className="heading-dot">.</span></h1><p>Pick your backdrop. Bring your favorites.<br />No Cari account, no ads in the app. Just a little room to listen.</p><Backgrounds selected={saved.background} select={x => change("background", x)} /><div className="setup-foot"><span><CheckCircle2 size={15} /> Your library stays on this PC</span><button className="button primary" data-testid="finish-setup" onClick={() => change("setup", true)}>Let's listen <ChevronRight size={17} /></button></div><p className="fine-print">Online sources need internet. YouTube controls its own ads and sign-in requirements; Cari does not bypass them. You can change this background anytime.</p></section></div>}
    {playlistName !== null && <div className="modal-scrim"><form className="modal small-modal" role="dialog" aria-modal="true" aria-labelledby="playlist-title" onSubmit={createPlaylist}><IconButton label="Close dialog" onClick={() => setPlaylistName(null)}><X size={18} /></IconButton><ListMusic size={28} /><h2 id="playlist-title">Give it a name.</h2><p>A little collection, all yours.</p><input autoFocus aria-label="Playlist name" maxLength={80} placeholder="Songs for the way home" value={playlistName} onChange={e => setPlaylistName(e.target.value)} /><button className="button primary" disabled={!playlistName.trim()} type="submit">Create playlist <Plus size={16} /></button></form></div>}
    {addTo && <div className="modal-scrim"><section className="modal small-modal" role="dialog" aria-modal="true" aria-labelledby="add-title"><IconButton label="Close dialog" onClick={() => setAddTo(null)}><X size={18} /></IconButton><h2 id="add-title">Add to a playlist</h2><p>{addTo.title}</p>{saved.playlists.length ? saved.playlists.map(p => <button className="playlist-choice" key={p.id} onClick={() => { change("playlists", saved.playlists.map(x => x.id === p.id ? { ...x, tracks: [...x.tracks, addTo] } : x)); setAddTo(null); setNotice(`Added to ${p.name}`); }}><ListMusic size={18} />{p.name}<Plus size={16} /></button>) : <p>Create a playlist from the sidebar first.</p>}</section></div>}
  </div>;
}
function Backgrounds({ selected, select }: { selected: Saved["background"]; select: (v: Saved["background"]) => void }) {
  return <div className="backgrounds">{([{ key: "mist", name: "Coastal mist", desc: "Soft light, open space" }, { key: "midnight", name: "Midnight blue", desc: "A deeper kind of quiet" }, { key: "dusk", name: "Warm dusk", desc: "For the golden hours" }] as const).map(b => <button className={`background-choice ${selected === b.key ? "selected" : ""}`} aria-pressed={selected === b.key} onClick={() => select(b.key)} key={b.key}><span className={`background-swatch ${b.key}`}>{selected === b.key && <span><Check size={17} /></span>}</span><strong>{b.name}</strong><small>{b.desc}</small></button>)}</div>;
}
