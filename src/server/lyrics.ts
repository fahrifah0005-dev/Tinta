// Community lyric providers, queried in parallel. Word-level timing always wins over line-level.
import "server-only";
import { inflateSync } from "node:zlib";
import { estimateWords, joinWords, makeDoc, parseLrc, parseLyricsFile, parseTtml, staticLyrics } from "@/engine/lyrics/parse";
import type { LyricLine, LyricsDoc, LyricWord } from "@/engine/lyrics/parse";
import type { LyricsCandidate } from "@/lib/types";
import { ytLyrics } from "./innertube";
import { cleanTitle, matchQuality, primaryArtist } from "./match";
import type { Want } from "./match";

export interface LyricsRequest extends Want {
  videoId?: string;
  album?: string;
}

const UA = `Tinta/2.0 (https://github.com/fahrifah0005-dev/Tinta${process.env.LYRICS_CONTACT ? `; ${process.env.LYRICS_CONTACT}` : ""})`;

async function get(url: string, timeout = 8000): Promise<Response | null> {
  const res = await fetch(url, { headers: { "user-agent": UA, "lrclib-client": UA }, signal: AbortSignal.timeout(timeout), cache: "no-store" });
  // BetterLyrics answers 401 for songs it has not cached (x-auth-mode: cache): that is a miss, not an outage.
  if (res.status === 404 || (res.status === 401 && new URL(url).host === "lyrics-api.boidu.dev")) return null;
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return res;
}

const q = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();

type Found = Omit<LyricsCandidate, "score"> & { quality: number };

// ---------------------------------------------------------------- BetterLyrics (Apple Music TTML)

async function betterLyrics(r: LyricsRequest): Promise<Found[]> {
  const res = await get(`https://lyrics-api.boidu.dev/getLyrics?${q({ s: cleanTitle(r.title), a: primaryArtist(r.artist), d: r.duration && Math.round(r.duration) })}`);
  const ttml = res ? ((await res.json()) as { ttml?: string }).ttml : undefined;
  return ttml ? [{ provider: "BetterLyrics", doc: parseTtml(ttml, "BetterLyrics"), quality: 60 }] : [];
}

// ---------------------------------------------------------------- lrc.red

interface LrcredHit {
  track_name?: string;
  artist_name?: string;
  duration?: number;
  lyricsUrl?: string;
  timing_type?: string;
}

async function lrcred(r: LyricsRequest): Promise<Found[]> {
  const res = await get(`https://lrc.red/api/v1?${q({ q: `${cleanTitle(r.title)} ${primaryArtist(r.artist)}` })}`);
  if (!res) return [];
  const hits = ((await res.json()) as { results?: LrcredHit[] }).results ?? [];
  const best = hits
    .map((h) => ({ h, m: matchQuality(r, h.track_name ?? "", h.artist_name ?? "", h.duration) }))
    .filter((x) => x.m > 0 && x.h.lyricsUrl)
    .sort((a, b) => Number(b.h.timing_type === "word") - Number(a.h.timing_type === "word") || b.m - a.m)[0];
  if (!best) return [];
  const url = new URL(best.h.lyricsUrl!, "https://lrc.red");
  if (url.hostname !== "lrc.red") return [];
  const ttml = await get(url.href);
  if (!ttml) return [];
  const xml = await ttml.text();
  const ai = /byModel="true"/.test(xml.slice(0, 600));
  return [{ provider: "lrc.red", doc: parseTtml(xml, "lrc.red"), note: ai ? "timing AI" : undefined, quality: ai ? 12 : 50 }];
}

// ---------------------------------------------------------------- LRCLIB

interface LrclibHit {
  trackName: string;
  artistName: string;
  duration: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  lyricsfile?: string | null;
  hasWordSync?: boolean;
}

function fromLrclib(h: LrclibHit): LyricsDoc | null {
  if (h.hasWordSync && h.lyricsfile) {
    const doc = parseLyricsFile(h.lyricsfile, "LRCLIB");
    if (doc.sync === "word") return doc;
  }
  if (h.syncedLyrics) return parseLrc(h.syncedLyrics, "LRCLIB");
  return h.plainLyrics ? staticLyrics(h.plainLyrics, "LRCLIB") : null;
}

