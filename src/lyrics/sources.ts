// Lyric sources. LRCLIB is a community project (open API, no key). Each adapter can be switched off.
import { EMPTY_LYRICS, parseLrc, parseLyricsFile, staticLyrics } from "./parse";
import type { LyricsDoc } from "./parse";

export interface LyricsQuery {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
}

interface LrclibRecord {
  trackName: string;
  artistName: string;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
  lyricsfile?: string | null;
}

const TIMEOUT_MS = 9000;
const DURATION_TOLERANCE_SEC = 6;
const LRCLIB = "https://lrclib.net/api";

export const lyricSourceEnabled: Record<string, boolean> = { lrclib: true };

async function getJson<T>(url: string): Promise<T | null> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function docFromRecord(r: LrclibRecord): LyricsDoc {
  const source = "LRCLIB (komunitas, tidak resmi)";
  if (r.instrumental) return { lines: [], sync: "none", source };
  if (r.lyricsfile) {
    const doc = parseLyricsFile(r.lyricsfile, source);
    if (doc.sync === "word") return doc;
  }
  if (r.syncedLyrics) {
    const doc = parseLrc(r.syncedLyrics, source);
    if (doc.sync !== "none") return doc;
  }
  if (r.plainLyrics) return staticLyrics(r.plainLyrics, source);
  return EMPTY_LYRICS;
}

/** Exact match first (with duration), then fuzzy search; word-synced records are preferred. */
export async function fetchLyrics(q: LyricsQuery): Promise<LyricsDoc> {
  if (!lyricSourceEnabled.lrclib) return EMPTY_LYRICS;
  const params = new URLSearchParams({ artist_name: q.artist, track_name: q.title });
  if (q.album) params.set("album_name", q.album);
  if (q.duration) params.set("duration", String(Math.round(q.duration)));
  const exact = await getJson<LrclibRecord>(`${LRCLIB}/get?${params}`);
  if (exact) {
    const doc = docFromRecord(exact);
    if (doc.sync === "word") return doc;
  }
  const list = await getJson<LrclibRecord[]>(`${LRCLIB}/search?${new URLSearchParams({ track_name: q.title, artist_name: q.artist })}`);
  if (list && list.length > 0) {
    const scored = list
      .map((r) => ({
        r,
        score:
          (r.lyricsfile ? 4 : 0) +
          (r.syncedLyrics ? 2 : 0) +
          (q.duration && Math.abs(r.duration - q.duration) <= DURATION_TOLERANCE_SEC ? 3 : 0) +
          (r.artistName.toLowerCase().includes(q.artist.toLowerCase()) ? 1 : 0),
      }))
      .sort((a, b) => b.score - a.score);
    return docFromRecord(scored[0].r);
  }
  return exact ? docFromRecord(exact) : EMPTY_LYRICS;
}
