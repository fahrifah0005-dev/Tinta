// Probe lyric providers against ≥100 varied songs. Tier is detected from the CONTENT, not from provider labels.
// Usage: node scripts/probe-lyrics.mjs > docs/data/lyrics-probe.json
import { inflateSync } from "node:zlib";
const SONGS = `Blinding Lights|The Weeknd
Shape of You|Ed Sheeran
Someone Like You|Adele
Bohemian Rhapsody|Queen
Billie Jean|Michael Jackson
Smells Like Teen Spirit|Nirvana
Hotel California|Eagles
Imagine|John Lennon
Rolling in the Deep|Adele
Uptown Funk|Mark Ronson
Bad Guy|Billie Eilish
drivers license|Olivia Rodrigo
As It Was|Harry Styles
Flowers|Miley Cyrus
Anti-Hero|Taylor Swift
Levitating|Dua Lipa
Stay|The Kid LAROI
Peaches|Justin Bieber
Save Your Tears|The Weeknd
Believer|Imagine Dragons
Thunder|Imagine Dragons
Counting Stars|OneRepublic
Viva La Vida|Coldplay
Yellow|Coldplay
Fix You|Coldplay
Numb|Linkin Park
In the End|Linkin Park
Lose Yourself|Eminem
Stan|Eminem
Sicko Mode|Travis Scott
God's Plan|Drake
Hotline Bling|Drake
Old Town Road|Lil Nas X
Happier Than Ever|Billie Eilish
Dynamite|BTS
Butter|BTS
Boy With Luv|BTS
Fake Love|BTS
How You Like That|BLACKPINK
Kill This Love|BLACKPINK
DDU-DU DDU-DU|BLACKPINK
Ditto|NewJeans
Hype Boy|NewJeans
Attention|NewJeans
Super Shy|NewJeans
Love Dive|IVE
Eleven|IVE
Next Level|aespa
Spicy|aespa
Gangnam Style|PSY
Sorry Sorry|Super Junior
Gee|Girls' Generation
Cupid|FIFTY FIFTY
Seven|Jung Kook
Tak Ingin Usai|Keisya Levronka
Satu Rindu|Tulus
Hati-Hati di Jalan|Tulus
Monokrom|Tulus
Pamit|Tulus
Sempurna|Andra and The Backbone
Separuh Aku|NOAH
Mungkin Nanti|Peterpan
Bintang di Surga|Peterpan
Hampa|Ari Lasso
Dia|Anji
Bukan Cinta Biasa|Afgan
Terukir Indah|Afgan
Sephia|Sheila On 7
Dan|Sheila On 7
Kisah Klasik Untuk Masa Depan|Sheila On 7
Pupus|Dewa 19
Kangen|Dewa 19
Risalah Hati|Dewa 19
Laskar Pelangi|Nidji
Kemarin|Seventeen
Lathi|Weird Genius
Tutur Batin|Yura Yunita
Berpisah Itu Mudah|Yura Yunita
Lagi Syantik|Siti Badriah
Kopi Dangdut|Fahmi Shahab
Bunga Terakhir|Bunga Citra Lestari
Aku Milikmu Malam Ini|Rossa
Mimpi|Anggun
Rumah ke Rumah|Hindia
Evaluasi|Hindia
Secukupnya|Hindia
Nina|Feast
Peri Cintaku|Marcell
Tanpa Batas Waktu|Ade Govinda
Sampai Jadi Debu|Banda Neira
Yang Patah Tumbuh Yang Hilang Berganti|Banda Neira
Komang|Raim Laode
Rintik Sedu|Ghea Indrawari
Dancing Queen|ABBA
Take On Me|a-ha
Sweet Child O' Mine|Guns N' Roses
Livin' on a Prayer|Bon Jovi
Stairway to Heaven|Led Zeppelin
Wonderwall|Oasis
Africa|Toto
Don't Stop Believin'|Journey
Every Breath You Take|The Police
Hey Jude|The Beatles
Let It Be|The Beatles
Like a Rolling Stone|Bob Dylan
Respect|Aretha Franklin
What's Going On|Marvin Gaye
Thriller|Michael Jackson
Purple Rain|Prince
Under Pressure|Queen & David Bowie
Space Oddity|David Bowie
Lemon|Kenshi Yonezu
Idol|YOASOBI
Gurenge|LiSA
Mockingbird|Eminem
Shallow|Lady Gaga
Poker Face|Lady Gaga
Rolling Stone Suite Lovers|Nonexistent Artist Zq`.split("\n").map((l) => l.split("|"));

