import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { Controller } from "./app/controller";
import { lchToCss } from "./color/oklab";
import { Lyrics } from "./ui/Lyrics";
import { SettingsPanel } from "./ui/Panels";
import { Meta, Transport } from "./ui/Player";
import { Search } from "./ui/Search";
import { SearchIcon, SlidersIcon } from "./ui/icons";
import { Stats } from "./ui/Stats";

const controller = new Controller();
const IDLE_MS = 3600;

type Overlay = "none" | "search" | "settings";

export default function App(): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [overlay, setOverlay] = useState<Overlay>("none");
  const [idle, setIdle] = useState(false);
  const [dragging, setDragging] = useState(false);
  const idleTimer = useRef(0);
  const dragDepth = useRef(0);
  const running = state.phase === "running";

  useEffect(() => {
    if (canvas.current) void controller.boot(canvas.current);
  }, []);

  useEffect(() => {
    const wake = (): void => {
      setIdle(false);
      window.clearTimeout(idleTimer.current);
      idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    wake();
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("keydown", wake, { passive: true });
    window.addEventListener("pointerdown", wake, { passive: true });
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
      window.removeEventListener("pointerdown", wake);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" && (e.target as HTMLInputElement).type !== "range") return;
      if (e.key === "Escape") setOverlay("none");
      else if (e.code === "Space" && tag !== "BUTTON") {
        e.preventDefault();
        controller.toggle();
      } else if (e.key === "s" || e.key === "/") {
        e.preventDefault();
        setOverlay("search");
      } else if (e.key === "d") controller.updateSettings({ showStats: !controller.getSnapshot().settings.showStats });
      else if (e.key === "f") void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const over = (e: DragEvent): void => e.preventDefault();
    const enter = (e: DragEvent): void => {
      e.preventDefault();
      dragDepth.current++;
      setDragging(true);
    };
    const leave = (): void => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const drop = (e: DragEvent): void => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      if (!controller.getSnapshot().phase.startsWith("run")) void controller.start().then(() => controller.addFiles(files));
      else void controller.addFiles(files);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  const hide = idle && running && overlay === "none" && state.playing;
  const fallback = !state.webgl && state.palette ? `linear-gradient(135deg, ${state.palette.entries.slice(0, 5).map((e) => lchToCss(e.L, e.C, e.h)).join(", ")})` : undefined;

  return (
    <div className={hide ? "idle" : ""}>
      <canvas ref={canvas} className="fixed inset-0 h-full w-full" aria-hidden="true" />
      {fallback && <div className="fallback" style={{ background: fallback }} />}
      <div className="scrim" aria-hidden="true" />

      <main className={`stage reveal ${running ? "on" : ""}`}>
        <section className="left">
          <Meta state={state} />
          <Transport controller={controller} state={state} />
        </section>
        <section className="right" aria-label="Lirik">
          <Lyrics key={`${state.index}-${state.lyrics.source}-${state.lyrics.lines.length}`} controller={controller} doc={state.lyrics} />
        </section>
      </main>

      <div className={`topbar chrome reveal ${running ? "on" : ""}`}>
        <button className="icon-btn" onClick={() => setOverlay("search")} aria-label="Cari lagu (S)">
          <SearchIcon />
        </button>
        <button className="icon-btn" onClick={() => setOverlay(overlay === "settings" ? "none" : "settings")} aria-label="Pengaturan" aria-pressed={overlay === "settings"}>
          <SlidersIcon />
        </button>
      </div>

      {overlay === "settings" && <SettingsPanel controller={controller} state={state} onClose={() => setOverlay("none")} />}
      {overlay === "search" && <Search controller={controller} onClose={() => setOverlay("none")} />}
      {state.settings.showStats && <Stats controller={controller} />}
      {state.notice && (
        <div className="toast" role="status">
          {state.notice}
        </div>
      )}
      {dragging && <div className="drop-hint">Jatuhkan lagu, cover, atau file lirik</div>}

      <div className={`start ${running ? "gone" : ""}`} aria-hidden={running}>
        <h1>Tinta</h1>
        <p>Pemutar musik dengan latar cat cair. Warna sampul lagu jatuh ke air, bercampur, dan terus bergerak mengikuti musiknya.</p>
        <button className="go" disabled={state.phase !== "ready"} onClick={() => void controller.start()}>
          {state.phase === "ready" ? "Mulai" : state.webgl ? `Menyiapkan air ${Math.round(state.warmupPct * 100)}%` : "Mulai"}
        </button>
        <small>Jatuhkan file MP3, FLAC, WAV, M4A, atau OGG ke jendela ini untuk memutar lagumu sendiri.</small>
      </div>
    </div>
  );
}
