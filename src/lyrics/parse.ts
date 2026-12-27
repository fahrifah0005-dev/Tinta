// Lyric formats -> one model. Fallback chain: real word sync -> line sync with estimated word timing -> static text.
export interface LyricWord {
  text: string;
  start: number;
  end: number;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
  words: LyricWord[];
  /** Instrumental gap rendered as three breathing dots. */
  gap?: boolean;
}

export type SyncLevel = "word" | "line-estimated" | "static" | "none";

export interface LyricsDoc {
  lines: LyricLine[];
  sync: SyncLevel;
  source: string;
}

const MIN_GAP_DOTS_SEC = 5;
const SEC_PER_CHAR = 0.075;
const LINE_BASE_SEC = 0.8;
const LINE_MIN_SEC = 1.4;
const LINE_MAX_SEC = 7.5;
const LAST_LINE_SEC = 4;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

export const EMPTY_LYRICS: LyricsDoc = { lines: [], sync: "none", source: "" };

function syllables(word: string): number {
  const letters = word.toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, "");
  if (!letters) return Math.max(1, Math.round([...word].length / 2));
  const groups = letters.match(/[aeiouy\u00e0-\u00e5\u00e8-\u00ef\u00f2-\u00f6\u00f9-\u00fc]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

/** Spread a line's duration over its words proportionally to syllable count (CJK: one word per glyph). */
export function estimateWords(text: string, start: number, end: number): LyricWord[] {
  let tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 1 && CJK.test(text)) tokens = [...text.trim()];
  if (tokens.length === 0) return [];
  const weights = tokens.map(syllables);
  const total = weights.reduce((a, b) => a + b, 0);
  const span = Math.max(0.2, end - start);
  let t = start;
  return tokens.map((token, i) => {
    const d = (weights[i] / total) * span;
    const w = { text: token, start: t, end: t + d };
    t += d;
    return w;
  });
}

function estimatedEnd(text: string, start: number, nextStart: number): number {
  const want = Math.min(LINE_MAX_SEC, Math.max(LINE_MIN_SEC, LINE_BASE_SEC + text.length * SEC_PER_CHAR));
  return Math.min(nextStart, start + want);
}

/** Insert "dots" lines into long instrumental gaps (and before a late first line). */
function withGaps(lines: LyricLine[]): LyricLine[] {
  const out: LyricLine[] = [];
  if (lines.length > 0 && lines[0].start > MIN_GAP_DOTS_SEC) out.push({ start: 0.5, end: lines[0].start, text: "", words: [], gap: true });
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const next = lines[i + 1];
    if (next && next.start - lines[i].end > MIN_GAP_DOTS_SEC) out.push({ start: lines[i].end + 0.3, end: next.start, text: "", words: [], gap: true });
  }
  return out;
}

const TS = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g;
const WORD_TS = /<(\d+):(\d+(?:[.:]\d+)?)>/g;

function tsToSec(min: string, sec: string): number {
  return Number(min) * 60 + Number(sec.replace(":", "."));
}

/** LRC, including "enhanced" LRC with <mm:ss.xx> word tags. */
export function parseLrc(text: string, source: string): LyricsDoc {
  const raw: { start: number; body: string }[] = [];
  for (const row of text.split(/\r?\n/)) {
    const stamps = [...row.matchAll(TS)];
    if (stamps.length === 0) continue;
    const body = row.replace(TS, "").trim();
    for (const s of stamps) raw.push({ start: tsToSec(s[1], s[2]), body });
  }
  raw.sort((a, b) => a.start - b.start);
  const lines: LyricLine[] = [];
  let sawWordSync = false;
  for (let i = 0; i < raw.length; i++) {
    const { start, body } = raw[i];
    const nextStart = raw[i + 1]?.start ?? start + LAST_LINE_SEC;
    if (WORD_TS.test(body)) {
      WORD_TS.lastIndex = 0;
      const parts = body.split(WORD_TS);
      // split with capture groups -> [text0, min, sec, text1, min, sec, text2 ...]
      const words: LyricWord[] = [];
      let cursor = start;
      for (let p = 0; p < parts.length; p += 3) {
        const chunk = parts[p].trim();
        const next = p + 2 < parts.length ? tsToSec(parts[p + 1], parts[p + 2]) : estimatedEnd(body.replace(WORD_TS, ""), start, nextStart);
        if (chunk) words.push({ text: chunk, start: cursor, end: Math.max(next, cursor + 0.05) });
        cursor = next;
      }
      sawWordSync = words.length > 0 || sawWordSync;
      const plain = words.map((w) => w.text).join(" ");
      lines.push({ start, end: words.length ? words[words.length - 1].end : nextStart, text: plain, words });
    } else {
      WORD_TS.lastIndex = 0;
      if (!body) continue;
      const end = estimatedEnd(body, start, nextStart);
      lines.push({ start, end, text: body, words: estimateWords(body, start, end) });
    }
  }
  return { lines: withGaps(lines), sync: sawWordSync ? "word" : lines.length ? "line-estimated" : "none", source };
}

