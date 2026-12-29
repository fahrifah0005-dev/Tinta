import { and, desc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { libraryItems } from "@/db/schema";
import type { Item } from "@/lib/types";

export const dynamic = "force-dynamic";
const KINDS = ["like", "history"];

async function clientId(): Promise<string> {
  const jar = await cookies();
  let id = jar.get("tinta_id")?.value;
  if (!id || !/^[\w-]{36}$/.test(id)) {
    id = crypto.randomUUID();
    jar.set("tinta_id", id, { httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 365, path: "/" });
  }
  return id;
}

export async function GET() {
  const id = await clientId();
  const load = async (kind: string) =>
    (await db.select().from(libraryItems).where(and(eq(libraryItems.clientId, id), eq(libraryItems.kind, kind))).orderBy(desc(libraryItems.updatedAt)).limit(100)).map((r) => r.track as Item);
  const [likes, history] = await Promise.all([load("like"), load("history")]);
  return Response.json({ likes, history });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { kind?: string; track?: Item; remove?: boolean } | null;
  const t = body?.track;
  if (!body?.kind || !KINDS.includes(body.kind) || !t || !/^[\w-]{11}$/.test(t.id)) return Response.json({ error: "data tidak valid" }, { status: 400 });
  const id = await clientId();
  if (body.remove) {
    await db.delete(libraryItems).where(and(eq(libraryItems.clientId, id), eq(libraryItems.kind, body.kind), eq(libraryItems.videoId, t.id)));
  } else {
    const s = (v: unknown) => String(v ?? "").slice(0, 500);
    const track: Item = {
      type: t.type === "video" ? "video" : "song",
      id: t.id,
      title: s(t.title),
      subtitle: s(t.subtitle),
      artist: s(t.artist),
      album: t.album ? s(t.album) : undefined,
      duration: Number(t.duration) || undefined,
      cover: s(t.cover),
    };
    await db
      .insert(libraryItems)
      .values({ clientId: id, kind: body.kind, videoId: t.id, track })
      .onConflictDoUpdate({ target: [libraryItems.clientId, libraryItems.kind, libraryItems.videoId], set: { track, updatedAt: new Date() } });
  }
  return Response.json({ ok: true });
}
