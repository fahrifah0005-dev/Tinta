// Minimal InnerTube client (the private API behind YouTube Music), modelled on Metrolist / innertubex:
// WEB_REMIX for catalogue data, device clients for audio (see stream.ts).
import "server-only";
import type { Item, ItemType, Page, Shelf } from "@/lib/types";

type Json = any;

export const WEB_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
const WEB_REMIX = { clientName: "WEB_REMIX", clientVersion: "1.20260707.12.00" };

export const SEARCH_FILTERS = {
  songs: "EgWKAQIIAWoKEAkQBRAKEAMQBA==",
  videos: "EgWKAQIQAWoKEAkQChAFEAMQBA==",
  albums: "EgWKAQIYAWoKEAkQChAFEAMQBA==",
  artists: "EgWKAQIgAWoKEAkQChAFEAMQBA==",
  playlists: "EgeKAQQoAEABagoQAxAEEAoQCRAF",
} as const;
export type SearchFilter = keyof typeof SEARCH_FILTERS | "all";

export async function innertube(endpoint: string, body: object, client: object = WEB_REMIX, gl = "ID"): Promise<Json> {
  const res = await fetch(`https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": WEB_UA,
      origin: "https://music.youtube.com",
      referer: "https://music.youtube.com/",
    },
    body: JSON.stringify({ context: { client: { ...client, hl: "en", gl }, user: {} }, ...body }),
    signal: AbortSignal.timeout(9000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`InnerTube ${endpoint} ${res.status}`);
  return res.json();
}

/** Depth-first collection of every renderer with the given key. */
function findAll(node: Json, key: string, out: Json[] = []): Json[] {
  if (Array.isArray(node)) for (const n of node) findAll(n, key, out);
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === key) out.push(v);
      else findAll(v, key, out);
    }
  }
  return out;
}

const runsOf = (t: Json): Json[] => t?.runs ?? [];
const textOf = (t: Json): string => runsOf(t).map((r) => r.text).join("") || t?.simpleText || "";
const pageType = (endpoint: Json): string =>
  endpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? "";

/** Largest thumbnail, upscaled: Google image URLs accept arbitrary sizes. */
export function bestThumb(node: Json, size = 1200): string {
  const list = findAll(node, "thumbnails")[0] as { url: string }[] | undefined;
  let url = list?.[list.length - 1]?.url ?? "";
  if (!url) return "";
  if (url.startsWith("//")) url = `https:${url}`;
  if (/(googleusercontent|ggpht)\.com/.test(url)) url = url.replace(/=(w\d+-h\d+|s\d+)[^=]*$/, `=w${size}-h${size}-l90-rj`);
  return url;
}

function seconds(text: string): number | undefined {
  if (!/^\d{1,2}(:\d{2}){1,2}$/.test(text.trim())) return undefined;
  return text.trim().split(":").reduce((a, n) => a * 60 + Number(n), 0);
}

const KIND_WORDS = /^(song|video|album|single|ep|artist|playlist|episode|profile)$/i;

function describe(runs: Json[]): { artist: string; album?: string; duration?: number; subtitle: string } {
  const artists: string[] = [];
  let album: string | undefined;
  let duration: number | undefined;
  for (const r of runs) {
    const type = pageType(r.navigationEndpoint);
    if (type === "MUSIC_PAGE_TYPE_ARTIST" || type === "MUSIC_PAGE_TYPE_USER_CHANNEL") artists.push(r.text);
    else if (type === "MUSIC_PAGE_TYPE_ALBUM") album = r.text;
    else duration ??= seconds(r.text);
  }
  const subtitle = runs.map((r) => r.text).join("");
  if (artists.length === 0) {
    const first = subtitle.split(" • ").find((p) => p && !KIND_WORDS.test(p) && seconds(p) === undefined);
    if (first) artists.push(first);
  }
  return { artist: artists.join(", "), album, duration, subtitle };
}

function classify(endpoint: Json): { type: ItemType; id: string } | null {
  const watch = endpoint?.watchEndpoint;
  if (watch?.videoId) {
    const music = watch.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
    return { type: !music || music === "MUSIC_VIDEO_TYPE_ATV" ? "song" : "video", id: watch.videoId };
  }
  const id: string | undefined = endpoint?.browseEndpoint?.browseId;
  if (!id) return null;
  const t = pageType(endpoint);
  if (t === "MUSIC_PAGE_TYPE_ALBUM") return { type: "album", id };
  if (t === "MUSIC_PAGE_TYPE_ARTIST" || t === "MUSIC_PAGE_TYPE_USER_CHANNEL") return { type: "artist", id };
  if (t === "MUSIC_PAGE_TYPE_PLAYLIST") return { type: "playlist", id };
  return null;
}

function fromListItem(r: Json, fallbackCover = "", fallbackArtist = ""): Item | null {
  const cols: Json[] = (r.flexColumns ?? []).map((c: Json) => c.musicResponsiveListItemFlexColumnRenderer?.text);
  const title = textOf(cols[0]);
  if (!title) return null;
  const rest = cols.slice(1).flatMap((c, i) => (i && runsOf(c).length ? [{ text: " • " }, ...runsOf(c)] : runsOf(c)));
  const meta = describe(rest);
  const target =
    classify(r.navigationEndpoint) ??
    classify(runsOf(cols[0])[0]?.navigationEndpoint) ??
    classify(findAll(r.overlay, "playNavigationEndpoint")[0]) ??
    (r.playlistItemData?.videoId ? { type: "song" as const, id: r.playlistItemData.videoId } : null);
  if (!target) return null;
  const fixed = textOf(r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text);
  return {
    ...target,
    title,
    subtitle: meta.subtitle || fallbackArtist,
    artist: (target.type === "artist" ? title : meta.artist) || fallbackArtist,
    album: meta.album,
    duration: meta.duration ?? seconds(fixed),
    cover: bestThumb(r.thumbnail) || fallbackCover,
    explicit: JSON.stringify(r.badges ?? []).includes("EXPLICIT") || undefined,
  };
}

function fromTwoRow(r: Json): Item | null {
  const title = textOf(r.title);
  const target = classify(r.navigationEndpoint);
  if (!title || !target) return null;
  const meta = describe(runsOf(r.subtitle));
  return {
    ...target,
    title,
    subtitle: meta.subtitle,
    artist: target.type === "artist" ? title : meta.artist,
    album: target.type === "album" ? title : meta.album,
    cover: bestThumb(r.thumbnailRenderer),
  };
}

function itemsIn(list: Json[], cover = "", artist = ""): Item[] {
  const out: Item[] = [];
  const seen = new Set<string>();
  for (const c of list ?? []) {
    const item = c.musicResponsiveListItemRenderer
      ? fromListItem(c.musicResponsiveListItemRenderer, cover, artist)
      : c.musicTwoRowItemRenderer
        ? fromTwoRow(c.musicTwoRowItemRenderer)
        : null;
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

function shelvesOf(data: Json, cover = "", artist = ""): Shelf[] {
  const shelves: Shelf[] = [];
  const sections = findAll(data.contents, "sectionListRenderer").flatMap((s) => s.contents ?? []);
  for (const s of sections) {
    const shelf = s.musicCarouselShelfRenderer ?? s.musicShelfRenderer ?? s.musicPlaylistShelfRenderer ?? s.gridRenderer;
    if (!shelf) continue;
    const title =
      textOf(shelf.header?.musicCarouselShelfBasicHeaderRenderer?.title) || textOf(shelf.title) || textOf(shelf.header?.gridHeaderRenderer?.title);
    const items = itemsIn(shelf.contents ?? shelf.items, cover, artist);
    if (items.length) shelves.push({ title, items });
  }
  return shelves;
}

export async function search(query: string, filter: SearchFilter): Promise<Shelf[]> {
  if (filter !== "all") {
    const data = await innertube("search", { query, params: SEARCH_FILTERS[filter] });
    const items = findAll(data.contents, "musicShelfRenderer").flatMap((s) => itemsIn(s.contents));
    return [{ title: "", items }];
  }
  const keys = ["songs", "albums", "artists", "videos", "playlists"] as const;
  const titles = ["Lagu", "Album", "Artis", "Video musik", "Playlist"];
  const settled = await Promise.allSettled(keys.map((k) => search(query, k)));
  if (settled.every((s) => s.status === "rejected")) throw new Error("Pencarian InnerTube gagal");
  return settled.flatMap((s, i) =>
    s.status === "fulfilled" && s.value[0].items.length ? [{ title: titles[i], items: s.value[0].items.slice(0, i === 0 ? 8 : 6) }] : [],
  );
}

export async function suggestions(query: string): Promise<string[]> {
  const data = await innertube("music/get_search_suggestions", { input: query });
  return findAll(data.contents, "searchSuggestionRenderer").map((s) => textOf(s.suggestion)).filter(Boolean).slice(0, 7);
}

export async function home(): Promise<Shelf[]> {
  const first = await innertube("browse", { browseId: "FEmusic_home" });
  const shelves = shelvesOf(first);
  const token = findAll(first, "nextContinuationData")[0]?.continuation;
  if (token) {
    try {
      const res = await fetch(`https://music.youtube.com/youtubei/v1/browse?ctoken=${token}&continuation=${token}&type=next&prettyPrint=false`, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": WEB_UA, origin: "https://music.youtube.com" },
        body: JSON.stringify({ context: { client: { ...WEB_REMIX, hl: "en", gl: "ID" } } }),
        signal: AbortSignal.timeout(7000),
      });
      const more = await res.json();
      shelves.push(...shelvesOf({ contents: { sectionListRenderer: { contents: more.continuationContents?.sectionListContinuation?.contents ?? [] } } }));
    } catch {
      /* the first page is enough */
    }
  }
  // Anonymous home can be thin: top it up with charts and new releases.
  if (shelves.length < 4) {
    const extra = await Promise.allSettled([innertube("browse", { browseId: "FEmusic_charts" }), innertube("browse", { browseId: "FEmusic_new_releases" })]);
    for (const e of extra) if (e.status === "fulfilled") shelves.push(...shelvesOf(e.value));
  }
  return shelves;
}

