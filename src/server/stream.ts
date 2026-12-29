// Audio stream resolution through InnerTube `player`, with a client fallback chain like Metrolist's.
// Each candidate URL is PROBED before use, because YouTube often returns a URL that then answers 403.
import "server-only";
import { WEB_UA } from "./innertube";

interface Client {
  key: string;
  id: string;
  ua: string;
  host: "music" | "www";
  context: Record<string, string>;
}

const CLIENTS: Client[] = [
  {
    key: "VISIONOS",
    id: "101",
    host: "music",
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
    context: { clientName: "VISIONOS", clientVersion: "1.02", osName: "visionOS", osVersion: "26.5.23O471", deviceMake: "Apple", deviceModel: "RealityDevice17,1" },
  },
  {
    key: "ANDROID_VR",
    id: "28",
    host: "music",
    ua: "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
    context: { clientName: "ANDROID_VR", clientVersion: "1.65.10", osName: "Android", osVersion: "12L", deviceMake: "Oculus", deviceModel: "Quest 3", androidSdkVersion: "32" },
  },
  {
    key: "IOS",
    id: "5",
    host: "www",
    ua: "com.google.ios.youtube/21.03.1 (iPhone16,2; U; CPU iOS 18_2 like Mac OS X;)",
    context: { clientName: "IOS", clientVersion: "21.03.1", osName: "iPhone", osVersion: "18.2.22C152", deviceMake: "Apple", deviceModel: "iPhone16,2" },
  },
  {
    key: "ANDROID_VR_OLD",
    id: "28",
    host: "music",
    ua: "com.google.android.apps.youtube.vr.oculus/1.43.32 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1; Cronet/107.0.5284.2)",
    context: { clientName: "ANDROID_VR", clientVersion: "1.43.32", osName: "Android", osVersion: "12", deviceMake: "Oculus", deviceModel: "Quest 3", androidSdkVersion: "32" },
  },
];

/** Why a resolve attempt failed. Surfaced in the UI, the debug overlay and docs/STREAM_BLOCK_ANALYSIS.md. */
export type FailCode = "LOGIN_REQUIRED" | "BOT_CHECK" | "UNPLAYABLE" | "GEO" | "HTTP_403" | "HTTP_410" | "HTTP_ERROR" | "NO_URL" | "SIG_FAIL" | "TIMEOUT";

export interface Attempt {
  client: string;
  code: FailCode | "OK";
  ms: number;
  detail?: string;
}

export class StreamError extends Error {
  constructor(
    readonly code: FailCode,
    readonly attempts: Attempt[],
  ) {
    super(attempts.map((a) => `${a.client}: ${a.code}${a.detail ? ` (${a.detail})` : ""}`).join(" | ") || code);
  }
}

export interface Stream {
  url: string;
  ua: string;
  mime: string;
  length: number;
  client: string;
  expires: number;
  loudnessDb?: number;
  attempts: Attempt[];
}

interface Store {
  visitor?: { value: string; at: number };
  ok: Map<string, Stream>;
  bad: Map<string, { at: number; error: StreamError }>;
  preferred?: string;
  breaker: Map<string, { fails: number; openUntil: number }>;
}

const g = globalThis as typeof globalThis & { __tintaStreams?: Store };
const store: Store = (g.__tintaStreams ??= { ok: new Map(), bad: new Map(), breaker: new Map() });
const BAD_TTL = 3 * 60_000;
/** Circuit breaker: after this many consecutive failures a client is skipped for BREAKER_OPEN_MS. */
const BREAKER_FAILS = 3;
const BREAKER_OPEN_MS = 5 * 60_000;

async function visitorData(force = false): Promise<string> {
  if (process.env.YT_VISITOR_DATA) return process.env.YT_VISITOR_DATA;
  if (!force && store.visitor && Date.now() - store.visitor.at < 45 * 60_000) return store.visitor.value;
  const res = await fetch("https://music.youtube.com/sw.js_data", { headers: { "user-agent": WEB_UA }, signal: AbortSignal.timeout(8000), cache: "no-store" });
  const value = (await res.text()).match(/"(Cg[tsw][\w%-]{20,})"/)?.[1] ?? "";
  if (value) store.visitor = { value, at: Date.now() };
  return value;
}

interface Format {
  itag: number;
  url?: string;
  signatureCipher?: string;
  mimeType: string;
  contentLength?: string;
}

function classify(status: string | undefined, reason: string | undefined): FailCode {
  const r = (reason ?? "").toLowerCase();
  if (r.includes("bot")) return "BOT_CHECK";
  if (status === "LOGIN_REQUIRED") return "LOGIN_REQUIRED";
  if (r.includes("country") || r.includes("region") || r.includes("your location")) return "GEO";
  return "UNPLAYABLE";
}

type Outcome = { ok: Stream } | { fail: Attempt };