const UA = "Tinta-probe/1.0 (https://github.com/fahrifah0005-dev/Tinta)";
const norm = (s) => (s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\(.*?\)|\[.*?\]/g, " ").replace(/feat\.?.*|ft\.?.*/g, " ").replace(/[^\p{L}\p{N}]+/g, " ").trim();
const sim = (a, b) => { const x = new Set(norm(a).split(" ").filter(Boolean)), y = new Set(norm(b).split(" ").filter(Boolean)); if (!x.size || !y.size) return 0; let i = 0; for (const t of x) if (y.has(t)) i++; return i / Math.max(x.size, y.size); };
const ok = (want, title, artist) => sim(want[0], title) >= 0.6 && (sim(want[1], artist) >= 0.34 || norm(artist).includes(norm(want[1]).split(" ")[0]) || norm(want[1]).includes(norm(artist).split(" ")[0]));
async function get(url, t = 9000, tries = 3) { let r = await fetch(url, { headers: { "user-agent": UA, "lrclib-client": UA }, signal: AbortSignal.timeout(t) }); while (r.status === 429 && --tries > 0) { await new Promise((ok) => setTimeout(ok, (Number(r.headers.get("retry-after")) || 2) * 1000)); r = await fetch(url, { headers: { "user-agent": UA, "lrclib-client": UA }, signal: AbortSignal.timeout(t) }); } if (r.status === 404) return { status: 404 }; if (!r.ok) throw new Error(`HTTP ${r.status}`); return { status: r.status, res: r }; }
const q = (o) => new URLSearchParams(o).toString();
const wordTtml = (x) => /<span[^>]+begin=/.test(x);
const wordEnh = (s) => /<\d\d:\d\d[.:]\d\d>/.test(s || "");

