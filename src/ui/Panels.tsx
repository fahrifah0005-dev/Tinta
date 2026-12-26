import { useState } from "react";
import type { ReactElement } from "react";
import type { AppState, Controller, UiSettings } from "../app/controller";
import { FIXTURE_KINDS } from "../app/fixtures";
import { hexToLch, hueDelta, lchToHex } from "../color/oklab";
import type { Harmony, Style, ThemeMode } from "../color/palette";

type Tab = "look" | "audio" | "color";

function Slider(props: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }): ReactElement {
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

function Seg<T extends string | number>(props: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }): ReactElement {
  return (
    <div style={{ margin: "0.9rem 0" }}>
      <div style={{ fontSize: "0.88rem", marginBottom: "0.4rem" }}>{props.label}</div>
      <div className="seg">
        {props.options.map(([v, text]) => (
          <button key={String(v)} aria-pressed={props.value === v} onClick={() => props.onChange(v)}>
            <span>{text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsPanel({ controller, state, onClose }: { controller: Controller; state: AppState; onClose: () => void }): ReactElement {
  const [tab, setTab] = useState<Tab>("look");
  const s = state.settings;
  const set = (p: Partial<UiSettings>): void => controller.updateSettings(p);
  const lc = state.lyricColor;
  return (
    <aside className="panel" aria-label="Pengaturan">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2>Pengaturan</h2>
        <button className="tab" onClick={onClose}>
          Tutup
        </button>
      </div>
      <div className="tabs" role="tablist">
        {([["look", "Tampilan"], ["audio", "Audio"], ["color", "Warna"]] as [Tab, string][]).map(([k, t]) => (
          <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {t}
          </button>
        ))}
      </div>

      {tab === "look" && (
        <>
          <Slider label="Blur latar" value={s.blur} min={0} max={100} onChange={(v) => set({ blur: v })} />
          <Slider label="Kilap cat basah" value={s.gloss} min={0} max={60} onChange={(v) => set({ gloss: v })} />
          <Seg label="Batas frame" value={s.frameCap} options={[[0, "Auto"], [30, "30"], [60, "60"]]} onChange={(v) => set({ frameCap: v })} />
          <Seg label="Kualitas" value={s.lockLevel} options={[[-1, "Auto"], [0, "Tinggi"], [1, "Sedang"], [2, "Rendah"], [4, "Minimum"]]} onChange={(v) => set({ lockLevel: v })} />
          <Seg label="Hemat daya" value={s.powerSave ? 1 : 0} options={[[0, "Mati"], [1, "Hidup"]]} onChange={(v) => set({ powerSave: v === 1 })} />
          <Seg label="Dithering (anti-banding)" value={s.dither ? 1 : 0} options={[[1, "Hidup"], [0, "Mati"]]} onChange={(v) => set({ dither: v === 1 })} />
          <Seg label="Overlay statistik" value={s.showStats ? 1 : 0} options={[[0, "Sembunyi"], [1, "Tampil"]]} onChange={(v) => set({ showStats: v === 1 })} />
          <p className="note">Kualitas Auto menurunkan resolusi simulasi pelan-pelan kalau GPU kewalahan, tanpa lompatan visual.</p>
        </>
      )}

      {tab === "audio" && (
        <>
          <Seg label="Reaktif audio" value={s.reactive ? 1 : 0} options={[[1, "Hidup"], [0, "Mati"]]} onChange={(v) => set({ reactive: v === 1 })} />
          <Slider label="Sensitivitas" value={s.sensitivity} min={0.3} max={2} step={0.05} onChange={(v) => set({ sensitivity: v })} />
          <Slider label="Kick (tetesan besar)" value={s.kick} min={0} max={2} step={0.05} onChange={(v) => set({ kick: v })} />
          <Slider label="Snare (goresan, geser)" value={s.snare} min={0} max={2} step={0.05} onChange={(v) => set({ snare: v })} />
          <Slider label="Hi-hat (riak, kilau)" value={s.hat} min={0} max={2} step={0.05} onChange={(v) => set({ hat: v })} />
          <Slider label="Bass (pasang-surut arus)" value={s.bass} min={0} max={2} step={0.05} onChange={(v) => set({ bass: v })} />
          <Slider label="Vokal / mid (pengaduk)" value={s.vocal} min={0} max={2} step={0.05} onChange={(v) => set({ vocal: v })} />
          <Slider label="Kalibrasi latensi" value={s.calibrationMs} min={-250} max={250} step={5} unit=" ms" onChange={(v) => set({ calibrationMs: v })} />
          {state.analysis && (
            <dl className="kv">
              <dt>Tempo</dt>
              <dd>
                {state.analysis.bpm.toFixed(1)} BPM (keyakinan {(state.analysis.confidence * 100).toFixed(0)}%)
              </dd>
              <dt>Onset terdeteksi</dt>
              <dd>{state.analysis.onsets}</dd>
            </dl>
          )}
          <p className="note">Analisis dihitung di muka lewat Web Worker, jadi tetesan jatuh sedikit sebelum ketukan dan benturannya pas di ketukan. Pemisahan kick/snare/hat memakai pita frekuensi, bukan stem separation.</p>
        </>
      )}

      {tab === "color" && state.palette && (
        <>
          <Seg label="Harmoni" value={s.harmony} options={([["complementary", "Komplementer"], ["split", "Split"], ["analogous", "Analog"], ["cover", "Cover saja"]] as [Harmony, string][])} onChange={(v) => controller.setHarmonyOptions({ harmony: v })} />
          <Seg label="Gaya" value={s.style} options={([["soft", "Soft"], ["vivid", "Vivid"], ["deep", "Deep"]] as [Style, string][])} onChange={(v) => controller.setHarmonyOptions({ style: v })} />
          <Seg label="Tema" value={s.theme} options={([["auto", "Auto"], ["dark", "Gelap"], ["light", "Terang"]] as [ThemeMode, string][])} onChange={(v) => controller.setHarmonyOptions({ theme: v })} />
          <div style={{ fontSize: "0.88rem" }}>Palet tinta (bisa diedit)</div>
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
          <dl className="kv">
            <dt>Jenis cover</dt>
            <dd>{state.palette.kind}, tema {state.palette.theme}</dd>
            <dt>Warna terambil</dt>
            <dd>{state.extracted.map((c) => `${(c.area * 100).toFixed(0)}%`).join(" ")}</dd>
            <dt>Kandidat lirik</dt>
            <dd>{lc?.name ?? "-"}</dd>
            <dt>Kontras aktif</dt>
            <dd>{lc ? `${lc.contrastActive.toFixed(2)} : 1 (min 4.5)` : "-"}</dd>
            <dt>Kontras non-aktif</dt>
            <dd>{lc ? `${lc.contrastInactive.toFixed(2)} : 1 (min 3.0)` : "-"}</dd>
            <dt>Scrim</dt>
            <dd>{lc ? lc.scrim.toFixed(2) : "-"}</dd>
          </dl>
          <Seg label="Kunci warna lirik" value={state.lyricLocked ? 1 : 0} options={[[0, "Adaptif"], [1, "Terkunci"]]} onChange={(v) => controller.setLyricLocked(v === 1)} />
          <div style={{ fontSize: "0.88rem", marginTop: "1rem" }}>Cover uji prosedural</div>
          <div className="seg" style={{ marginTop: "0.4rem" }}>
            {FIXTURE_KINDS.map((k) => (
              <button key={k} onClick={() => void controller.useFixture(k)}>
                <span>{k}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
