// The player's controls, each a part that stands on the picture, in the bar at
// the foot or, where those have no room for it, in the small panel behind More,
// so none is ever cut off or out of reach.  `useFits` says which stand where.
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import {
  Captions,
  CaptionsOff,
  ChevronLeft,
  ChevronRight,
  LayoutPanelLeft,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Settings2,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SliderControl, SliderRange, SliderThumb } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { keysOf } from "@/commands/dispatch";
import type { CommandId } from "@/commands/table";
import { useText } from "@/i18n";
import { focusFromNowhere } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { useTextSize } from "@/live/store";
import { SPEEDS, setsVolume } from "./player";
import { PLACES, type Place, putVideo, useVideoPlace } from "./places";
import { useBesides, usePlayingNow } from "./playing";
import { usePlayer, usePlayed } from "./room";
import { hearsSilence } from "./silence";

/** On the picture a control is white on a dark ground, in every theme, as the picture is no surface of the window's. */
export const onPicture =
  "text-white hover:bg-white/20 hover:text-white aria-expanded:bg-white/20 aria-expanded:text-white focus-visible:ring-white";

export function Control({
  label,
  command,
  onClick,
  off = false,
  of,
  className,
  children,
}: {
  label: string;
  command?: CommandId | undefined;
  onClick: () => void;
  /** It does nothing now, and keeps its place and the focus. */
  off?: boolean;
  /** The button itself, for who gives it the focus. */
  of?: RefObject<HTMLButtonElement | null>;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <Hinted
      hint={label}
      {...(command === undefined ? {} : { keys: keysOf(command) })}
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          className={cn(off && "opacity-40", className)}
          disabled={off}
          focusableWhenDisabled
          ref={of}
          onClick={onClick}
        />
      }
    >
      {children}
    </Hinted>
  );
}

function LineKeys({ className }: { className?: string | undefined }) {
  const x = useText();
  const { player, lines, keyless } = usePlayed();
  if (lines.length === 0) return null;
  const its = keyless ? "player" : "text";
  return (
    <span role="group" aria-label={x.t("text.byLine")} className="flex items-center">
      <Control
        label={x.t("command.textBefore")}
        command={`${its}.before`}
        className={className}
        onClick={() => player.step(-1)}
      >
        <ChevronLeft aria-hidden className="rtl:-scale-x-100" />
      </Control>
      <Control
        label={x.t("command.textAgain")}
        command={`${its}.again`}
        className={className}
        onClick={() => player.step(0)}
      >
        <Repeat aria-hidden />
      </Control>
      <Control
        label={x.t("command.textAfter")}
        command={`${its}.after`}
        className={className}
        onClick={() => player.step(1)}
      >
        <ChevronRight aria-hidden className="rtl:-scale-x-100" />
      </Control>
    </span>
  );
}

export function PlayButton({ className }: { className?: string | undefined }) {
  const x = useText();
  const { player, keyless } = usePlayed();
  const { playing } = usePlayer(player, player.state);
  return (
    <Control
      label={x.t(playing ? "explore.watch.pause" : "explore.watch.play")}
      command={keyless ? "player.play" : "text.play"}
      className={className}
      onClick={player.toggle}
    >
      {playing ? (
        <Pause aria-hidden className="fill-current" />
      ) : (
        <Play aria-hidden className="fill-current" />
      )}
    </Control>
  );
}

