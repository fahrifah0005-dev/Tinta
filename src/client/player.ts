// One playback surface over two back-ends:
//  - "audio": <audio> fed by the InnerTube stream proxy (or a local file). Instant start, analysable.
//  - "embed": the official YouTube IFrame player, used when YouTube refuses the server's stream request.

export type PlayerMode = "audio" | "embed" | "idle";

interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allow: boolean): void;
  setVolume(v: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  loadVideoById(id: string): void;
  stopVideo(): void;
}

interface YTNamespace {
  Player: new (el: HTMLElement, opts: object) => YTPlayer;
}

let apiPromise: Promise<YTNamespace> | null = null;

function loadIframeApi(): Promise<YTNamespace> {
  apiPromise ??= new Promise((resolve, reject) => {
    const w = window as unknown as { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void };
    if (w.YT?.Player) return resolve(w.YT);
    w.onYouTubeIframeAPIReady = () => resolve(w.YT!);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => {
      apiPromise = null;
      reject(new Error("IFrame API tidak bisa dimuat"));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

export class Player {
  mode: PlayerMode = "idle";
  playing = false;
  buffering = false;
  onChange: () => void = () => {};
  onEnded: () => void = () => {};
  onError: (message: string) => void = () => {};

  private readonly audio: HTMLAudioElement;
  private yt: YTPlayer | null = null;
  private ytReady: Promise<YTPlayer> | null = null;
  private embedHost: HTMLElement | null = null;
  private volume = 0.85;
  private gain = 1;
  private generation = 0;
  // Media clocks tick coarsely; interpolate between their updates for smooth lyrics.
  private lastMedia = 0;
  private lastWall = 0;

  constructor() {
    this.audio = new Audio();
    this.audio.preload = "auto";
    const sync = () => {
      if (this.mode !== "audio") return;
      this.playing = !this.audio.paused && !this.audio.ended;
      this.onChange();
    };
    for (const e of ["play", "pause", "durationchange", "seeked"]) this.audio.addEventListener(e, sync);
    this.audio.addEventListener("waiting", () => {
      this.buffering = true;
      this.onChange();
    });
    for (const e of ["playing", "canplay"]) {
      this.audio.addEventListener(e, () => {
        this.buffering = false;
        sync();
      });
    }
    this.audio.addEventListener("ended", () => this.mode === "audio" && this.onEnded());
    this.audio.addEventListener("error", () => {
      if (this.mode === "audio" && this.audio.getAttribute("src")) this.onError("audio");
    });
  }

  attachEmbedHost(el: HTMLElement | null): void {
    this.embedHost = el;
  }

  /** Call inside a user gesture so later programmatic play() is allowed (Safari). */
  unlock(): void {
    if (this.mode === "idle") this.audio.load();
  }

  get duration(): number {
    const d = this.mode === "embed" ? (this.yt?.getDuration?.() ?? 0) : this.audio.duration;
    return Number.isFinite(d) ? d : 0;
  }

  time(): number {
    const media = this.mode === "embed" ? (this.yt?.getCurrentTime?.() ?? 0) : this.audio.currentTime;
    const now = performance.now();
    if (!this.playing || this.buffering) {
      this.lastMedia = media;
      this.lastWall = now;
      return media;
    }
    const predicted = this.lastMedia + (now - this.lastWall) / 1000;
    if (media !== this.lastMedia && Math.abs(predicted - media) > 0.12) {
      this.lastMedia = media;
      this.lastWall = now;
      return media;
    }
    return Math.min(predicted, media + 0.3);
  }

  playUrl(url: string, loudnessDb = 0, startAt = 0): void {
    this.generation++;
    this.stopEmbed();
    this.mode = "audio";
    this.buffering = true;
    this.lastMedia = 0;
    this.lastWall = performance.now();
    // YouTube loudness normalisation: only ever turn loud masters down.
    this.gain = loudnessDb > 0 ? Math.pow(10, -loudnessDb / 20) : 1;
    this.audio.src = url;
    if (startAt > 0) this.audio.addEventListener("loadedmetadata", () => (this.audio.currentTime = startAt), { once: true });
    this.audio.volume = this.volume * this.gain;
    void this.audio.play().catch(() => {
      this.buffering = false;
      this.playing = false;
      this.onChange();
    });
    this.onChange();
  }

  async playEmbed(videoId: string): Promise<void> {
    const gen = ++this.generation;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.mode = "embed";
    this.playing = false;
    this.buffering = true;
    this.lastMedia = 0;
    this.lastWall = performance.now();
    this.onChange();
    try {
      if (this.yt) {
        this.yt.loadVideoById(videoId);
        this.yt.setVolume(this.volume * 100);
        return;
      }
      this.ytReady ??= this.createEmbed(videoId);
      const yt = await this.ytReady;
      // A newer track may have been requested while the API was loading.
      if (gen !== this.generation) return;
      yt.setVolume(this.volume * 100);
    } catch {
      this.ytReady = null;
      if (gen === this.generation) this.onError("embed");
    }
  }

  private async createEmbed(videoId: string): Promise<YTPlayer> {
    const api = await loadIframeApi();
    if (!this.embedHost) throw new Error("no host");
    const slot = document.createElement("div");
    this.embedHost.replaceChildren(slot);
    return new Promise((resolve) => {
      const player: YTPlayer = new api.Player(slot, {
        videoId,
        width: "100%",
        height: "100%",
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, controls: 1 },
        events: {
          onReady: () => {
            this.yt = player;
            player.playVideo();
            resolve(player);
          },
          onStateChange: (e: { data: number }) => {
            if (this.mode !== "embed") return;
            this.playing = e.data === 1;
            this.buffering = e.data === 3;
            this.lastWall = performance.now();
            this.lastMedia = player.getCurrentTime();
            this.onChange();
            if (e.data === 0) this.onEnded();
          },
          onError: () => this.mode === "embed" && this.onError("embed"),
        },
      });
    });
  }

  private stopEmbed(): void {
    this.yt?.stopVideo?.();
  }

  stop(): void {
    this.generation++;
    this.stopEmbed();
    this.audio.pause();
    this.playing = false;
    this.onChange();
  }

  play(): void {
    if (this.mode === "embed") this.yt?.playVideo();
    else if (this.mode === "audio") void this.audio.play().catch(() => {});
  }

  pause(): void {
    if (this.mode === "embed") this.yt?.pauseVideo();
    else this.audio.pause();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number): void {
    const to = Math.max(0, Math.min(t, Math.max(0, this.duration - 0.2)));
    if (this.mode === "embed") this.yt?.seekTo(to, true);
    else if (this.mode === "audio") this.audio.currentTime = to;
    this.lastMedia = to;
    this.lastWall = performance.now();
    this.onChange();
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.audio.volume = this.volume * this.gain;
    this.yt?.setVolume?.(this.volume * 100);
  }
}
