// Controller: the single owner of playback, queue, palette, lyrics and the render host.
// React only renders its snapshots; per-frame UI work runs in ONE rAF loop through frame hooks.
import { t } from "@/i18n/id";
import type { AnalysisResult } from "@/engine/audio/analysis";
import { extractFromImage } from "@/engine/color/coverColors";
import type { ExtractedColor } from "@/engine/color/extract";
import { chooseLyricColor } from "@/engine/color/lyricColor";
import type { LyricColor } from "@/engine/color/lyricColor";
import { lchToCss } from "@/engine/color/oklab";
import { buildPalette, DEFAULT_OPTIONS } from "@/engine/color/palette";
import type { Harmony, InkPalette, Style, ThemeMode } from "@/engine/color/palette";
import { SpringArray } from "@/engine/core/spring";
import { drawFixture } from "@/engine/fixtures";
import { DEFAULT_SCENE_SETTINGS } from "@/engine/fluid/scene";
import type { SceneSettings } from "@/engine/fluid/scene";
import type { FromHost } from "@/engine/host";
import { parseLyricsFileByName } from "@/engine/lyrics/parse";
import type { Item, LyricsCandidate } from "@/lib/types";
import { analyseUrl } from "./analyse";
import { Player } from "./player";
import type { PlayerMode } from "./player";
import { createRenderer } from "./renderer";
import type { Renderer } from "./renderer";

export interface Track extends Item {
  /** Blob URL for local files. */
  localUrl?: string;
}

export interface UiSettings extends SceneSettings {
  harmony: Harmony;
  style: Style;
  theme: ThemeMode;
  calibrationMs: number;
  showStats: boolean;
  repeat: "off" | "all" | "one";
  shuffle: boolean;
  autoRadio: boolean;
  volume: number;
}

export interface Stats {
  fps: number;
  level: number;
  dye: string;
  refreshHz: number;
  missed: number;
  offthread: boolean;
}

export interface AppState {
  ready: boolean;
  started: boolean;
  warmupPct: number;
  webgl: boolean;
  playing: boolean;
  buffering: boolean;
  mode: PlayerMode;
  duration: number;
  queue: Track[];
  index: number;
  coverUrl: string | null;
  palette: InkPalette | null;
  extracted: ExtractedColor[];
  lyrics: LyricsCandidate[];
  lyricsIndex: number;
  lyricsLoading: boolean;
  lyricsOffset: number;
  lyricColor: LyricColor | null;
  lyricLocked: boolean;
  analysis: { bpm: number; onsets: number } | "loading" | null;
  notice: string | null;
  settings: UiSettings;
  likes: Item[];
  history: Item[];
  stats: Stats | null;
}

export type FrameHook = (time: number, dt: number, now: number) => void;

const SETTINGS_KEY = "tinta.settings.v2";
const OFFSETS_KEY = "tinta.offsets.v1";
const CLOCK_INTERVAL_MS = 200;
const MAX_ANALYSE_SEC = 12 * 60;

export const DEFAULT_UI: UiSettings = {
  ...DEFAULT_SCENE_SETTINGS,
  harmony: DEFAULT_OPTIONS.harmony,
  style: DEFAULT_OPTIONS.style,
  theme: DEFAULT_OPTIONS.theme,
  calibrationMs: 0,
  showStats: false,
  repeat: "off",
  shuffle: false,
  autoRadio: true,
  volume: 0.85,
};

const streamMessage = (code?: string): string => t.stream.errors[code ?? ""] ?? t.stream.errors.DEFAULT;

