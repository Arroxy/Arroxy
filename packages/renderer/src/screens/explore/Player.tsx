// Arroxy's own player: the core's playback of a watch look-up, played with
// shaka (DASH or HLS; a file that plays whole goes in the same element),
// under a bar of the window's own controls: play, seek with the chapters
// marked, time, speed, captions, quality, picture in picture and full
// screen. A live stream's bar seeks only within the stretch its playlists
// hold now, says Live, and offers Go to live once it is behind. Nothing
// plays until the person presses Play. Shaka is loaded only when a video is
// played, in a chunk of its own, so the window's start doesn't wait for it.
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import type shakaNs from "shaka-player/dist/shaka-player.compiled-es2021.js";
import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import {
  Captions,
  Gauge,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  Settings2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hinted } from "@/components/hint";
import { PortalContainer } from "@/components/portal-container";
import { Spinner } from "@/components/ui/spinner";
import { SliderControl, SliderRange, SliderThumb } from "@/components/ui/slider";
import { bridge } from "@/live/bridge";
import type { Playback } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";

/** What the screen around the player asks of it. */
export type PlayerHandle = {
  /** Moves to `seconds` into the video. */
  readonly seek: (seconds: number) => void;
};

const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
/** How far behind a live stream's edge, in seconds, the player counts as behind it. */
const BEHIND_LIVE = 10;

type Shaka = typeof shakaNs;
type ShakaPlayer = shakaNs.Player;

// The heights the player switches among, tallest first, each once.
const heightsOf = (p: ShakaPlayer) =>
  [
    ...new Set(
      p.getVariantTracks().flatMap((t) => (t.height === null || t.height === 0 ? [] : [t.height])),
    ),
  ].sort((a, b) => b - a);

/** Where the player stands: loading its video, able to play, or failed to. */
type Stage = "loading" | "ready" | "failed";

