import { log } from "@/server/log";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { lyricsCache } from "@/db/schema";
import type { LyricsCandidate } from "@/lib/types";
import { findLyrics } from "@/server/lyrics";

export const dynamic = "force-dynamic";
const DAY = 86_400_000;

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const title = p.get("title")?.slice(0, 200) ?? "";
  const artist = p.get("artist")?.slice(0, 200) ?? "";
  const videoId = /^[\w-]{11}$/.test(p.get("v") ?? "") ? p.get("v")! : undefined;
  const duration = Number(p.get("duration")) || undefined;
  if (!title) return Response.json({ candidates: [], failed: [] });

  const key = videoId ?? `${artist}|${title}|${Math.round(duration ?? 0)}`.toLowerCase();
  if (!p.has("refresh")) {
    try {
      const [row] = await db.select().from(lyricsCache).where(eq(lyricsCache.videoId, key)).limit(1);
      if (row) {
        const candidates = row.data as LyricsCandidate[];
        // Word-level answers are kept for two weeks, anything weaker is retried daily.
        const ttl = candidates[0]?.doc.sync === "word" ? 14 * DAY : candidates.length ? DAY : DAY / 24;
        if (Date.now() - row.createdAt.getTime() < ttl) return Response.json({ candidates, failed: [] });
      }
    } catch (e) {
      log.warn("lyrics cache read failed", e);
    }
  }

  const result = await findLyrics({ title, artist, duration, videoId, album: p.get("album") ?? undefined });
  // Do not remember an empty answer caused by providers being down.
  if (result.candidates.length || !result.failed.length) {
    try {
      await db
        .insert(lyricsCache)
        .values({ videoId: key, data: result.candidates })
        .onConflictDoUpdate({ target: lyricsCache.videoId, set: { data: result.candidates, createdAt: new Date() } });
    } catch (e) {
      log.warn("lyrics cache write failed", e);
    }
  }
  return Response.json(result);
}
