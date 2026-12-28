"use client";
// Discovery overlay: InnerTube home, search (with suggestions and filters), album / artist / playlist pages, library.
import { useEffect, useRef, useState } from "react";
import { api, coverProxy } from "@/client/controller";
import type { AppState, Controller } from "@/client/controller";
import type { Item, Page, Shelf } from "@/lib/types";
import { BackIcon, CloseIcon, PlayIcon, PlusIcon } from "./icons";

const FILTERS = [
  ["all", "Semua"],
  ["songs", "Lagu"],
  ["albums", "Album"],
  ["artists", "Artis"],
  ["videos", "Video"],
  ["playlists", "Playlist"],
] as const;

type Tab = "home" | "search" | "library";

const isTrack = (i: Item) => i.type === "song" || i.type === "video";

function useRemote<T>(url: string | null, delay = 0): { data: T | null; error: string; loading: boolean; retry: () => void } {
  const [result, setResult] = useState<{ url: string; data: T | null; error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) return;
    const ctl = new AbortController();
    const timer = window.setTimeout(() => {
      api<T>(url, { signal: ctl.signal })
        .then((data) => setResult({ url, data, error: "" }))
        .catch((e: Error) => {
          if (!ctl.signal.aborted) setResult({ url, data: null, error: e.message });
        });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [url, delay, attempt]);
  const fresh = url && result?.url === url ? result : null;
  return {
    data: fresh?.data ?? null,
    error: fresh?.error ?? "",
    loading: !!url && !fresh,
    retry: () => {
      setResult(null);
      setAttempt((n) => n + 1);
    },
  };
}

function Art({ item }: { item: Item }) {
  return (
    <div className={`thumb ${item.type}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- arbitrary proxied remote artwork */}
      {item.cover && <img src={coverProxy(item.cover.replace(/=w\d+-h\d+/, "=w360-h360"))} alt="" loading="lazy" decoding="async" />}
    </div>
  );
}

interface Actions {
  play: (item: Item, list?: Item[]) => void;
  enqueue: (item: Item) => void;
  open: (item: Item) => void;
}

function Row({ item, list, actions, n }: { item: Item; list: Item[]; actions: Actions; n?: number }) {
  const track = isTrack(item);
  return (
    <div className="row">
      <button className="row-main" onClick={() => (track ? actions.play(item, list.length > 1 ? list : undefined) : actions.open(item))}>
        {n !== undefined && <span className="num">{n}</span>}
        <Art item={item} />
        <span className="row-text">
          <b>
            {item.title}
            {item.explicit && <em className="badge">E</em>}
          </b>
          <small>{item.artist || item.subtitle}</small>
        </span>
      </button>
      {track && (
        <button className="icon-btn small" aria-label={`Tambah ${item.title} ke antrean`} title="Tambah ke antrean" onClick={() => actions.enqueue(item)}>
          <PlusIcon />
        </button>
      )}
    </div>
  );
}

function Card({ item, actions }: { item: Item; actions: Actions }) {
  return (
    <button className="card" onClick={() => (isTrack(item) ? actions.play(item) : actions.open(item))}>
      <Art item={item} />
      <b>{item.title}</b>
      <small>{item.subtitle || item.artist}</small>
    </button>
  );
}

function Shelves({ shelves, actions, rows }: { shelves: Shelf[]; actions: Actions; rows?: boolean }) {
  return shelves.map((s, i) => {
    const tracks = s.items.filter(isTrack);
    const asRows = rows || (tracks.length === s.items.length && s.items.every((x) => x.type === "song"));
    return (
      <section key={`${s.title}-${i}`} className="shelf">
        {s.title && (
          <header>
            <h2>{s.title}</h2>
            {tracks.length > 1 && (
              <button className="chip" onClick={() => actions.play(tracks[0], tracks)}>
                Putar semua
              </button>
            )}
          </header>
        )}
        {asRows ? (
          <div className="rows">
            {s.items.map((item) => (
              <Row key={item.id} item={item} list={tracks} actions={actions} />
            ))}
          </div>
        ) : (
          <div className="strip">
            {s.items.map((item) => (
              <Card key={item.id} item={item} actions={actions} />
            ))}
          </div>
        )}
      </section>
    );
  });
}

function Status({ loading, error, retry }: { loading: boolean; error: string; retry: () => void }) {
  if (loading) {
    return (
      <div className="strip" aria-label="Memuat">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="skeleton" />
        ))}
      </div>
    );
  }
  if (!error) return null;
  return (
    <p className="empty-note">
      {error}{" "}
      <button className="chip" onClick={retry}>
        Coba lagi
      </button>
    </p>
  );
}

function Detail({ item, actions, back }: { item: Item; actions: Actions; back: () => void }) {
  const page = useRemote<Page>(`/api/yt/browse?id=${encodeURIComponent(item.id)}`);
  const data = page.data;
  const tracks = data?.shelves.flatMap((s) => s.items.filter(isTrack)) ?? [];
  const album = item.type === "album" || item.type === "playlist";
  return (
    <div>
      <div className="detail-head">
        <button className="icon-btn" onClick={back} aria-label="Kembali">
          <BackIcon />
        </button>
        <Art item={{ ...item, cover: data?.cover || item.cover }} />
        <div>
          <h2>{data?.title || item.title}</h2>
          <p>{data?.subtitle || item.subtitle}</p>
          {tracks.length > 0 && (
            <button className="go" onClick={() => actions.play(tracks[0], tracks)}>
              <PlayIcon /> Putar
            </button>
          )}
        </div>
      </div>
      <Status {...page} />
      {data &&
        (album ? (
          <div className="rows single">
            {tracks.map((t, i) => (
              <Row key={t.id} item={t} list={tracks} actions={actions} n={i + 1} />
            ))}
          </div>
        ) : (
          <Shelves shelves={data.shelves} actions={actions} />
        ))}
      {data && data.shelves.length === 0 && <p className="empty-note">Halaman ini kosong.</p>}
    </div>
  );
}

export function Explore({ controller, state, onClose }: { controller: Controller; state: AppState; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("home");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string>("all");
  const [stack, setStack] = useState<Item[]>([]);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const q = query.trim();

  const home = useRemote<{ shelves: Shelf[] }>(tab === "home" ? "/api/yt/home" : null);
  const results = useRemote<{ shelves: Shelf[] }>(tab === "search" && q.length > 1 ? `/api/yt/search?q=${encodeURIComponent(q)}&filter=${filter}` : null, 380);
  const suggest = useRemote<{ suggestions: string[] }>(tab === "search" && focused && q.length > 1 ? `/api/yt/suggest?q=${encodeURIComponent(q)}` : null, 160);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [stack.length, tab, filter]);
  useEffect(() => {
    if (tab === "search") input.current?.focus();
  }, [tab]);

  const actions: Actions = {
    play: (item, list) => {
      controller.play(item, list);
      onClose();
    },
    enqueue: (item) => controller.enqueue(item),
    open: (item) => setStack((s) => [...s, item]),
  };
  const top = stack[stack.length - 1];

  return (
    <div className="explore" role="dialog" aria-label="Jelajahi">
      <div className="explore-bar">
        <nav className="tabs">
          {([["home", "Beranda"], ["search", "Cari"], ["library", "Pustaka"]] as const).map(([id, label]) => (
            <button
              key={id}
              className="tab"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                setTab(id);
                setStack([]);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        <button className="icon-btn" onClick={onClose} aria-label="Tutup (Esc)">
          <CloseIcon />
        </button>
      </div>

      {tab === "search" && !top && (
        <div className="search-head">
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setFocused(true);
            }}
            onKeyDown={(e) => e.key === "Enter" && setFocused(false)}
            onBlur={() => window.setTimeout(() => setFocused(false), 150)}
            placeholder="Lagu, artis, atau album"
            aria-label="Kata kunci"
          />
          {focused && !!suggest.data?.suggestions.length && (
            <ul className="suggest">
              {suggest.data.suggestions.map((s) => (
                <li key={s}>
                  <button
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setQuery(s);
                      setFocused(false);
                    }}
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="chips">
            {FILTERS.map(([id, label]) => (
              <button key={id} className="chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="explore-body" ref={scroller}>
        {top ? (
          <Detail key={top.id} item={top} actions={actions} back={() => setStack((s) => s.slice(0, -1))} />
        ) : tab === "home" ? (
          <>
            <Status {...home} />
            {home.data && <Shelves shelves={home.data.shelves} actions={actions} />}
          </>
        ) : tab === "search" ? (
          <>
            <Status {...results} />
            {results.data && <Shelves shelves={results.data.shelves} actions={actions} rows={filter === "songs"} />}
            {results.data && !results.data.shelves.some((s) => s.items.length) && <p className="empty-note">Tidak ada hasil untuk “{q}”.</p>}
            {q.length < 2 && <p className="empty-note">Ketik minimal dua huruf. Sumbernya katalog YouTube Music lewat InnerTube.</p>}
          </>
        ) : (
          <>
            <label className="chip file">
              Buka file lokal (lagu, lirik, sampul)
              <input
                type="file"
                multiple
                accept="audio/*,image/*,.lrc,.ttml,.srt,.yaml,.yml,.txt,.flac,.opus"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (!files.length) return;
                  void controller.addFiles(files);
                  onClose();
                }}
              />
            </label>
            {state.likes.length > 0 && <Shelves shelves={[{ title: "Favorit", items: state.likes }]} actions={actions} rows />}
            {state.history.length > 0 && <Shelves shelves={[{ title: "Terakhir diputar", items: state.history.slice(0, 40) }]} actions={actions} rows />}
            {!state.likes.length && !state.history.length && <p className="empty-note">Lagu yang kamu putar dan favoritkan akan muncul di sini.</p>}
          </>
        )}
      </div>
    </div>
  );
}