export function Player({
  playback,
  chapters,
  poster,
  ref,
  onReady,
}: {
  playback: Playback;
  /** The video's picture, shown until it plays. */
  poster: string | undefined;
  /** The video's chapters, each from its start in seconds, which the seek bar marks. */
  chapters: ReadonlyArray<{ readonly title: string; readonly start: number }>;
  ref?: Ref<PlayerHandle>;
  /** Hears when the video can be moved about in, so chapters can seek. */
  onReady: (ready: boolean) => void;
}) {
  const x = useText();
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const player = useRef<ShakaPlayer>(undefined);
  // The captions as shaka holds them, by their place in the playback's.
  const tracks = useRef<Array<shakaNs.extern.TextTrack | undefined>>([]);
  const [stage, setStage] = useState<Stage>("loading");
  const [heights, setHeights] = useState<ReadonlyArray<number>>([]);
  const [quality, setQuality] = useState<"auto" | number>("auto");
  const [caption, setCaption] = useState(-1);
  // The places of the captions shaka took, once every one has settled; none picked before then.
  const [added, setAdded] = useState<ReadonlyArray<number>>();
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(playback.duration / 1000);
  // A live stream's stretch that can be sought now, as shaka says, in the element's seconds.
  const [seekable, setSeekable] = useState({ start: 0, end: 0 });
  const live = playback.live === true;
  const [full, setFull] = useState(false);
  const [pip, setPip] = useState(false);
  // Playing, but waiting for more of the video to arrive.
  const [buffering, setBuffering] = useState(false);
  const ready = stage === "ready";
  useEffect(() => {
    onReady(ready);
    return () => onReady(false);
  }, [ready, onReady]);
  // The app keeps its computer awake meanwhile.
  const watched = playing && stage !== "failed";
  useEffect(() => {
    if (!watched) return;
    void bridge()?.playing(true);
    return () => void bridge()?.playing(false);
  }, [watched]);
  /** Moves the video, and the bar at once: the element says its new time only once it has it. */
  const seek = (to: number) => {
    if (!video.current) return;
    video.current.currentTime = to;
    setTime(to);
  };
  useImperativeHandle(ref, () => ({ seek }));

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let live = true;
    let made: ShakaPlayer | undefined;
    setStage("loading");
    setHeights([]);
    setQuality("auto");
    setCaption(-1);
    setAdded(undefined);
    tracks.current = [];
    const fail = () => live && setStage("failed");
    const read = () => {
      if (live && made) setHeights(heightsOf(made));
    };
    void (async () => {
      const shaka: Shaka = (await import("shaka-player/dist/shaka-player.compiled-es2021.js"))
        .default;
      if (!live) return;
      shaka.polyfill.installAll();
      made = new shaka.Player();
      player.current = made;
      made.addEventListener("error", (e) => {
        const severity = (e as unknown as { detail?: { severity?: number } }).detail?.severity;
        if (severity === shaka.util.Error.Severity.CRITICAL) fail();
      });
      made.addEventListener("trackschanged", read);
      await made.attach(el);
      if (!live) return;
      // A file with no manifest plays whole, as the core serves it.
      await made.load(
        playback.manifest ?? playback.media ?? "",
        undefined,
        playback.manifest === undefined ? "video/mp4" : undefined,
      );
      if (!live) return;
      read();
      setStage((s) => (s === "failed" ? s : "ready"));
      el.playbackRate = el.defaultPlaybackRate;
      for (const [i, c] of playback.captions.entries()) {
        const t = await made
          .addTextTrackAsync(c.url, c.language, "subtitles", "text/vtt", undefined, c.label)
          .catch(() => undefined);
        if (!live) return;
        tracks.current[i] = t;
      }
      setAdded(playback.captions.flatMap((_, i) => (tracks.current[i] ? [i] : [])));
    })().catch(fail);
    return () => {
      live = false;
      player.current = undefined;
      void made?.destroy().catch(() => {});
    };
  }, [playback]);

  // What the element itself says: playing or not, where it is, how long it is.
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const sync = () => {
      setPlaying(!el.paused && !el.ended);
      if (el.paused) setBuffering(false);
      setTime(el.currentTime);
      if (Number.isFinite(el.duration) && el.duration > 0) setLength(el.duration);
      const p = player.current;
      if (p?.isLive()) {
        const r = p.seekRange();
        setSeekable((w) => (w.start === r.start && w.end === r.end ? w : r));
      }
    };
    const events = ["play", "pause", "ended", "timeupdate", "durationchange", "seeked"];
    for (const e of events) el.addEventListener(e, sync);
    // A live stream's edge moves on while the element is paused or stalled,
    // which fires no event, so its window is read every second too.
    const ticking = setInterval(() => {
      if (player.current?.isLive()) sync();
    }, 1000);
    // A picture the browser can't decode fails the element itself, whatever shaka says.
    const broken = () => setStage("failed");
    el.addEventListener("error", broken);
    const waits = () => setBuffering(true);
    const goes = () => setBuffering(false);
    el.addEventListener("waiting", waits);
    el.addEventListener("playing", goes);
    const inPip = () => setPip(true);
    const outPip = () => setPip(false);
    el.addEventListener("enterpictureinpicture", inPip);
    el.addEventListener("leavepictureinpicture", outPip);
    const fullNow = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", fullNow);
    return () => {
      clearInterval(ticking);
      for (const e of events) el.removeEventListener(e, sync);
      el.removeEventListener("error", broken);
      el.removeEventListener("waiting", waits);
      el.removeEventListener("playing", goes);
      el.removeEventListener("enterpictureinpicture", inPip);
      el.removeEventListener("leavepictureinpicture", outPip);
      document.removeEventListener("fullscreenchange", fullNow);
    };
  }, []);

  const toggle = () => {
    const el = video.current;
    if (!el || stage === "failed") return;
    if (el.paused || el.ended) void el.play().catch(() => {});
    else el.pause();
  };
  const pickQuality = (v: "auto" | number) => {
    const p = player.current;
    setQuality(v);
    if (!p) return;
    if (v === "auto") return void p.configure({ abr: { enabled: true } });
    p.configure({ abr: { enabled: false } });
    const t = p.getVariantTracks().find((k) => k.height === v);
    if (t) p.selectVariantTrack(t, true);
  };
  const pickCaption = (i: number) => {
    setCaption(i);
    const p = player.current;
    if (!p) return;
    p.selectTextTrack(i < 0 ? null : (tracks.current[i] ?? null));
  };
  // Kept as the element's default too, so a source loaded after the pick plays at it.
  const pickSpeed = (v: number) => {
    setSpeed(v);
    if (!video.current) return;
    video.current.defaultPlaybackRate = v;
    video.current.playbackRate = v;
  };
  const goToLive = () => {
    const p = player.current;
    if (!p) return;
    p.goToLive();
    if (video.current?.paused) void video.current.play().catch(() => {});
  };
  // How far behind the live edge the picture is, in seconds; 0 at it.
  const behind = live ? Math.max(0, seekable.end - time) : 0;
  const atLive = behind < BEHIND_LIVE;
  const pipOffered = typeof document !== "undefined" && document.pictureInPictureEnabled;
  const togglePip = () => {
    const el = video.current;
    if (!el) return;
    if (document.pictureInPictureElement === el) void document.exitPictureInPicture();
    else void el.requestPictureInPicture().catch(() => {});
  };
  const toggleFull = () => {
    if (document.fullscreenElement === frame.current) void document.exitFullscreen();
    else void frame.current?.requestFullscreen().catch(() => {});
  };

  // A picture's name, the core's for it, else its own height, as an older core gives none.
  const pictureName = (height: number) =>
    x.t("explore.watch.height", {
      height: playback.pictures?.find((p) => p.height === height)?.pictureSize ?? height,
    });
  const qualityWord = quality === "auto" ? x.t("explore.watch.qualityAuto") : pictureName(quality);
  const captionWord =
    caption < 0
      ? x.t("explore.watch.captionsOff")
      : (playback.captions[caption]?.label ?? x.t("explore.watch.captionsOff"));
  const speedWord =
    speed === 1 ? x.t("explore.watch.speedNormal") : x.t("explore.watch.speedValue", { speed });
  const timeWord = live
    ? atLive
      ? ""
      : x.t("explore.watch.behindLive", { behind: x.length(behind * 1000) })
    : x.t("explore.watch.time", {
        time: x.length(time * 1000),
        length: x.length(length * 1000),
      });
  return (
    <PortalContainer.Provider value={full ? frame.current : null}>
      <div
        ref={frame}
        role="group"
        aria-label={x.t("explore.watch.player")}
        className={cn(
          "flex flex-col overflow-hidden rounded-[10px] border bg-background",
          full && "rounded-none border-0 bg-black",
        )}
      >
        <div className={cn("relative bg-black", full ? "min-h-0 flex-1" : "aspect-video")}>
          {/* Clicking the picture plays or pauses it; the bar's button is the same for the keyboard. */}
          <video
            ref={video}
            className="absolute inset-0 size-full"
            playsInline
            preload="metadata"
            poster={poster}
            onClick={toggle}
          />
          {stage === "loading" ? (
            <div className="absolute inset-0 grid place-items-center">
              <span className="flex items-center gap-2 rounded-lg bg-background/90 px-3 py-2 text-sm">
                <Spinner aria-hidden role={undefined} />
                {x.t("explore.watch.gettingVideo")}
              </span>
            </div>
          ) : stage === "failed" ? (
            <div className="absolute inset-0 grid place-items-center p-4">
              <div className="max-w-sm rounded-lg bg-background/95 px-3 py-2 text-center text-sm">
                <p className="font-medium">{x.t("explore.watch.cantPlay")}</p>
                <p className="text-muted-foreground">{x.t("explore.watch.cantPlayHint")}</p>
              </div>
            </div>
          ) : buffering ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <span className="rounded-full bg-background/90 p-2 text-foreground">
                <Spinner className="size-6" />
              </span>
            </div>
          ) : null}
        </div>
        <span className="sr-only" role="status">
          {stage === "failed" ? x.t("explore.watch.cantPlay") : ""}
        </span>
        <div className="flex flex-col gap-1 border-t bg-background px-2 pt-2 pb-1.5 text-foreground">
          {live ? (
            <Seek
              time={time - seekable.start}
              length={seekable.end - seekable.start}
              chapters={[]}
              disabled={!ready}
              valueText={(v) =>
                seekable.end - seekable.start - v < BEHIND_LIVE
                  ? x.t("explore.watch.live")
                  : x.t("explore.watch.behindLive", {
                      behind: x.length((seekable.end - seekable.start - v) * 1000),
                    })
              }
              onSeek={(s) => seek(seekable.start + s)}
            />
          ) : (
            <Seek time={time} length={length} chapters={chapters} disabled={!ready} onSeek={seek} />
          )}
          <div className="flex flex-wrap items-center gap-1">
            <Hinted
              hint={x.t(playing ? "explore.watch.pause" : "explore.watch.play")}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={x.t(playing ? "explore.watch.pause" : "explore.watch.play")}
                  disabled={!ready}
                  onClick={toggle}
                />
              }
            >
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            </Hinted>
            {live ? (
              <span
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
                  atLive ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 rounded-full",
                    atLive ? "bg-primary-foreground" : "bg-muted-foreground",
                  )}
                />
                {x.t("explore.watch.live")}
              </span>
            ) : null}
            {timeWord ? (
              <span className="px-1 text-xs text-muted-foreground tabular-nums">{timeWord}</span>
            ) : null}
            {live && ready && !atLive ? (
              <Button size="sm" variant="outline" onClick={goToLive}>
                <Radio aria-hidden />
                {x.t("explore.watch.goToLive")}
              </Button>
            ) : null}
            <span className="ms-auto flex flex-wrap items-center gap-1">
              <Choice
                label={x.t("explore.watch.speed", { value: speedWord })}
                heading={x.t("explore.watch.speedHeading")}
                icon={<Gauge aria-hidden />}
                value={String(speed)}
                disabled={!ready}
                options={speeds.map((v) => ({
                  value: String(v),
                  label:
                    v === 1
                      ? x.t("explore.watch.speedNormal")
                      : x.t("explore.watch.speedValue", { speed: v }),
                }))}
                onPick={(v) => pickSpeed(Number(v))}
              />
              <Choice
                label={x.t("explore.watch.captions", { value: captionWord })}
                heading={x.t("explore.watch.captionsHeading")}
                icon={<Captions aria-hidden />}
                value={String(caption)}
                disabled={!added?.length}
                options={[
                  { value: "-1", label: x.t("explore.watch.captionsOff") },
                  ...(added ?? []).map((i) => ({
                    value: String(i),
                    label: playback.captions[i]!.label,
                  })),
                ]}
                onPick={(v) => pickCaption(Number(v))}
              />
              <Choice
                label={x.t("explore.watch.quality", { value: qualityWord })}
                heading={x.t("explore.watch.qualityHeading")}
                icon={<Settings2 aria-hidden />}
                value={String(quality)}
                disabled={heights.length === 0}
                options={[
                  { value: "auto", label: x.t("explore.watch.qualityAuto") },
                  ...heights.map((h) => ({
                    value: String(h),
                    label: pictureName(h),
                  })),
                ]}
                onPick={(v) => pickQuality(v === "auto" ? "auto" : Number(v))}
              />
              {pipOffered ? (
                <Hinted
                  hint={x.t(pip ? "explore.watch.pipOff" : "explore.watch.pip")}
                  render={
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={x.t(pip ? "explore.watch.pipOff" : "explore.watch.pip")}
                      aria-pressed={pip}
                      disabled={!ready}
                      onClick={togglePip}
                    />
                  }
                >
                  <PictureInPicture2 aria-hidden />
                </Hinted>
              ) : null}
              <Hinted
                hint={x.t(full ? "explore.watch.fullOff" : "explore.watch.full")}
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={x.t(full ? "explore.watch.fullOff" : "explore.watch.full")}
                    onClick={toggleFull}
                  />
                }
              >
                {full ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
              </Hinted>
            </span>
          </div>
        </div>
      </div>
    </PortalContainer.Provider>
  );
}

