// Apple-Music-style lyrics. React renders the structure once per song; ALL per-frame work is imperative:
// reads are cached (ResizeObserver), writes are only CSS custom properties / transform (no layout thrash).
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { Controller } from "../app/controller";
import { Spring } from "../core/spring";
import { activeLineIndex } from "../lyrics/parse";
import type { LyricsDoc } from "../lyrics/parse";

const ANCHOR = 0.3;
const SCROLL_OMEGA = 7.5;
const P_QUANT = 100;
const LIFT_MIN_WORD_SEC = 0.9;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const NEAR_LINES = 2;

export function Lyrics({ controller, doc }: { controller: Controller; doc: LyricsDoc }): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const live = doc.sync === "word" || doc.sync === "line-estimated";

  useEffect(() => {
    if (!live || !root.current || !track.current) return;
    const rootEl = root.current;
    const children = Array.from(track.current.children) as HTMLElement[];
    const words = children.map((el) => Array.from(el.querySelectorAll<HTMLElement>(".w")));
    const cache = words.map((w) => new Float32Array(w.length).fill(-1));
    const lifts = words.map((w) => new Float32Array(w.length));
    let tops = new Float32Array(children.length);
    let rootH = rootEl.clientHeight;
    const measure = (): void => {
      rootH = rootEl.clientHeight;
      tops = Float32Array.from(children, (c) => c.offsetTop);
      const r = rootEl.getBoundingClientRect();
      controller.lyricRegion = { x0: r.left / innerWidth, y0: r.top / innerHeight, x1: r.right / innerWidth, y1: r.bottom / innerHeight };
    };
    measure();
    const ro = new ResizeObserver(() => {
      measure();
      lastIdx = -2;
    });
    ro.observe(rootEl);
    void document.fonts.ready.then(() => {
      measure();
      lastIdx = -2;
    });

    const spring = new Spring(0, SCROLL_OMEGA);
    let first = true;
    let lastIdx = -2;
    let applied = Number.NaN;
    const setP = (i: number, j: number, p: number): void => {
      if (cache[i][j] !== p) {
        cache[i][j] = p;
        words[i][j].style.setProperty("--p", String(p));
      }
    };
    const setLift = (i: number, j: number, v: number): void => {
      if (Math.abs(lifts[i][j] - v) > 0.01) {
        lifts[i][j] = v;
        words[i][j].style.setProperty("--lift", v.toFixed(3));
      }
    };

    const hook = (t: number, dt: number): void => {
      const idx = activeLineIndex(doc.lines, t);
      const di = Math.max(idx, 0);
      if (idx !== lastIdx) {
        // Batch: read geometry first (one layout), then write. Offsets can change when fonts load or lines wrap.
        measure();
        for (let i = 0; i < children.length; i++) {
          const d = Math.abs(i - di);
          const dd = d > NEAR_LINES ? "3" : String(d);
          if (children[i].dataset.d !== dd) children[i].dataset.d = dd;
          if (doc.lines[i].gap) children[i].classList.toggle("on", i === idx);
          if (i !== idx) for (let j = 0; j < words[i].length; j++) {
            setP(i, j, 0);
            setLift(i, j, 0);
          }
        }
        lastIdx = idx;
        spring.target = rootH * ANCHOR - tops[di];
        if (first) {
          spring.snap(spring.target);
          first = false;
        }
      }
      if (idx >= 0 && !doc.lines[idx].gap) {
        const ws = doc.lines[idx].words;
        for (let j = 0; j < ws.length; j++) {
          const w = ws[j];
          const span = Math.max(w.end - w.start, 0.05);
          const raw = (t - w.start) / span;
          const p = Math.round(Math.min(1, Math.max(0, raw)) * P_QUANT) / P_QUANT;
          setP(idx, j, p);
          setLift(idx, j, span >= LIFT_MIN_WORD_SEC && raw > 0 && raw < 1 ? Math.sin(Math.PI * raw) : 0);
        }
      }
      const y = spring.update(dt);
      if (Math.abs(y - applied) > 0.05 || Number.isNaN(applied)) {
        applied = y;
        track.current!.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
      }
    };
    controller.frameHooks.add(hook);
    return () => {
      controller.frameHooks.delete(hook);
      ro.disconnect();
    };
  }, [doc, live, controller]);

  if (doc.sync === "none" || doc.lines.length === 0) {
    return <div className="nolyrics">Lirik tidak ditemukan untuk lagu ini. Jatuhkan file .lrc, .ttml, atau .srt ke jendela ini untuk memuatnya.</div>;
  }

  return (
    <div ref={root} className={`lyrics ${live ? "" : "static"}`}>
      <div ref={track} className="lyrics-track">
        {doc.lines.map((l, i) =>
          l.gap ? (
            <div key={i} className="gap" data-d="3" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
          ) : (
            <p key={i} className="line" data-d="3" onClick={live ? () => controller.seek(Math.max(0, l.start - 0.05)) : undefined}>
              {live
                ? l.words.map((w, j) => (
                    <span className="w" key={j}>
                      {CJK.test(w.text) || j === l.words.length - 1 ? w.text : `${w.text} `}
                    </span>
                  ))
                : l.text}
            </p>
          ),
        )}
      </div>
    </div>
  );
}