export async function browse(browseId: string): Promise<Page> {
  const data = await innertube("browse", { browseId });
  const header =
    findAll(data, "musicResponsiveHeaderRenderer")[0] ??
    data.header?.musicImmersiveHeaderRenderer ??
    data.header?.musicVisualHeaderRenderer ??
    data.header?.musicDetailHeaderRenderer ??
    {};
  const title = textOf(header.title);
  const artist = textOf(header.straplineTextOne);
  const cover = bestThumb(header.thumbnail ?? header.foregroundThumbnail) || bestThumb(data.background);
  const isAlbum = browseId.startsWith("MPRE");
  const shelves = shelvesOf(data, isAlbum ? cover : "", isAlbum ? artist : "");
  if (isAlbum) for (const s of shelves) for (const i of s.items) if (i.type === "song" || i.type === "video") i.album = title;
  return { title, subtitle: [artist, textOf(header.subtitle)].filter(Boolean).join(" • "), cover, shelves };
}

/** Radio queue ("up next") for a video, exactly what YouTube Music autoplays. */
export async function radio(videoId: string): Promise<Item[]> {
  const data = await innertube("next", { videoId, playlistId: `RDAMVM${videoId}`, isAudioOnly: true });
  const panels = findAll(data.contents, "playlistPanelVideoRenderer");
  const seen = new Set<string>();
  return panels.flatMap((p) => {
    if (!p.videoId || seen.has(p.videoId)) return [];
    seen.add(p.videoId);
    const meta = describe(runsOf(p.longBylineText));
    return [{
      type: "song" as const,
      id: p.videoId,
      title: textOf(p.title),
      subtitle: meta.subtitle,
      artist: meta.artist,
      album: meta.album,
      duration: seconds(textOf(p.lengthText)),
      cover: bestThumb(p.thumbnail),
    }];
  });
}

export interface YtLyrics {
  timed?: { text: string; start: number; end: number }[];
  plain?: string;
}

export async function ytLyrics(videoId: string): Promise<YtLyrics | null> {
  const next = await innertube("next", { videoId, isAudioOnly: true });
  const id = findAll(next, "browseEndpoint").map((b) => b.browseId as string).find((b) => b?.startsWith("MPLY"));
  if (!id) return null;
  const mobile = await innertube("browse", { browseId: id }, { clientName: "ANDROID_MUSIC", clientVersion: "7.27.52", androidSdkVersion: 30 }).catch(() => null);
  const timed = mobile ? (findAll(mobile, "timedLyricsData")[0] as Json[] | undefined) : undefined;
  if (timed?.length) {
    return {
      timed: timed.map((t) => ({
        text: t.lyricLine,
        start: Number(t.cueRange?.startTimeMilliseconds ?? 0) / 1000,
        end: Number(t.cueRange?.endTimeMilliseconds ?? 0) / 1000,
      })),
    };
  }
  const web = await innertube("browse", { browseId: id });
  const plain = textOf(findAll(web, "musicDescriptionShelfRenderer")[0]?.description);
  return plain ? { plain } : null;
}
