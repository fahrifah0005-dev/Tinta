import { suggestions } from "@/server/innertube";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim().slice(0, 100);
  if (!q) return Response.json({ suggestions: [] });
  try {
    return Response.json({ suggestions: await suggestions(q) });
  } catch {
    return Response.json({ suggestions: [] });
  }
}
