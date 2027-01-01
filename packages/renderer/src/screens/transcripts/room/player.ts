// The one player of an open text: its video element, which lives as long as the
// text is open and moves between the places it may stand in without stopping,
// and the lines it goes by.  What shows on the screen subscribes to the part it
// draws, so a moment that passes redraws one line and the clock, never the text.
import type { Passage } from "@/store";
import { listen } from "./silence";

/** A line of the text, by the file's own clock, in milliseconds. */
export type Line = NonNullable<Passage["lines"]>[number];
/** `loading` until it can play; `cant`: this window can't show the file. */
export type Stage = "idle" | "loading" | "ready" | "cant";

export interface PlayState {
  readonly stage: Stage;
  /** Of one it `cant`: the file was found gone, or its drive away, as it was asked for. */
  readonly lost?: "gone" | "offline" | undefined;
  readonly playing: boolean;
  /** It stands at its end, having played to it. */
  readonly ended: boolean;
  /** The file's length, in seconds; 0 until it is known. */
  readonly length: number;
  /** As the person picked it, also while silence goes by faster. */
  readonly speed: number;
  /** Whether silence goes by faster. */
  readonly skips: boolean;
  readonly muted: boolean;
  /** From 0 to 1, the same while it is muted. */
  readonly volume: number;
  /** Its picture has no size, as a sound's. */
  readonly pictured: boolean;
  /** It has played a while and no sound of it was decoded: it has none, or one this window can't play. */
  readonly silent: boolean;
}

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4] as const;
/** How fast silence goes by: the most at which Chromium still plays a sound, and so hears the next. */
const THROUGH_SILENCE = 4;

/** Whether a page may set how loud it plays: an iPhone leaves that to its own buttons. */
export const setsVolume = (): boolean => {
  if (sets === undefined) {
    const v = document.createElement("video");
    v.volume = 0.5;
    sets = v.volume === 0.5;
  }
  return sets;
};
let sets: boolean | undefined;

/** The last line begun by `ms`, or -1 before the first. */
export const lineAt = (lines: ReadonlyArray<Line>, ms: number): number => {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (lines[mid]!.at <= ms) low = mid + 1;
    else high = mid;
  }
  return low - 1;
};

/** Which word of `line` is said at `ms`, where its words' times are known, else -1. */
const wordAt = (line: Line | undefined, ms: number): number =>
  line?.words?.findIndex((w) => w.at <= ms && ms < w.end) ?? -1;

/** Seeking lands a few milliseconds early, which would be the line before. */
export const LANDS_MS = 60;
/** How long it plays before its sound must have come. */
const HEARD_MS = 1500;

