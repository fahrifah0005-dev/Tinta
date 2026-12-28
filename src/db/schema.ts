import { index, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

/** Lyrics found by the providers, so a replay is instant and community APIs are not hammered. */
export const lyricsCache = pgTable("lyrics_cache", {
  videoId: text("video_id").primaryKey(),
  data: jsonb("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Likes and listening history per anonymous browser (cookie id). */
export const libraryItems = pgTable(
  "library_items",
  {
    clientId: text("client_id").notNull(),
    kind: text("kind").notNull(),
    videoId: text("video_id").notNull(),
    track: jsonb("track").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.kind, t.videoId] }), index("library_recent").on(t.clientId, t.kind, t.updatedAt)],
);
