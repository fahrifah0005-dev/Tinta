// Fuzzy title/artist matching so lyrics from another song (or another cut) are never accepted.

export function cleanTitle(title: string): string {
  return title
    .replace(/[([{【][^)\]}】]*(official|video|audio|lyric|visuali[sz]er|remaster|mv|m\/v|hd|4k|feat\.?|ft\.?|with)[^)\]}】]*[)\]}】]/gi, "")
    .replace(/\s[-|]\s*(official.*|lyrics?.*|remaster(ed)?.*)$/i, "")
    .replace(/\s+(feat\.?|ft\.)\s.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function primaryArtist(artist: string): string {
  return artist
    .replace(/\s*-\s*topic$/i, "")
    .split(/,|&| x | feat\.?| ft\.| and /i)[0]
    .trim();
}

export function normalise(s: string): string {
  return cleanTitle(s)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = ` ${s} `;
  for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) ?? 0) + 1);
  return m;
}

/** Sørensen–Dice on character bigrams (0..1). */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  for (const [k, n] of A) inter += Math.min(n, B.get(k) ?? 0);
  return (2 * inter) / (a.length + b.length + 2);
}

export interface Want {
  title: string;
  artist: string;
  duration?: number;
}

/** 0 = reject, otherwise match quality. */
export function matchQuality(want: Want, title: string, artist: string, duration?: number): number {
  const wt = normalise(want.title);
  const ht = normalise(title);
  const titleScore = wt && ht && (wt.includes(ht) || ht.includes(wt)) ? Math.max(0.8, similarity(wt, ht)) : similarity(wt, ht);
  const wa = normalise(primaryArtist(want.artist));
  const ha = normalise(artist);
  const artistScore = wa && ha.includes(wa) ? 1 : similarity(wa, normalise(primaryArtist(artist)));
  if (titleScore < 0.62 || (wa && artistScore < 0.4)) return 0;
  const drift = want.duration && duration ? Math.abs(want.duration - duration) : 0;
  if (drift > 8) return 0;
  return titleScore + artistScore * 0.7 - drift * 0.05;
}