// Which of the two was pressed last: the part it brings has a player of its own where its details
// show, whose button takes the focus over.
let skipped: "before" | "next" | undefined;
/** Whether one of them is about to take the focus over. */
export const skipTakesFocus = () => skipped !== undefined;
/** Whether what plays here plays from a list. */
export const useInList = (): boolean => {
  const { playing } = usePlayingNow();
  const { player } = usePlayed();
  return useBesides(playing) !== undefined && playing?.player === player;
};
/** Goes to the part before or after this one, where it plays from a list; at the list's ends the button rests. */
export function Skip({
  way,
  className,
}: {
  way: "before" | "next";
  className?: string | undefined;
}) {
  const x = useText();
  const { playing } = usePlayingNow();
  const { player } = usePlayed();
  const besides = useBesides(playing);
  const button = useRef<HTMLButtonElement>(null);
  const there = besides !== undefined && playing?.player === player;
  useEffect(() => {
    if (!there || skipped !== way) return;
    skipped = undefined;
    focusFromNowhere(() => button.current);
  }, [there, way]);
  if (!there) return null;
  const go = besides[way];
  const Sign = way === "before" ? SkipBack : SkipForward;
  return (
    <Control
      label={x.t(`playing.${way}`)}
      command={`play.${way}`}
      className={className}
      off={go === undefined}
      of={button}
      onClick={() => {
        skipped = way;
        go?.(false);
      }}
    >
      <Sign aria-hidden className="fill-current rtl:-scale-x-100" />
    </Control>
  );
}

/** So many seconds back or on, each on its key. */
function Jumps({ className }: { className?: string | undefined }) {
  const x = useText();
  const { player } = usePlayed();
  return (
    <span className="flex items-center gap-0.5">
      {(
        [
          ["playing.backBy", "player.back10", -10, RotateCcw],
          ["playing.onBy", "player.on10", 10, RotateCw],
        ] as const
      ).map(([text, command, by, Sign]) => (
        <Control
          key={by}
          label={x.t(text, { count: 10 })}
          command={command}
          className={className}
          onClick={() => player.jump(by * 1000)}
        >
          <span aria-hidden className="relative grid place-items-center [&>svg]:size-5">
            <Sign className="stroke-[1.75]" />
            <span className="absolute text-[0.5rem] leading-none font-bold tabular-nums">10</span>
          </span>
        </Control>
      ))}
    </span>
  );
}

export function Clock({ part }: { part: "now" | "length" | "both" }) {
  const x = useText();
  const { player } = usePlayed();
  const seconds = usePlayer(player, player.seconds);
  const { length } = usePlayer(player, player.state);
  // At its end it stands at the whole length, as its card says it, whose last second may be a part of one.
  const now = x.length((length > 0 && seconds >= Math.floor(length) ? length : seconds) * 1000);
  const all = x.length(length * 1000);
  return (
    <span className="shrink-0 text-xs whitespace-nowrap tabular-nums">
      {part === "now"
        ? now
        : part === "length"
          ? all
          : x.t("explore.watch.time", { time: now, length: all })}
    </span>
  );
}

export function Seek({ picture }: { picture: boolean }) {
  const x = useText();
  const { player } = usePlayed();
  const seconds = usePlayer(player, player.seconds);
  const { length, stage } = usePlayer(player, player.state);
  // Where a drag has the handle: shown as it moves, sought once, where it is let go.
  const [dragged, setDragged] = useState<number>();
  const max = Math.max(1, Math.floor(length));
  const shown = Math.min(dragged ?? seconds, max);
  return (
    <Line
      picture={picture}
      label={x.t("text.place")}
      valueText={(v) => x.length((v >= max ? Math.max(length, v) : v) * 1000)}
      className="w-full min-w-0 flex-1"
      value={shown}
      min={0}
      max={max}
      step={1}
      disabled={stage !== "ready"}
      onValueChange={(v) => setDragged(v)}
      onValueCommitted={(v) => {
        setDragged(undefined);
        player.seek(v * 1000);
      }}
    />
  );
}

/** What changes how it plays, kept for the list it plays from. */
export const useHow = () => {
  const { player } = usePlayed();
  const { playing } = usePlayingNow();
  return playing?.player === player ? playing : player;
};

