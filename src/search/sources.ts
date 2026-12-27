// Multi-source music search: parallel queries, per-source failure isolation, dedupe, fuzzy ranking.
// Sources (verified with real requests, see docs/api-samples): iTunes (CORS *), Deezer (JSONP only),
// MusicBrainz + Cover Art Archive (CORS *, 1 req/s), Audius (CORS *, full tracks).
export interface SearchResult {
  key: string;
  title: string;
  artist: string;
  album?: string;
  cover: string;
  thumb: string;
  /** Pixel size of the best cover we know (0 = unknown). */
  coverSize: number;
  sources: string[];
  /** Playable audio that CORS lets Web Audio analyse. */
  audioUrl?: string;
  audioKind?: "full" | "preview";
  duration?: number;
  popularity?: number;
  community?: boolean;
  score: number;
}

type Raw = Omit<SearchResult, "key" | "sources" | "score"> & { source: string };

const TIMEOUT_MS = 8000;
const MB_MIN_INTERVAL_MS = 1100;
const GEM_MAX_PLAYS = 4000;
const GEM_TAGS = ["shoegaze", "dream pop", "ambient", "lo-fi", "bedroom pop", "post-rock", "synthwave", "jazz", "folk", "idm", "city pop", "noise"];
const MATCH_MIN_SIMILARITY = 0.72;
let lastMusicBrainz = 0;

async function getJson<T>(url: string): Promise<T> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`${res.status}`);
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

function jsonp<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const cb = `__jsonp_${Math.random().toString(36).slice(2)}`;
    const script = document.createElement("script");
    const done = (): void => {
      script.remove();
      delete (window as unknown as Record<string, unknown>)[cb];
      window.clearTimeout(timer);
    };
    const timer = window.setTimeout(() => {
      done();
      reject(new Error("timeout"));
    }, TIMEOUT_MS);
    (window as unknown as Record<string, unknown>)[cb] = (data: T) => {
      done();
      resolve(data);
    };
    script.onerror = () => {
      done();
      reject(new Error("script error"));
    };
    script.src = `${url}&output=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
}

interface ItunesItem {
  trackName?: string;
  collectionName?: string;
  artistName: string;
  artworkUrl100: string;
  previewUrl?: string;
  trackTimeMillis?: number;
  wrapperType: string;
}

async function searchItunes(q: string): Promise<Raw[]> {
  const [songs, albums] = await Promise.all([
    getJson<{ results: ItunesItem[] }>(`https://itunes.apple.com/search?media=music&entity=song&limit=24&term=${encodeURIComponent(q)}`),
    getJson<{ results: ItunesItem[] }>(`https://itunes.apple.com/search?media=music&entity=album&limit=12&term=${encodeURIComponent(q)}`),
  ]);
  return [...songs.results, ...albums.results].map((r) => ({
    title: r.trackName ?? r.collectionName ?? "",
    artist: r.artistName,
    album: r.collectionName,
    cover: r.artworkUrl100.replace(/\/\d+x\d+bb\./, "/1400x1400bb."),
    thumb: r.artworkUrl100.replace(/\/\d+x\d+bb\./, "/300x300bb."),
    coverSize: 1400,
    audioUrl: r.previewUrl,
    audioKind: r.previewUrl ? ("preview" as const) : undefined,
    duration: r.trackTimeMillis ? r.trackTimeMillis / 1000 : undefined,
    source: "iTunes",
  }));
}

interface DeezerItem {
  title: string;
  duration: number;
  preview: string;
  artist: { name: string };
  album: { title: string; cover_xl: string; cover_medium: string };
}

async function searchDeezer(q: string): Promise<Raw[]> {
  const data = await jsonp<{ data: DeezerItem[] }>(`https://api.deezer.com/search?limit=24&q=${encodeURIComponent(q)}`);
  return data.data.map((r) => ({
    title: r.title,
    artist: r.artist.name,
    album: r.album.title,
    cover: r.album.cover_xl,
    thumb: r.album.cover_medium,
    coverSize: 1000,
    duration: r.duration,
    source: "Deezer",
  }));
}

interface MbGroup {
  id: string;
  title: string;
  "artist-credit"?: { name: string }[];
}

async function musicBrainz(query: string): Promise<Raw[]> {
  const wait = lastMusicBrainz + MB_MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastMusicBrainz = Date.now();
  const data = await getJson<{ "release-groups": MbGroup[] }>(`https://musicbrainz.org/ws/2/release-group/?fmt=json&limit=16&query=${encodeURIComponent(query)}`);
  return data["release-groups"].map((g) => ({
    title: g.title,
    artist: g["artist-credit"]?.[0]?.name ?? "",
    album: g.title,
    cover: `https://coverartarchive.org/release-group/${g.id}/front-1200`,
    thumb: `https://coverartarchive.org/release-group/${g.id}/front-250`,
    coverSize: 1200,
    community: true,
    source: "MusicBrainz",
  }));
}

interface AudiusTrack {
  id: string;
  title: string;
  duration: number;
  play_count: number;
  user: { name: string };
  artwork?: { "150x150"?: string; "480x480"?: string; "1000x1000"?: string };
}

async function searchAudius(q: string): Promise<Raw[]> {
  const data = await getJson<{ data: AudiusTrack[] }>(`https://discoveryprovider.audius.co/v1/tracks/search?app_name=tinta&limit=24&query=${encodeURIComponent(q)}`);
  return data.data
    .filter((t) => t.artwork?.["1000x1000"])
    .map((t) => ({
      title: t.title,
      artist: t.user.name,
      cover: t.artwork!["1000x1000"]!,
      thumb: t.artwork!["480x480"] ?? t.artwork!["1000x1000"]!,
      coverSize: 1000,
      audioUrl: `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream?app_name=tinta`,
      audioKind: "full" as const,
      duration: t.duration,
      popularity: t.play_count,
      community: true,
      source: "Audius",
    }));
}

