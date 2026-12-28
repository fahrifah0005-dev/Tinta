import type { LyricsDoc } from "@/engine/lyrics/parse";

export type ItemType = "song" | "video" | "album" | "playlist" | "artist";

export interface Item {
  type: ItemType;
  /** videoId for songs/videos, browseId for everything else. */
  id: string;
  title: string;
  subtitle: string;
  artist: string;
  album?: string;
  duration?: number;
  cover: string;
  explicit?: boolean;
}

export interface Shelf {
  title: string;
  items: Item[];
}

export interface Page {
  title: string;
  subtitle: string;
  cover: string;
  shelves: Shelf[];
}

export interface LyricsCandidate {
  provider: string;
  doc: LyricsDoc;
  /** Human-readable origin note, e.g. "AI-timed". */
  note?: string;
  score: number;
}
