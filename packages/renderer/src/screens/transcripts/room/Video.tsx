// The video of an open text, in whichever place it stands, with its controls:
// play, line by line, where it is, speed, sound, the words on the picture,
// where it stands and full screen.  The element is the player's own and moves
// between the places, so it plays on.
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  AudioLines,
  FileQuestion,
  Maximize,
  Minimize,
  MoveDiagonal,
  PanelBottom,
  PanelRightOpen,
  PictureInPicture2,
  Play,
  X,
} from "lucide-react";
import { Hinted } from "@/components/hint";
import { PortalContainer } from "@/components/portal-container";
import { usePicture } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { focusFromNowhere } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { ComingHere, pill } from "@/screens/coming/ComingHere";
import { NoteDots, NoteOnPicture, NoteSign, startNote } from "@/screens/playing/Notes";
import { useAct, useActionText } from "@/view/action";
import {
  BUTTON,
  Clock,
  Control,
  More,
  onPicture,
  type Part,
  PartOf,
  PlayButton,
  Seek,
  Skip,
  skipTakesFocus,
  useFits,
  useInList,
} from "./Controls";
import { fullGround, toggleFull, useFull } from "./full";
import { usePlayerKeys } from "./keys";
import { putVideo, useVideoPlace, useWords } from "./places";
import { nameOf, takesFocus, usePlayingNow, useUpNext } from "./playing";
import { offered, usePlayer, usePlayed } from "./room";
import { Subtitles, SubtitleSettings } from "./Subtitles";

/** The player's element, put wherever this stands. */
function Element({ className, onClick }: { className?: string; onClick?: () => void }) {
  const { player } = usePlayed();
  const put = useCallback(
    (el: HTMLSpanElement | null) => (el === null ? undefined : player.standIn(el)),
    [player],
  );
  return <span ref={put} className={className} onClick={onClick} />;
}

/** Why it can't be played here, and what can be done instead; its text is there all the same. */
function Cannot({ className }: { className?: string | undefined }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const { file, player } = usePlayed();
  // A file moved since its record was read is found gone only as it is played.
  const { lost } = usePlayer(player, player.state);
  const state = lost ?? file.state;
  const there = state === "present";
  const open = offered(file, "open_file");
  const find = offered(file, "find_it") ?? offered(file, "pick_result_file");
  const does = there ? open : find;
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 bg-muted p-4 text-center",
        className,
      )}
    >
      <FileQuestion aria-hidden className="size-7 stroke-1 text-muted-foreground" />
      <p className="text-sm font-medium">
        {x.t(there ? "text.cant" : state === "offline" ? "text.offline" : "text.gone")}
      </p>
      {file.texts.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">{x.t("text.cantHint")}</p>
      )}
      {does === undefined ? null : (
        <Button size="sm" variant="outline" onClick={() => void act(does)}>
          {there ? x.t("text.openElsewhere") : label(does)}
        </Button>
      )}
      {there ? (
        <ComingHere id="everyFormat">
          <span className={pill}>
            <Play aria-hidden />
            {x.t("text.playHere")}
          </span>
        </ComingHere>
      ) : null}
    </div>
  );
}

/** That it plays without its sound, and where it plays with it. */
function Unheard({ className }: { className?: string }) {
  const x = useText();
  const act = useAct();
  const { file, player } = usePlayed();
  const { silent } = usePlayer(player, player.state);
  const open = offered(file, "open_file");
  return silent && file.sounds ? (
    <p
      role="status"
      className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-xs", className)}
    >
      {x.t("text.unheard")}
      {open === undefined ? null : (
        <Button size="xs" variant="outline" onClick={() => void act(open)}>
          {x.t("text.openElsewhere")}
        </Button>
      )}
    </p>
  ) : null;
}

