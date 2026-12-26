// Playback engine. The AudioContext clock is THE master clock: lyrics, visuals and feature
// lookups all call songTime(), compensated by output/base latency.
import { clamp } from "../color/oklab";

const SEEK_FADE_SEC = 0.025;
const CROSSFADE_SEC = 1.6;
const START_FADE_SEC = 0.04;

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  playing = false;
  duration = 0;
  /** User calibration, seconds; positive = visuals later. */
  calibrationSec = 0;
  onEnded: (() => void) | null = null;
  onStateChange: (() => void) | null = null;

  private master: GainNode | null = null;
  private buffer: AudioBuffer | null = null;
  private voice: Voice | null = null;
  private startCtxTime = 0;
  private startOffset = 0;
  private pausedAt = 0;
  private volume = 0.85;

  ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  /** Output latency (s) the listener experiences after the context renders a sample. */
  get latency(): number {
    if (!this.ctx) return 0;
    return (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
  }

  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ensureContext().decodeAudioData(data);
  }

  songTime(): number {
    if (!this.ctx || !this.playing) return this.pausedAt;
    const t = this.startOffset + (this.ctx.currentTime - this.startCtxTime) - this.latency;
    return clamp(t, 0, this.duration);
  }

  /** Time used by visuals/lyrics (includes user calibration). */
  visualTime(): number {
    return this.songTime() + this.calibrationSec;
  }

  load(buffer: AudioBuffer, autoplay: boolean): void {
    this.ensureContext();
    const outgoing = this.voice;
    this.voice = null;
    if (outgoing) this.fadeOutAndStop(outgoing, CROSSFADE_SEC);
    this.buffer = buffer;
    this.duration = buffer.duration;
    this.pausedAt = 0;
    this.playing = false;
    if (autoplay) this.startAt(0, outgoing !== null);
    this.onStateChange?.();
  }

  play(): void {
    if (!this.buffer || this.playing) return;
    this.ensureContext();
    this.startAt(this.pausedAt >= this.duration - 0.05 ? 0 : this.pausedAt, false);
    this.onStateChange?.();
  }

  pause(): void {
    if (!this.playing) return;
    this.pausedAt = this.songTime();
    this.playing = false;
    this.stopVoice(this.voice, SEEK_FADE_SEC);
    this.voice = null;
    this.onStateChange?.();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(time: number): void {
    if (!this.buffer) return;
    const t = clamp(time, 0, Math.max(0, this.duration - 0.05));
    if (this.playing) {
      this.stopVoice(this.voice, SEEK_FADE_SEC);
      this.voice = null;
      this.startAt(t, false);
    } else {
      this.pausedAt = t;
    }
    this.onStateChange?.();
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  getVolume(): number {
    return this.volume;
  }

  dispose(): void {
    this.stopVoice(this.voice, 0);
    this.voice = null;
    this.buffer = null;
  }

  private startAt(offset: number, fadeIn: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.buffer || !this.master) return;
    const source = ctx.createBufferSource();
    source.buffer = this.buffer;
    const gain = ctx.createGain();
    const fade = fadeIn ? CROSSFADE_SEC : START_FADE_SEC;
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + fade);
    source.connect(gain).connect(this.master);
    const voice: Voice = { source, gain };
    source.onended = () => {
      if (this.voice === voice && this.playing) {
        this.playing = false;
        this.pausedAt = this.duration;
        this.voice = null;
        this.onStateChange?.();
        this.onEnded?.();
      }
    };
    source.start(0, offset);
    this.voice = voice;
    this.startCtxTime = ctx.currentTime;
    this.startOffset = offset;
    this.playing = true;
  }

  private stopVoice(voice: Voice | null, fade: number): void {
    if (!voice || !this.ctx) return;
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + fade);
    voice.source.onended = null;
    voice.source.stop(now + fade + 0.01);
    window.setTimeout(() => voice.gain.disconnect(), (fade + 0.1) * 1000);
  }

  private fadeOutAndStop(voice: Voice, fade: number): void {
    this.stopVoice(voice, fade);
  }
}
