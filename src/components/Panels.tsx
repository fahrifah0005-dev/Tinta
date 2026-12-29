"use client";
import { useState } from "react";
import type { ReactNode } from "react";
import { coverProxy } from "@/client/controller";
import type { AppState, Controller, UiSettings } from "@/client/controller";
import { hexToLch, hueDelta, lchToHex } from "@/engine/color/oklab";
import type { Harmony, Style, ThemeMode } from "@/engine/color/palette";
import { t } from "@/i18n/id";
import { CloseIcon } from "./icons";
import { Sheet } from "./ui/Sheet";

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet title={title} onClose={onClose}>
      {children}
    </Sheet>
  );
}

function Slider(props: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label>
      <span>{props.label}</span>
      <output>
        {props.value}
        {props.unit ?? ""}
      </output>
      <input type="range" min={props.min} max={props.max} step={props.step ?? 1} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
    </label>
  );
}

function Seg<T extends string | number | boolean>(props: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="field">
      <div>{props.label}</div>
      <div className="seg">
        {props.options.map(([v, text]) => (
          <button key={String(v)} aria-pressed={props.value === v} onClick={() => props.onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

const ON_OFF: [boolean, string][] = [
  [true, "Hidup"],
  [false, "Mati"],
];

type Tab = "look" | "audio" | "color";

export function SettingsPanel({ controller, state, onClose }: { controller: Controller; state: AppState; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("look");
  const s = state.settings;
  const set = (p: Partial<UiSettings>) => controller.updateSettings(p);
  return (
    <Drawer title={t.settings.title} onClose={onClose}>
      <div className="tabs">
        {([["look", "Gerak & tampilan"], ["audio", "Reaksi audio"], ["color", "Warna"]] as const).map(([id, label]) => (
          <button key={id} className="tab" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "look" && (
        <>
          <Slider label="Kecepatan arus" value={s.flow} min={0.3} max={1.3} step={0.05} unit="×" onChange={(v) => set({ flow: v })} />
          <Slider label="Kekuatan gerak" value={s.motion} min={0.2} max={1.5} step={0.05} onChange={(v) => set({ motion: v })} />
          <Slider label="Blur latar" value={s.blur} min={0} max={100} onChange={(v) => set({ blur: v })} />
          <Slider label="Kilap cat basah" value={s.gloss} min={0} max={60} onChange={(v) => set({ gloss: v })} />
          <Seg label="Kualitas" value={s.lockLevel} options={[[-1, "Auto"], [0, "Tinggi"], [1, "Sedang"], [2, "Rendah"], [4, "Minimum"]]} onChange={(v) => set({ lockLevel: v })} />
          <Seg label="Batas frame" value={s.frameCap} options={[[0, "Ikut layar"], [30, "30"], [60, "60"]]} onChange={(v) => set({ frameCap: v })} />
          <Seg label="Hemat daya" value={s.powerSave} options={ON_OFF} onChange={(v) => set({ powerSave: v })} />
          <Seg label="Dithering (anti-banding)" value={s.dither} options={ON_OFF} onChange={(v) => set({ dither: v })} />
          <Seg label="Overlay statistik (D)" value={s.showStats} options={ON_OFF} onChange={(v) => set({ showStats: v })} />
        </>
      )}

      {tab === "audio" && (
        <>
          <p className="muted" role="status">
            {state.analysis === "loading" ? t.settings.tempoLoading : state.analysis ? t.settings.tempo(Math.round(state.analysis.bpm)) : t.settings.tempoNone}
          </p>
          <Seg label="Reaktif audio" value={s.reactive} options={ON_OFF} onChange={(v) => set({ reactive: v })} />
          <Slider label="Sensitivitas" value={s.sensitivity} min={0.3} max={2} step={0.05} onChange={(v) => set({ sensitivity: v })} />
          <Slider label="Kick (mekar besar)" value={s.kick} min={0} max={2} step={0.05} onChange={(v) => set({ kick: v })} />
          <Slider label="Snare (goresan)" value={s.snare} min={0} max={2} step={0.05} onChange={(v) => set({ snare: v })} />
          <Slider label="Hi-hat (riak halus)" value={s.hat} min={0} max={2} step={0.05} onChange={(v) => set({ hat: v })} />
          <Slider label="Bass (pasang-surut)" value={s.bass} min={0} max={2} step={0.05} onChange={(v) => set({ bass: v })} />
          <Slider label="Vokal (pengaduk)" value={s.vocal} min={0} max={2} step={0.05} onChange={(v) => set({ vocal: v })} />
          <Slider label="Kalibrasi latensi lirik" value={s.calibrationMs} min={-500} max={500} step={10} unit=" ms" onChange={(v) => set({ calibrationMs: v })} />
          <Seg label="Radio otomatis setelah antrean" value={s.autoRadio} options={ON_OFF} onChange={(v) => set({ autoRadio: v })} />
        </>
      )}

      {tab === "color" && state.palette && (
        <>
          <Seg<Harmony> label="Harmoni" value={s.harmony} options={[["complementary", "Komplementer"], ["split", "Split"], ["analogous", "Analog"], ["cover", "Cover saja"]]} onChange={(v) => set({ harmony: v })} />
          <Seg<Style> label="Gaya" value={s.style} options={[["soft", "Soft"], ["vivid", "Vivid"], ["deep", "Deep"]]} onChange={(v) => set({ style: v })} />
          <Seg<ThemeMode> label="Tema" value={s.theme} options={[["auto", "Auto"], ["dark", "Gelap"], ["light", "Terang"]]} onChange={(v) => set({ theme: v })} />
          <div className="field">
            <div>Palet tinta (bisa diedit)</div>
            <div className="swatches">
              {state.palette.entries.map((e, i) => (
                <input
                  key={i}
                  type="color"
                  aria-label={`Warna ${i + 1}: ${state.palette!.roles[i]}`}
                  title={state.palette!.roles[i]}
                  value={lchToHex(e.L, e.C, e.h)}
                  onChange={(ev) => {
                    const [L, C, h] = hexToLch(ev.target.value);
                    controller.editPaletteEntry(i, L, C, e.h + hueDelta(e.h, h));
                  }}
                />
              ))}
            </div>
          </div>
          <Seg label="Warna lirik" value={state.lyricLocked} options={[[false, "Adaptif"], [true, "Terkunci"]]} onChange={(v) => controller.setLyricLocked(v)} />
        </>
      )}
    </Drawer>
  );
}

export function QueuePanel({ controller, state, onClose }: { controller: Controller; state: AppState; onClose: () => void }) {
  return (
    <Drawer title={t.settings.queueTitle} onClose={onClose}>
      {!state.queue.length && <p className="empty-note">{t.settings.queueEmpty}</p>}
      <div className="rows single">
        {state.queue.map((q, i) => (
          <div className={`row${i === state.index ? " current" : ""}`} key={`${q.id}-${i}`}>
            <button className="row-main" onClick={() => controller.jump(i)}>
              <div className="thumb">
                {/* eslint-disable-next-line @next/next/no-img-element -- proxied remote artwork */}
                {q.cover && <img src={coverProxy(q.cover.replace(/=w\d+-h\d+/, "=w120-h120"))} alt="" loading="lazy" />}
              </div>
              <span className="row-text">
                <b>{q.title}</b>
                <small>{q.artist}</small>
              </span>
            </button>
            {i !== state.index && (
              <button className="icon-btn" aria-label={`Hapus ${q.title} dari antrean`} onClick={() => controller.removeFromQueue(i)}>
                <CloseIcon />
              </button>
            )}
          </div>
        ))}
      </div>
    </Drawer>
  );
}
