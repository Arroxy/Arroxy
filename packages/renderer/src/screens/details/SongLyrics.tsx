import { useEffect, useId, useState } from "react";
import { lyricsFrom } from "@arroxy/client/lyrics";
import { codeKey } from "@arroxy/client/text";
import { ActionIcon } from "@/components/action-icon";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { type Lyrics, useResultNow, useStoreNow } from "@/store";
import { useAct, useActionText } from "@/view/action";

// The lines a song's words start with, before all of them are asked for.
const FIRST = 6;
const codes = ["get_lyrics", "look_again", "remove_lyrics"];

/**
 * What Arroxy knows of a song's lyrics: its words, each line with its time
 * where it has one, and where they came from; or, in one quiet line, why it
 * has none. Nothing for a download whose lyrics were never looked up, whose
 * menu offers it.
 */
export function SongLyrics({ result }: { result: string }) {
  const x = useText();
  const now = useStoreNow();
  const run = useAct();
  const label = useActionText();
  const heading = useId();
  const record = useResultNow(result);
  const of = record?.lyrics;
  const has = of?.state === "timed" || of?.state === "plain";
  // Null once read and not there.
  const [words, setWords] = useState<Lyrics | null>();
  const [all, setAll] = useState(false);
  // Read again when a look-up changed them, or the song's files did.
  const seen = has ? record?.revision : undefined;
  useEffect(() => {
    if (seen === undefined) return;
    let live = true;
    now()
      .getLyrics(result)
      .then(
        (l) => live && setWords(l ?? null),
        () => live && setWords(null),
      );
    return () => {
      live = false;
    };
  }, [now, result, seen]);
  if (of === undefined) return null;
  const lines = has ? (words?.lines ?? []) : [];
  const shown = all ? lines : lines.slice(0, FIRST);
  const state = x.t(codeKey("value", `LyricsState.${of.state}`), { defaultValue: of.state });
  const actions = (record?.actions ?? []).filter((a) => codes.includes(a.code));
  return (
    <section
      aria-labelledby={heading}
      className="flex flex-col gap-2 rounded-lg border p-3 text-sm"
    >
      <div>
        <h3 id={heading} className="font-medium">
          {x.t("details.lyrics.title")}
        </h3>
        <p className="text-xs text-muted-foreground">
          {has
            ? x.t("details.lyrics.from", {
                state,
                source: lyricsFrom(of.source, x.name.site(record?.item?.site ?? "")),
              })
            : state}
        </p>
      </div>
      {has && words === null ? (
        <p className="text-xs text-muted-foreground">{x.t("details.lyrics.gone")}</p>
      ) : null}
      {shown.length > 0 ? (
        <ol className="flex flex-col gap-0.5 select-text">
          {shown.map((l, i) => (
            // oxlint-disable-next-line react/no-array-index-key -- a song repeats its lines
            <li key={i} className="flex gap-3">
              {l.at === undefined ? null : (
                <span className="w-10 shrink-0 text-end text-xs leading-5 text-muted-foreground tabular-nums">
                  {x.length(l.at)}
                </span>
              )}
              <bdi className="min-h-[1lh] min-w-0 break-words">{l.text}</bdi>
            </li>
          ))}
        </ol>
      ) : null}
      {lines.length > FIRST ? (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all
            ? x.t("details.lyrics.showLess")
            : x.t("details.lyrics.showAll", { count: lines.length })}
        </Button>
      ) : null}
      {actions.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {actions.map((a) => (
            <Button
              key={a.code}
              size="xs"
              variant="outline"
              disabled={a.unavailable !== undefined}
              onClick={() => void run(a)}
            >
              <ActionIcon code={a.code} />
              {label(a)}
            </Button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
