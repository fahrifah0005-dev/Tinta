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

export interface Stream {
  url: string;
  ua: string;
  mime: string;
  length: number;
  client: string;
  expires: number;
  loudnessDb?: number;
}

interface Store {
  visitor?: { value: string; at: number };
  ok: Map<string, Stream>;
  bad: Map<string, { at: number; reason: string }>;
  preferred?: string;
}

const g = globalThis as typeof globalThis & { __tintaStreams?: Store };
const store: Store = (g.__tintaStreams ??= { ok: new Map(), bad: new Map() });
const BAD_TTL = 3 * 60_000;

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
  mimeType: string;
  contentLength?: string;
}

async function attempt(videoId: string, client: Client, visitor: string): Promise<Stream | string> {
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
  if (!res.ok) return `HTTP ${res.status}`;
  const data = await res.json();
  const status = data.playabilityStatus?.status;
  if (status !== "OK") return data.playabilityStatus?.reason ?? status ?? "unplayable";
  const formats: Format[] = data.streamingData?.adaptiveFormats ?? [];
  // AAC first (plays everywhere), Opus second.
  const format = [140, 251, 250, 139].map((itag) => formats.find((f) => f.itag === itag && f.url)).find(Boolean);
  if (!format?.url) return "no direct audio url";
  const url = process.env.YT_PO_TOKEN ? `${format.url}&pot=${encodeURIComponent(process.env.YT_PO_TOKEN)}` : format.url;
  const length = Number(format.contentLength ?? 0);
  // Probe a LATE range too: some clients serve the first chunk and refuse the rest.
  const from = Math.max(0, Math.min(length - 1024, 1_200_000));
  const probe = await fetch(url, { headers: { "user-agent": client.ua, range: `bytes=${from}-${from + 1023}` }, signal: AbortSignal.timeout(7000), cache: "no-store" });
  await probe.body?.cancel();
  if (probe.status !== 206 || !length) return `media ${probe.status}`;
  const expire = Number(new URL(url).searchParams.get("expire") ?? 0) * 1000;
  return {
    url,
    ua: client.ua,
    mime: format.mimeType.split(";")[0],
    length,
    client: client.key,
    expires: (expire || Date.now() + 3_600_000) - 60_000,
    loudnessDb: data.playerConfig?.audioConfig?.loudnessDb,
  };
}

export async function resolveStream(videoId: string): Promise<Stream> {
  const cached = store.ok.get(videoId);
  if (cached && cached.expires > Date.now()) return cached;
  const failed = store.bad.get(videoId);
  if (failed && Date.now() - failed.at < BAD_TTL) throw new Error(failed.reason);

  const order = [...CLIENTS].sort((a, b) => Number(b.key === store.preferred) - Number(a.key === store.preferred));
  const reasons: string[] = [];
  const visitor = await visitorData();
  const deadline = Date.now() + 18_000;
  for (const client of order) {
    if (Date.now() > deadline) break;
    try {
      const result = await attempt(videoId, client, visitor);
      if (typeof result !== "string") {
        store.ok.set(videoId, result);
        store.preferred = client.key;
        if (store.ok.size > 300) store.ok.delete(store.ok.keys().next().value!);
        return result;
      }
      reasons.push(`${client.key}: ${result}`);
    } catch (e) {
      reasons.push(`${client.key}: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  store.visitor = undefined; // a fresh identity next time
  const reason = reasons.join(" | ");
  store.bad.set(videoId, { at: Date.now(), reason });
  if (store.bad.size > 300) store.bad.delete(store.bad.keys().next().value!);
  throw new Error(reason);
}

export function forgetStream(videoId: string): void {
  store.ok.delete(videoId);
}
