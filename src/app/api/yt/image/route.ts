// Same-origin cover proxy so the palette can be read from a canvas (no CORS taint).
const ALLOWED = /(^|\.)(googleusercontent\.com|ggpht\.com|ytimg\.com|gstatic\.com|music\.youtube\.com)$/;

export async function GET(req: Request) {
  let url: URL;
  try {
    url = new URL(new URL(req.url).searchParams.get("u") ?? "");
  } catch {
    return new Response("bad url", { status: 400 });
  }
  if (url.protocol !== "https:" || !ALLOWED.test(url.hostname)) return new Response("host not allowed", { status: 400 });
  try {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) return new Response("not an image", { status: 404 });
    return new Response(res.body, { headers: { "content-type": type, "cache-control": "public, max-age=604800, immutable" } });
  } catch {
    return new Response("upstream error", { status: 502 });
  }
}
