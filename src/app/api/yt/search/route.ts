import { log } from "@/server/log";
import { search, SEARCH_FILTERS } from "@/server/innertube";
import type { SearchFilter } from "@/server/innertube";

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const q = p.get("q")?.trim().slice(0, 200);
  if (!q) return Response.json({ shelves: [] });
  const f = p.get("filter") ?? "all";
  const filter = (f in SEARCH_FILTERS ? f : "all") as SearchFilter;
  try {
    return Response.json({ shelves: await search(q, filter) });
  } catch (e) {
    log.warn("search failed", e);
    return Response.json({ error: "Pencarian InnerTube gagal. Coba lagi." }, { status: 502 });
  }
}
