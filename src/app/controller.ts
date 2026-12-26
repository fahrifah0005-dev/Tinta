// Controller: the single owner of audio, ink scene, palette, lyrics and playlist. React only renders its snapshots;
// per-frame work (ink, lyrics highlight, progress) runs in ONE rAF loop through frame hooks.
import { analyseBuffer, renderDemo } from "../audio/analysisClient";
import type { AnalysisResult } from "../audio/analysis";
import { AudioEngine } from "../audio/engine";
import { FeatureTracker } from "../audio/features";
import { extractFromImage } from "../color/coverColors";
import type { ExtractedColor } from "../color/extract";
import { chooseLyricColor } from "../color/lyricColor";
import type { LyricColor } from "../color/lyricColor";
import { lchToCss } from "../color/oklab";
import { buildPalette, DEFAULT_OPTIONS } from "../color/palette";
import type { Harmony, InkPalette, PaletteOptions, Style, ThemeMode } from "../color/palette";
import { FrameMetrics } from "../core/metrics";
import { SpringArray } from "../core/spring";
import { DEFAULT_SCENE_SETTINGS, InkScene } from "../fluid/scene";
import type { SceneSettings } from "../fluid/scene";
import { QUALITY_LEVELS } from "../fluid/engine";
import { EMPTY_LYRICS, parseLrc, parseLyricsFileByName } from "../lyrics/parse";
import type { LyricsDoc } from "../lyrics/parse";
import { fetchLyrics } from "../lyrics/sources";
import { findFullAudio } from "../search/sources";
import type { SearchResult } from "../search/sources";
import { DEMO_LRC } from "./demoLyrics";
import { drawFixture } from "./fixtures";
import type { FixtureKind } from "./fixtures";

export interface TrackMeta {
  id: string;
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string;
  sourceLabel: string;
  /** Resolves raw audio bytes (must be CORS-readable so Web Audio can analyse it). */
  loadAudio?: () => Promise<ArrayBuffer>;
  lyrics?: LyricsDoc;
  isDemo?: boolean;
  duration?: number;
}

export interface UiSettings extends SceneSettings {
  harmony: Harmony;
  style: Style;
  theme: ThemeMode;
  calibrationMs: number;
  showStats: boolean;
  repeat: "off" | "all" | "one";
  shuffle: boolean;
}

export interface AppState {
  phase: "boot" | "ready" | "running";
  warmupPct: number;
  webgl: boolean;
  playing: boolean;
  duration: number;
  volume: number;
  tracks: TrackMeta[];
  index: number;
  coverUrl: string | null;
  palette: InkPalette | null;
  extracted: ExtractedColor[];
  lyrics: LyricsDoc;
  lyricColor: LyricColor | null;
  lyricLocked: boolean;
  busy: string | null;
  notice: string | null;
  settings: UiSettings;
  analysis: { bpm: number; confidence: number; onsets: number } | null;
}

export type FrameHook = (songTime: number, dt: number, now: number) => void;

const SETTINGS_KEY = "tinta.settings.v1";
const WARMUP_STEPS = 260;
const LYRIC_OMEGA = 7;
const DEMO_SAMPLE_RATE = 44100;
const CHROME_CSS_EPS = 0.0015;
const DROP_BURST: [number, number, number][] = [
  [0.22, 0.7, 1],
  [0.7, 0.8, 2],
  [0.5, 0.45, 4],
  [0.82, 0.3, 3],
];

const DEFAULT_UI: UiSettings = {
  ...DEFAULT_SCENE_SETTINGS,
  harmony: DEFAULT_OPTIONS.harmony,
  style: DEFAULT_OPTIONS.style,
  theme: DEFAULT_OPTIONS.theme,
  calibrationMs: 0,
  showStats: false,
  repeat: "all",
  shuffle: false,
};

function loadSettings(): UiSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_UI, ...(JSON.parse(raw) as Partial<UiSettings>), showStats: false } : { ...DEFAULT_UI };
  } catch {
    return { ...DEFAULT_UI };
  }
}