export const coverProxy = (url: string): string => (url.startsWith("https://") ? `/api/yt/image?u=${encodeURIComponent(url)}` : url);

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Permintaan gagal (${res.status})`);
  return data;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback;
  } catch {
    return fallback;
  }
}

export class Controller {
  readonly player = new Player();
  readonly frameHooks = new Set<FrameHook>();
  /** Lyric column rectangle in 0..1 viewport coordinates (set by the lyrics view). */
  private region = { x0: 0.45, y0: 0.15, x1: 0.98, y1: 0.85 };
  private readonly lyricLive = new SpringArray(7, 6);
  private readonly lyricApplied = new Float32Array(7).fill(-99);

  private state: AppState;
  private readonly listeners = new Set<() => void>();
  private renderer: Renderer | null = null;
  private container: HTMLElement | null = null;
  private reducedMotion = false;
  private lyricName = "";
  private trackToken = 0;
  private abort = new AbortController();
  private lastFrame = 0;
  private lastClock = 0;
  private raf = 0;
  private noticeTimer = 0;
  private refreshed = false;
  private failures = 0;
  private radioPending = false;
  private cleanups: (() => void)[] = [];

  constructor() {
    this.state = {
      ready: false,
      started: false,
      warmupPct: 0,
      webgl: true,
      playing: false,
      buffering: false,
      mode: "idle",
      duration: 0,
      queue: [],
      index: -1,
      coverUrl: null,
      palette: null,
      extracted: [],
      lyrics: [],
      lyricsIndex: 0,
      lyricsLoading: false,
      lyricsOffset: 0,
      lyricColor: null,
      lyricLocked: false,
      analysis: null,
      notice: null,
      settings: DEFAULT_UI,
      likes: [],
      history: [],
      stats: null,
    };
    this.player.onChange = () => {
      this.patch({ playing: this.player.playing, buffering: this.player.buffering, duration: this.player.duration, mode: this.player.mode });
      if (this.player.playing) this.failures = 0;
      this.sendClock();
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = this.player.playing ? "playing" : "paused";
    };
    this.player.onEnded = () => this.next(true);
    this.player.onError = (kind) => this.handlePlaybackError(kind);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): AppState => this.state;

  private patch(p: Partial<AppState>): void {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l());
  }

  notify(message: string): void {
    window.clearTimeout(this.noticeTimer);
    this.patch({ notice: message });
    this.noticeTimer = window.setTimeout(() => this.patch({ notice: null }), 5200);
  }

  // ---------------------------------------------------------------- boot

  boot(container: HTMLElement): () => void {
    this.container = container;
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const settings = readJson<UiSettings>(SETTINGS_KEY, DEFAULT_UI);
    this.player.setVolume(settings.volume);
    const cover = drawFixture("demo");
    const extracted = extractFromImage(cover);
    const palette = buildPalette(extracted, settings);
    document.documentElement.dataset.theme = palette.theme;
    this.patch({ settings: { ...settings, showStats: false }, extracted, palette });
    this.startRenderer(false);

    const onResize = () => this.renderer?.send({ type: "resize", cssW: innerWidth, cssH: innerHeight, dpr: devicePixelRatio || 1 });
    const onVisible = () => this.renderer?.send({ type: "visible", visible: !document.hidden });
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisible);
    this.raf = requestAnimationFrame(this.tick);
    void this.loadLibrary();
    this.cleanups = [
      () => window.removeEventListener("resize", onResize),
      () => document.removeEventListener("visibilitychange", onVisible),
      () => cancelAnimationFrame(this.raf),
      () => this.renderer?.dispose(),
      () => this.player.stop(),
    ];
    return () => this.cleanups.forEach((c) => c());
  }

  private startRenderer(forceMain: boolean): void {
    if (!this.container || !this.state.palette) return;
    this.renderer?.dispose();
    try {
      this.renderer = createRenderer(this.container, this.onHost, forceMain);
    } catch {
      // Worker/OffscreenCanvas unsupported: the same engine runs on the main thread instead.
      this.renderer = createRenderer(this.container, this.onHost, true);
    }
    const small = Math.min(innerWidth, innerHeight) < 700;
    const weak = (navigator.hardwareConcurrency ?? 8) <= 4;
    const canvas = this.renderer.canvas;
    this.renderer.send(
      {
        type: "init",
        canvas,
        palette: this.state.palette,
        settings: this.effectiveSettings(),
        cssW: innerWidth,
        cssH: innerHeight,
        dpr: devicePixelRatio || 1,
        level: this.state.settings.lockLevel >= 0 ? this.state.settings.lockLevel : small || weak ? 1 : 0,
      },
      this.renderer.offthread ? [canvas as OffscreenCanvas] : [],
    );
    this.sendRegion();
  }

  private onHost = (m: FromHost): void => {
    switch (m.type) {
      case "progress":
        this.patch({ warmupPct: m.value });
        break;
      case "ready":
        this.patch({ ready: true, warmupPct: 1 });
        break;
      case "failed":
        // Worker engine failed: retry on the main thread, then fall back to the static palette gradient.
        if (this.renderer?.offthread) this.startRenderer(true);
        else this.patch({ webgl: false, ready: true });
        break;
      case "probe":
        this.applyProbe(m.p10, m.p90);
        break;
      case "stats":
        if (this.state.settings.showStats) this.patch({ stats: { ...m, offthread: !!this.renderer?.offthread } });
        break;
    }
  };

  /** Reduced-motion is applied at runtime only and never overwrites the user's saved choice. */
  private effectiveSettings(): SceneSettings {
    const s = this.state.settings;
    return this.reducedMotion ? { ...s, motion: s.motion * 0.4, flow: s.flow * 0.5, sensitivity: s.sensitivity * 0.6 } : s;
  }

  updateSettings(p: Partial<UiSettings>): void {
    const settings = { ...this.state.settings, ...p };
    this.patch({ settings });
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
    if (p.volume !== undefined) this.player.setVolume(p.volume);
    this.renderer?.send({ type: "settings", settings: this.effectiveSettings() });
    if (p.harmony || p.style || p.theme) this.rebuildPalette();
  }

  // ---------------------------------------------------------------- frame loop

  private tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.1, this.lastFrame ? (now - this.lastFrame) / 1000 : 0.016);
    this.lastFrame = now;
    const time = this.player.time() + this.state.settings.calibrationMs / 1000 + this.state.lyricsOffset;
    if (now - this.lastClock > CLOCK_INTERVAL_MS) {
      this.lastClock = now;
      this.sendClock();
    }
    this.updateLyricColor(dt);
    for (const hook of this.frameHooks) hook(time, dt, now);
  };

  private sendClock(): void {
    this.renderer?.send({
      type: "clock",
      clock: { time: this.player.time(), playing: this.player.playing && !this.player.buffering, at: performance.timeOrigin + performance.now() },
    });
  }

  // ---------------------------------------------------------------- adaptive lyric colour

  setLyricRegion(region: { x0: number; y0: number; x1: number; y1: number }): void {
    this.region = region;
    this.sendRegion();
  }

  private sendRegion(): void {
    this.renderer?.send({ type: "region", ...this.region, probe: this.state.lyrics.length > 0 });
  }

  private applyProbe(p10: number, p90: number): void {
    const palette = this.state.palette;
    if (!palette || this.state.lyricLocked) return;
    const lc = chooseLyricColor(palette, p10, p90, this.lyricName);
    this.lyricName = lc.name;
    const L = this.lyricLive;
    const near = (cur: number, target: number) => target + 360 * Math.round((cur - target) / 360);
    L.targets.set([lc.active.L, lc.active.C, near(L.values[2], lc.active.h), lc.inactive.L, lc.inactive.C, near(L.values[5], lc.inactive.h), lc.scrim]);
    // First answer: jump there instead of fading up from black.
    if (this.lyricApplied[0] === -99) L.snap();
    const prev = this.state.lyricColor;
    if (!prev || prev.name !== lc.name || Math.abs(prev.scrim - lc.scrim) > 0.05) this.patch({ lyricColor: lc });
  }

  private updateLyricColor(dt: number): void {
    if (!this.lyricName) return;
    const L = this.lyricLive;
    L.update(dt);
    let moved = 0;
    for (let i = 0; i < 7; i++) moved = Math.max(moved, Math.abs(L.values[i] - this.lyricApplied[i]) / (i === 2 || i === 5 ? 360 : 1));
    if (moved < 0.004) return;
    this.lyricApplied.set(L.values);
    const root = document.documentElement.style;
    root.setProperty("--lyric-active", lchToCss(L.values[0], L.values[1], L.values[2]));
    root.setProperty("--lyric-inactive", lchToCss(L.values[3], L.values[4], L.values[5]));
    root.setProperty("--scrim", L.values[6].toFixed(3));
  }

  // ---------------------------------------------------------------- palette / cover

  private rebuildPalette(): void {
    if (!this.state.extracted.length) return;
    const palette = buildPalette(this.state.extracted, this.state.settings);
    this.setPalette(palette, false);
  }

  private setPalette(palette: InkPalette, burst: boolean): void {
    document.documentElement.dataset.theme = palette.theme;
    this.patch({ palette });
    this.renderer?.send({ type: "palette", palette, burst });
  }

  editPaletteEntry(i: number, L: number, C: number, h: number): void {
    const palette = this.state.palette;
    if (!palette) return;
    this.setPalette({ ...palette, entries: palette.entries.map((e, k) => (k === i ? { L, C, h } : e)) }, false);
  }

  setLyricLocked(v: boolean): void {
    this.patch({ lyricLocked: v });
  }

  private async applyCover(url: string, token: number): Promise<void> {
    if (!url) return;
    const img = new Image();
    img.src = coverProxy(url);
    try {
      await img.decode();
    } catch {
      return;
    }
    // Guard against a slow cover of a previous track overriding the current one.
    if (token !== this.trackToken) return;
    const extracted = extractFromImage(img);
    this.patch({ extracted, coverUrl: img.src });
    this.setPalette(buildPalette(extracted, this.state.settings), true);
  }

  // ---------------------------------------------------------------- queue & playback

  begin(): void {
    this.player.unlock();
    this.patch({ started: true });
  }

  /** Play a song now. `list` becomes the queue (album / playlist); a lone song starts a radio. */
  play(item: Track, list?: Track[]): void {
    this.begin();
    const playable = (list ?? [item]).filter((t) => t.type === "song" || t.type === "video");
    const index = Math.max(0, playable.findIndex((t) => t.id === item.id));
    this.patch({ queue: playable.length ? playable : [item], index });
    void this.load(index);
  }

  enqueue(item: Track, next = false): void {
    const { queue, index } = this.state;
    if (index < 0) return this.play(item);
    const at = next ? index + 1 : queue.length;
    this.patch({ queue: [...queue.slice(0, at), item, ...queue.slice(at)] });
    this.notify(next ? `Diputar berikutnya: ${item.title}` : `Masuk antrean: ${item.title}`);
  }

  removeFromQueue(i: number): void {
    const { queue, index } = this.state;
    if (i === index) return;
    this.patch({ queue: queue.filter((_, k) => k !== i), index: i < index ? index - 1 : index });
  }

  jump(i: number): void {
    if (!this.state.queue[i]) return;
    this.patch({ index: i });
    void this.load(i);
  }

  next(auto = false): void {
    const { queue, index, settings } = this.state;
    if (!queue.length) return;
    if (auto && settings.repeat === "one") {
      this.player.seek(0);
      this.player.play();
      return;
    }
    let to = index + 1;
    if (settings.shuffle && queue.length > 1) {
      do to = Math.floor(Math.random() * queue.length);
      while (to === index);
    } else if (to >= queue.length) {
      if (settings.repeat === "all") to = 0;
      else return;
    }
    this.jump(to);
  }

  prev(): void {
    if (this.player.time() > 4 || this.state.index <= 0) this.player.seek(0);
    else this.jump(this.state.index - 1);
  }

  seek(t: number): void {
    this.player.seek(t);
    this.sendClock();
  }

  private async load(i: number): Promise<void> {
    const track = this.state.queue[i];
    if (!track) return;
    const token = ++this.trackToken;
    this.abort.abort();
    this.abort = new AbortController();
    this.player.stop();
    this.renderer?.send({ type: "analysis", analysis: null });
    this.lyricName = "";
    const offset = readJson<Record<string, number>>(OFFSETS_KEY, {})[track.id] ?? 0;
    this.patch({ buffering: true, duration: track.duration ?? 0, lyrics: [], lyricsIndex: 0, lyricsLoading: !track.localUrl, lyricsOffset: offset, analysis: null, coverUrl: track.cover ? coverProxy(track.cover) : null });
    void this.applyCover(track.cover, token);
    this.setMediaSession(track);

    if (track.localUrl) {
      this.player.playUrl(track.localUrl);
      void this.analyseTrack(track.localUrl, token, track.duration);
      return;
    }
    void this.loadLyrics(track, token);
    void this.saveLibrary("history", track);
    void this.extendRadio();

    const url = `/api/yt/stream/${track.id}`;
    this.refreshed = false;
    let check: { ok: boolean; loudnessDb?: number | null; code?: string } = { ok: false };
    try {
      check = await api(`${url}?check=1`, { signal: this.abort.signal });
    } catch {
      /* fall through to the embed */
    }
    if (token !== this.trackToken) return;
    if (check.ok) {
      this.player.playUrl(url, check.loudnessDb ?? 0);
      void this.analyseTrack(url, token, track.duration);
    } else {
      this.notify(streamMessage(check.code));
      void this.player.playEmbed(track.id);
      window.setTimeout(() => {
        if (token === this.trackToken && this.player.mode === "embed" && !this.player.playing && this.player.time() < 0.5) {
          this.notify("Pemutaran ditahan browser atau YouTube. Tekan putar, atau klik videonya.");
        }
      }, 10_000);
    }
  }

  private async analyseTrack(url: string, token: number, duration?: number): Promise<void> {
    if (duration && duration > MAX_ANALYSE_SEC) return;
    this.patch({ analysis: "loading" });
    let analysis: AnalysisResult | null = null;
    try {
      analysis = await analyseUrl(url, this.abort.signal);
    } catch {
      analysis = null;
    }
    if (token !== this.trackToken) return;
    this.renderer?.send({ type: "analysis", analysis });
    this.patch({ analysis: analysis ? { bpm: analysis.bpm, onsets: analysis.onsetTime.length } : null });
  }

  private handlePlaybackError(kind: string): void {
    const track = this.state.queue[this.state.index];
    if (!track) return;
    if (kind === "audio" && !track.localUrl) {
      // The googlevideo URL may have expired: ask for a fresh one once and resume from the same second.
      if (!this.refreshed) {
        this.refreshed = true;
        void this.resumeWithFreshStream(track.id, this.player.time(), this.trackToken);
        return;
      }
      void this.player.playEmbed(track.id);
      return;
    }
    this.notify(`"${track.title}" tidak bisa diputar.`);
    // Skip unplayable tracks, but never loop through the whole queue.
    if (++this.failures <= 3) this.next(false);
  }

  private async resumeWithFreshStream(id: string, at: number, token: number): Promise<void> {
    const url = `/api/yt/stream/${id}`;
    try {
      const check = await api<{ ok: boolean; loudnessDb?: number | null }>(`${url}?check=1&refresh=1`);
      if (token !== this.trackToken) return;
      if (check.ok) return this.player.playUrl(url, check.loudnessDb ?? 0, at);
    } catch {
      /* fall through to the embed */
    }
    if (token === this.trackToken) void this.player.playEmbed(id);
  }

  private async extendRadio(): Promise<void> {
    const { queue, index, settings } = this.state;
    if (!settings.autoRadio || this.radioPending || index < queue.length - 3) return;
    const seed = queue[queue.length - 1];
    if (!seed || seed.localUrl) return;
    this.radioPending = true;
    try {
      const { items } = await api<{ items: Item[] }>(`/api/yt/radio?v=${seed.id}`);
      const have = new Set(this.state.queue.map((t) => t.id));
      // The queue may have been replaced while waiting.
      if (this.state.queue.some((t) => t.id === seed.id)) this.patch({ queue: [...this.state.queue, ...items.filter((t) => !have.has(t.id)).slice(0, 25)] });
    } catch {
      /* radio is optional */
    } finally {
      this.radioPending = false;
    }
  }

  private setMediaSession(track: Track): void {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: track.cover ? [{ src: coverProxy(track.cover), sizes: "512x512" }] : [],
    });
    const set = (a: MediaSessionAction, h: MediaSessionActionHandler) => {
      try {
        navigator.mediaSession.setActionHandler(a, h);
      } catch {
        /* unsupported action */
      }
    };
    set("play", () => this.player.play());
    set("pause", () => this.player.pause());
    set("previoustrack", () => this.prev());
    set("nexttrack", () => this.next());
    set("seekto", (d) => d.seekTime !== undefined && this.seek(d.seekTime));
  }

  // ---------------------------------------------------------------- lyrics

  private async loadLyrics(track: Track, token: number, refresh = false): Promise<void> {
    const params = new URLSearchParams({ v: track.id, title: track.title, artist: track.artist });
    if (track.album) params.set("album", track.album);
    if (track.duration) params.set("duration", String(Math.round(track.duration)));
    if (refresh) params.set("refresh", "1");
    this.patch({ lyricsLoading: true });
    try {
      const data = await api<{ candidates: LyricsCandidate[] }>(`/api/lyrics?${params}`);
      if (token !== this.trackToken) return;
      this.patch({ lyrics: data.candidates, lyricsIndex: 0, lyricsLoading: false });
      this.sendRegion();
    } catch {
      if (token === this.trackToken) this.patch({ lyricsLoading: false });
    }
  }

  reloadLyrics(): void {
    const track = this.state.queue[this.state.index];
    if (track && !track.localUrl) void this.loadLyrics(track, this.trackToken, true);
  }

  chooseLyrics(i: number): void {
    this.patch({ lyricsIndex: i });
  }

  nudgeLyrics(delta: number): void {
    const track = this.state.queue[this.state.index];
    if (!track) return;
    const offset = delta === 0 ? 0 : Math.round((this.state.lyricsOffset + delta) * 100) / 100;
    this.patch({ lyricsOffset: offset });
    const all = readJson<Record<string, number>>(OFFSETS_KEY, {});
    if (offset) all[track.id] = offset;
    else delete all[track.id];
    try {
      localStorage.setItem(OFFSETS_KEY, JSON.stringify(all));
    } catch {
      /* private mode */
    }
  }

  // ---------------------------------------------------------------- local files

  async addFiles(files: File[]): Promise<void> {
    const audio = files.filter((f) => f.type.startsWith("audio/") || /\.(mp3|flac|wav|m4a|ogg|opus|aac)$/i.test(f.name));
    const lyric = files.find((f) => /\.(lrc|ttml|xml|srt|ya?ml|txt)$/i.test(f.name));
    const image = files.find((f) => f.type.startsWith("image/"));
    if (audio.length) {
      const tracks: Track[] = audio.map((f, i) => {
        const name = f.name.replace(/\.[^.]+$/, "");
        const [a, ...t] = name.split(" - ");
        return { type: "song", id: `local-${Date.now()}-${i}`, title: t.length ? t.join(" - ") : name, artist: t.length ? a : "File lokal", subtitle: "File lokal", cover: "", localUrl: URL.createObjectURL(f) };
      });
      this.play(tracks[0], tracks);
    }
    if (image) {
      const url = URL.createObjectURL(image);
      await this.applyCover(url, this.trackToken);
    }
    if (lyric) {
      const doc = parseLyricsFileByName(lyric.name, await lyric.text());
      if (!doc.lines.length) return this.notify("File lirik kosong atau formatnya tidak dikenali.");
      this.patch({ lyrics: [{ provider: "File kamu", doc, score: 9999 }, ...this.state.lyrics], lyricsIndex: 0, lyricsLoading: false });
      this.sendRegion();
    }
  }

  // ---------------------------------------------------------------- library

  private async loadLibrary(): Promise<void> {
    try {
      const data = await api<{ likes: Item[]; history: Item[] }>("/api/library");
      this.patch(data);
    } catch {
      /* library is optional */
    }
  }

  private async saveLibrary(kind: "like" | "history", track: Track, remove = false): Promise<void> {
    if (track.localUrl) return;
    const key = kind === "like" ? "likes" : "history";
    const rest = this.state[key].filter((t) => t.id !== track.id);
    this.patch({ [key]: remove ? rest : [track, ...rest].slice(0, 100) });
    try {
      await api("/api/library", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, track, remove }) });
    } catch {
      if (kind === "like") this.notify("Gagal menyimpan ke pustaka.");
    }
  }

  toggleLike(): void {
    const track = this.state.queue[this.state.index];
    if (track) void this.saveLibrary("like", track, this.state.likes.some((t) => t.id === track.id));
  }
}
