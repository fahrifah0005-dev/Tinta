"use client";
import type { AppState, Controller } from "@/client/controller";
import { t } from "@/i18n/id";
import type { LyricsDoc } from "@/engine/lyrics/parse";
import { MinusIcon, PlusIcon, RefreshIcon, TextSizeIcon } from "./icons";
import { Lyrics } from "./Lyrics";
import { Sheet } from "./ui/Sheet";

function tierLabel(doc: LyricsDoc): string {
  if (doc.sync === "word") return t.lyrics.tier.word;
  if (doc.sync === "line-estimated") return t.lyrics.tier.estimated;
  if (doc.sync === "static") return t.lyrics.tier.plain;
  return t.lyrics.tier.line;
}

export function LyricsPane({ controller, state, onOpenSettings }: { controller: Controller; state: AppState; onOpenSettings: () => void }) {
  const candidate = state.lyrics[state.lyricsIndex];
  const track = state.queue[state.index];
  const estimated = candidate?.doc.sync === "line-estimated";
  return (
    <div className="lyrics-pane" role="region" aria-label={t.lyrics.region} aria-busy={state.lyricsLoading}>
      {candidate ? (
        <Lyrics key={`${track?.id}-${candidate.provider}-${state.lyricsIndex}-${candidate.doc.lines.length}`} controller={controller} doc={candidate.doc} />
      ) : state.lyricsLoading ? (
        <div className="lyrics-state" role="status">
          <div className="skeleton-lines" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <p>{t.lyrics.searching}</p>
        </div>
      ) : (
        <div className="lyrics-state" role="status">
          <p className="lyrics-state-title">{track ? t.lyrics.missing : t.lyrics.idle}</p>
          {track && (
            <>
              <p className="lyrics-state-hint">{t.lyrics.missingHint}</p>
              {!track.localUrl && (
                <button className="btn" onClick={() => controller.reloadLyrics()}>
                  <RefreshIcon /> {t.lyrics.retry}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {estimated && (
        <span className="badge-floating" title={t.lyrics.tier.estimated}>
          {t.lyrics.estimatedBadge}
        </span>
      )}
      {track && (state.lyrics.length > 0 || !state.lyricsLoading) && (
        <button className="icon-btn lyrics-gear" onClick={onOpenSettings} aria-label={t.lyrics.settings} title={t.lyrics.settings}>
          <TextSizeIcon />
        </button>
      )}
    </div>
  );
}

export function LyricsSheet({ controller, state, onClose }: { controller: Controller; state: AppState; onClose: () => void }) {
  const offset = state.lyricsOffset;
  const shown = `${offset > 0 ? "+" : offset < 0 ? "−" : ""}${Math.abs(offset).toFixed(1).replace(".", ",")} dtk`;
  const track = state.queue[state.index];
  return (
    <Sheet title={t.lyrics.sheetTitle} onClose={onClose}>
      <section className="field-group" aria-labelledby="lyr-src">
        <h3 id="lyr-src">{t.lyrics.source}</h3>
        {state.lyrics.length === 0 ? (
          <p className="muted">{state.lyricsLoading ? t.lyrics.searching : t.lyrics.missing}</p>
        ) : (
          <ul className="choice-list" role="radiogroup" aria-labelledby="lyr-src">
            {state.lyrics.map((c, i) => (
              <li key={`${c.provider}-${i}`}>
                <button role="radio" aria-checked={i === state.lyricsIndex} className="choice" onClick={() => controller.chooseLyrics(i)}>
                  <span className="choice-main">{c.provider}</span>
                  <span className="choice-sub">
                    {tierLabel(c.doc)}
                    {c.note ? ` · ${c.note === "timing AI" ? t.lyrics.aiTiming : c.note}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {track && !track.localUrl && (
          <button className="btn" onClick={() => controller.reloadLyrics()} disabled={state.lyricsLoading}>
            <RefreshIcon /> {t.lyrics.retry}
          </button>
        )}
      </section>

      <section className="field-group" aria-labelledby="lyr-off">
        <h3 id="lyr-off">{t.lyrics.offset}</h3>
        <div className="stepper">
          <button className="icon-btn" onClick={() => controller.nudgeLyrics(-0.1)} aria-label={t.lyrics.offsetLater}>
            <MinusIcon />
          </button>
          <output aria-live="polite">{shown}</output>
          <button className="icon-btn" onClick={() => controller.nudgeLyrics(0.1)} aria-label={t.lyrics.offsetEarlier}>
            <PlusIcon />
          </button>
          <button className="btn quiet" onClick={() => controller.nudgeLyrics(0)} disabled={offset === 0}>
            {t.lyrics.offsetReset}
          </button>
        </div>
        <p className="muted">{t.lyrics.offsetHint}</p>
      </section>
    </Sheet>
  );
}
