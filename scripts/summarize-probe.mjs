// Turns docs/data/lyrics-probe.json into the markdown tables used by docs/LYRICS_PROBE.md.
import fs from "node:fs";
const d = JSON.parse(fs.readFileSync(new URL("../docs/data/lyrics-probe.json", import.meta.url), "utf8"));
const names = { lrclib: "LRCLIB", lrcred: "lrc.red", better: "BetterLyrics", plus: "LyricsPlus", kugou: "KuGou" };
const n = d.results.length;
const rows = [];
for (const [k, label] of Object.entries(names)) {
  const r = d.results.map((x) => x[k]);
  const err = r.filter((x) => x.error).length;
  const hit = r.filter((x) => x.tier);
  const t = (tier) => hit.filter((x) => x.tier === tier).length;
  const wrong = r.filter((x) => x.wrong).length;
  const ms = r.filter((x) => !x.error).map((x) => x.ms).sort((a, b) => a - b);
  const avg = ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0;
  const p95 = ms.length ? ms[Math.floor(ms.length * 0.95)] : 0;
  rows.push(`| ${label} | ${hit.length}/${n} (${Math.round((hit.length / n) * 100)}%) | ${t("word")} (${Math.round((t("word") / n) * 100)}%) | ${t("line")} | ${t("plain")} | ${wrong} | ${err} | ${avg} ms | ${p95} ms |`);
}
// union coverage
const anyWord = d.results.filter((x) => Object.keys(names).some((k) => x[k].tier === "word")).length;
const anyLine = d.results.filter((x) => Object.keys(names).some((k) => x[k].tier)).length;
console.log(`| Provider | Hit | Word | Line | Plain | Salah-lagu (kandidat ada tapi ditolak/ metadata beda) | Error | Latensi rata-rata | p95 |\n|---|---|---|---|---|---|---|---|---|\n${rows.join("\n")}`);
console.log(`\nGabungan semua provider: word-level ${anyWord}/${n} (${Math.round((anyWord / n) * 100)}%), minimal ada lirik ${anyLine}/${n} (${Math.round((anyLine / n) * 100)}%).`);
const only = (k) => d.results.filter((x) => x[k].tier === "word" && Object.keys(names).filter((o) => o !== k).every((o) => x[o].tier !== "word")).length;
console.log("\nWord-level yang HANYA dimiliki satu provider: " + Object.entries(names).map(([k, l]) => `${l}=${only(k)}`).join(", "));
const errs = {}; for (const x of d.results) for (const k of Object.keys(names)) if (x[k].error) errs[`${names[k]}: ${x[k].error}`] = (errs[`${names[k]}: ${x[k].error}`] ?? 0) + 1;
console.log("\nError: " + (JSON.stringify(errs) || "-"));
const enh = d.results.filter((x) => x.lrclib.enhancedLrcTag).length;
console.log(`\nLRCLIB syncedLyrics berisi tag enhanced <mm:ss.xx>: ${enh}/${n}`);
const lab = d.results.filter((x) => x.lrcred.labelled === "word" && x.lrcred.tier !== "word").length;
console.log(`lrc.red label "word" tapi isi TTML tidak ada span begin: ${lab}`);
const ai = d.results.filter((x) => x.lrcred.ai).length;
console.log(`lrc.red timing hasil model AI (byModel): ${ai}`);