// ---------------------------------------------------------------- ranking

export function normalise(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/\b(remaster(ed)?|deluxe|edition|version|explicit|feat\.?|ft\.?|single|ep)\b/g, " ")
    .replace(/[^a-z0-9\u3040-\u9fff\uac00-\ud7af ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = ` ${s} `;
  for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) ?? 0) + 1);
  return m;
}

/** Sørensen–Dice on character bigrams: tolerant to typos and word order. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  for (const [k, n] of A) inter += Math.min(n, B.get(k) ?? 0);
  return (2 * inter) / (a.length + b.length);
}

function matchScore(query: string, r: Raw): number {
  const q = normalise(query);
  const tokens = q.split(" ").filter(Boolean);
  const hay = normalise(`${r.artist} ${r.title} ${r.album ?? ""}`).split(" ");
  if (tokens.length === 0) return 0;
  let sum = 0;
  for (const t of tokens) sum += Math.max(...hay.map((h) => similarity(t, h)), 0);
  return Math.min(1, 0.6 * (sum / tokens.length) + 0.4 * similarity(q, normalise(`${r.artist} ${r.title}`)));
}

function merge(raws: Raw[], query: string): SearchResult[] {
  const map = new Map<string, SearchResult>();
  for (const r of raws) {
    if (!r.title || !r.cover) continue;
    const key = `${normalise(r.artist)}|${normalise(r.album ?? r.title)}|${r.audioKind === "full" || !r.album ? normalise(r.title) : ""}`;
    const prev = map.get(key);
    const score = matchScore(query, r);
    if (!prev) {
      const { source, ...rest } = r;
      map.set(key, { ...rest, key, sources: [source], score });
      continue;
    }
    if (!prev.sources.includes(r.source)) prev.sources.push(r.source);
    if (r.coverSize > prev.coverSize) {
      prev.cover = r.cover;
      prev.thumb = r.thumb;
      prev.coverSize = r.coverSize;
    }
    if (r.audioUrl && (!prev.audioUrl || (r.audioKind === "full" && prev.audioKind !== "full"))) {
      prev.audioUrl = r.audioUrl;
      prev.audioKind = r.audioKind;
    }
    prev.score = Math.max(prev.score, score);
    prev.community = prev.community || r.community;
    prev.popularity = prev.popularity ?? r.popularity;
  }
  return [...map.values()]
    .map((r) => ({ ...r, score: r.score + 0.08 * (r.sources.length - 1) + 0.06 * Math.log2(r.coverSize / 500) + (r.audioKind === "full" ? 0.05 : 0) }))
    .sort((a, b) => b.score - a.score);
}

export interface SearchReport {
  results: SearchResult[];
  failed: string[];
}

export async function searchAll(query: string, onPartial?: (r: SearchResult[]) => void): Promise<SearchReport> {
  const jobs: [string, Promise<Raw[]>][] = [
    ["iTunes", searchItunes(query)],
    ["Deezer", searchDeezer(query)],
    ["Audius", searchAudius(query)],
    ["MusicBrainz", musicBrainz(`releasegroup:${query} OR artist:${query}`)],
  ];
  const collected: Raw[] = [];
  const failed: string[] = [];
  await Promise.all(
    jobs.map(([name, p]) =>
      p.then(
        (items) => {
          collected.push(...items);
          onPartial?.(merge(collected, query));
        },
        () => void failed.push(name),
      ),
    ),
  );
  return { results: merge(collected, query), failed };
}

/** Hidden gems: low-play community tracks (Audius) and MusicBrainz tag browsing. Popularity-filtered. */
export async function hiddenGems(tagInput: string, onPartial?: (r: SearchResult[]) => void): Promise<SearchReport> {
  const tag = tagInput.trim() || GEM_TAGS[Math.floor(Math.random() * GEM_TAGS.length)];
  const collected: Raw[] = [];
  const failed: string[] = [];
  const jobs: [string, Promise<Raw[]>][] = [
    ["Audius", searchAudius(tag).then((r) => r.filter((x) => (x.popularity ?? 0) < GEM_MAX_PLAYS))],
    ["MusicBrainz", musicBrainz(`tag:"${tag}" AND primarytype:album`)],
  ];
  await Promise.all(
    jobs.map(([name, p]) =>
      p.then(
        (items) => {
          collected.push(...items);
          onPartial?.(merge(collected, tag));
        },
        () => void failed.push(name),
      ),
    ),
  );
  return { results: merge(collected, tag).sort((a, b) => (a.popularity ?? 0) - (b.popularity ?? 0)), failed };
}

/** Look for a full-length, CORS-readable version of a track on Audius (null when there is no confident match). */
export async function findFullAudio(artist: string, title: string): Promise<string | null> {
  const wanted = normalise(`${artist} ${title}`);
  const found = await searchAudius(`${artist} ${title}`);
  let best: Raw | null = null;
  let bestScore = 0;
  for (const r of found) {
    const sc = similarity(wanted, normalise(`${r.artist} ${r.title}`));
    if (sc > bestScore) {
      bestScore = sc;
      best = r;
    }
  }
  return best && bestScore >= MATCH_MIN_SIMILARITY ? (best.audioUrl ?? null) : null;
}