async function lrclib(r: LyricsRequest): Promise<Found[]> {
  const track = cleanTitle(r.title);
  const artist = primaryArtist(r.artist);
  let res = await get(`https://lrclib.net/api/search?${q({ track_name: track, artist_name: artist })}`, 10_000);
  let hits = res ? ((await res.json()) as LrclibHit[]) : [];
  if (hits.length === 0) {
    res = await get(`https://lrclib.net/api/search?${q({ q: `${track} ${artist}` })}`, 8000);
    hits = res ? ((await res.json()) as LrclibHit[]) : [];
  }
  const rank = (h: LrclibHit) => (h.hasWordSync ? 2 : h.syncedLyrics ? 1 : 0);
  const best = hits
    .map((h) => ({ h, m: matchQuality(r, h.trackName, h.artistName, h.duration) }))
    .filter((x) => x.m > 0)
    .sort((a, b) => rank(b.h) - rank(a.h) || b.m - a.m)[0];
  const doc = best && fromLrclib(best.h);
  return doc ? [{ provider: "LRCLIB", doc, quality: 35 }] : [];
}

// ---------------------------------------------------------------- LyricsPlus (Apple / Musixmatch / QQ)

interface PlusResponse {
  type?: string;
  metadata?: { source?: string; title?: string; artist?: string };
  lyrics?: {
    time: number;
    duration: number;
    text: string;
    syllabus?: { time: number; duration: number; text: string; isBackground?: boolean }[];
    element?: { singer?: string };
  }[];
}

const CREDIT = /^(lyrics?|composed?|composer|written|produced?|arranged?|music)\s*(by)?\s*[:：]|^[作词曲编制混]\S{0,4}\s*[:：]/i;

function plusWords(list: { time: number; duration: number; text: string }[]): LyricWord[] {
  const out: LyricWord[] = [];
  for (const s of list) {
    const text = s.text.trim();
    if (!text) {
      if (out.length) delete out[out.length - 1].join;
      continue;
    }
    const w: LyricWord = { text, start: s.time / 1000, end: (s.time + s.duration) / 1000 };
    if (!/\s$/.test(s.text)) w.join = true;
    out.push(w);
  }
  if (out.length) delete out[out.length - 1].join;
  return out;
}

async function lyricsPlus(r: LyricsRequest): Promise<Found[]> {
  const res = await get(
    `https://lyricsplus.binimum.org/v2/lyrics/get?${q({ title: cleanTitle(r.title), artist: primaryArtist(r.artist), duration: r.duration && Math.round(r.duration) })}`,
  );
  if (!res) return [];
  const data = (await res.json()) as PlusResponse;
  const word = data.type?.toLowerCase() === "word";
  const lines: LyricLine[] = [];
  let firstSinger = "";
  for (const l of data.lyrics ?? []) {
    const text = l.text.trim();
    if (!text || CREDIT.test(text) || (lines.length === 0 && text.includes("/"))) continue;
    const start = l.time / 1000;
    const end = (l.time + l.duration) / 1000;
    const words = word && l.syllabus?.length ? plusWords(l.syllabus.filter((s) => !s.isBackground)) : estimateWords(text, start, end);
    const bg = word ? plusWords(l.syllabus?.filter((s) => s.isBackground) ?? []) : [];
    const singer = l.element?.singer ?? "";
    firstSinger ||= singer;
    if (!words.length && !bg.length) continue;
    lines.push({ start, end, words, text: joinWords(words), ...(bg.length ? { bg } : {}), ...(singer && singer !== firstSinger ? { alt: true } : {}) });
  }
  if (!lines.length) return [];
  return [{ provider: "LyricsPlus", doc: makeDoc(lines, word, "LyricsPlus"), note: data.metadata?.source, quality: 40 }];
}

// ---------------------------------------------------------------- KuGou KRC

const KRC_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];

