// Lyric formats -> one model. Runs on the server (providers) and in the browser (local files).
export interface LyricWord {
  text: string;
  start: number;
  end: number;
  /** Syllable that continues the same word: no space before the next token. */
  join?: boolean;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
  words: LyricWord[];
  /** Instrumental gap rendered as three breathing dots. */
  gap?: boolean;
  /** Second singer (duet): aligned to the right. */
  alt?: boolean;
  /** Background vocals that belong to this line. */
  bg?: LyricWord[];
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
  const cjk = tokens.length === 1 && CJK.test(text);
  if (cjk) tokens = [...text.trim()];
  if (tokens.length === 0) return [];
  const weights = tokens.map(syllables);
  const total = weights.reduce((a, b) => a + b, 0);
  const span = Math.max(0.2, end - start);
  let t = start;
  return tokens.map((token, i) => {
    const d = (weights[i] / total) * span;
    const w: LyricWord = { text: token, start: t, end: t + d };
    if (cjk) w.join = true;
    t += d;
    return w;
  });
}

function estimatedEnd(text: string, start: number, nextStart: number): number {
  const want = Math.min(LINE_MAX_SEC, Math.max(LINE_MIN_SEC, LINE_BASE_SEC + text.length * SEC_PER_CHAR));
  return Math.min(nextStart, start + want);
}

export function joinWords(words: LyricWord[]): string {
  return words.map((w, i) => w.text + (w.join || i === words.length - 1 ? "" : " ")).join("");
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

export function makeDoc(lines: LyricLine[], word: boolean, source: string): LyricsDoc {
  const clean = lines.filter((l) => l.words.length > 0 || l.text).sort((a, b) => a.start - b.start);
  return { lines: withGaps(clean), sync: !clean.length ? "none" : word ? "word" : "line-estimated", source };
}

const TS = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g;
const WORD_TS = /<(\d+):(\d+(?:[.:]\d+)?)>/g;

function tsToSec(min: string, sec: string): number {
  return Number(min) * 60 + Number(sec.replace(":", "."));
}

/** LRC, including "enhanced" LRC with <mm:ss.xx> word tags and the [offset:±ms] header. */
export function parseLrc(text: string, source: string): LyricsDoc {
  const offset = Number(text.match(/\[offset:\s*([+-]?\d+)\]/)?.[1] ?? 0) / 1000;
  const at = (v: number) => Math.max(0, v - offset);
  const raw: { start: number; body: string }[] = [];
  for (const row of text.split(/\r?\n/)) {
    const stamps = [...row.matchAll(TS)];
    if (stamps.length === 0) continue;
    const body = row.replace(TS, "").trim();
    for (const s of stamps) raw.push({ start: tsToSec(s[1], s[2]), body });
  }
  raw.sort((a, b) => a.start - b.start);
  const lines: LyricLine[] = [];
  let wordLines = 0;
  for (let i = 0; i < raw.length; i++) {
    const { start, body } = raw[i];
    const nextStart = raw[i + 1]?.start ?? start + LAST_LINE_SEC;
    const parts = body.split(WORD_TS);
    if (parts.length > 1) {
      // split with capture groups -> [text0, min, sec, text1, min, sec, text2 ...]
      const words: LyricWord[] = [];
      let cursor = start;
      for (let p = 0; p < parts.length; p += 3) {
        const chunk = parts[p].trim();
        const next = p + 2 < parts.length ? tsToSec(parts[p + 1], parts[p + 2]) : estimatedEnd(body.replace(WORD_TS, ""), start, nextStart);
        if (chunk) words.push({ text: chunk, start: at(cursor), end: at(Math.max(next, cursor + 0.05)) });
        cursor = next;
      }
      if (words.length) {
        wordLines++;
        lines.push({ start: words[0].start, end: words[words.length - 1].end, text: joinWords(words), words });
      }
    } else if (body) {
      const end = estimatedEnd(body, start, nextStart);
      lines.push({ start: at(start), end: at(end), text: body, words: estimateWords(body, at(start), at(end)) });
    }
  }
  return makeDoc(lines, wordLines > 0, source);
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
  interface Raw { text: string; start: number; end: number; words: { text: string; start: number; end: number }[] }
  const lines: Raw[] = [];
  let line: Raw | null = null;
  let word: Raw["words"][number] | null = null;
  let inWords = false;
  let inLines = false;
  for (const row of yaml.split(/\r?\n/)) {
    if (/^[a-z_]+:/i.test(row)) inLines = row.startsWith("lines:");
    if (!inLines) continue;
    const m = row.match(/^(\s*)(- )?(text|start_ms|end_ms|words):\s*(.*)$/);
    if (!m) continue;
    const indent = m[1].length;
    const key = m[3];
    const val = m[4];
    if (indent === 0 && m[2] && key === "text") {
      line = { start: 0, end: 0, text: unquote(val), words: [] };
      lines.push(line);
      inWords = false;
      word = null;
    } else if (key === "words" && line) {
      inWords = true;
    } else if (inWords && indent >= 2 && m[2] && key === "text" && line) {
      word = { text: unquote(val), start: 0, end: 0 };
      line.words.push(word);
    } else if (key === "start_ms" || key === "end_ms") {
      const target = inWords && word ? word : line;
      if (target) target[key === "start_ms" ? "start" : "end"] = Number(val) / 1000;
    }
  }
  let timed = 0;
  const out: LyricLine[] = [];
  lines.forEach((l, i) => {
    const text = l.text.trim();
    if (!text) return;
    const end = l.end > l.start ? l.end : (lines[i + 1]?.start ?? l.start + LAST_LINE_SEC);
    const list = l.words.filter((w) => w.text.trim());
    if (list.length > 0 && list.some((w) => w.start > 0)) {
      timed++;
      const words = list.map((w, j): LyricWord => {
        const wEnd = w.end > w.start ? w.end : (list[j + 1]?.start ?? end);
        const out: LyricWord = { text: w.text.trim(), start: w.start, end: wEnd };
        // The format keeps spacing inside the word text: no trailing space means the next token is glued.
        if (j < list.length - 1 && !/\s$/.test(w.text) && !/^\s/.test(list[j + 1].text) && !l.text.includes(`${w.text.trim()} ${list[j + 1].text.trim()}`)) out.join = true;
        return out;
      });
      out.push({ start: l.start, end, text, words });
    } else {
      const e = estimatedEnd(text, l.start, end);
      out.push({ start: l.start, end: e, text, words: estimateWords(text, l.start, e) });
    }
  });
  return makeDoc(out, timed > out.length / 2, source);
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
  return makeDoc(lines, false, source);
}

// ---------------------------------------------------------------- TTML (Apple style)

interface XNode {
  tag: string;
  attrs: Record<string, string>;
  children: (XNode | string)[];
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()];
  });
}

