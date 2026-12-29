"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Controller } from "@/client/controller";
import type { AppState } from "@/client/controller";
import { lchToCss } from "@/engine/color/oklab";
import { Explore } from "./Explore";
import { t } from "@/i18n/id";
import { FullscreenIcon, QueueIcon, SearchIcon, SlidersIcon } from "./icons";
import { LyricsPane, LyricsSheet } from "./LyricsPane";
import { QueuePanel, SettingsPanel } from "./Panels";
import { Cover, TrackInfo, Transport } from "./Player";
import { Segmented } from "./ui/Segmented";

const IDLE_MS = 4200;
type Overlay = "none" | "explore" | "settings" | "queue" | "lyrics";
type View = "cover" | "lyrics";

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.();
}

export default function App() {
  const [controller] = useState(() => new Controller());
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const ink = useRef<HTMLDivElement>(null);
  const [overlay, setOverlay] = useState<Overlay>("none");
  const [idle, setIdle] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [view, setView] = useState<View>("cover");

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
    <div className={`app${hide ? " idle" : ""}${overlay === "explore" ? " exploring" : ""}`}>
      <div ref={ink} className="ink" aria-hidden="true" />
      {fallback && <div className="fallback" style={{ background: fallback }} aria-hidden="true" />}
      <div className="scrim" aria-hidden="true" />

      <div id="app-shell" className={`shell reveal${state.started ? " on" : ""}`} data-view={view}>
        <header className="head chrome">
          <div className="head-view">
            <Segmented<View>
              label={t.nav.view}
              value={view}
              onChange={setView}
              segments={[
                { value: "cover", label: t.nav.cover, panelId: "pane-cover" },
                { value: "lyrics", label: t.nav.lyrics, panelId: "pane-lyrics" },
              ]}
            />
            <span className="wordmark">{t.app.name}</span>
          </div>
          <div className="head-actions">
            <button className="icon-btn" onClick={() => toggle("explore")} aria-label={`${t.nav.search} (/)`} title={`${t.nav.search} (/)`}>
              <SearchIcon />
            </button>
            <button className="icon-btn" onClick={() => toggle("queue")} aria-label={t.nav.queue} aria-haspopup="dialog">
              <QueueIcon />
            </button>
            <button className="icon-btn" onClick={() => toggle("settings")} aria-label={t.nav.settings} aria-haspopup="dialog">
              <SlidersIcon />
            </button>
            <button className="icon-btn wide-only" onClick={toggleFullscreen} aria-label={`${t.nav.fullscreen} (F)`} title={`${t.nav.fullscreen} (F)`}>
              <FullscreenIcon />
            </button>
          </div>
        </header>

        <section id="pane-cover" className="pane-cover" aria-label={t.nav.cover} role="tabpanel">
          <Cover controller={controller} state={state} />
          <TrackInfo controller={controller} state={state} />
        </section>

        <section id="pane-lyrics" className="pane-lyrics" aria-label={t.nav.lyrics} role="tabpanel">
          <TrackInfo controller={controller} state={state} compact />
          <LyricsPane controller={controller} state={state} onOpenSettings={() => setOverlay("lyrics")} />
        </section>

        <footer className="foot chrome">
          <Transport controller={controller} state={state} />
        </footer>
      </div>

      <p className="sr-only" aria-live="polite">
        {state.queue[state.index] ? t.a11y.nowPlaying(state.queue[state.index].title, state.queue[state.index].artist) : ""}
      </p>

      {overlay === "explore" && <Explore controller={controller} state={state} onClose={() => setOverlay("none")} />}
      {overlay === "settings" && <SettingsPanel controller={controller} state={state} onClose={() => setOverlay("none")} />}
      {overlay === "queue" && <QueuePanel controller={controller} state={state} onClose={() => setOverlay("none")} />}
      {overlay === "lyrics" && <LyricsSheet controller={controller} state={state} onClose={() => setOverlay("none")} />}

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
        <h1>{t.app.name}</h1>
        <p>{t.start.tagline}</p>
        <button
          className="go"
          disabled={!state.ready}
          onClick={() => {
            controller.begin();
            setOverlay("explore");
          }}
        >
          {state.ready ? t.start.go : t.start.warming(Math.round(state.warmupPct * 100))}
        </button>
        <small>{t.start.drop}</small>
      </div>
    </div>
  );
}