export class Controller {
  readonly audio = new AudioEngine();
  readonly features = new FeatureTracker();
  readonly metrics = new FrameMetrics();
  readonly frameHooks = new Set<FrameHook>();
  scene: InkScene | null = null;
  /** Lyric column rectangle in 0..1 viewport coordinates (set by the lyrics view). */
  lyricRegion = { x0: 0.45, y0: 0.15, x1: 0.98, y1: 0.85 };
  readonly lyricLive = new SpringArray(7, LYRIC_OMEGA);

  private state: AppState;
  private readonly listeners = new Set<() => void>();
  private canvas: HTMLCanvasElement | null = null;
  private lastRender = 0;
  private cssW = 1280;
  private cssH = 720;
  private dpr = 1;
  private demo: { left: Float32Array; right: Float32Array; analysis: AnalysisResult } | null = null;
  private lyricTarget: LyricColor | null = null;
  private lyricName = "";
  private readonly lyricApplied = new Float32Array(7).fill(-99);
  private trackToken = 0;
  private readonly warmupTotal = Number(new URLSearchParams(location.search).get("warm")) || WARMUP_STEPS;
  private warmup = { n: this.warmupTotal };
  private readonly reducedMotion = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  private statsTimer = 0;

  constructor() {
    const settings = loadSettings();
    const forced = new URLSearchParams(location.search).get("level");
    if (forced !== null) settings.lockLevel = Number(forced);
    if (this.reducedMotion) {
      settings.motion = 0.3;
      settings.sensitivity = Math.min(settings.sensitivity, 0.6);
    }
    this.state = {
      phase: "boot",
      warmupPct: 0,
      webgl: true,
      playing: false,
      duration: 0,
      volume: 0.85,
      tracks: [],
      index: -1,
      coverUrl: null,
      palette: null,
      extracted: [],
      lyrics: EMPTY_LYRICS,
      lyricColor: null,
      lyricLocked: false,
      busy: null,
      notice: null,
      settings,
      analysis: null,
    };
    this.audio.onStateChange = () => this.patch({ playing: this.audio.playing, duration: this.audio.duration });
    this.audio.onEnded = () => this.next(true);
    this.audio.calibrationSec = settings.calibrationMs / 1000;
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

  // ---------------------------------------------------------------- boot

  async boot(canvas: HTMLCanvasElement): Promise<void> {
    this.canvas = canvas;
    this.measure();
    const demoTrack: TrackMeta = {
      id: "demo",
      title: "Arus Pertama",
      artist: "Sintetis · demo bawaan",
      album: "Tinta",
      sourceLabel: "Trek sintetis buatan sendiri (CC0)",
      isDemo: true,
      lyrics: parseLrc(DEMO_LRC, "demo (timing kata diestimasi)"),
    };
    const cover = drawFixture("demo");
    demoTrack.coverUrl = cover.toDataURL("image/jpeg", 0.92);
    this.patch({ tracks: [demoTrack], index: 0, coverUrl: demoTrack.coverUrl, lyrics: demoTrack.lyrics ?? EMPTY_LYRICS });
    void renderDemo(DEMO_SAMPLE_RATE).then((d) => {
      this.demo = { left: d.left, right: d.right, analysis: d.analysis };
    });

    const extracted = await extractFromImage(cover);
    const palette = buildPalette(extracted, this.paletteOptions());
    this.patch({ extracted, palette });
    try {
      const startLevel = this.initialLevel();
      this.scene = await InkScene.create(canvas, palette, 20260101, startLevel);
      this.scene.resize(this.cssW, this.cssH, this.dpr);
      this.scene.seedInk(7);
    } catch (err) {
      console.warn("WebGL2 ink engine unavailable:", err);
      this.patch({ webgl: false, phase: "ready" });
      return;
    }
    this.installDebugApi();
    this.observeResize();
    document.addEventListener("visibilitychange", () => this.scene?.setPaused(document.hidden));
    requestAnimationFrame(this.tick);
  }

  private initialLevel(): number {
    if (this.state.settings.lockLevel >= 0) return this.state.settings.lockLevel;
    const small = Math.min(window.innerWidth, window.innerHeight) < 700;
    const weak = (navigator.hardwareConcurrency ?? 8) <= 4;
    return small || weak ? 1 : 0;
  }

  private measure(): void {
    const c = this.canvas;
    if (!c) return;
    this.cssW = Math.max(2, c.clientWidth || window.innerWidth);
    this.cssH = Math.max(2, c.clientHeight || window.innerHeight);
    this.dpr = window.devicePixelRatio || 1;
  }

  private observeResize(): void {
    let pending = 0;
    new ResizeObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        this.measure();
        this.scene?.resize(this.cssW, this.cssH, this.dpr);
      });
    }).observe(this.canvas!);
  }

  // ---------------------------------------------------------------- frame loop

  private tick = (now: number): void => {
    requestAnimationFrame(this.tick);
    const scene = this.scene;
    if (!scene) return;
    const s = this.state.settings;
    const cap = s.frameCap;
    if (cap > 0 && now - this.lastRender < 1000 / cap - 2) return;
    this.lastRender = now;

    if (this.state.phase === "boot" || this.warmup.n > 0) {
      const done = scene.warmup(this.warmup, this.features, s);
      const pct = 1 - this.warmup.n / this.warmupTotal;
      if (pct - this.state.warmupPct > 0.05 || done) this.patch({ warmupPct: pct });
      scene.engine.render(scene.params, scene.palSpring.values, scene.blur.value);
      if (done) this.patch({ phase: "ready", warmupPct: 1 });
      return;
    }

    scene.probeEnabled = this.state.lyrics.sync !== "none";
    const songTime = this.audio.visualTime();
    const dt = scene.frame(now, this.features, songTime, this.audio.playing, s, this.cssW, this.cssH, this.dpr);
    if (dt < 0) return;
    this.metrics.push(scene.frameMs);
    this.updateLyricColor(dt);
    for (const hook of this.frameHooks) hook(songTime, dt, now);
    this.statsTimer += dt;
  };

  // ---------------------------------------------------------------- adaptive lyric colour

  private updateLyricColor(dt: number): void {
    const scene = this.scene!;
    const palette = this.state.palette;
    if (!palette) return;
    if (scene.probeFresh && !this.state.lyricLocked) {
      const r = this.lyricRegion;
      scene.sampleBackground(r.x0, r.y0, r.x1, r.y1);
      const lc = chooseLyricColor(palette, scene.bgP10, scene.bgP90, this.lyricName);
      this.lyricName = lc.name;
      this.lyricTarget = lc;
      const L = this.lyricLive;
      const near = (cur: number, target: number): number => target + 360 * Math.round((cur - target) / 360);
      L.targets[0] = lc.active.L;
      L.targets[1] = lc.active.C;
      L.targets[2] = near(L.values[2], lc.active.h);
      L.targets[3] = lc.inactive.L;
      L.targets[4] = lc.inactive.C;
      L.targets[5] = near(L.values[5], lc.inactive.h);
      L.targets[6] = lc.scrim;
      if (this.statsTimer > 0.5) {
        this.statsTimer = 0;
        this.patch({ lyricColor: lc });
      }
    }
    const L = this.lyricLive;
    L.omega = LYRIC_OMEGA;
    L.update(dt);
    const root = document.documentElement.style;
    // Only touch the DOM (and allocate strings) when the smoothed colour actually moved.
    let moved = 0;
    for (let i = 0; i < 7; i++) moved = Math.max(moved, Math.abs(L.values[i] - this.lyricApplied[i]));
    if (moved > CHROME_CSS_EPS) {
      this.lyricApplied.set(L.values);
      root.setProperty("--lyric-active", lchToCss(L.values[0], L.values[1], L.values[2]));
      root.setProperty("--lyric-inactive", lchToCss(L.values[3], L.values[4], L.values[5]));
      root.setProperty("--scrim", L.values[6].toFixed(3));
    }
  }

  // ---------------------------------------------------------------- palette / cover

  private paletteOptions(): PaletteOptions {
    const s = this.state.settings;
    return { harmony: s.harmony, style: s.style, theme: s.theme };
  }

  rebuildPalette(snap = false): void {
    if (this.state.extracted.length === 0) return;
    const palette = buildPalette(this.state.extracted, this.paletteOptions());
    this.patch({ palette });
    this.scene?.setPalette(palette, snap);
    document.documentElement.dataset.theme = palette.theme;
  }

  /** Cover -> colours -> palette morph + a burst of drops in the new colours. */
  async applyCover(source: CanvasImageSource, url: string): Promise<void> {
    const extracted = await extractFromImage(source);
    const palette = buildPalette(extracted, this.paletteOptions());
    this.patch({ extracted, palette, coverUrl: url });
    document.documentElement.dataset.theme = palette.theme;
    if (this.scene) {
      this.scene.setPalette(palette, false);
      const d = this.scene.director;
      DROP_BURST.forEach(([x, y, c], i) => d.drop(this.scene!.queue, x, y, 0.09 + i * 0.01, 0.8, -Math.PI / 2 + (i - 1.5) * 0.35, c));
    }
  }

  async setCoverUrl(url: string): Promise<boolean> {
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      await img.decode();
      await this.applyCover(img, url);
      return true;
    } catch {
      this.notify("Cover tidak bisa dibaca (CORS atau 404). Pakai unggah manual.");
      return false;
    }
  }

  async setCoverFile(file: Blob): Promise<void> {
    const url = URL.createObjectURL(file);
    const bmp = await createImageBitmap(file);
    await this.applyCover(bmp, url);
  }

  async useFixture(kind: FixtureKind): Promise<void> {
    const c = drawFixture(kind);
    await this.applyCover(c, c.toDataURL("image/jpeg", 0.92));
  }

  setHarmonyOptions(p: Partial<Pick<UiSettings, "harmony" | "style" | "theme">>): void {
    this.updateSettings(p);
    this.rebuildPalette();
  }

  editPaletteEntry(i: number, L: number, C: number, h: number): void {
    const palette = this.state.palette;
    if (!palette) return;
    const entries = palette.entries.map((e, k) => (k === i ? { L, C, h } : e));
    const next = { ...palette, entries };
    this.patch({ palette: next });
    this.scene?.setPalette(next, false);
  }

  setLyricLocked(v: boolean): void {
    this.patch({ lyricLocked: v });
  }

  // ---------------------------------------------------------------- playback

  async start(): Promise<void> {
    this.audio.ensureContext();
    this.patch({ phase: "running" });
    await this.playIndex(this.state.index >= 0 ? this.state.index : 0);
  }

  private async demoBuffer(): Promise<AudioBuffer> {
    while (!this.demo) await new Promise((r) => setTimeout(r, 50));
    const ctx = this.audio.ensureContext();
    const buf = ctx.createBuffer(2, this.demo.left.length, DEMO_SAMPLE_RATE);
    buf.copyToChannel(this.demo.left as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(this.demo.right as Float32Array<ArrayBuffer>, 1);
    return buf;
  }

  async playIndex(i: number): Promise<void> {
    const track = this.state.tracks[i];
    if (!track) return;
    const token = ++this.trackToken;
    this.patch({ busy: "Memuat audio…", index: i, lyrics: track.lyrics ?? EMPTY_LYRICS });
    try {
      let buffer: AudioBuffer;
      let analysis: AnalysisResult;
      if (track.isDemo) {
        buffer = await this.demoBuffer();
        analysis = this.demo!.analysis;
      } else {
        const data = await track.loadAudio!();
        buffer = await this.audio.decode(data);
        this.patch({ busy: "Menganalisis audio…" });
        analysis = await analyseBuffer(buffer);
      }
      if (token !== this.trackToken) return;
      this.features.reset(analysis);
      this.audio.load(buffer, true);
      this.patch({ busy: null, analysis: { bpm: analysis.bpm, confidence: analysis.beatConfidence, onsets: analysis.onsetTime.length }, duration: buffer.duration });
      this.setMediaSession(track);
      if (track.coverUrl && !track.isDemo) await this.setCoverUrl(track.coverUrl);
      else if (track.isDemo && track.coverUrl) await this.setCoverUrl(track.coverUrl);
      if (!track.lyrics) void this.loadLyrics(i, track, buffer.duration, token);
    } catch (err) {
      if (token !== this.trackToken) return;
      console.warn("Gagal memuat trek", err);
      this.patch({ busy: null });
      this.notify("Trek tidak bisa diputar (format tidak didukung, file rusak, atau CORS audio diblokir).");
    }
  }

  private async loadLyrics(index: number, track: TrackMeta, duration: number, token: number): Promise<void> {
    const doc = await fetchLyrics({ title: track.title, artist: track.artist, album: track.album, duration });
    if (token !== this.trackToken) return;
    const tracks = this.state.tracks.map((t, k) => (k === index ? { ...t, lyrics: doc } : t));
    this.patch({ tracks, lyrics: doc });
  }

  async attachLyricsFile(file: File): Promise<void> {
    const doc = parseLyricsFileByName(file.name, await file.text());
    this.patch({ lyrics: doc });
    this.notify(doc.sync === "none" ? "File lirik tidak berisi baris bertimestamp." : `Lirik dimuat dari ${file.name}.`);
  }

  addTracks(tracks: TrackMeta[], playFirst: boolean): void {
    const start = this.state.tracks.length;
    this.patch({ tracks: [...this.state.tracks, ...tracks] });
    if (playFirst && tracks.length > 0) void this.playIndex(start);
  }

  toggle(): void {
    this.audio.toggle();
  }
  seek(t: number): void {
    this.audio.seek(t);
  }
  setVolume(v: number): void {
    this.audio.setVolume(v);
    this.patch({ volume: v });
  }

  next(auto = false): void {
    const { tracks, index, settings } = this.state;
    if (tracks.length === 0) return;
    if (auto && settings.repeat === "one") return void this.playIndex(index);
    let n = settings.shuffle ? Math.floor(Math.random() * tracks.length) : index + 1;
    if (n >= tracks.length) {
      if (auto && settings.repeat === "off") return;
      n = 0;
    }
    void this.playIndex(n);
  }

  prev(): void {
    if (this.audio.songTime() > 3) return this.audio.seek(0);
    const { tracks, index } = this.state;
    void this.playIndex((index - 1 + tracks.length) % tracks.length);
  }

  private setMediaSession(track: TrackMeta): void {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album ?? "",
      artwork: track.coverUrl ? [{ src: track.coverUrl, sizes: "512x512" }] : [],
    });
    navigator.mediaSession.setActionHandler("play", () => this.audio.play());
    navigator.mediaSession.setActionHandler("pause", () => this.audio.pause());
    navigator.mediaSession.setActionHandler("previoustrack", () => this.prev());
    navigator.mediaSession.setActionHandler("nexttrack", () => this.next());
    navigator.mediaSession.setActionHandler("seekto", (d) => d.seekTime !== undefined && this.audio.seek(d.seekTime));
  }

  // ---------------------------------------------------------------- search results and local files

  /** Pick a search result: cover + palette always; audio when a CORS-readable source exists; then lyrics. */
  async playResult(r: SearchResult): Promise<void> {
    this.patch({ busy: "Mencari audio…" });
    let url = r.audioKind === "full" ? r.audioUrl : undefined;
    if (!url) {
      try {
        url = (await findFullAudio(r.artist, r.title)) ?? undefined;
      } catch {
        url = undefined;
      }
    }
    const kind = url ? "full" : r.audioUrl ? "preview" : null;
    url = url ?? r.audioUrl;
    if (!url) {
      this.patch({ busy: null });
      if (!(await this.setCoverUrl(r.cover))) await this.setCoverUrl(r.thumb);
      this.notify("Tidak ada audio yang bisa dianalisis untuk hasil ini. Cover dan paletnya dipakai; musik tetap yang sedang diputar.");
      return;
    }
    const audioUrl = url;
    const track: TrackMeta = {
      id: `${r.key}:${Date.now()}`,
      title: r.title,
      artist: r.artist,
      album: r.album,
      coverUrl: r.cover,
      duration: r.duration,
      sourceLabel: kind === "full" ? `Audio penuh dari ${r.sources.join(", ")}` : "Preview 30 detik (iTunes)",
      loadAudio: async () => {
        const res = await fetch(audioUrl);
        if (!res.ok) throw new Error(`audio ${res.status}`);
        return res.arrayBuffer();
      },
    };
    this.addTracks([track], true);
  }

  /** Dropped files: audio -> playlist (tags + embedded cover), lyric files -> current song, images -> cover. */
  async addFiles(files: File[]): Promise<void> {
    const tracks: TrackMeta[] = [];
    for (const f of files) {
      const name = f.name.toLowerCase();
      if (/\.(lrc|ttml|srt|xml)$/.test(name)) await this.attachLyricsFile(f);
      else if (f.type.startsWith("image/")) await this.setCoverFile(f);
      else if (f.type.startsWith("audio/") || /\.(mp3|flac|wav|m4a|ogg|opus|aac)$/.test(name)) tracks.push(await this.trackFromFile(f));
    }
    if (tracks.length > 0) this.addTracks(tracks, true);
  }

  private async trackFromFile(file: File): Promise<TrackMeta> {
    const base: TrackMeta = { id: `${file.name}:${file.size}`, title: file.name.replace(/\.[^.]+$/, ""), artist: "Tidak diketahui", sourceLabel: "File lokal", loadAudio: () => file.arrayBuffer() };
    try {
      const { parseBlob } = await import("music-metadata");
      const meta = await parseBlob(file, { skipPostHeaders: true });
      const pic = meta.common.picture?.[0];
      return {
        ...base,
        title: meta.common.title ?? base.title,
        artist: meta.common.artist ?? base.artist,
        album: meta.common.album,
        coverUrl: pic ? URL.createObjectURL(new Blob([pic.data as BlobPart], { type: pic.format })) : undefined,
        duration: meta.format.duration,
      };
    } catch {
      this.notify(`Tag ${file.name} tidak terbaca; pakai nama file.`);
      return base;
    }
  }

  // ---------------------------------------------------------------- settings

  updateSettings(p: Partial<UiSettings>): void {
    const settings = { ...this.state.settings, ...p };
    this.patch({ settings });
    if (p.calibrationMs !== undefined) this.audio.calibrationSec = p.calibrationMs / 1000;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage may be unavailable (private mode); settings then simply do not persist */
    }
  }

  notify(message: string): void {
    this.patch({ notice: message });
    window.setTimeout(() => this.state.notice === message && this.patch({ notice: null }), 6000);
  }

  // ---------------------------------------------------------------- diagnostics

  private installDebugApi(): void {
    const w = window as unknown as { __ink: unknown };
    w.__ink = {
      controller: this,
      summary: (n?: number) => this.metrics.summary(n),
      resetMetrics: () => this.metrics.reset(),
      longTasks: () => ({ count: this.metrics.longTasks, longest: this.metrics.longestTaskMs, loaf: this.metrics.loafCount, cls: this.metrics.cls }),
      color: (w: number, h: number) => Array.from(this.scene!.engine.debugReadColor(w, h)),
      concentrations: () => this.scene!.engine.debugConcentrations(),
      info: () => ({ level: this.scene!.engine.level, dye: [this.scene!.engine.dyeW, this.scene!.engine.dyeH], gpuMs: this.scene!.engine.gpuTimer.lastMs, gpuTimer: this.scene!.engine.gpuTimer.supported, drops: this.scene!.director.dropsSpawned, qualityLevels: QUALITY_LEVELS.length, lyricCandidate: this.lyricTarget }),
      fixture: (k: FixtureKind) => this.useFixture(k),
      setSetting: (p: Partial<UiSettings>) => this.updateSettings(p),
    };
  }
}
