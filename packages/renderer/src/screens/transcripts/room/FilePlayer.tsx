// A file's player by itself, as in a thing's details in the Library: the same
// video and controls as on Transcripts, without the text.  While another file
// plays, this one waits under its picture, and Play puts it in the other's place.
import { useEffect, useMemo } from "react";
import { PictureInPicture2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { Picture } from "@/screens/library/bits";
import { type Passage, useRead } from "@/store";
import { type Place, putStands, useStands } from "./places";
import type { Line } from "./player";
import { nameOf, type Playing, takesFocus, usePlayingOf, useWentOn } from "./playing";
import { type Kept, type OpenFile, PlayedCtx, usePlayer } from "./room";
import { Video } from "./Video";

/** `className`: how large it is; `list`: what it is played in, whose next part follows it. */
export function FilePlayer({
  file,
  list,
  className,
}: {
  file: OpenFile;
  list?: { readonly site: string; readonly id: string } | undefined;
  className?: string;
}) {
  const narrow = useIsMobile();
  const { playing, out, start } = usePlayingOf(file, { list, away: useStands(narrow) !== "side" });
  return playing === undefined ? (
    <Waits file={file} start={start} className={className ?? ""} />
  ) : out ? (
    <Elsewhere file={file} className={className ?? ""} />
  ) : (
    <Shown key={playing.name} file={file} playing={playing} className={className ?? ""} />
  );
}

function Waits({
  file,
  start,
  className,
}: {
  file: OpenFile;
  start: () => void;
  className: string;
}) {
  const x = useText();
  return (
    <div className={cn("relative grid place-items-center", className)}>
      <Picture item={file.item} chip={undefined} className="absolute inset-0 size-full" />
      <Button
        size="icon"
        variant="ghost"
        aria-label={x.t("playing.playIt", { title: file.title })}
        className="relative size-14 rounded-full bg-black/70 text-white hover:bg-primary hover:text-primary-foreground [&_svg]:size-6"
        onClick={start}
      >
        <Play aria-hidden className="fill-current" />
      </Button>
    </div>
  );
}

/** It plays where the person put it: its place here, and the way back to it. */
function Elsewhere({ file, className }: { file: OpenFile; className: string }) {
  const x = useText();
  return (
    <div className={cn("relative grid place-items-center", className)}>
      <Picture
        item={file.item}
        chip={undefined}
        className="absolute inset-0 size-full opacity-40"
      />
      <Button
        size="sm"
        variant="outline"
        className="relative bg-background"
        onClick={() => {
          takesFocus.set(nameOf(file.of));
          putStands("side");
        }}
      >
        <PictureInPicture2 aria-hidden />
        {x.t("playing.bringBack")}
      </Button>
    </div>
  );
}

const noLines: ReadonlyArray<Line> = [];
/** What is said in the file, line by line, where it has a transcript in its own language: the subtitles on its picture. `text`: this one of its transcripts instead. */
export function useLines(
  file: OpenFile,
  text: Kept | undefined = file.texts.find((t) => t.current && t.source !== "translated"),
): ReadonlyArray<Line> {
  const says = text !== undefined;
  const { records, whole } = useRead<Passage>(
    text && {
      _tag: "passage",
      where: {
        result: [file.of.id],
        lines: true,
        ...(text.current && text.source !== "translated"
          ? {}
          : {
              transcript: {
                source: text.source,
                ...(text.language === undefined ? {} : { language: text.language }),
              },
            }),
      },
    },
    file.revision,
  );
  return useMemo(
    () => (says && whole ? (records ?? []).flatMap((p) => p.lines ?? noLines) : noLines),
    [says, whole, records],
  );
}

function Shown({
  file,
  playing,
  className,
}: {
  file: OpenFile;
  playing: Playing;
  className: string;
}) {
  const x = useText();
  const { player } = playing;
  const [wentOn] = useWentOn(playing);
  const { playing: plays, stage } = usePlayer(player, player.state);
  const lines = useLines(file);
  useEffect(() => player.goBy(lines), [player, lines]);
  const narrow = useIsMobile();
  const played = useMemo(
    () => ({
      file,
      player,
      lines,
      keyless: true,
      stand: {
        at: "side" as const,
        put: (to: Place) => {
          playing.begun.set(true);
          if (to === "large") takesFocus.set(playing.name);
          putStands(to);
        },
      },
    }),
    [file, player, lines, playing],
  );
  return (
    <PlayedCtx.Provider value={played}>
      <div className={cn("relative bg-black", className)}>
        <Video narrow={narrow} className="size-full" />
        {wentOn !== undefined && !plays && stage === "ready" ? (
          <span className="pointer-events-none absolute start-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-xs text-white">
            {x.t("text.wentOn", { time: x.moment(wentOn) })}
          </span>
        ) : null}
      </div>
    </PlayedCtx.Provider>
  );
}
