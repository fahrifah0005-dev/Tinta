"use client";
import { useEffect, useRef } from "react";
import type { AppState, Controller } from "@/client/controller";
import { HeartIcon, HeartOutlineIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, ShuffleIcon, VolumeIcon } from "./icons";

export function fmt(s: number): string {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

export function NowPlaying({ controller, state }: { controller: Controller; state: AppState }) {
  const track = state.queue[state.index];
  const embed = state.mode === "embed";
  const attach = useRef<HTMLDivElement>(null);
  useEffect(() => {
    controller.player.attachEmbedHost(attach.current);
  }, [controller]);
  const liked = !!track && state.likes.some((t) => t.id === track.id);
  const status = !track
    ? ""
    : state.buffering
      ? "Memuat…"
      : embed
        ? "Mode embed YouTube · stream langsung ditolak, cat bergerak tanpa analisis beat"
        : state.analysis === "loading"
          ? "Membaca ketukan…"
          : state.analysis
            ? `Reaktif · ${Math.round(state.analysis.bpm)} BPM`
            : track.localUrl
              ? "File lokal"
              : "YouTube Music";

  return (
    <div className="meta">
      <div className={`art${state.playing ? " playing" : ""}${embed ? " video" : ""}`}>
        {state.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- proxied remote artwork read into a canvas
          <img className="cover" src={state.coverUrl} alt={track ? `Sampul ${track.title}` : ""} />
        ) : (
          <div className="cover empty" aria-hidden="true">
            ♪
          </div>
        )}
        <div className="embed" ref={attach} />
      </div>
      <div className="titles">
        <div>
          <h1 title={track?.title}>{track?.title ?? "Belum ada lagu"}</h1>
          <p>{track ? track.artist : "Cari lagu untuk menjatuhkan warnanya ke air"}</p>
        </div>
        {track && !track.localUrl && (
          <button className="icon-btn" aria-label={liked ? "Hapus dari favorit" : "Favoritkan"} aria-pressed={liked} onClick={() => controller.toggleLike()}>
            {liked ? <HeartIcon /> : <HeartOutlineIcon />}
          </button>
        )}
      </div>
      <div className="source">{status}</div>
    </div>
  );
}

export function Transport({ controller, state }: { controller: Controller; state: AppState }) {
  const bar = useRef<HTMLDivElement>(null);
  const cur = useRef<HTMLSpanElement>(null);
  const drag = useRef<number | null>(null);

  useEffect(() => {
    let last = "";
    const hook = () => {
      const d = controller.player.duration || controller.getSnapshot().duration || 1;
      const shown = drag.current !== null ? drag.current * d : controller.player.time();
      bar.current?.style.setProperty("--prog", Math.min(1, shown / d).toFixed(4));
      const label = fmt(shown);
      if (label !== last && cur.current) {
        cur.current.textContent = last = label;
        bar.current?.setAttribute("aria-valuenow", String(Math.floor(shown)));
      }
    };
    controller.frameHooks.add(hook);
    return () => void controller.frameHooks.delete(hook);
  }, [controller]);

  const ratio = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const s = state.settings;
  const nextRepeat = s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off";

  return (
    <div className="transport chrome">
      <div
        className="scrub"
        ref={bar}
        role="slider"
        aria-label="Posisi lagu"
        aria-valuemin={0}
        aria-valuemax={Math.round(state.duration)}
        aria-valuenow={0}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = ratio(e);
        }}
        onPointerMove={(e) => {
          if (drag.current !== null) drag.current = ratio(e);
        }}
        onPointerUp={(e) => {
          if (drag.current !== null) controller.seek(ratio(e) * controller.player.duration);
          drag.current = null;
        }}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") controller.seek(controller.player.time() + 5);
          if (e.key === "ArrowLeft") controller.seek(controller.player.time() - 5);
        }}
      >
        <div className="track">
          <div className="fill" />
        </div>
      </div>
      <div className="times">
        <span ref={cur}>0:00</span>
        <span>{fmt(state.duration)}</span>
      </div>
      <div className="controls">
        <button className="icon-btn small" aria-pressed={s.shuffle} onClick={() => controller.updateSettings({ shuffle: !s.shuffle })} aria-label="Acak">
          <ShuffleIcon />
        </button>
        <button className="icon-btn" onClick={() => controller.prev()} aria-label="Sebelumnya">
          <PrevIcon />
        </button>
        <button className="icon-btn play" onClick={() => controller.player.toggle()} aria-label={state.playing ? "Jeda" : "Putar"}>
          {state.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className="icon-btn" onClick={() => controller.next()} aria-label="Berikutnya">
          <NextIcon />
        </button>
        <button className="icon-btn small repeat" aria-pressed={s.repeat !== "off"} onClick={() => controller.updateSettings({ repeat: nextRepeat })} aria-label={`Ulangi: ${s.repeat}`} title={`Ulangi: ${s.repeat}`}>
          <RepeatIcon />
          {s.repeat === "one" && <sup>1</sup>}
        </button>
      </div>
      <label className="volume">
        <VolumeIcon />
        <input type="range" min={0} max={1} step={0.01} value={s.volume} aria-label="Volume" onChange={(e) => controller.updateSettings({ volume: Number(e.target.value) })} />
      </label>
    </div>
  );
}