export class Player {
  readonly video = document.createElement("video");
  #state: PlayState = {
    stage: "idle",
    playing: false,
    ended: false,
    length: 0,
    speed: 1,
    skips: false,
    muted: false,
    volume: 1,
    pictured: true,
    silent: false,
  };
  #lines: ReadonlyArray<Line> = [];
  #now = -1;
  #word = -1;
  #seconds = 0;
  /** Where to stop, when one line alone was asked for, in ms. */
  #until: number | undefined;
  /** The line played alone, which stays the one at hand as it ends, though the next begins there. */
  #said: number | undefined;
  #frame = 0;
  /** Where to go once the file is there, in ms. */
  #from: number | undefined;
  /**
   * Whether the file that comes next plays: as it was pressed before it came, of
   * which the video's own events tell only later, or as it played, not one line
   * alone, when its stream broke.
   */
  #playsNext = false;
  #deaf: (() => void) | undefined;
  readonly #heard = new Set<() => void>();
  readonly #watched = new Set<() => void>();
  readonly #off = new AbortController();

  constructor() {
    const v = this.video;
    v.playsInline = true;
    v.preload = "metadata";
    // The app's window is another origin than its core, which lets that one alone hear what it plays.
    v.crossOrigin = "anonymous";
    const on = (events: ReadonlyArray<string>, run: () => void) => {
      for (const e of events) v.addEventListener(e, run, { signal: this.#off.signal });
    };
    on(["loadedmetadata", "durationchange"], () => {
      if (this.#from !== undefined) {
        v.currentTime = this.#from / 1000;
        this.#from = undefined;
      }
      this.#set({
        stage: "ready",
        length: Number.isFinite(v.duration) ? v.duration : 0,
        pictured: v.videoWidth > 0,
      });
    });
    on(["error"], () => {
      if (!v.getAttribute("src")) return;
      this.#playsNext = this.#state.playing && this.#until === undefined;
      this.#set({ stage: "cant", playing: false });
    });
    on(["play", "pause", "ended"], () => {
      this.#set({ playing: !v.paused && !v.ended, ended: v.ended });
      this.#tick();
    });
    on(["timeupdate"], () => this.#hear());
    on(["timeupdate", "seeked"], () => this.#look());
    on(["seeked"], () => v.ended === this.#state.ended || this.#set({ ended: v.ended }));
    on(["volumechange"], () => this.#set({ volume: v.volume, muted: v.muted }));
  }

  readonly subscribe = (heard: () => void) => {
    this.#heard.add(heard);
    return () => void this.#heard.delete(heard);
  };
  /** Called at every frame while it plays, and as it moves: for what reads where it is itself. */
  readonly watch = (watched: () => void) => {
    this.#watched.add(watched);
    return () => void this.#watched.delete(watched);
  };
  #tell() {
    for (const heard of this.#heard) heard();
  }
  #set(to: Partial<PlayState>) {
    this.#state = { ...this.#state, ...to };
    this.#tell();
  }

  readonly state = () => this.#state;
  /** The line being said or last said, by its place among the lines; -1 before the first. */
  readonly line = () => this.#now;
  /** The word of it being said, by its place among the line's `words`; -1 for none. */
  readonly word = () => this.#word;
  /** Where the video is, in whole seconds. */
  readonly seconds = () => this.#seconds;
  /** Where the video is, in ms. */
  readonly at = () => this.#from ?? this.video.currentTime * 1000;

  /** Where it was asked to go and isn't yet, as its file isn't there, in ms. */
  readonly asked = () => this.#from;

  /** Whether its sound comes, which only the browser's own count tells: a sound it can't decode is no error. */
  #hear() {
    const { webkitAudioDecodedByteCount: heard } = this.video as {
      webkitAudioDecodedByteCount?: number;
    };
    const played = this.video.played;
    let ms = 0;
    for (let i = 0; i < played.length; i++) ms += (played.end(i) - played.start(i)) * 1000;
    const silent = heard === 0 && ms > HEARD_MS;
    if (silent !== this.#state.silent) this.#set({ silent });
  }
  /** Looks at every frame while it plays, so a word lights as it is said. */
  #tick() {
    cancelAnimationFrame(this.#frame);
    this.#look();
    if (this.#state.playing) this.#frame = requestAnimationFrame(() => this.#tick());
  }
  #look() {
    for (const watched of this.#watched) watched();
    const ms = this.at();
    if (this.#until !== undefined && ms >= this.#until) {
      this.#until = undefined;
      this.video.pause();
      return;
    }
    const now = this.#said ?? lineAt(this.#lines, ms + LANDS_MS);
    const word = wordAt(this.#lines[now], ms);
    const seconds = Math.floor(ms / 1000);
    if (now === this.#now && word === this.#word && seconds === this.#seconds) return;
    this.#now = now;
    this.#word = word;
    this.#seconds = seconds;
    this.#tell();
  }

  /** The text it goes by, which may change under it, as a translation comes. */
  goBy(lines: ReadonlyArray<Line>) {
    this.#lines = lines;
    this.#said = undefined;
    this.#now = -1;
    this.#look();
    this.#tell();
  }
  /** Loads the file, to stand at `from` ms, playing or not as it was. */
  load(src: string | undefined, from: number | undefined) {
    const playing = this.#state.playing || this.#playsNext;
    this.#playsNext = false;
    this.#from = from;
    this.#until = undefined;
    this.#said = undefined;
    if (src === undefined) {
      this.video.removeAttribute("src");
      this.video.load();
      return this.#set({ stage: "idle", playing: false });
    }
    this.#set({ stage: "loading" });
    this.video.src = src;
    this.video.load();
    if (playing) this.play();
    this.#look();
  }
  /** What was asked for before the file is there waits for it. */
  waits() {
    if (this.#state.stage !== "ready") this.#set({ stage: "loading" });
  }
  cant(lost?: "gone" | "offline") {
    this.#set({ stage: "cant", playing: false, lost });
  }

  play() {
    if (!this.video.getAttribute("src")) this.#playsNext = true;
    if (this.video.ended) this.video.currentTime = 0;
    void this.video.play().catch(() => {});
  }
  readonly toggle = () => {
    if (this.#state.stage === "cant") return;
    this.#until = undefined;
    this.#said = undefined;
    if (this.video.paused || this.video.ended) return this.play();
    this.#playsNext = false;
    this.video.pause();
  };
  /** Goes to `ms`, playing on only if it played. */
  readonly seek = (ms: number) => {
    this.#until = undefined;
    this.#said = undefined;
    if (this.#state.stage === "ready") this.video.currentTime = Math.max(0, ms) / 1000;
    else this.#from = Math.max(0, ms);
    this.#look();
  };
  /** So many ms on, or back where it is less than 0, within the file. */
  readonly jump = (by: number) => {
    const { length } = this.#state;
    const to = Math.max(0, this.at() + by);
    this.seek(length > 0 ? Math.min(to, length * 1000) : to);
  };
  /** Plays from `ms` on, wherever it stood. */
  readonly playFrom = (ms: number) => {
    this.seek(ms);
    if (this.#state.stage !== "cant") this.play();
  };
  /** Plays line `n` from its start: that line alone where the video stood, and on where it played. */
  readonly say = (n: number) => {
    const line = this.#lines[n];
    if (line === undefined) return;
    const played = this.#state.playing && this.#until === undefined;
    this.seek(line.at);
    if (this.#state.stage === "cant") return;
    if (!played) {
      this.#until = line.end;
      this.#said = n;
    }
    this.play();
  };
  /** The line before, the same again, or the next. */
  readonly step = (by: -1 | 0 | 1) => {
    if (this.#lines.length === 0) return;
    const now = this.#said ?? lineAt(this.#lines, this.at() + LANDS_MS);
    this.say(Math.min(this.#lines.length - 1, Math.max(0, now + by)));
  };
  setSpeed(speed: number) {
    // Its default too, so that a file loaded after the pick plays at it.
    this.video.defaultPlaybackRate = speed;
    this.video.playbackRate = speed;
    this.#set({ speed });
  }
  /** Whether silence goes by faster, where this browser hears it (`hearsSilence`). */
  skipSilence(on: boolean) {
    if (on === this.#state.skips) return;
    this.#deaf?.();
    this.#deaf = on
      ? listen(this.video, (silent) => {
          const { speed } = this.#state;
          this.video.playbackRate = silent ? Math.max(speed, THROUGH_SILENCE) : speed;
        })
      : undefined;
    this.#set({ skips: on });
  }
  /** From 0 to 1; any but 0 is heard, so it ends the mute. */
  setVolume(to: number) {
    this.video.volume = Math.min(1, Math.max(0, to));
    if (to > 0) this.video.muted = false;
  }
  /** Back from it the sound is as loud as it was; of one turned down to nothing, half as loud as it can be. */
  mute(muted: boolean) {
    this.video.muted = muted;
    if (!muted && this.video.volume === 0) this.video.volume = 0.5;
  }
  readonly #places: Array<HTMLElement> = [];
  /**
   * Puts the video in `el` until the answer is called: the last place to ask has
   * it, and as that one goes, the one that asked before it, since while it moves
   * both stand for a moment. With none it waits out of sight in the page, as a
   * browser pauses a video taken off it.
   */
  readonly standIn = (el: HTMLElement) => {
    this.#places.push(el);
    this.#stand();
    return () => {
      this.#places.splice(this.#places.lastIndexOf(el), 1);
      this.#stand();
    };
  };
  #stand() {
    if (this.#off.signal.aborted) return;
    const el = this.#places.at(-1);
    this.video.className = el === undefined ? "hidden" : "absolute inset-0 size-full";
    if (this.video.parentElement !== (el ?? document.body))
      (el ?? document.body).append(this.video);
  }
  end() {
    this.#deaf?.();
    this.#off.abort();
    cancelAnimationFrame(this.#frame);
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.video.remove();
  }
}
