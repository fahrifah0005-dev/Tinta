import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { AppState, Controller } from "../app/controller";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, ShuffleIcon } from "./icons";

const LABEL_INTERVAL_MS = 250;

function fmt(s: number): string {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

export function Meta({ state }: { state: AppState }): ReactElement {
  const track = state.tracks[state.index];
  return (
    <div className="meta">
      {state.coverUrl ? <img className="cover" src={state.coverUrl} alt={`Sampul ${track?.title ?? ""}`} decoding="async" /> : <div className="cover" aria-hidden="true" />}
      <div>
        <h1>{track?.title ?? "Tinta"}</h1>
        <p>{track?.artist}</p>
        {track && <div className="source">{state.busy ?? track.sourceLabel}</div>}
      </div>
    </div>
  );
}

export function Transport({ controller, state }: { controller: Controller; state: AppState }): ReactElement {
  const bar = useRef<HTMLDivElement>(null);
  const cur = useRef<HTMLSpanElement>(null);
  const dur = useRef<HTMLSpanElement>(null);
  const drag = useRef<number | null>(null);
  const lastLabel = useRef(0);

  useEffect(() => {
    const hook = (t: number, _dt: number, now: number): void => {
      const d = controller.audio.duration || 1;
      const shown = drag.current !== null ? drag.current * d : t;
      bar.current?.style.setProperty("--prog", Math.min(1, shown / d).toFixed(4));
      if (now - lastLabel.current > LABEL_INTERVAL_MS) {
        lastLabel.current = now;
        if (cur.current) cur.current.textContent = fmt(shown);
        if (dur.current) dur.current.textContent = fmt(d);
      }
    };
    controller.frameHooks.add(hook);
    return () => void controller.frameHooks.delete(hook);
  }, [controller]);

  const ratio = (e: React.PointerEvent): number => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };

  const s = state.settings;
  return (
    <div className="transport chrome">
      <div
        className="scrub"
        ref={bar}
        role="slider"
        aria-label="Posisi lagu"
        aria-valuemin={0}
        aria-valuemax={Math.round(state.duration)}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = ratio(e);
        }}
        onPointerMove={(e) => {
          if (drag.current !== null) drag.current = ratio(e);
        }}
        onPointerUp={(e) => {
          if (drag.current !== null) controller.seek(ratio(e) * controller.audio.duration);
          drag.current = null;
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") controller.seek(controller.audio.songTime() + 5);
          if (e.key === "ArrowLeft") controller.seek(controller.audio.songTime() - 5);
        }}
      >
        <div className="track">
          <div className="fill" />
        </div>
      </div>
      <div className="times">
        <span ref={cur}>0:00</span>
        <span ref={dur}>0:00</span>
      </div>
      <div className="controls">
        <button className="icon-btn" aria-pressed={s.shuffle} onClick={() => controller.updateSettings({ shuffle: !s.shuffle })} aria-label="Acak">
          <ShuffleIcon />
        </button>
        <button className="icon-btn" onClick={() => controller.prev()} aria-label="Sebelumnya">
          <PrevIcon />
        </button>
        <button className="icon-btn play" onClick={() => controller.toggle()} aria-label={state.playing ? "Jeda" : "Putar"}>
          {state.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className="icon-btn" onClick={() => controller.next()} aria-label="Berikutnya">
          <NextIcon />
        </button>
        <button
          className="icon-btn"
          aria-pressed={s.repeat !== "off"}
          onClick={() => controller.updateSettings({ repeat: s.repeat === "all" ? "one" : s.repeat === "one" ? "off" : "all" })}
          aria-label={`Ulangi: ${s.repeat}`}
          title={`Ulangi: ${s.repeat}`}
        >
          <RepeatIcon />
        </button>
        <input className="vol" type="range" min={0} max={1} step={0.01} value={state.volume} aria-label="Volume" onChange={(e) => controller.setVolume(Number(e.target.value))} />
      </div>
    </div>
  );
}
