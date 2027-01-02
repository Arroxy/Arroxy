// What plays in this window.  The core plays one file to a window at a time, so
// there is one player: it shows where its file is open, in an open text or in a
// thing's details, and once that is left while it plays, it goes on by itself in
// the bar at the window's foot (screens/playing).  Where it was left is kept in
// the core, so that the file goes on from there wherever it is opened next.
import { useEffect, useRef } from "react";
import { shared } from "@/lib/shared";
import { type FileOwner, useStoreNow } from "@/store";
import { notePlayed } from "@/view/played";
import { readMoved } from "@/view/readLast";
import { listChoice } from "@/view/listChoices";
import { Player, SPEEDS } from "./player";
import { volume } from "./places";
import type { OpenFile } from "./room";
import { hearsSilence } from "./silence";

/** How often it is kept where the video is, while it plays. */
const LEFT_MS = 10_000;

export const nameOf = (of: FileOwner) => `${of._tag}:${of.id}`;
type Now = ReturnType<typeof useStoreNow>;
type List = { readonly site: string; readonly id: string };

/** Of one played to its end: what comes after it in its list, until that starts or the person stops it. */
export interface UpNext {
  readonly title: string;
  readonly start: () => void;
  readonly stop: () => void;
}

/** Plays the part of its list before it and after it, of those that can be played; none at the list's ends, and until it is known which they are. */
export interface Besides {
  /** `focuses`: the focus goes to its player; not from a button that keeps it. */
  readonly before?: ((focuses: boolean) => void) | undefined;
  readonly next?: ((focuses: boolean) => void) | undefined;
}

// The speed each list plays at, and whether its silence goes by faster, kept on this device.
const speeds = listChoice("arroxy.playing.speed", (v): v is number => SPEEDS.some((s) => s === v));
const silences = listChoice("arroxy.playing.silence", (v): v is true => v === true);

/** One file, played for as long as it shows somewhere or goes on by itself. */
export class Playing {
  readonly player = new Player();
  readonly name: string;
  readonly file: OpenFile;
  readonly list: List | undefined;
  /** Where it went on from, in ms, until it is seen. */
  readonly wentOn = shared<number | undefined>(undefined);
  readonly upNext = shared<UpNext | undefined>(undefined);
  /** Of one played in a list (screens/playing/Beside.tsx). */
  readonly besides = shared<Besides>({});
  /** Whether it was played or put somewhere: only then it leaves its details for where the person likes it. */
  readonly begun = shared(false);
  /** Whether a note is being written on it: then it stays, though it is paused and its details are left, and nothing follows it. */
  readonly held = shared(false);
  #kept: Promise<unknown> = Promise.resolve();
  readonly #now: Now;
  readonly #off = new AbortController();
  #asked: number | undefined;
  #closed = false;
  #tries = 0;
  /** Where it is kept to have been left, in ms: where it stands as it opens, until it moves. */
  #left: number | undefined;

