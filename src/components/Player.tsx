"use client";
import { useEffect, useRef } from "react";
import type { AppState, Controller } from "@/client/controller";
import { t } from "@/i18n/id";
import { HeartIcon, HeartOutlineIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, ShuffleIcon, VolumeIcon } from "./icons";

export function fmt(s: number): string {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
}

/** Cover. Its size is min(available width, available height) via container units, so it can never touch the header. */
export function Cover({ controller, state }: { controller: Controller; state: AppState }) {
  const track = state.queue[state.index];
  const embed = state.mode === "embed";
  const attach = useRef<HTMLDivElement>(null);
  useEffect(() => {
    controller.player.attachEmbedHost(attach.current);
  }, [controller]);
  return (
    <div className="art-slot">
      <div className={`art${state.playing ? " playing" : ""}${embed ? " video" : ""}`}>
        {state.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- proxied remote artwork that is read into a canvas
          <img className="cover" src={state.coverUrl} alt={track ? t.player.cover(track.title) : ""} decoding="async" />
        ) : (
          <div className="cover empty" aria-hidden="true" />
        )}
        <div className="embed" ref={attach} />
      </div>
    </div>
  );
}

export function TrackInfo({ controller, state, compact = false }: { controller: Controller; state: AppState; compact?: boolean }) {
  const track = state.queue[state.index];
  const liked = !!track && state.likes.some((x) => x.id === track.id);
  return (
    <div className={`track-info${compact ? " compact" : ""}`}>
      {compact && state.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- same proxied artwork as the big cover
        <img className="mini-cover" src={state.coverUrl} alt="" decoding="async" />
      )}
      <div className="track-text">
        <h1 title={track?.title}>{track?.title ?? t.player.emptyTitle}</h1>
        <p>{track ? track.artist : t.player.emptyHint}</p>
        {!compact && state.mode === "embed" && <small className="track-note">{t.player.embedMode}</small>}
      </div>
      {track && !track.localUrl && (
        <button className="icon-btn" aria-label={liked ? t.player.unlike : t.player.like} aria-pressed={liked} onClick={() => controller.toggleLike()}>
          {liked ? <HeartIcon /> : <HeartOutlineIcon />}
        </button>
      )}
    </div>
  );
}

function Scrubber({ controller, duration }: { controller: Controller; duration: number }) {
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
        bar.current?.setAttribute("aria-valuetext", `${label} / ${fmt(d)}`);
      }
    };
    controller.frameHooks.add(hook);
    return () => void controller.frameHooks.delete(hook);
  }, [controller]);

  const ratio = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const end = (e: React.PointerEvent, commit: boolean) => {
    if (drag.current !== null && commit) controller.seek(ratio(e) * (controller.player.duration || duration));
    drag.current = null;
    bar.current?.removeAttribute("data-dragging");
  };
  const step = (sec: number) => controller.seek(Math.max(0, Math.min(duration || Infinity, controller.player.time() + sec)));

  return (
    <div className="scrubber">
      <div
        className="scrub"
        ref={bar}
        role="slider"
        aria-label={t.player.position}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={0}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = ratio(e);
          e.currentTarget.setAttribute("data-dragging", "");
        }}
        onPointerMove={(e) => {
          if (drag.current !== null) drag.current = ratio(e);
        }}
        onPointerUp={(e) => end(e, true)}
        onPointerCancel={(e) => end(e, false)}
        onKeyDown={(e) => {
          const move: Record<string, number> = { ArrowRight: 5, ArrowLeft: -5, PageUp: 15, PageDown: -15 };
          if (e.key in move) {
            e.preventDefault();
            step(move[e.key]);
          } else if (e.key === "Home") controller.seek(0);
          else if (e.key === "End" && duration) controller.seek(duration - 1);
        }}
      >
        <div className="track">
          <div className="fill" />
        </div>
        <div className="thumb-dot" />
      </div>
      <div className="times">
        <span ref={cur}>0:00</span>
        <span>{fmt(duration)}</span>
      </div>
    </div>
  );
}

export function Transport({ controller, state }: { controller: Controller; state: AppState }) {
  const s = state.settings;
  const nextRepeat = s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off";
  const repeatLabel = t.player.repeat(t.player.repeatMode[s.repeat]);
  return (
    <div className="transport">
      <Scrubber controller={controller} duration={state.duration} />
      <div className="controls">
        <button className="icon-btn" aria-pressed={s.shuffle} onClick={() => controller.updateSettings({ shuffle: !s.shuffle })} aria-label={t.player.shuffle}>
          <ShuffleIcon />
        </button>
        <button className="icon-btn big" onClick={() => controller.prev()} aria-label={t.player.prev}>
          <PrevIcon />
        </button>
        <button className="icon-btn play" onClick={() => controller.player.toggle()} aria-label={state.playing ? t.player.pause : t.player.play} aria-busy={state.buffering}>
          {state.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className="icon-btn big" onClick={() => controller.next()} aria-label={t.player.next}>
          <NextIcon />
        </button>
        <button className="icon-btn repeat" aria-pressed={s.repeat !== "off"} onClick={() => controller.updateSettings({ repeat: nextRepeat })} aria-label={repeatLabel} title={repeatLabel}>
          <RepeatIcon />
          {s.repeat === "one" && <sup>1</sup>}
        </button>
      </div>
      <label className="volume">
        <VolumeIcon />
        <input type="range" min={0} max={1} step={0.01} value={s.volume} aria-label={t.player.volume} onChange={(e) => controller.updateSettings({ volume: Number(e.target.value) })} />
      </label>
    </div>
  );
}