const providers = {
  async lrclib(w) {
    let r = await get(`https://lrclib.net/api/search?${q({ track_name: w[0], artist_name: w[1] })}`);
    let hits = r.res ? await r.res.json() : [];
    if (!hits.length) { r = await get(`https://lrclib.net/api/search?${q({ q: `${w[0]} ${w[1]}` })}`); hits = r.res ? await r.res.json() : []; }
    const m = hits.filter((h) => ok(w, h.trackName, h.artistName));
    const n = m.length;
    const best = m.sort((a, b) => Number(b.hasWordSync) - Number(a.hasWordSync) || Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics))[0];
    if (!best) return { raw: hits.length, tier: null, wrong: hits.length > 0 };
    const tier = (best.hasWordSync && best.lyricsfile) || wordEnh(best.syncedLyrics) ? "word" : best.syncedLyrics ? "line" : best.plainLyrics ? "plain" : null;
    return { tier, title: best.trackName, artist: best.artistName, candidates: n, enhancedLrcTag: wordEnh(best.syncedLyrics) };
  },
  async lrcred(w) {
    const r = await get(`https://lrc.red/api/v1?${q({ q: `${w[0]} ${w[1]}` })}`);
    const hits = r.res ? (await r.res.json()).results ?? [] : [];
    const m = hits.filter((h) => ok(w, h.track_name, h.artist_name)).sort((a, b) => Number(b.timing_type === "word") - Number(a.timing_type === "word"))[0];
    if (!m) return { raw: hits.length, tier: null, wrong: hits.length > 0 };
    const f = await get(m.lyricsUrl); const x = f.res ? await f.res.text() : "";
    return { tier: wordTtml(x) ? "word" : x.includes("<p ") ? "line" : null, title: m.track_name, artist: m.artist_name, labelled: m.timing_type, ai: /byModel="true"/.test(x.slice(0, 600)) };
  },
  async better(w) {
    const r = await get(`https://lyrics-api.boidu.dev/getLyrics?${q({ s: w[0], a: w[1] })}`);
    const x = r.res ? (await r.res.json()).ttml : null;
    if (!x) return { tier: null };
    const t = (x.match(/<ttml:?[^>]*>[\s\S]*?<title>([^<]*)/) || [])[1];
    return { tier: wordTtml(x) ? "word" : "line" };
  },
  async plus(w) {
    const r = await get(`https://lyricsplus.binimum.org/v2/lyrics/get?${q({ title: w[0], artist: w[1] })}`);
    const d = r.res ? await r.res.json() : null;
    if (!d?.lyrics?.length) return { tier: null };
    const wrong = d.metadata?.title && !ok(w, d.metadata.title, d.metadata.artist || w[1]);
    return { tier: String(d.type).toLowerCase() === "word" ? "word" : "line", wrong: !!wrong, source: d.metadata?.source };
  },
  async kugou(w) {
    const r = await get(`https://lyrics.kugou.com/search?${q({ ver: 1, man: "yes", client: "pc", keyword: `${w[1]} - ${w[0]}` })}`);
    const c = r.res ? (await r.res.json()).candidates ?? [] : [];
    const hit = c.find((x) => ok(w, x.song, x.singer));
    if (!hit) return { raw: c.length, tier: null, wrong: c.length > 0 };
    const f = await get(`https://lyrics.kugou.com/download?${q({ fmt: "krc", charset: "utf8", client: "pc", ver: 1, id: hit.id, accesskey: hit.accesskey })}`);
    const content = f.res ? (await f.res.json()).content : null;
    if (!content) return { tier: null };
    const KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];
    const b = Buffer.from(content, "base64");
    const txt = inflateSync(Buffer.from(b.subarray(4).map((v, i) => v ^ KEY[i % 16]))).toString("utf8");
    return { tier: /<\d+,\d+,\d+>/.test(txt) ? "word" : "line", title: hit.song, artist: hit.singer };
  },
};

// --only=lrclib  --workers=1  --delay=400  --merge  (re-run one provider gently, e.g. after HTTP 429)
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? "").split("=")[1] ?? d;
const only = arg("only", "");
const WORKERS = Number(arg("workers", 4));
const DELAY = Number(arg("delay", 0));
const merge = process.argv.includes("--merge");
const prev = merge ? JSON.parse((await import("node:fs")).readFileSync(new URL("../docs/data/lyrics-probe.json", import.meta.url), "utf8")) : null;
const results = [];
let next = 0;
async function worker() {
  while (next < SONGS.length) {
    const w = SONGS[next++];
    const row = { title: w[0], artist: w[1] };
    await Promise.all(Object.entries(providers).filter(([k]) => !only || k === only).map(async ([k, fn]) => {
      const t0 = Date.now();
      try { row[k] = { ...(await fn(w)), ms: Date.now() - t0 }; } catch (e) { row[k] = { error: String(e.message ?? e).slice(0, 60), ms: Date.now() - t0 }; }
    }));
    if (DELAY) await new Promise((ok) => setTimeout(ok, DELAY));
    results.push(row);
  }
}
await Promise.all(Array.from({ length: WORKERS }, worker));
if (prev) for (const row of results) { const old = prev.results.find((x) => x.title === row.title && x.artist === row.artist); if (old) Object.assign(old, row); }
console.log(JSON.stringify(prev ?? { at: new Date().toISOString(), songs: SONGS.length, results }, null, 1));
