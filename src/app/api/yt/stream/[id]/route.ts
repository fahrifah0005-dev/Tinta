// Same-origin audio proxy (Range aware). The player request and the media bytes are fetched from THIS process,
// so the googlevideo URL (which is bound to the requester IP) is always used from the IP that asked for it.
import { breakerState, forgetStream, resolveStream, StreamError } from "@/server/stream";
import type { Stream } from "@/server/stream";

export const dynamic = "force-dynamic";
// Long songs stream for minutes: ask the platform for the longest allowed invocation (ignored by self-hosted Node).
export const maxDuration = 300;
const CHUNK = 1024 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 90;

const hits = new Map<string, number[]>();
function limited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 2000) hits.delete(hits.keys().next().value!);
  return recent.length > RATE_MAX;
}

async function fetchChunk(stream: Stream, from: number, to: number, signal: AbortSignal): Promise<Response> {
  return fetch(stream.url, { headers: { "user-agent": stream.ua, range: `bytes=${from}-${to}` }, signal, cache: "no-store" });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[\w-]{11}$/.test(id)) return Response.json({ ok: false, code: "BAD_ID" }, { status: 400 });
  const params = new URL(req.url).searchParams;
  const check = params.has("check");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  if (!check && limited(ip)) return Response.json({ ok: false, code: "RATE_LIMITED" }, { status: 429, headers: { "retry-after": "30" } });
  if (params.has("refresh")) forgetStream(id);

  let stream: Stream;
  try {
    stream = await resolveStream(id);
  } catch (e) {
    const err = e instanceof StreamError ? e : null;
    const body = { ok: false, code: err?.code ?? "HTTP_ERROR", attempts: err?.attempts ?? [], breaker: breakerState() };
    // `check` answers 200 so the player can switch to the official embed quietly.
    return Response.json(body, { status: check ? 200 : 502 });
  }
  if (check) {
    return Response.json({ ok: true, client: stream.client, loudnessDb: stream.loudnessDb ?? null, mime: stream.mime, expiresInSec: Math.round((stream.expires - Date.now()) / 1000), attempts: stream.attempts, breaker: breakerState() });
  }

  const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/);
  let start = 0;
  let end = stream.length - 1;
  if (range) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else if (range[2]) start = Math.max(0, stream.length - Number(range[2]));
  }
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${stream.length}` } });

  // Client disconnect aborts the upstream fetch as well.
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());
  let pos = start;
  let current = stream;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (pos > end) return controller.close();
      try {
        const to = Math.min(end, pos + CHUNK - 1);
        let res = await fetchChunk(current, pos, to, abort.signal);
        if (res.status === 403 || res.status === 410) {
          // URL expired or was revoked mid-stream: refresh once, transparently, and continue from the same byte.
          await res.body?.cancel();
          forgetStream(id);
          current = await resolveStream(id);
          res = await fetchChunk(current, pos, to, abort.signal);
        }
        if (res.status !== 206) throw new Error(`media ${res.status}`);
        const data = new Uint8Array(await res.arrayBuffer());
        if (!data.length) throw new Error("empty chunk");
        pos += data.length;
        controller.enqueue(data);
      } catch (e) {
        forgetStream(id);
        controller.error(e);
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      "content-type": stream.mime,
      "content-length": String(end - start + 1),
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=3600",
      ...(range ? { "content-range": `bytes ${start}-${end}/${stream.length}` } : {}),
    },
  });
}
