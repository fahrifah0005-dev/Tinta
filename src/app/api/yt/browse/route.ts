import { log } from "@/server/log";
import { browse } from "@/server/innertube";

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[\w-]{2,100}$/.test(id)) return Response.json({ error: "id tidak valid" }, { status: 400 });
  try {
    return Response.json(await browse(id));
  } catch (e) {
    log.warn("browse failed", e);
    return Response.json({ error: "Halaman tidak bisa dimuat." }, { status: 502 });
  }
}