function parseXml(xml: string): XNode {
  const root: XNode = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.children.push(m[1]);
    else if (m[6] !== undefined) top.children.push(decodeEntities(m[6]));
    else if (m[3]) {
      if (m[2]) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decodeEntities(a[2] ?? a[3] ?? "");
      const node: XNode = { tag: m[3].replace(/^.*:/, ""), attrs, children: [] };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    }
  }
  return root;
}

function clock(v: string | undefined): number {
  if (!v) return 0;
  if (v.endsWith("ms")) return parseFloat(v) / 1000;
  if (v.endsWith("s")) return parseFloat(v);
  return v.split(":").reduce((acc, n) => acc * 60 + Number(n), 0);
}

const textOf = (n: XNode | string): string => (typeof n === "string" ? n : n.children.map(textOf).join(""));
const role = (n: XNode) => n.attrs["ttm:role"] ?? n.attrs["role"] ?? "";

function collectWords(node: XNode, main: LyricWord[], bg: LyricWord[], inBg: boolean): void {
  const target = inBg ? bg : main;
  for (const child of node.children) {
    if (typeof child === "string") {
      // Whitespace between spans ends the current word.
      const last = target[target.length - 1];
      if (last && /^\s|\s$/.test(child)) last.join = false;
      continue;
    }
    const r = role(child);
    if (r === "x-translation" || r === "x-roman") continue;
    const isBg = inBg || r === "x-bg";
    if (child.tag === "span" && child.attrs.begin && child.children.every((c) => typeof c === "string")) {
      const raw = textOf(child);
      const text = raw.trim();
      if (!text) continue;
      const list = isBg ? bg : main;
      list.push({ text, start: clock(child.attrs.begin), end: clock(child.attrs.end), join: !/\s$/.test(raw) });
    } else collectWords(child, main, bg, isBg);
  }
}

export function parseTtml(xml: string, source: string): LyricsDoc {
  const root = parseXml(xml);
  const paragraphs: XNode[] = [];
  let firstAgent = "";
  const walk = (n: XNode): void => {
    if (n.tag === "p" && n.attrs.begin) paragraphs.push(n);
    else for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(root);
  const lines: LyricLine[] = [];
  let timed = 0;
  for (const p of paragraphs) {
    const start = clock(p.attrs.begin);
    const end = clock(p.attrs.end) || start + LAST_LINE_SEC;
    const words: LyricWord[] = [];
    const bg: LyricWord[] = [];
    collectWords(p, words, bg, false);
    for (const list of [words, bg]) {
      if (list.length) delete list[list.length - 1].join;
      for (const w of list) if (!w.join) delete w.join;
    }
    const agent = p.attrs["ttm:agent"] ?? "";
    firstAgent ||= agent;
    const extra: Partial<LyricLine> = {};
    if (agent && agent !== firstAgent && agent !== "v1000") extra.alt = true;
    if (bg.length) {
      bg[0].text = bg[0].text.replace(/^\(/, "");
      bg[bg.length - 1].text = bg[bg.length - 1].text.replace(/\)$/, "");
      extra.bg = bg;
    }
    if (words.length > 0) {
      timed++;
      lines.push({ start, end: Math.max(end, words[words.length - 1].end), text: joinWords(words), words, ...extra });
    } else {
      const text = textOf(p).replace(/\s+/g, " ").trim();
      if (text) lines.push({ start, end, text, words: estimateWords(text, start, end), ...extra });
    }
  }
  return makeDoc(lines, timed > lines.length / 2, source);
}

export function staticLyrics(text: string, source: string): LyricsDoc {
  const lines = text.split(/\r?\n/).map((t) => t.trim()).filter(Boolean).map((t) => ({ start: -1, end: -1, text: t, words: [] as LyricWord[] }));
  return { lines, sync: lines.length ? "static" : "none", source };
}

/** Pick a parser by file name / content. */
export function parseLyricsFileByName(name: string, text: string): LyricsDoc {
  const source = `File: ${name}`;
  const lower = name.toLowerCase();
  if (lower.endsWith(".ttml") || lower.endsWith(".xml")) return parseTtml(text, source);
  if (lower.endsWith(".srt")) return parseSrt(text, source);
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return parseLyricsFile(text, source);
  const doc = parseLrc(text, source);
  return doc.lines.length ? doc : staticLyrics(text, source);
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
