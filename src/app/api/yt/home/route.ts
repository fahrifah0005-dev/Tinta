import { log } from "@/server/log";
import { home } from "@/server/innertube";
import type { Shelf } from "@/lib/types";

export const dynamic = "force-dynamic";
let cache: { at: number; shelves: Shelf[] } | null = null;

export async function GET() {
  if (cache && Date.now() - cache.at < 15 * 60_000) return Response.json({ shelves: cache.shelves });
  try {
    const shelves = await home();
    if (shelves.length) cache = { at: Date.now(), shelves };
    return Response.json({ shelves });
  } catch (e) {
    log.warn("home failed", e);
    return Response.json({ error: "Beranda YouTube Music tidak bisa dimuat." }, { status: 502 });
  }
}
