"use client";
// Apple-Music-style lyrics. React renders the structure once per document; ALL per-frame work is
// imperative and only touches CSS custom properties of the ACTIVE line plus one transform.
import { useEffect, useRef } from "react";
import type { Controller } from "@/client/controller";
import { Spring } from "@/engine/core/spring";
import { activeLineIndex } from "@/engine/lyrics/parse";
import type { LyricLine, LyricsDoc, LyricWord } from "@/engine/lyrics/parse";

const ANCHOR = 0.32;
const SCROLL_OMEGA = 6.5;
const LIFT_MIN_WORD_SEC = 0.9;
const NEAR_LINES = 2;
const FAR_LINES = 9;
const MANUAL_HOLD_MS = 3200;

/** Group syllables so a word never wraps in the middle. */
function Words({ words }: { words: LyricWord[] }) {
  const groups: LyricWord[][] = [];
  words.forEach((w, i) => {
    if (i > 0 && words[i - 1].join) groups[groups.length - 1].push(w);
    else groups.push([w]);
  });
  return groups.map((g, i) => (
    <span key={i}>
      <span className="wg">
        {g.map((w, j) => (
          <span key={j} className="w">
            {w.text}
          </span>
        ))}
      </span>
      {g[g.length - 1].join ? "" : " "}
    </span>
  ));
}

function Line({ line, onSeek }: { line: LyricLine; onSeek: () => void }) {
  if (line.gap) {
    return (
      <div className="line gap" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    );
  }
  return (
    <p className={`line${line.alt ? " alt" : ""}`} onClick={line.start >= 0 ? onSeek : undefined}>
      {line.words.length ? <Words words={line.words} /> : line.text}
      {line.bg && (
        <span className="bg">
          <Words words={line.bg} />
        </span>
      )}
    </p>
  );
}

export function Lyrics({ controller, doc }: { controller: Controller; doc: LyricsDoc }) {
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const live = doc.sync === "word" || doc.sync === "line-estimated";

  useEffect(() => {
    const rootEl = root.current;
    const trackEl = track.current;
    if (!rootEl || !trackEl) return;
    const report = () => {
      const r = rootEl.getBoundingClientRect();
      if (r.width) controller.setLyricRegion({ x0: r.left / innerWidth, y0: r.top / innerHeight, x1: r.right / innerWidth, y1: r.bottom / innerHeight });
    };
    report();
    if (!live) return;
    const children = Array.from(trackEl.children) as HTMLElement[];
    // Main words then background words, matching DOM order.
    const timing = doc.lines.map((l) => [...l.words, ...(l.bg ?? [])]);
    const spans = children.map((el) => Array.from(el.querySelectorAll<HTMLElement>(".w")));
    const cache = spans.map((w) => new Float32Array(w.length).fill(-1));
    let tops: number[] = [];
    let height = 0;
    let rootH = 0;
    let lastIdx = -2;
    const measure = () => {
      rootH = rootEl.clientHeight;
      tops = children.map((c) => c.offsetTop);
      height = trackEl.offsetHeight;
    };
    measure();
    const ro = new ResizeObserver(() => {
      measure();
      report();
      lastIdx = -2;
    });
    ro.observe(rootEl);
    ro.observe(trackEl);

    const spring = new Spring(0, SCROLL_OMEGA);
    let first = true;
    let applied = Number.NaN;
    let manual = 0;
    let manualUntil = 0;

    const scrollBy = (dy: number) => {
      manual = Math.max(rootH * ANCHOR - height - spring.target + rootH * 0.4, Math.min(manual - dy, -spring.target + rootH * ANCHOR));
      manualUntil = performance.now() + MANUAL_HOLD_MS;
      trackEl.classList.add("browsing");
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      scrollBy(e.deltaY);
    };
    let touchY = 0;
    const onTouchStart = (e: TouchEvent) => (touchY = e.touches[0].clientY);
    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      scrollBy(touchY - e.touches[0].clientY);
      touchY = e.touches[0].clientY;
    };
    rootEl.addEventListener("wheel", onWheel, { passive: false });
    rootEl.addEventListener("touchstart", onTouchStart, { passive: true });
    rootEl.addEventListener("touchmove", onTouchMove, { passive: false });

    const setP = (i: number, j: number, p: number) => {
      if (cache[i][j] === p) return;
      cache[i][j] = p;
      spans[i][j].style.setProperty("--p", String(p));
    };

    const hook = (t: number, dt: number, now: number) => {
      const idx = activeLineIndex(doc.lines, t);
      const di = Math.max(idx, 0);
      if (idx !== lastIdx) {
        for (let i = 0; i < children.length; i++) {
          const d = Math.abs(i - di);
          const dd = d > FAR_LINES ? "far" : d > NEAR_LINES ? "3" : String(d);
          if (children[i].dataset.d !== dd) children[i].dataset.d = dd;
          if (doc.lines[i].gap) children[i].classList.toggle("on", i === idx);
          if (i !== idx) for (let j = 0; j < spans[i].length; j++) setP(i, j, 0);
        }
        lastIdx = idx;
        spring.target = rootH * ANCHOR - tops[di];
        if (first) {
          spring.snap(spring.target);
          first = false;
        }
      }
      if (idx >= 0 && !doc.lines[idx].gap) {
        const words = timing[idx];
        for (let j = 0; j < words.length && j < spans[idx].length; j++) {
          const w = words[j];
          const span = Math.max(w.end - w.start, 0.05);
          const p = Math.round(Math.max(0, Math.min(1, (t - w.start) / span)) * 100) / 100;
          setP(idx, j, p);
          // Long, held words swell gently.
          if (span >= LIFT_MIN_WORD_SEC) spans[idx][j].classList.toggle("held", p > 0 && p < 1);
        }
      }
      if (manualUntil && now > manualUntil) {
        manual *= Math.exp(-dt * 5);
        if (Math.abs(manual) < 1) {
          manual = 0;
          manualUntil = 0;
          trackEl.classList.remove("browsing");
        }
      }
      spring.update(dt);
      const y = Math.round((spring.value + manual) * 4) / 4;
      if (y !== applied) {
        applied = y;
        trackEl.style.transform = `translate3d(0, ${y}px, 0)`;
      }
    };
    controller.frameHooks.add(hook);
    return () => {
      controller.frameHooks.delete(hook);
      ro.disconnect();
      rootEl.removeEventListener("wheel", onWheel);
      rootEl.removeEventListener("touchstart", onTouchStart);
      rootEl.removeEventListener("touchmove", onTouchMove);
    };
  }, [controller, doc, live]);

  return (
    <div ref={root} className={`lyrics${live ? "" : " static"}`}>
      <div ref={track} className="lyrics-track">
        {doc.lines.map((line, i) => (
          <Line
            key={i}
            line={line}
            onSeek={() => controller.seek(line.start - controller.getSnapshot().lyricsOffset - controller.getSnapshot().settings.calibrationMs / 1000 + 0.01)}
          />
        ))}
      </div>
    </div>
  );
}