function Speed({ className }: { className?: string | undefined }) {
  const x = useText();
  const { player } = usePlayed();
  const how = useHow();
  const { speed } = usePlayer(player, player.state);
  const word = (v: number) => x.t("explore.watch.speedValue", { speed: v });
  const label = x.t("text.speed", { speed: word(speed) });
  return (
    <DropdownMenu>
      <Hinted
        hint={label}
        keys={[keysOf("player.slower"), keysOf("player.faster")]}
        render={
          <DropdownMenuTrigger
            render={
              <Button
                size="sm"
                variant="ghost"
                aria-label={label}
                className={cn("px-2 text-xs tabular-nums", className)}
              />
            }
          />
        }
      >
        {word(speed)}
      </Hinted>
      <DropdownMenuContent align="end" side="top" className="min-w-28">
        <DropdownMenuRadioGroup
          value={String(speed)}
          onValueChange={(v) => how.setSpeed(Number(v))}
        >
          {SPEEDS.map((v) => (
            <DropdownMenuRadioItem key={v} closeOnClick value={String(v)}>
              {word(v)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Mute({ className }: { className?: string | undefined }) {
  const x = useText();
  const { player } = usePlayed();
  const { muted, volume } = usePlayer(player, player.state);
  const quiet = muted || volume === 0;
  const Sign = quiet ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  return (
    <Control
      label={x.t(quiet ? "text.soundOn" : "text.soundOff")}
      command="player.mute"
      className={className}
      onClick={() => player.mute(!quiet)}
    >
      <Sign aria-hidden />
    </Control>
  );
}

/** A thin line with a handle, as the place in the file and the volume are. */
function Line({
  picture,
  label,
  valueText,
  className,
  ...props
}: Omit<SliderPrimitive.Root.Props<number>, "orientation" | "thumbAlignment"> & {
  picture: boolean;
  label: string;
  valueText: (value: number) => string;
}) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn("group/slider", className)}
      thumbAlignment="edge"
      {...props}
    >
      <SliderControl className="h-4">
        <SliderPrimitive.Track
          className={cn(
            "relative h-1 grow rounded-2xl select-none forced-colors:outline forced-colors:outline-[CanvasText]",
            picture ? "bg-white/35" : "bg-field",
          )}
        >
          <SliderRange className="rounded-2xl forced-colors:bg-[Highlight]" />
          <SliderThumb
            label={label}
            valueText={valueText}
            className={cn(
              "size-3 rounded-2xl border bg-white shadow-md not-dark:bg-clip-padding hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden",
              picture
                ? "border-white hover:ring-white/30 focus-visible:ring-white/50"
                : "border-field hover:ring-ring/30 focus-visible:ring-ring/30",
            )}
          />
        </SliderPrimitive.Track>
      </SliderControl>
    </SliderPrimitive.Root>
  );
}

/** How loud it is; muted it stands at nothing, and the mute gives it back. */
function Volume({ picture, className }: { picture: boolean; className?: string }) {
  const x = useText();
  const { player } = usePlayed();
  const { muted, volume } = usePlayer(player, player.state);
  return (
    <Hinted
      hint={x.t("playing.volume")}
      keys={[keysOf("player.louder"), keysOf("player.quieter")]}
      render={<span className={cn("flex items-center px-1", className)} />}
    >
      <Line
        picture={picture}
        label={x.t("playing.volume")}
        valueText={(v) => x.percent(v / 100)}
        className="w-full"
        value={muted ? 0 : Math.round(volume * 100)}
        min={0}
        max={100}
        step={5}
        onValueChange={(v) => player.setVolume(v / 100)}
      />
    </Hinted>
  );
}

/** The words on the picture, on or off. */
function Words({ words, className }: { words: OnOff; className?: string | undefined }) {
  const x = useText();
  const [on, put] = words;
  return (
    <Control
      label={x.t(on ? "text.wordsOff" : "text.wordsOn")}
      command="player.words"
      className={className}
      onClick={() => put(!on)}
    >
      {on ? <Captions aria-hidden /> : <CaptionsOff aria-hidden />}
    </Control>
  );
}
export type OnOff = readonly [boolean, (on: boolean) => void];

/** A control that gives way where there is little room. */
export type Part =
  | "words"
  | "speed"
  | "jumps"
  | "skips"
  | "mute"
  | "place"
  | "lines"
  | "volume"
  | "clock";
/** A small button with the gap beside it, in rem. */
export const BUTTON = 1.875;
/** How wide each is, in rem: its own, and what grows with the size of the text. */
const WIDE: { readonly [P in Part]: readonly [number, number] } = {
  words: [BUTTON, 0],
  speed: [1.125, 2.25],
  jumps: [2 * BUTTON, 0],
  skips: [2 * BUTTON, 0],
  mute: [BUTTON, 0],
  place: [BUTTON, 0],
  lines: [3 * BUTTON, 0],
  volume: [5, 0],
  clock: [0.5, 5],
};
/**
 * Which of `parts` fit whole in `row` beside what takes `always` rem of it: they
 * are given the most used first, and from the first that doesn't fit on, all
 * give way, so that which ones stand there says how much room there is, no more.
 */
export function useFits(
  row: RefObject<HTMLElement | null>,
  always: number,
  parts: ReadonlyArray<Part>,
): ReadonlySet<Part> {
  const text = useTextSize() / 14;
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = row.current;
    if (el === null) return;
    const measure = () => {
      const { paddingInlineStart: a, paddingInlineEnd: b } = getComputedStyle(el);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      setRoom((el.clientWidth - parseFloat(a) - parseFloat(b)) / rem);
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [row]);
  let used = always;
  const first = parts.findIndex((p) => {
    used += WIDE[p][0] + WIDE[p][1] * text;
    return used > room;
  });
  return new Set(first < 0 ? parts : parts.slice(0, first));
}

/** One of the parts as it stands in a row; `picture`: on the picture. */
export function PartOf({
  part,
  picture = false,
  narrow = false,
  words,
}: {
  part: Exclude<Part, "clock">;
  picture?: boolean;
  /** As `PlacePicker`'s. */
  narrow?: boolean;
  words?: OnOff | undefined;
}) {
  const className = picture ? onPicture : undefined;
  switch (part) {
    case "words":
      return words === undefined ? null : <Words words={words} className={className} />;
    case "speed":
      return <Speed className={className} />;
    case "jumps":
      return <Jumps className={className} />;
    case "skips":
      return (
        <span className="flex items-center gap-0.5">
          <Skip way="before" className={className} />
          <Skip way="next" className={className} />
        </span>
      );
    case "mute":
      return <Mute className={className} />;
    case "volume":
      return setsVolume() ? <Volume picture={picture} className="w-20" /> : null;
    case "lines":
      return <LineKeys className={className} />;
    case "place":
      return <PlacePicker narrow={narrow} className={className} />;
  }
}

/**
 * The small panel with what is used less: the controls `hidden` for want of room,
 * skipping silence, and `children`, such as the subtitles' settings.  It opens
 * beside `over`, the picture, where it can, so that what it changes there is seen.
 */
export function More({
  hidden,
  narrow,
  words,
  over,
  onOpen,
  className,
  children,
}: {
  hidden: ReadonlyArray<Part>;
  narrow: boolean;
  words?: OnOff | undefined;
  over?: RefObject<HTMLElement | null> | undefined;
  onOpen?: (open: boolean) => void;
  className?: string | undefined;
  children?: ReactNode;
}) {
  const x = useText();
  const { player } = usePlayed();
  const how = useHow();
  const { skips } = usePlayer(player, player.state);
  const loud = hidden.includes("volume") && setsVolume();
  const row = hidden.filter((p) => p !== "clock" && p !== "volume" && !(loud && p === "mute"));
  const silences = hearsSilence();
  useEffect(() => () => onOpen?.(false), [onOpen]);
  if (!silences && !loud && row.length === 0 && !children) return null;
  return (
    <Popover onOpenChange={(open) => onOpen?.(open)}>
      <Hinted
        hint={x.t("playing.more")}
        render={
          <PopoverTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={x.t("playing.more")}
                className={className}
              />
            }
          />
        }
      >
        <Settings2 aria-hidden />
      </Hinted>
      <PopoverContent
        align="end"
        side={over === undefined ? "top" : "bottom"}
        anchor={over}
        aria-label={x.t("playing.more")}
        data-player=""
        className="max-h-(--available-height) w-76 max-w-[calc(100vw-1rem)] gap-3 overflow-y-auto p-3"
      >
        {loud ? (
          <span className="flex items-center gap-1">
            <Mute />
            <Volume picture={false} className="flex-1" />
          </span>
        ) : null}
        {row.length === 0 ? null : (
          <span className="flex flex-wrap items-center gap-1">
            {row.map((p) =>
              p === "clock" ? null : <PartOf key={p} part={p} narrow={narrow} words={words} />,
            )}
          </span>
        )}
        {silences ? (
          <Label row className="gap-3">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{x.t("playing.skipSilence")}</span>
              <span className="block text-xs text-muted-foreground">
                {x.t("playing.skipSilenceHint")}
              </span>
            </span>
            <Switch checked={skips} onCheckedChange={(on) => how.skipSilence(on)} />
          </Label>
        ) : null}
        {children}
      </PopoverContent>
    </Popover>
  );
}

const drawn: { readonly [P in Place]: ReactNode } = {
  side: (
    <>
      <i className="inset-y-1 start-1 w-[45%]" />
      <i data-on className="end-1 top-1 h-[45%] w-[40%]" />
      <i className="end-1 bottom-1 h-[32%] w-[40%]" />
    </>
  ),
  large: (
    <>
      <i data-on className="start-1 top-1 h-[60%] w-[58%]" />
      <i className="start-1 bottom-1 h-[18%] w-[58%]" />
      <i className="inset-y-1 end-1 w-[27%]" />
    </>
  ),
  float: (
    <>
      <i className="inset-1" />
      <i data-on className="end-2 bottom-2 h-[42%] w-[38%] ring-2 ring-background" />
    </>
  ),
  sound: (
    <>
      <i className="inset-x-1 top-1 bottom-[32%]" />
      <i data-on className="inset-x-1 bottom-1 h-[16%]" />
    </>
  ),
};
/** Where the video stands, picked from small drawings. */
function PlacePicker({ narrow, className }: { narrow: boolean; className?: string | undefined }) {
  const x = useText();
  const video = useVideoPlace();
  const { stand } = usePlayed();
  const place = stand?.at ?? video.place;
  const put = stand?.put ?? ((to: Place) => putVideo({ place: to }));
  const [open, setOpen] = useState(false);
  // In little room the video stands over the text, or is its sound alone.
  const its = narrow ? (["side", "sound"] as const) : PLACES;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("text.video.where")}
            title={x.t("text.video.where")}
            className={className}
          />
        }
      >
        <LayoutPanelLeft aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-80 max-w-[calc(100vw-2rem)] p-2">
        <ToggleGroup
          aria-label={x.t("text.video.where")}
          value={[narrow && place !== "sound" ? "side" : place]}
          onValueChange={([to]) => {
            setOpen(false);
            if (to !== undefined) put(to as Place);
          }}
          className="grid w-full grid-cols-2 gap-1.5"
        >
          {its.map((p) => (
            <ToggleGroupItem
              key={p}
              value={p}
              className="flex h-auto flex-col items-stretch gap-1.5 rounded-lg border p-2 text-start whitespace-normal aria-pressed:border-primary aria-pressed:bg-primary/10"
            >
              <span
                aria-hidden
                className="relative block h-16 w-full rounded-md bg-muted [&>i]:absolute [&>i]:rounded-[3px] [&>i]:bg-foreground/20 [&>i[data-on]]:bg-primary"
              >
                {stand && p === "large" ? <i data-on className="inset-1" /> : drawn[p]}
              </span>
              <span>
                <span className="block text-sm font-medium">
                  {x.t(stand && p === "side" ? "playing.inDetails" : `text.video.${p}`)}
                </span>
                <span className="block text-xs font-normal text-muted-foreground">
                  {x.t(
                    stand && (p === "side" || p === "large")
                      ? `playing.${p}Hint`
                      : `text.video.${p}Hint`,
                  )}
                </span>
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </PopoverContent>
    </Popover>
  );
}