function parseKrc(krc: string, title: string): LyricsDoc {
  const offset = Number(krc.match(/\[offset:(-?\d+)\]/)?.[1] ?? 0);
  const lines: LyricLine[] = [];
  const bareTitle = cleanTitle(title).toLowerCase();
  for (const row of krc.split(/\r?\n/)) {
    const m = row.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!m) continue;
    const lineStart = Number(m[1]) - offset;
    const words: LyricWord[] = [];
    for (const w of m[3].matchAll(/<(-?\d+),(\d+),-?\d+>([^<]*)/g)) {
      const text = w[3].trim();
      if (!text) {
        if (words.length) delete words[words.length - 1].join;
        continue;
      }
      const start = (lineStart + Number(w[1])) / 1000;
      const word: LyricWord = { text, start, end: start + Number(w[2]) / 1000 };
      if (!/\s$/.test(w[3])) word.join = true;
      words.push(word);
    }
    if (!words.length) continue;
    delete words[words.length - 1].join;
    const text = joinWords(words);
    // KuGou files open with credit rows ("Title - Artist", "Lyrics by: ...").
    if (CREDIT.test(text) || (lineStart < 20_000 && (text.includes(" - ") && text.toLowerCase().includes(bareTitle)))) continue;
    lines.push({ start: lineStart / 1000, end: (lineStart + Number(m[2])) / 1000, text, words });
  }
  return makeDoc(lines, true, "KuGou");
}

async function kugou(r: LyricsRequest): Promise<Found[]> {
  const res = await get(
    `https://lyrics.kugou.com/search?${q({ ver: 1, man: "yes", client: "pc", keyword: `${primaryArtist(r.artist)} - ${cleanTitle(r.title)}`, duration: r.duration && Math.round(r.duration * 1000) })}`,
  );
  if (!res) return [];
  const data = (await res.json()) as { candidates?: { id: string; accesskey: string; song: string; singer: string; duration: number }[] };
  const hit = data.candidates?.find((c) => matchQuality(r, c.song, c.singer, c.duration / 1000) > 0);
  if (!hit) return [];
  const file = await get(`https://lyrics.kugou.com/download?${q({ fmt: "krc", charset: "utf8", client: "pc", ver: 1, id: hit.id, accesskey: hit.accesskey })}`);
  const content = file ? ((await file.json()) as { content?: string }).content : undefined;
  if (!content) return [];
  const bytes = Buffer.from(content, "base64");
  const plain = inflateSync(Buffer.from(bytes.subarray(4).map((v, i) => v ^ KRC_KEY[i % 16])), { maxOutputLength: 2_000_000 }).toString("utf8");
  return [{ provider: "KuGou", doc: parseKrc(plain, r.title), quality: 25 }];
}

// ---------------------------------------------------------------- YouTube Music (InnerTube)

async function youtube(r: LyricsRequest): Promise<Found[]> {
  if (!r.videoId) return [];
  const data = await ytLyrics(r.videoId);
  if (data?.timed) {
    const lines = data.timed
      .filter((t) => t.text && t.text !== "♪")
      .map((t) => {
        const end = t.end > t.start ? t.end : t.start + 4;
        return { start: t.start, end, text: t.text, words: estimateWords(t.text, t.start, end) };
      });
    return [{ provider: "YouTube Music", doc: makeDoc(lines, false, "YouTube Music"), quality: 5 }];
  }
  return data?.plain ? [{ provider: "YouTube Music", doc: staticLyrics(data.plain, "YouTube Music"), quality: 5 }] : [];
}

// ---------------------------------------------------------------- aggregate

const LEVEL = { word: 1000, "line-estimated": 500, static: 100, none: 0 } as const;

export async function findLyrics(request: LyricsRequest): Promise<{ candidates: LyricsCandidate[]; failed: string[] }> {
  // "Artist - Title" uploads (music videos) carry the artist inside the title.
  const split = request.title.match(/^(.{2,60}?)\s+[-–]\s+(.{2,})$/);
  const r = split && matchQuality({ title: split[1], artist: "" }, request.artist, "") > 0 ? { ...request, title: split[2] } : request;
  const providers = { BetterLyrics: betterLyrics, "lrc.red": lrcred, LRCLIB: lrclib, LyricsPlus: lyricsPlus, KuGou: kugou, "YouTube Music": youtube };
  const names = Object.keys(providers) as (keyof typeof providers)[];
  const settled = await Promise.allSettled(names.map((n) => providers[n](r)));
  const candidates: LyricsCandidate[] = [];
  const failed: string[] = [];
  settled.forEach((s, i) => {
    if (s.status === "rejected") return void failed.push(names[i]);
    for (const { quality, ...found } of s.value) {
      const { doc } = found;
      if (!doc.lines.length) continue;
      const last = doc.lines[doc.lines.length - 1].start;
      // A lyric that runs past the end of the track belongs to a different cut.
      if (r.duration && last > r.duration + 6) continue;
      candidates.push({ ...found, score: LEVEL[doc.sync] + quality });
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  return { candidates, failed };
}