/** The seek bar: where the video is, with a mark at each chapter's start after the first. */
function Seek({
  time,
  length,
  chapters,
  disabled,
  valueText,
  onSeek,
}: {
  time: number;
  length: number;
  chapters: ReadonlyArray<{ readonly title: string; readonly start: number }>;
  disabled: boolean;
  /** What a screen reader hears of a position, in place of its time and the length. */
  valueText?: (seconds: number) => string;
  onSeek: (seconds: number) => void;
}) {
  const x = useText();
  const max = Math.max(length, 1);
  // Where a drag has the thumb: shown as it moves, sought once, where it is let go.
  const [dragged, setDragged] = useState<number>();
  const one = (v: number | ReadonlyArray<number>) => (typeof v === "number" ? v : (v[0] ?? 0));
  return (
    <SliderPrimitive.Root
      className="w-full"
      value={Math.min(dragged ?? time, max)}
      min={0}
      max={max}
      step={1}
      disabled={disabled}
      thumbAlignment="edge"
      onValueChange={(v) => setDragged(one(v))}
      onValueCommitted={(v) => {
        setDragged(undefined);
        onSeek(one(v));
      }}
    >
      <SliderControl className="h-4 data-disabled:opacity-50">
        <SliderPrimitive.Track className="relative h-1 grow rounded-2xl bg-field select-none forced-colors:outline forced-colors:outline-[CanvasText]">
          <SliderRange className="rounded-2xl forced-colors:bg-[Highlight]" />
          {chapters
            .filter((c) => c.start > 0 && c.start < max)
            .map((c) => (
              <span
                key={`${c.start} ${c.title}`}
                aria-hidden
                className="absolute top-1/2 h-2 w-0.5 -translate-y-1/2 bg-background forced-colors:bg-[CanvasText]"
                style={{ insetInlineStart: `${(c.start / max) * 100}%` }}
              />
            ))}
        </SliderPrimitive.Track>
        <SliderThumb
          label={x.t("explore.watch.seek")}
          valueText={(v) =>
            valueText?.(v) ??
            x.t("explore.watch.time", { time: x.length(v * 1000), length: x.length(max * 1000) })
          }
          className="size-3.5 rounded-2xl bg-background shadow-md ring-1 ring-field forced-colors:border focus-visible:ring-4 focus-visible:ring-ring/30 focus-visible:outline-hidden"
        />
      </SliderControl>
    </SliderPrimitive.Root>
  );
}

/** One of the bar's pickers: an icon button naming what it holds, opening a menu of the choices. */
function Choice({
  label,
  heading,
  icon,
  value,
  options,
  disabled,
  onPick,
}: {
  label: string;
  heading: string;
  icon: React.ReactNode;
  value: string;
  options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  disabled?: boolean;
  onPick: (value: string) => void;
}) {
  return (
    <DropdownMenu>
      <Hinted
        hint={label}
        render={
          <DropdownMenuTrigger
            disabled={disabled}
            render={<Button size="icon-sm" variant="ghost" aria-label={label} />}
          />
        }
      >
        {icon}
      </Hinted>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{heading}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={value} onValueChange={(v) => onPick(String(v))}>
            {options.map((o) => (
              <DropdownMenuRadioItem key={o.value} value={o.value} closeOnClick>
                {o.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
