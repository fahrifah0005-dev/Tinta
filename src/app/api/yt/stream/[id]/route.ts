// Same-origin audio proxy (Range aware). Same origin is what lets Web Audio analyse the track.
import { forgetStream, resolveStream } from "@/server/stream";

export const dynamic = "force-dynamic";
const CHUNK = 1024 * 1024;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[\w-]{11}$/.test(id)) return Response.json({ ok: false, reason: "videoId tidak valid" }, { status: 400 });
  const check = new URL(req.url).searchParams.has("check");
  let stream;
  try {
    stream = await resolveStream(id);
  } catch (e) {
    const reason = e instanceof Error ? e.message : "gagal";
    console.warn(`stream ${id}: ${reason}`);
    // `check` answers 200 so the player can switch to the official embed quietly.
    return Response.json({ ok: false, reason }, { status: check ? 200 : 502 });
  }
  if (check) return Response.json({ ok: true, client: stream.client, loudnessDb: stream.loudnessDb ?? null });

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

  const { url, ua } = stream;
  const abort = new AbortController();
  let pos = start;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (pos > end) return controller.close();
      try {
        const to = Math.min(end, pos + CHUNK - 1);
        const res = await fetch(url, { headers: { "user-agent": ua, range: `bytes=${pos}-${to}` }, signal: abort.signal, cache: "no-store" });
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