  /** `asked`: where to start, in ms, in place of where it was left. `list`: what it is played in, whose next part comes after it. */
  constructor(
    now: Now,
    file: OpenFile,
    asked: number | undefined,
    list: List | undefined,
    last: Playing | undefined,
  ) {
    this.#now = now;
    this.file = file;
    this.list = list;
    this.#asked = asked;
    this.name = nameOf(file.of);
    const { player } = this;
    if (last !== undefined) {
      const { speed, skips, muted } = last.player.state();
      player.mute(muted);
      // A list's speed is that list's alone; the same file goes on as it was, as its text opens.
      if (last.list === undefined || last.name === this.name) {
        player.setSpeed(speed);
        player.skipSilence(skips);
      }
    }
    if (list !== undefined) {
      player.setSpeed(speeds.of(list) ?? 1);
      player.skipSilence(silences.of(list) === true && hearsSilence());
    }
    player.video.volume = volume.get();
    player.video.addEventListener("volumechange", () => volume.put(player.video.volume), {
      signal: this.#off.signal,
    });
    const on = (e: string, run: () => void) =>
      player.video.addEventListener(e, run, { signal: this.#off.signal });
    // Its address ends with this window's session, as after a sleep, and as the
    // file changes: asked for once more, it goes on from the same place.
    on("error", () => {
      if (this.#tries++ > 0 || !player.video.getAttribute("src")) return;
      void this.#start(player.at());
    });
    on("playing", () => {
      this.#tries = 0;
      this.begun.set(true);
      this.upNext.set(undefined);
    });
    on("pause", this.#keep);
    on("ended", this.#keep);
    addEventListener("pagehide", this.#keep, { signal: this.#off.signal });
    const each = setInterval(() => player.state().playing && this.#keep(), LEFT_MS);
    this.#off.signal.addEventListener("abort", () => clearInterval(each));
    if (file.state === "present") void this.#start(undefined);
    else player.cant();
  }

  async #start(from: number | undefined) {
    const { player } = this;
    player.waits();
    try {
      const p = await this.#now().playFile(this.file.of);
      if (this.#closed) return;
      if ("refused" in p) {
        const { why } = (p.refused.find((l) => l.code === "not_opened")?.params ?? {}) as {
          readonly why?: string;
        };
        return player.cant(why === "no_file" ? "gone" : why === "offline" ? "offline" : undefined);
      }
      if (p.media === undefined) return player.cant();
      // A time pressed meanwhile comes before where it was left.
      const asked = player.asked() ?? from ?? this.#asked;
      const to = asked ?? p.leftAt;
      if (asked === undefined) this.wentOn.set(p.leftAt);
      this.#asked = undefined;
      this.#left ??= to ?? 0;
      player.load(p.media, to);
    } catch {
      if (!this.#closed) player.cant();
    }
  }

  readonly #keep = () => {
    const { stage, length, ended } = this.player.state();
    if (stage !== "ready") return;
    const ms = ended ? length * 1000 : Math.min(this.player.at(), length * 1000);
    if (Math.abs(ms - (this.#left ?? -1)) < 1000) return;
    this.#left = ms;
    this.#kept = this.#now()
      .leaveFile(this.file.of, Math.round(ms))
      .then(
        () => {
          readMoved();
          notePlayed(this.#now, [this.file.item], false);
        },
        () => {},
      );
  };

  /** Settles once the core has where it stands now, by which it says what comes next. */
  whenKept(): Promise<unknown> {
    this.#keep();
    return this.#kept;
  }
  /** As the person picks it: of one played in a list, for that list from now on. */
  setSpeed(speed: number) {
    this.player.setSpeed(speed);
    if (this.list !== undefined) speeds.keep(this.list, speed === 1 ? undefined : speed);
  }
  /** As `setSpeed`: an album's rests are its own, whatever a course's are. */
  skipSilence(on: boolean) {
    this.player.skipSilence(on);
    if (this.list !== undefined) silences.keep(this.list, on ? true : undefined);
  }

  close() {
    if (this.#closed) return;
    this.#keep();
    this.#closed = true;
    this.#off.abort();
    this.player.end();
    this.#now()
      .stopFile(this.file.of)
      .catch(() => {});
  }
}

const one = shared<Playing | undefined>(undefined);
/** How many places show it now. */
let shows = 0;
/** How many that could show it leave it to where the person put it. */
let leave = 0;
/**
 * Whether it goes on by itself: said only once nothing else is about to show
 * it, since the video's element stands in one place, and a bar that came and
 * went would take it along.
 */
const alone = shared(false);
let settling: ReturnType<typeof setTimeout> | undefined;
/** How long the details of what was just started may take to come. */
const COMES_MS = 700;
const settle = (after: number) => {
  clearTimeout(settling);
  settling = setTimeout(() => alone.set(shows === 0 && one.get() !== undefined), after);
};

/** What plays, or stands ready to, and whether it goes on by itself, shown nowhere but in the bar. */
export const usePlayingNow = () => ({ playing: one.use(), alone: alone.use() });
export const playingNow = one.get;

/** The name of what the person just asked to play, until its player in the details takes the focus for it. */
export const takesFocus = shared<string | undefined>(undefined);

// A player of the file in the place of what plays.  That one is closed first: its
// stop names only its file, so after this one's ask it would end that, where both
// play one file, as a lesson's own player and then its course's do.
const replace = (now: Now, file: OpenFile, asked: number | undefined, list: List | undefined) => {
  const was = one.get();
  was?.close();
  const p = new Playing(now, file, asked, list, was);
  one.set(p);
  return p;
};

/** Plays the file in the place of what plays; the same one goes on. */
export const startPlaying = (now: Now, file: OpenFile, list?: List): Playing => {
  const was = one.get();
  const same = was?.name === nameOf(file.of) && was.list?.id === list?.id ? was : undefined;
  const p = same ?? replace(now, file, undefined, list);
  if (p !== was) settle(COMES_MS);
  p.begun.set(true);
  p.player.play();
  return p;
};
/** Ends what plays, as the bar is closed. */
export const stopPlaying = () => {
  one.get()?.close();
  one.set(undefined);
  alone.set(false);
};

/**
 * The file's player, for what shows the file, which then shows in no bar.
 * Undefined while another file plays, unless `takes`: that one goes on, and
 * `start` plays this one in its place.  `away`: the person likes it elsewhere,
 * so once begun it is `out`, where what goes on by itself is.
 */
export function usePlayingOf(
  file: OpenFile,
  {
    takes = false,
    asked,
    list,
    away = false,
  }: {
    takes?: boolean;
    asked?: number | undefined;
    list?: List | undefined;
    away?: boolean;
  } = {},
): { readonly playing: Playing | undefined; readonly out: boolean; readonly start: () => void } {
  const now = useStoreNow();
  const playing = one.use();
  const name = nameOf(file.of);
  const { plays, state } = file;
  const first = useRef(asked);
  const mine = playing?.name === name ? playing : undefined;
  const out = (mine?.begun ?? never).use() && away;
  // Another that plays, or stands paused in the bar, stays.
  const other = playing !== undefined && mine === undefined;
  useEffect(() => {
    const is = one.get();
    if (!plays) return;
    // Its drive is connected again, so it is started anew.
    if (is?.name === name && (is.file.state === "present" || state !== "present")) return;
    if (!takes && is !== undefined && is.name !== name) return;
    replace(now, file, first.current, list);
    first.current = undefined;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for the file
  }, [name, plays, state, other, takes]);
  useEffect(() => {
    if (mine === undefined) return;
    if (first.current !== undefined) mine.player.seek(first.current);
    first.current = undefined;
    if (out) {
      leave += 1;
      settle(0);
      return () => void (leave -= 1);
    }
    shows += 1;
    clearTimeout(settling);
    alone.set(false);
    return () => {
      shows -= 1;
      // Once whatever takes its place has had its turn: one that plays goes on.
      queueMicrotask(() => {
        if (shows > 0 || leave > 0 || one.get() !== mine) return;
        if (mine.player.state().playing || mine.held.get()) settle(0);
        else stopPlaying();
      });
    };
  }, [mine, out]);
  return { playing: mine, out, start: () => void startPlaying(now, file, list) };
}

const never = shared(false);
const nowhere = shared<number | undefined>(undefined);
/** Where it went on from, until that is `seen`. */
export const useWentOn = (p: Playing | undefined) =>
  [(p?.wentOn ?? nowhere).use(), () => p?.wentOn.set(undefined)] as const;
const nothing = shared<UpNext | undefined>(undefined);
const nobody = shared<Besides>({});
/** What stands beside it in its list; undefined for one played by itself. */
export const useBesides = (p: Playing | undefined): Besides | undefined => {
  const now = (p?.besides ?? nobody).use();
  return p?.list === undefined ? undefined : now;
};
/** What comes after one played to its end. */
export const useUpNext = (p: Playing | undefined) => (p?.upNext ?? nothing).use();
