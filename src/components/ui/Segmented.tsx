"use client";
// Segmented control. Each segment names the view it SHOWS, and the selected one is highlighted,
// so the label never has to be read as "current mode vs destination".
import { useRef } from "react";

export interface Segment<T extends string> {
  value: T;
  label: string;
  panelId?: string;
}

export function Segmented<T extends string>({ label, value, segments, onChange }: { label: string; value: T; segments: Segment<T>[]; onChange: (v: T) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, segments.findIndex((s) => s.value === value));
  const move = (to: number) => {
    const next = (to + segments.length) % segments.length;
    onChange(segments[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div className="seg-control" role="tablist" aria-label={label} style={{ "--n": segments.length, "--i": index } as React.CSSProperties}>
      <span className="seg-thumb" aria-hidden="true" />
      {segments.map((s, i) => (
        <button
          key={s.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          aria-selected={value === s.value}
          aria-controls={s.panelId}
          tabIndex={value === s.value ? 0 : -1}
          onClick={() => onChange(s.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") move(i + 1);
            else if (e.key === "ArrowLeft") move(i - 1);
          }}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