function unquote(v: string): string {
  const t = v.trim();
  if (t.startsWith('"')) {
    try {
      return JSON.parse(t) as string;
    } catch {
      return t.slice(1, -1);
    }
  }
  if (t.startsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}

/** LRCLIB "lyricsfile" (YAML with per-word start_ms / end_ms). Minimal purpose-built reader. */
export function parseLyricsFile(yaml: string, source: string): LyricsDoc {
  const lines: LyricLine[] = [];
  let line: LyricLine | null = null;
  let word: LyricWord | null = null;
  let inWords = false;
  for (const row of yaml.split(/\r?\n/)) {
    const m = row.match(/^(\s*)(- )?(text|start_ms|end_ms|words):\s*(.*)$/);
    if (!m) continue;
    const indent = m[1].length;
    const key = m[3];
    const val = m[4];
    if (indent === 0 && m[2] && key === "text") {
      line = { start: 0, end: 0, text: unquote(val).trim(), words: [] };
      lines.push(line);
      inWords = false;
      word = null;
    } else if (key === "words" && line) {
      inWords = true;
    } else if (inWords && indent >= 2 && m[2] && key === "text" && line) {
      word = { text: unquote(val).trim(), start: 0, end: 0 };
      line.words.push(word);
    } else if (key === "start_ms" || key === "end_ms") {
      const target = inWords && word ? word : line;
      if (target) target[key === "start_ms" ? "start" : "end"] = Number(val) / 1000;
    }
  }
  const valid = lines.filter((l) => l.text.length > 0);
  for (const l of valid) l.words = l.words.filter((w) => w.text.length > 0);
  const hasWords = valid.some((l) => l.words.length > 1);
  for (const l of valid) if (l.words.length === 0) l.words = estimateWords(l.text, l.start, l.end);
  return { lines: withGaps(valid), sync: hasWords ? "word" : valid.length ? "line-estimated" : "none", source };
}

export function parseSrt(text: string, source: string): LyricsDoc {
  const lines: LyricLine[] = [];
  const stamp = (s: string): number => {
    const m = s.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : 0;
  };
  for (const block of text.split(/\r?\n\r?\n/)) {
    const rows = block.split(/\r?\n/).filter(Boolean);
    const t = rows.findIndex((r) => r.includes("-->"));
    if (t < 0) continue;
    const [a, b] = rows[t].split("-->");
    const body = rows.slice(t + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    if (body) lines.push({ start: stamp(a), end: stamp(b), text: body, words: estimateWords(body, stamp(a), stamp(b)) });
  }
  return { lines: withGaps(lines), sync: lines.length ? "line-estimated" : "none", source };
}

export function parseTtml(text: string, source: string): LyricsDoc {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const clock = (v: string | null): number => {
    if (!v) return 0;
    if (v.endsWith("s")) return parseFloat(v);
    const parts = v.split(":").map(Number);
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  };
  const lines: LyricLine[] = [];
  let word = false;
  doc.querySelectorAll("p").forEach((p) => {
    const start = clock(p.getAttribute("begin"));
    const end = clock(p.getAttribute("end")) || start + LAST_LINE_SEC;
    const spans = [...p.querySelectorAll("span[begin]")];
    const full = (p.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!full) return;
    if (spans.length > 1) {
      word = true;
      const words = spans.map((s) => ({ text: (s.textContent ?? "").trim(), start: clock(s.getAttribute("begin")), end: clock(s.getAttribute("end")) || end })).filter((w) => w.text);
      lines.push({ start, end, text: words.map((w) => w.text).join(" "), words });
    } else lines.push({ start, end, text: full, words: estimateWords(full, start, end) });
  });
  return { lines: withGaps(lines), sync: word ? "word" : lines.length ? "line-estimated" : "none", source };
}

export function staticLyrics(text: string, source: string): LyricsDoc {
  const lines = text.split(/\r?\n/).map((t) => t.trim()).filter(Boolean).map((t) => ({ start: -1, end: -1, text: t, words: [] as LyricWord[] }));
  return { lines, sync: lines.length ? "static" : "none", source };
}

/** Pick a parser by file name / content. */
export function parseLyricsFileByName(name: string, text: string): LyricsDoc {
  const source = `file: ${name}`;
  const lower = name.toLowerCase();
  if (lower.endsWith(".ttml") || lower.endsWith(".xml")) return parseTtml(text, source);
  if (lower.endsWith(".srt")) return parseSrt(text, source);
  return parseLrc(text, source);
}

/** Index of the line containing t (last line whose start <= t), or -1. */
export function activeLineIndex(lines: LyricLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}
