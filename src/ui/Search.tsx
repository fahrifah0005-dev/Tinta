import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { Controller } from "../app/controller";
import { hiddenGems, searchAll } from "../search/sources";
import type { SearchResult } from "../search/sources";

const DEBOUNCE_MS = 380;
const SKELETONS = 12;

function Card({ r, onPick }: { r: SearchResult; onPick: () => void }): ReactElement {
  const [loaded, setLoaded] = useState(false);
  const audio = r.audioKind === "full" ? "audio penuh" : r.audioKind === "preview" ? "preview 30 dtk" : "cari audio";
  return (
    <button className="card" onClick={onPick}>
      <div className="art">
        <img src={r.thumb} alt="" loading="lazy" decoding="async" className={loaded ? "in" : ""} onLoad={() => setLoaded(true)} onError={() => setLoaded(false)} />
      </div>
      <b>{r.title}</b>
      <small>{r.artist}</small>
      <em>
        {r.sources.join(" + ")} · {audio}
        {r.community ? " · komunitas" : ""}
      </em>
    </button>
  );
}

export function Search({ controller, onClose }: { controller: Controller; onClose: () => void }): ReactElement {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"all" | "gems">("all");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const token = useRef(0);

  useEffect(() => {
    if (mode === "all" && q.trim().length < 2) {
      setResults([]);
      return;
    }
    const mine = ++token.current;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const onPartial = (r: SearchResult[]): void => {
        if (mine === token.current) setResults(r);
      };
      const report = mode === "all" ? await searchAll(q, onPartial) : await hiddenGems(q, onPartial);
      if (mine !== token.current) return;
      setResults(report.results);
      setFailed(report.failed);
      setLoading(false);
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [q, mode]);

  return (
    <div className="search" role="dialog" aria-label="Pencarian">
      <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
        <button className="tab" aria-selected={mode === "all"} onClick={() => setMode("all")}>
          Cari
        </button>
        <button className="tab" aria-selected={mode === "gems"} onClick={() => setMode("gems")}>
          Hidden gems
        </button>
        <span style={{ flex: 1 }} />
        <button className="tab" onClick={onClose}>
          Tutup
        </button>
      </div>
      <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={mode === "all" ? "Artis, album, atau judul lagu" : "Genre atau tag, kosongkan untuk acak"} aria-label="Kata kunci" />
      <div style={{ minHeight: "1.4rem", margin: "0.6rem 0 0", fontSize: "0.8rem", opacity: 0.65 }}>
        {loading ? "Mencari di beberapa sumber…" : results.length > 0 ? `${results.length} hasil` : ""}
        {failed.length > 0 && !loading ? ` · sumber gagal: ${failed.join(", ")}` : ""}
        {mode === "gems" ? " · Audius dan tag MusicBrainz adalah sumber komunitas, bukan katalog resmi." : ""}
      </div>
      <div className="grid">
        {results.length === 0 && loading && Array.from({ length: SKELETONS }, (_, i) => <div key={i} className="skeleton" />)}
        {results.map((r) => (
          <Card
            key={r.key}
            r={r}
            onPick={() => {
              onClose();
              void controller.playResult(r);
            }}
          />
        ))}
      </div>
    </div>
  );
}