/** How long it stands on the picture what a key changed. */
const SAYS_MS = 900;
/** Says on the picture, for a moment, what a key changed: the controls may be far from the eye, or behind More. */
function useSays() {
  const [what, setWhat] = useState<{ readonly said: string }>();
  useEffect(() => {
    if (what === undefined) return;
    const gone = setTimeout(() => setWhat(undefined), SAYS_MS);
    return () => clearTimeout(gone);
  }, [what]);
  const says = useCallback((said: string) => setWhat({ said }), []);
  return { what: what?.said, says };
}

// Whether the focus was on the picture that just went, as the next part comes in its place.
let hadFocus = false;
/**
 * Gives the picture the focus once the person asked for what it plays, so that
 * its keys work at once: on the row they pressed, the list would take them.
 */
function useFocusAsked(frame: RefObject<HTMLElement | null>, name: string, floats: boolean) {
  const asked = takesFocus.use() === name && !floats;
  useEffect(() => {
    if (!asked) return;
    takesFocus.set(undefined);
    frame.current?.focus({ preventScroll: true });
  }, [asked, name, frame]);
  useLayoutEffect(() => {
    const el = frame.current;
    if (hadFocus && !floats && !skipTakesFocus()) focusFromNowhere(() => frame.current);
    hadFocus = false;
    return () => void (hadFocus = el?.contains(document.activeElement) === true);
  }, [frame, floats]);
}

/** The video with its controls on the picture, which fills the screen once the person asks for that. */
export function Video({ narrow = false, className }: { narrow?: boolean; className?: string }) {
  const { player } = usePlayed();
  const { stage } = usePlayer(player, player.state);
  const full = useFull(stage !== "cant");
  if (stage === "cant") return <Cannot className={className} />;
  const picture = <Framed narrow={narrow} full={full} className={full ? "size-full" : className} />;
  return full ? createPortal(picture, fullGround()) : picture;
}

