"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Controller } from "@/client/controller";
import type { AppState } from "@/client/controller";
import { lchToCss } from "@/engine/color/oklab";
import { Explore } from "./Explore";
import { FullscreenIcon, QueueIcon, SearchIcon, SlidersIcon } from "./icons";
import { Lyrics } from "./Lyrics";
import { QueuePanel, SettingsPanel } from "./Panels";
import { NowPlaying, Transport } from "./Player";

const IDLE_MS = 4200;
type Overlay = "none" | "explore" | "settings" | "queue";

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.();
}

function LyricsColumn({ controller, state }: { controller: Controller; state: AppState }) {
  const candidate = state.lyrics[state.lyricsIndex];
  const track = state.queue[state.index];
  return (
    <section className="right" aria-label="Lirik">
      {candidate ? (
        <Lyrics key={`${track?.id}-${candidate.provider}-${state.lyricsIndex}-${candidate.doc.lines.length}`} controller={controller} doc={candidate.doc} />
      ) : (
        <p className="nolyrics">
          {!track ? "Lirik akan muncul di sini." : state.lyricsLoading ? "Mencari lirik word-by-word…" : "Lirik belum ditemukan. Kamu bisa menjatuhkan file .lrc atau .ttml ke jendela ini."}
        </p>
      )}
      {track && !state.lyricsLoading && (
        <div className="lyric-tools chrome">
          {candidate && (
            <>
              <select aria-label="Sumber lirik" value={state.lyricsIndex} onChange={(e) => controller.chooseLyrics(Number(e.target.value))}>
                {state.lyrics.map((c, i) => (
                  <option key={i} value={i}>
                    {c.provider} · {c.doc.sync === "word" ? "per kata" : c.doc.sync === "line-estimated" ? "per baris (kata diestimasi)" : "teks"}
                    {c.note ? ` · ${c.note}` : ""}
                  </option>
                ))}
              </select>
              <button onClick={() => controller.nudgeLyrics(0.1)} title="Lirik lebih cepat 0,1 dtk">
                +0.1
              </button>
              <button onClick={() => controller.nudgeLyrics(0)} title="Reset offset">
                {state.lyricsOffset > 0 ? "+" : ""}
                {state.lyricsOffset.toFixed(1)}s
              </button>
              <button onClick={() => controller.nudgeLyrics(-0.1)} title="Lirik lebih lambat 0,1 dtk">
                −0.1
              </button>
            </>
          )}
          {!track.localUrl && <button onClick={() => controller.reloadLyrics()}>Cari ulang</button>}
        </div>
      )}
    </section>
  );
}

export default function App() {
  const [controller] = useState(() => new Controller());
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const ink = useRef<HTMLDivElement>(null);
  const [overlay, setOverlay] = useState<Overlay>("none");
  const [idle, setIdle] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [mobileLyrics, setMobileLyrics] = useState(false);

  useEffect(() => (ink.current ? controller.boot(ink.current) : undefined), [controller]);

  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    wake();
    const events = ["pointermove", "pointerdown", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, wake));
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") return setOverlay("none");
      const el = e.target as HTMLElement;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      if (e.code === "Space" && el.tagName !== "BUTTON") {
        e.preventDefault();
        controller.player.toggle();
      } else if (e.key === "/" || e.key === "s") {
        e.preventDefault();
        controller.begin();
        setOverlay("explore");
      } else if (e.key === "f") toggleFullscreen();
      else if (e.key === "n") controller.next();
      else if (e.key === "p") controller.prev();
      else if (e.key === "l") controller.toggleLike();
      else if (e.key === "d") controller.updateSettings({ showStats: !controller.getSnapshot().settings.showStats });
    };
    let depth = 0;
    const enter = (e: DragEvent) => {
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => e.preventDefault();
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) {
        controller.begin();
        void controller.addFiles(files);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [controller]);

  const hide = idle && state.started && overlay === "none" && state.playing;
  const fallback =
    !state.webgl && state.palette ? `linear-gradient(135deg, ${state.palette.entries.slice(0, 5).map((e) => lchToCss(e.L, e.C, e.h)).join(", ")})` : undefined;
  const toggle = (o: Overlay) => setOverlay((cur) => (cur === o ? "none" : o));

  return (
    <div className={`app${hide ? " idle" : ""}${mobileLyrics ? " show-lyrics" : ""}${overlay === "explore" ? " exploring" : ""}`}>
      <div ref={ink} className="ink" />
      {fallback && <div className="fallback" style={{ background: fallback }} />}
      <div className="scrim" aria-hidden="true" />

      <main className={`stage reveal${state.started ? " on" : ""}`}>
        <section className="left">
          <NowPlaying controller={controller} state={state} />
          <Transport controller={controller} state={state} />
        </section>
        <LyricsColumn controller={controller} state={state} />
      </main>

      <div className={`topbar chrome reveal${state.started ? " on" : ""}`}>
        <button className="pill mobile-only" onClick={() => setMobileLyrics((v) => !v)}>
          {mobileLyrics ? "Sampul" : "Lirik"}
        </button>
        <button className="icon-btn" onClick={() => toggle("explore")} aria-label="Cari dan jelajahi (/)" title="Cari (/)">
          <SearchIcon />
        </button>
        <button className="icon-btn" onClick={() => toggle("queue")} aria-label="Antrean" aria-pressed={overlay === "queue"}>
          <QueueIcon />
        </button>
        <button className="icon-btn" onClick={() => toggle("settings")} aria-label="Pengaturan" aria-pressed={overlay === "settings"}>
          <SlidersIcon />
        </button>
        <button className="icon-btn desktop-only" onClick={toggleFullscreen} aria-label="Layar penuh (F)" title="Layar penuh (F)">
          <FullscreenIcon />
        </button>
      </div>

      {overlay === "explore" && <Explore controller={controller} state={state} onClose={() => setOverlay("none")} />}
      {overlay === "settings" && <SettingsPanel controller={controller} state={state} onClose={() => setOverlay("none")} />}
      {overlay === "queue" && <QueuePanel controller={controller} state={state} onClose={() => setOverlay("none")} />}

      {state.settings.showStats && state.stats && (
        <pre className="stats">
          {`render   ${state.stats.offthread ? "Web Worker" : "main thread"}
fps      ${state.stats.fps} / ${state.stats.refreshHz} Hz
meleset  ${state.stats.missed}%
level    ${state.stats.level} (${state.stats.dye})`}
        </pre>
      )}
      {state.notice && (
        <div className="toast" role="status">
          {state.notice}
        </div>
      )}
      {dragging && <div className="drop-hint">Jatuhkan lagu, sampul, atau file lirik</div>}

      <div className={`start${state.started ? " gone" : ""}`} inert={state.started}>
        <h1>Tinta</h1>
        <p>Musik dari YouTube Music, lirik yang menyala kata demi kata, dan cat cair yang meminum warna sampulnya.</p>
        <button
          className="go"
          disabled={!state.ready}
          onClick={() => {
            controller.begin();
            setOverlay("explore");
          }}
        >
          {state.ready ? "Mulai" : `Menyiapkan air ${Math.round(state.warmupPct * 100)}%`}
        </button>
        <small>Atau jatuhkan file MP3, FLAC, WAV, M4A, OGG ke jendela ini.</small>
      </div>
    </div>
  );
}
