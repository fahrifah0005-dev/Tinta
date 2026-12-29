// Probe: for each InnerTube client, POST /player and then Range-probe the media URL.
// Output: one JSON line per (video, client) with real status codes. Used for docs/STREAM_BLOCK_ANALYSIS.md.
const WEB_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CLIENTS = [
  { key: "ANDROID_VR", id: "28", host: "music", ua: "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip", ctx: { clientName: "ANDROID_VR", clientVersion: "1.65.10", osName: "Android", osVersion: "12L", deviceMake: "Oculus", deviceModel: "Quest 3", androidSdkVersion: "32" } },
  { key: "IOS", id: "5", host: "www", ua: "com.google.ios.youtube/21.03.1 (iPhone16,2; U; CPU iOS 18_2 like Mac OS X;)", ctx: { clientName: "IOS", clientVersion: "21.03.1", osName: "iPhone", osVersion: "18.2.22C152", deviceMake: "Apple", deviceModel: "iPhone16,2" } },
  { key: "WEB_REMIX", id: "67", host: "music", ua: WEB_UA, ctx: { clientName: "WEB_REMIX", clientVersion: "1.20250310.01.00" } },
  { key: "TVHTML5_EMBEDDED", id: "85", host: "www", ua: WEB_UA, ctx: { clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER", clientVersion: "2.0" }, embed: true },
];
const videos = (process.argv[2] || "dQw4w9WgXcQ,kJQP7kiw5Fk,JGwWNGJdvx8,fJ9rUzIMcZQ").split(",");

async function visitor() {
  const r = await fetch("https://music.youtube.com/sw.js_data", { headers: { "user-agent": WEB_UA }, signal: AbortSignal.timeout(8000) });
  const t = await r.text();
  return { status: r.status, value: t.match(/"(Cg[tsw][\w%-]{20,})"/)?.[1] ?? "" };
}

const v = await visitor().catch((e) => ({ status: 0, value: "", err: String(e) }));
console.log(JSON.stringify({ step: "visitorData", status: v.status, got: !!v.value, err: v.err }));
for (const videoId of videos) {
  for (const c of CLIENTS) {
    const t0 = Date.now();
    const out = { videoId, client: c.key };
    try {
      const host = `https://${c.host}.youtube.com`;
      const body = { context: { client: { ...c.ctx, hl: "en", gl: "US", visitorData: v.value }, user: {}, ...(c.embed ? { thirdParty: { embedUrl: "https://www.youtube.com/" } } : {}) }, videoId, contentCheckOk: true, racyCheckOk: true };
      const res = await fetch(`${host}/youtubei/v1/player?prettyPrint=false`, { method: "POST", headers: { "content-type": "application/json", "user-agent": c.ua, origin: host, "x-goog-api-format-version": "1", "x-youtube-client-name": c.id, "x-youtube-client-version": c.ctx.clientVersion, "x-goog-visitor-id": v.value }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) });
      out.playerHttp = res.status;
      const j = await res.json().catch(() => null);
      out.playability = j?.playabilityStatus?.status;
      out.reason = j?.playabilityStatus?.reason?.slice(0, 90);
      const fm = (j?.streamingData?.adaptiveFormats ?? []).filter((f) => f.mimeType?.startsWith("audio"));
      out.audioFormats = fm.map((f) => f.itag + (f.url ? "u" : f.signatureCipher ? "c" : "?")).join(",");
      const f = fm.find((x) => x.itag === 140 && x.url) ?? fm.find((x) => x.url);
      if (f) {
        out.hasPot = /[?&]pot=/.test(f.url); out.hasN = /[?&]n=/.test(f.url);
        out.ipbind = new URL(f.url).searchParams.get("ip") ?? new URL(f.url).searchParams.get("ipbits");
        const m = await fetch(f.url, { headers: { "user-agent": c.ua, range: "bytes=0-1" }, signal: AbortSignal.timeout(8000) });
        out.mediaHttp = m.status; out.mediaType = m.headers.get("content-type"); await m.body?.cancel();
      }
    } catch (e) { out.error = String(e?.cause?.code ?? e?.message ?? e); }
    out.ms = Date.now() - t0;
    console.log(JSON.stringify(out));
  }
}