async function attempt(videoId: string, client: Client, visitor: string): Promise<Outcome> {
  const t0 = Date.now();
  const fail = (code: FailCode, detail?: string): Outcome => ({ fail: { client: client.key, code, ms: Date.now() - t0, detail } });
  try {
    const host = `https://${client.host}.youtube.com`;
    const res = await fetch(`${host}/youtubei/v1/player?prettyPrint=false`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": client.ua,
        origin: host,
        "x-goog-api-format-version": "1",
        "x-youtube-client-name": client.id,
        "x-youtube-client-version": client.context.clientVersion,
        "x-goog-visitor-id": visitor,
      },
      body: JSON.stringify({
        context: { client: { ...client.context, hl: "en", gl: "US", visitorData: visitor }, user: {} },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return fail(res.status === 403 ? "HTTP_403" : "HTTP_ERROR", `player ${res.status}`);
    const data = await res.json();
    const status = data.playabilityStatus?.status;
    if (status !== "OK") return fail(classify(status, data.playabilityStatus?.reason), String(data.playabilityStatus?.reason ?? status).slice(0, 80));
    const formats: Format[] = data.streamingData?.adaptiveFormats ?? [];
    // AAC first (plays everywhere), Opus second.
    const wanted = [140, 251, 250, 139].map((itag) => formats.find((f) => f.itag === itag)).find(Boolean);
    if (!wanted) return fail("NO_URL", "no audio format");
    if (!wanted.url) return fail(wanted.signatureCipher ? "SIG_FAIL" : "NO_URL", wanted.signatureCipher ? "signatureCipher needs a decipher step" : undefined);
    const url = process.env.YT_PO_TOKEN ? `${wanted.url}&pot=${encodeURIComponent(process.env.YT_PO_TOKEN)}` : wanted.url;
    const length = Number(wanted.contentLength ?? 0);
    // Probe a LATE range too: some clients serve the first chunk and refuse the rest.
    const from = Math.max(0, Math.min(length - 1024, 1_200_000));
    const probe = await fetch(url, { headers: { "user-agent": client.ua, range: `bytes=${from}-${from + 1023}` }, signal: AbortSignal.timeout(7000), cache: "no-store" });
    await probe.body?.cancel();
    if (probe.status === 403) return fail("HTTP_403", "media probe");
    if (probe.status === 410) return fail("HTTP_410", "media probe");
    if (probe.status !== 206 || !length) return fail("HTTP_ERROR", `media ${probe.status}`);
    const expire = Number(new URL(url).searchParams.get("expire") ?? 0) * 1000;
    return {
      ok: {
        url,
        ua: client.ua,
        mime: wanted.mimeType.split(";")[0],
        length,
        client: client.key,
        expires: (expire || Date.now() + 3_600_000) - 60_000,
        loudnessDb: data.playerConfig?.audioConfig?.loudnessDb,
        attempts: [],
      },
    };
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return fail(timeout ? "TIMEOUT" : "HTTP_ERROR", timeout ? undefined : e instanceof Error ? e.message.slice(0, 60) : undefined);
  }
}

function breakerOpen(key: string): boolean {
  const b = store.breaker.get(key);
  return !!b && b.openUntil > Date.now();
}

function record(key: string, ok: boolean): void {
  const b = store.breaker.get(key) ?? { fails: 0, openUntil: 0 };
  if (ok) {
    b.fails = 0;
    b.openUntil = 0;
  } else if (++b.fails >= BREAKER_FAILS) {
    b.openUntil = Date.now() + BREAKER_OPEN_MS;
    b.fails = 0;
  }
  store.breaker.set(key, b);
}

export function breakerState(): Record<string, number> {
  return Object.fromEntries([...store.breaker].map(([k, v]) => [k, Math.max(0, v.openUntil - Date.now())]));
}

export async function resolveStream(videoId: string): Promise<Stream> {
  const cached = store.ok.get(videoId);
  if (cached && cached.expires > Date.now()) return cached;
  const failed = store.bad.get(videoId);
  if (failed && Date.now() - failed.at < BAD_TTL) throw failed.error;

  const sorted = [...CLIENTS].sort((a, b) => Number(b.key === store.preferred) - Number(a.key === store.preferred));
  const healthy = sorted.filter((c) => !breakerOpen(c.key));
  const order = healthy.length ? healthy : sorted; // never end up with zero candidates
  const attempts: Attempt[] = [];
  const visitor = await visitorData().catch(() => "");
  const deadline = Date.now() + 18_000;
  for (const client of order) {
    if (Date.now() > deadline) break;
    const outcome = await attempt(videoId, client, visitor);
    if ("ok" in outcome) {
      record(client.key, true);
      attempts.push({ client: client.key, code: "OK", ms: 0 });
      const stream = { ...outcome.ok, attempts };
      store.ok.set(videoId, stream);
      store.preferred = client.key;
      if (store.ok.size > 300) store.ok.delete(store.ok.keys().next().value!);
      return stream;
    }
    // A video that is unplayable for a reason tied to the video (geo/age) says nothing about the client.
    if (outcome.fail.code !== "UNPLAYABLE" && outcome.fail.code !== "GEO") record(client.key, false);
    attempts.push(outcome.fail);
  }
  store.visitor = undefined; // a fresh identity next time
  const first = attempts[0]?.code;
  const error = new StreamError(first && first !== "OK" ? first : "TIMEOUT", attempts);
  store.bad.set(videoId, { at: Date.now(), error });
  if (store.bad.size > 300) store.bad.delete(store.bad.keys().next().value!);
  throw error;
}

export function forgetStream(videoId: string): void {
  store.ok.delete(videoId);
}
