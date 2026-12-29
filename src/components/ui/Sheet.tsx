"use client";
// Bottom sheet (side panel on wide screens). Modal: traps focus, closes on Esc / backdrop / drag-down,
// makes the rest of the app inert and gives focus back to the control that opened it.
import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { t } from "@/i18n/id";
import { CloseIcon } from "../icons";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DISMISS_PX = 96;

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const opener = document.activeElement as HTMLElement | null;
    const shell = document.getElementById("app-shell");
    shell?.setAttribute("inert", "");
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!items.length) return e.preventDefault();
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("keydown", onKey);
      shell?.removeAttribute("inert");
      opener?.focus?.({ preventScroll: true });
    };
  }, [onClose]);

  // Drag the grabber down to dismiss. Transform is written directly: no React state while dragging.
  const drag = useRef<{ y: number; t: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY, t: performance.now() };
    e.currentTarget.setPointerCapture(e.pointerId);
    panel.current?.style.setProperty("transition", "none");
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    panel.current?.style.setProperty("transform", `translate3d(0, ${Math.max(0, e.clientY - drag.current.y)}px, 0)`);
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const dy = e.clientY - d.y;
    const fast = dy / Math.max(1, performance.now() - d.t) > 0.6;
    if (dy > DISMISS_PX || (fast && dy > 24)) return onClose();
    panel.current?.style.removeProperty("transition");
    panel.current?.style.removeProperty("transform");
  };

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <aside ref={panel} className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="sheet-grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} aria-hidden="true" title={t.sheet.dragHandle}>
          <i />
        </div>
        <header className="sheet-head">
          <h2 id={titleId}>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={t.nav.close} data-autofocus>
            <CloseIcon />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </aside>
    </>
  );
}