function Framed({
  narrow,
  full,
  className,
}: {
  narrow: boolean;
  full: boolean;
  className: string | undefined;
}) {
  const x = useText();
  const { player, lines, file, alone, keyless } = usePlayed();
  const floats = alone !== undefined && alone.place !== "large";
  const { stage, pictured, length } = usePlayer(player, player.state);
  // What a note is written on: the file this window plays, not a site's video.
  const { playing } = usePlayingNow();
  const its = playing?.player === player ? playing : undefined;
  const poster = usePicture(file.item);
  const words = useWords(keyless === true);
  const said = lines.length > 0;
  const frame = useRef<HTMLDivElement>(null);
  useFocusAsked(frame, nameOf(file.of), floats);
  useEffect(() => {
    // Its space bar plays, whatever had the focus under it.
    if (full) frame.current?.focus({ preventScroll: true });
  }, [full]);
  const { what, says } = useSays();
  usePlayerKeys({ says, full: toggleFull, words: said ? () => words[1](!words[0]) : undefined });
  const inList = useInList();
  const row = useRef<HTMLDivElement>(null);
  const parts = useMemo(
    (): ReadonlyArray<Part> => [
      ...(said ? (["words"] as const) : []),
      "speed",
      "jumps",
      ...(inList ? (["skips"] as const) : []),
      "mute",
      ...(full ? [] : (["place"] as const)),
      ...(said ? (["lines"] as const) : []),
      "volume",
      "clock",
    ],
    [said, inList, full],
  );
  // Play, a note, More and full screen always stand there.
  const fits = useFits(row, (its === undefined ? 3 : 4) * BUTTON, parts);
  const [settles, setSettles] = useState(false);
  const part = (p: Exclude<Part, "clock">) =>
    fits.has(p) ? <PartOf part={p} picture narrow={narrow} words={words} /> : null;
  const clock = fits.has("clock");
  return (
    <PortalContainer.Provider value={full ? fullGround() : null}>
      <div
        ref={frame}
        role="group"
        aria-label={x.t("explore.watch.player")}
        data-player=""
        tabIndex={-1}
        className={cn(
          "@container/video group/frame relative overflow-hidden bg-black outline-none",
          className,
        )}
      >
        <Element className="absolute inset-0" onClick={player.toggle} />
        {pictured && stage !== "idle" ? null : poster ? (
          <img
            src={poster}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 size-full object-contain"
          />
        ) : (
          <AudioLines
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/3 mx-auto size-12 stroke-1 text-white/60"
          />
        )}
        {stage === "loading" ? (
          <span className="pointer-events-none absolute inset-0 grid place-items-center text-white">
            <Spinner className="size-6" />
          </span>
        ) : null}
        <Unheard className="absolute inset-x-0 top-0 bg-background" />
        {said && words[0] ? <Subtitles sample={settles} /> : null}
        <p role="status" className="pointer-events-none absolute inset-x-0 top-[12%] text-center">
          {what === undefined ? null : (
            <span className="rounded-md bg-black/75 px-3 py-1.5 text-sm font-medium text-white tabular-nums">
              {what}
            </span>
          )}
        </p>
        <ComesNext />
        {its === undefined ? null : <NoteOnPicture full={full} />}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 z-20 ring-2 ring-ring ring-inset hidden group-focus-visible/frame:block"
        />
        <div className="absolute inset-x-0 bottom-0 flex flex-col bg-linear-to-t from-black/90 to-black/0 px-2 pt-6 pb-1.5 text-white">
          <span className="flex items-center gap-2 px-1">
            {clock ? null : <Clock part="now" />}
            <span className="relative flex min-w-0 flex-1">
              <Seek picture />
              {its === undefined ? null : <NoteDots item={file.item} length={length * 1000} />}
            </span>
            {clock ? null : <Clock part="length" />}
          </span>
          <div ref={row} className="flex items-center gap-0.5">
            {fits.has("skips") ? <Skip way="before" className={onPicture} /> : null}
            <PlayButton className={onPicture} />
            {fits.has("skips") ? <Skip way="next" className={onPicture} /> : null}
            {part("jumps")}
            {part("lines")}
            {part("mute")}
            {part("volume")}
            {clock ? (
              <span className="ms-1">
                <Clock part="both" />
              </span>
            ) : null}
            <span className="flex-1" />
            {part("speed")}
            {part("words")}
            <More
              hidden={parts.filter((p) => !fits.has(p))}
              narrow={narrow}
              words={words}
              over={full ? undefined : frame}
              onOpen={setSettles}
              className={onPicture}
            >
              {said ? <SubtitleSettings touched={() => words[1](true)} /> : null}
            </More>
            {its === undefined ? null : (
              <Control
                label={x.t("playing.note")}
                command="play.note"
                className={onPicture}
                onClick={() => startNote(its)}
              >
                <NoteSign aria-hidden />
              </Control>
            )}
            {part("place")}
            <Control
              label={x.t(full ? "explore.watch.fullOff" : "explore.watch.full")}
              command="player.full"
              className={onPicture}
              onClick={toggleFull}
            >
              {full ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
            </Control>
          </div>
        </div>
      </div>
    </PortalContainer.Provider>
  );
}
/** Over a video played to its end: what starts after it, and the ways to start it now or not at all. */
function ComesNext() {
  const x = useText();
  const { playing } = usePlayingNow();
  const { player } = usePlayed();
  const next = useUpNext(playing);
  return next === undefined || playing?.player !== player ? null : (
    <div
      role="status"
      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/80 p-4 text-center text-white"
    >
      <p className="max-w-full truncate text-sm font-medium">
        {x.t("playing.upNext", { title: next.title })}
      </p>
      <span className="flex gap-2">
        <Button size="sm" onClick={next.start}>
          {x.t("playing.startNow")}
        </Button>
        <Button size="sm" variant="ghost" className={onPicture} onClick={next.stop}>
          {x.t("playing.cancel")}
        </Button>
      </span>
    </div>
  );
}

/** The sound alone: a bar along the foot, its picture the way back to the video. */
export function SoundBar({ narrow }: { narrow: boolean }) {
  const x = useText();
  const { player, file, alone, lines } = usePlayed();
  const { stage, pictured } = usePlayer(player, player.state);
  const picture = usePicture(file.item);
  const next = useUpNext(usePlayingNow().playing);
  usePlayerKeys({});
  const inList = useInList();
  const bar = useRef<HTMLDivElement>(null);
  const parts = useMemo(
    (): ReadonlyArray<Part> => [
      ...(inList ? (["skips"] as const) : []),
      "jumps",
      "speed",
      "mute",
      "place",
      ...(lines.length > 0 ? (["lines"] as const) : []),
      "volume",
    ],
    [inList, lines.length],
  );
  const floats = alone && pictured && !narrow;
  // Beside its picture, Play and More: its name, what closes it, and on one line the place in the file.
  const fits = useFits(
    bar,
    (narrow ? 4 : 5.25) +
      2 * BUTTON +
      1 +
      (alone ? (narrow ? 4 : 7) + BUTTON + (floats ? BUTTON : 0) : 0) +
      (narrow ? 0 : 14),
    parts,
  );
  const part = (p: Exclude<Part, "clock">) =>
    fits.has(p) ? <PartOf part={p} narrow={narrow} /> : null;
  if (stage === "cant" && !alone) return <Cannot className="shrink-0 border-t" />;
  return (
    <div
      ref={bar}
      role="group"
      aria-label={x.t("explore.watch.player")}
      data-player=""
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t bg-card px-3 py-1.5"
    >
      <Unheard className="basis-full" />
      <Element className="hidden" />
      <Hinted
        hint={x.t(alone ? "playing.show" : "text.video.show")}
        render={
          <Button
            variant="ghost"
            size="block"
            aria-label={x.t(alone ? "playing.show" : "text.video.show")}
            className={cn(
              "relative shrink-0 overflow-hidden rounded-md bg-muted p-0",
              narrow ? "h-8 w-14" : "h-11 w-19",
            )}
            onClick={() => (alone ? alone.show() : putVideo({ place: "side" }))}
          />
        }
      >
        {picture ? (
          <img src={picture} alt="" draggable={false} className="size-full object-cover" />
        ) : (
          <AudioLines aria-hidden className="m-auto text-muted-foreground" />
        )}
      </Hinted>
      {alone ? (
        <span
          className={cn(
            "min-w-0 flex-1 basis-16 truncate text-sm font-medium",
            !narrow && "max-w-60 min-w-24",
          )}
          title={file.title}
        >
          <bdi>{file.title}</bdi>
        </span>
      ) : null}
      <span className="flex items-center gap-0.5">
        {fits.has("skips") ? <Skip way="before" /> : null}
        <PlayButton />
        {fits.has("skips") ? <Skip way="next" /> : null}
        {part("jumps")}
        {part("lines")}
      </span>
      <span
        className={cn("flex min-w-0 flex-1 items-center gap-2", narrow && "order-last basis-full")}
      >
        {stage === "cant" ? (
          <span className="truncate text-xs text-muted-foreground">{x.t("text.cant")}</span>
        ) : next ? (
          <>
            <span className="min-w-0 flex-1 truncate text-xs">
              {x.t("playing.upNext", { title: next.title })}
            </span>
            <Button size="xs" onClick={next.start}>
              {x.t("playing.startNow")}
            </Button>
            <Button size="xs" variant="outline" onClick={next.stop}>
              {x.t("playing.cancel")}
            </Button>
          </>
        ) : (
          <>
            <Clock part="now" />
            <Seek picture={false} />
            <Clock part="length" />
          </>
        )}
      </span>
      {narrow && !alone ? <span className="flex-1" /> : null}
      <span className="flex items-center gap-0.5">
        {part("speed")}
        {part("mute")}
        {part("volume")}
        <More hidden={parts.filter((p) => !fits.has(p))} narrow={narrow} />
        {part("place")}
        {floats ? (
          <Control label={x.t("playing.float")} onClick={() => alone.put("float")}>
            <PictureInPicture2 aria-hidden />
          </Control>
        ) : null}
        {alone ? (
          <Control label={x.t("playing.close")} onClick={alone.stop}>
            <X aria-hidden />
          </Control>
        ) : null}
      </span>
    </div>
  );
}

const LEAST = 240;
/** The video over the text: dragged by its picture, larger by its corner, or both by the corner's arrow keys. */
export function Floating() {
  const x = useText();
  const { float } = useVideoPlace();
  const { alone } = usePlayed();
  const box = useRef<HTMLDivElement>(null);
  const put = (to: Partial<typeof float>) => {
    const room = box.current?.offsetParent;
    if (!room) return;
    const next = { ...float, ...to };
    const width = Math.max(LEAST, Math.min(next.width, room.clientWidth - 16));
    const fits = (v: number, most: number) => Math.max(8, Math.min(v, Math.max(8, most - 8)));
    putVideo({
      float: {
        width,
        end: fits(next.end, room.clientWidth - width),
        bottom: fits(next.bottom, room.clientHeight - (width * 9) / 16),
      },
    });
  };
  // Follows the pointer from a press until it is let go: `to` gets how far it has come.
  const follow = (e: PointerEvent<HTMLElement>, to: (dx: number, dy: number) => void) => {
    const [x0, y0] = [e.clientX, e.clientY];
    const way = getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1;
    const ended = new AbortController();
    const { signal } = ended;
    addEventListener("pointermove", (m) => to((m.clientX - x0) * way, m.clientY - y0), { signal });
    for (const end of ["pointerup", "pointercancel"])
      addEventListener(end, () => ended.abort(), { signal });
  };
  const carry = (e: PointerEvent<HTMLElement>) => {
    // Its panel and menus stand elsewhere on the page, though their presses come here too.
    if (e.button !== 0 || !e.currentTarget.contains(e.target as Node)) return;
    if (
      (e.target as Element).closest(
        "button, label, textarea, [data-slot=slider], [data-slot=slider-control]",
      )
    )
      return;
    follow(e, (dx, dy) => put({ end: float.end - dx, bottom: float.bottom - dy }));
  };
  const keys = (e: KeyboardEvent) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (by === undefined) return;
    e.preventDefault();
    const [dx, dy] = [by[0]! * 24, by[1]! * 24];
    put(
      e.shiftKey
        ? { width: float.width - dx - dy }
        : { end: float.end - dx, bottom: float.bottom - dy },
    );
  };
  return (
    <div
      ref={box}
      onPointerDown={carry}
      className="absolute z-20 max-w-[calc(100%-1rem)] cursor-move touch-none overflow-hidden rounded-[10px] border shadow-2xl"
      style={{ insetInlineEnd: float.end, bottom: float.bottom, width: float.width }}
    >
      <Video className="aspect-video w-full" />
      <Hinted
        hint={x.t("text.video.size")}
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("text.video.size")}
            className={cn("absolute start-1 top-1 cursor-nwse-resize", onPicture)}
            onKeyDown={keys}
            onPointerDown={(e: PointerEvent<HTMLElement>) =>
              follow(e, (dx) => put({ width: float.width - dx }))
            }
          />
        }
      >
        <MoveDiagonal aria-hidden className="ltr:-scale-x-100" />
      </Hinted>
      <span className="absolute end-1 top-1 flex">
        {alone ? (
          <Control label={x.t("playing.show")} className={onPicture} onClick={alone.show}>
            <PanelRightOpen aria-hidden className="rtl:-scale-x-100" />
          </Control>
        ) : null}
        <Control
          label={x.t("text.video.sound")}
          className={onPicture}
          onClick={() => (alone ? alone.put("sound") : putVideo({ place: "sound" }))}
        >
          {alone ? <PanelBottom aria-hidden /> : <X aria-hidden />}
        </Control>
        {alone ? (
          <Control label={x.t("playing.close")} className={onPicture} onClick={alone.stop}>
            <X aria-hidden />
          </Control>
        ) : null}
      </span>
    </div>
  );
}
