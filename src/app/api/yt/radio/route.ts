import { log } from "@/server/log";
import { radio } from "@/server/innertube";

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("v") ?? "";
  if (!/^[\w-]{11}$/.test(id)) return Response.json({ error: "videoId tidak valid" }, { status: 400 });
  try {
    return Response.json({ items: await radio(id) });
  } catch (e) {
    log.warn("radio failed", e);
    return Response.json({ items: [] });
  }
}
