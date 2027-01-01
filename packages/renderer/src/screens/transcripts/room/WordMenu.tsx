// What can be done with a pressed word, or with its whole line.
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  MessageCircleQuestion,
  Play,
  Repeat,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { useGoesTo } from "../ask/asking";
import { SaveNote } from "../notes/SaveNote";
import { type Spot, textOf, useRoom } from "./room";
import { piecesOf } from "./words";

/** Stands at the pressed word (`[data-line]` and `[data-from]`), which it leaves the focus to as it closes. */
export function WordMenu({
  spot,
  put,
  back,
}: {
  spot: Spot;
  put: (to: Spot | undefined) => void;
  /** Where the keyboard goes on as it closes. */
  back: () => HTMLElement | null;
}) {
  const x = useText();
  const room = useRoom();
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [spot]);
  const line = room.lines[spot.line];
  const words = piecesOf(line?.text ?? "", room.shown.language).filter((p) => p.word);
  // The word the line was opened at, which the way back from the whole line leads to.
  const [last, setLast] = useState(spot.word ?? words[0]);
  useEffect(() => {
    if (spot.word !== undefined) setLast(spot.word);
  }, [spot.word]);
  const n = words.findIndex((w) => w.from === last?.from);
  const move = (by: -1 | 1) => {
    const to = words[n + by];
    if (to) put({ line: spot.line, word: { from: to.from, to: to.to } });
  };
  const close = () => put(undefined);
  const { explain } = room;
  const goesTo = useGoesTo();
  // What explains takes the focus.
  const explains = useRef(false);
  const said = last && textOf(room, { line: spot.line, word: last });
  return (
    <Popover open onOpenChange={(on) => (on ? undefined : close())}>
      <PopoverContent
        aria-label={x.t("text.menu")}
        anchor={() =>
          document.querySelector(
            `[data-line="${spot.line}"]${spot.word === undefined ? "" : ` [data-from="${spot.word.from}"]`}`,
          )
        }
        finalFocus={() => (explains.current ? false : back())}
        align="start"
        sideOffset={6}
        className="w-auto max-w-[calc(100vw-2rem)] gap-1 p-1.5"
      >
        {said === undefined ? null : (
          <span className="flex items-center gap-1">
            <ToggleGroup
              variant="outline"
              size="sm"
              aria-label={x.t("text.what")}
              value={[spot.word === undefined ? "line" : "word"]}
              onValueChange={([to]) => {
                if (to === "line") put({ line: spot.line });
                else if (to === "word" && last)
                  put({ line: spot.line, word: { from: last.from, to: last.to } });
              }}
            >
              <ToggleGroupItem value="word">
                <span dir="auto" className="max-w-40 truncate">
                  {said}
                </span>
              </ToggleGroupItem>
              <ToggleGroupItem value="line">{x.t("text.wholeLine")}</ToggleGroupItem>
            </ToggleGroup>
            {spot.word === undefined ? null : (
              <>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={x.t("text.wordBefore")}
                  disabled={n <= 0}
                  onClick={() => move(-1)}
                >
                  <ChevronLeft aria-hidden className="rtl:-scale-x-100" />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={x.t("text.wordAfter")}
                  disabled={n >= words.length - 1}
                  onClick={() => move(1)}
                >
                  <ChevronRight aria-hidden className="rtl:-scale-x-100" />
                </Button>
              </>
            )}
          </span>
        )}
        <div className="flex flex-wrap items-center gap-0.5">
          {line === undefined ? null : (
            <Button
              size="sm"
              variant="ghost"
              className="tabular-nums"
              aria-label={x.t("text.playFrom", { time: x.moment(line.at) })}
              title={x.t("text.playFrom", { time: x.moment(line.at) })}
              onClick={() => {
                room.playFrom(line.at);
                close();
              }}
            >
              <Play aria-hidden />
              {x.moment(line.at)}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => room.player.say(spot.line)}>
            <Repeat aria-hidden />
            {x.t("text.playAgain")}
          </Button>
          {explain === undefined ? null : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                explains.current = true;
                explain(spot);
                close();
              }}
            >
              <MessageCircleQuestion aria-hidden />
              {x.t("text.explain")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void navigator.clipboard?.writeText(textOf(room, spot)).then(
                () => setCopied(true),
                () => {},
              )
            }
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            <span aria-live="polite">{x.t(copied ? "text.copied" : "text.copy")}</span>
          </Button>
          <SaveNote spot={spot} done={close} />
        </div>
        {explain === undefined || goesTo === undefined ? null : (
          <p className="max-w-80 px-2 pb-0.5 text-xs text-muted-foreground">{goesTo}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
