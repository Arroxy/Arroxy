// Where the video stands in an open text, and how much room it has, how loud it
// is and how its subtitles look: this window's own picks, kept on this device.
import { shared } from "@/lib/shared";
import { listChoice } from "@/view/listChoices";
import type { OpenFile } from "./room";

export const PLACES = ["side", "large", "float", "sound"] as const;
/** `side`, over what stands beside the text; `large`, with the text beside it; `float`, over the text; `sound`, a bar at the foot. */
export type Place = (typeof PLACES)[number];
interface Kept {
  readonly place: Place;
  /** The floating video's end and bottom edges from the room's, and its width, in px. */
  readonly float: { readonly end: number; readonly bottom: number; readonly width: number };
}
const KEY = "arroxy.text.video";
const usual: Kept = { place: "side", float: { end: 16, bottom: 16, width: 400 } };
const read = (): Kept => {
  try {
    const was = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Kept>;
    const place = PLACES.find((p) => p === was.place) ?? usual.place;
    const float = { ...usual.float, ...was.float };
    return Object.values(float).every(Number.isFinite) ? { place, float } : { ...usual, place };
  } catch {
    return usual;
  }
};
const kept = shared<Kept>(read());
export const useVideoPlace = kept.use;
export const putVideo = (to: Partial<Kept>) => {
  kept.set({ ...kept.get(), ...to });
  try {
    localStorage.setItem(KEY, JSON.stringify(kept.get()));
  } catch {
    // For this window alone.
  }
};

// Whether a video that plays without its text shows what is said on its picture, kept on this device.
const WORDS = "arroxy.playing.subtitles";
const subtitles = shared(
  (() => {
    try {
      return localStorage.getItem(WORDS) === "1";
    } catch {
      return false;
    }
  })(),
);
export const useSubtitles = subtitles.use;
export const putSubtitles = (on: boolean) => {
  subtitles.set(on);
  try {
    localStorage.setItem(WORDS, on ? "1" : "0");
  } catch {
    // For this window alone.
  }
};

// Beside an open text its words stand on the picture too, until the person turns them off in this window.
const besideText = shared(true);
/** Whether the words stand on the picture, and what turns that; `alone`: one that plays without its text. */
export const useWords = (alone: boolean) => {
  const [by, beside] = [subtitles.use(), besideText.use()];
  return alone ? ([by, putSubtitles] as const) : ([beside, besideText.set] as const);
};

/** A pick kept under `name` on this device; `read` makes one of whatever was kept there. */
const keptPick = <T>(name: string, read: (was: unknown) => T) => {
  const pick = shared<T>(
    (() => {
      try {
        return read(JSON.parse(localStorage.getItem(name) ?? "null"));
      } catch {
        return read(null);
      }
    })(),
  );
  return {
    get: pick.get,
    use: pick.use,
    put: (to: T) => {
      pick.set(to);
      try {
        localStorage.setItem(name, JSON.stringify(to));
      } catch {
        // For this window alone.
      }
    },
  };
};
const within = (v: unknown, least: number, most: number, usual: number): number =>
  typeof v === "number" && v >= least && v <= most ? v : usual;

/** How loud whatever plays here is, from 0 to 1. */
export const volume = keptPick("arroxy.playing.volume", (was) => within(was, 0, 1, 1));

/** Where a video stands that plays in a thing's details: its own pick beside an open text's, as the page is another. */
const stands = keptPick(
  "arroxy.playing.stands",
  (was): Place => PLACES.find((p) => p === was) ?? "side",
);
export const putStands = stands.put;
export const standsNow = stands.get;
/** As picked, where there is room for it: on a phone the details are the page, and beside them is the bar. */
export const useStands = (narrow: boolean): Place => {
  const at = stands.use();
  return narrow && at !== "sound" ? "side" : at;
};
/** Whether the large picture fills the page now, which lies under it out of reach. */
export const fillsPage = shared(false);

/** How many times their usual size the subtitles are. */
export const SIZES = [0.7, 0.85, 1, 1.25, 1.5, 1.8] as const;
export interface Look {
  /** One of `SIZES`, by its place there. */
  readonly size: number;
  /** How far up they stand, from 0, over the controls, to 100, at the picture's top. */
  readonly up: number;
  /** Whether a dark ground lies under them. */
  readonly ground: boolean;
  /** The language of a second text under them, where the file has one in it. */
  readonly second: string | undefined;
}
export const look = keptPick("arroxy.playing.look", (v): Look => {
  const was = (typeof v === "object" && v !== null ? v : {}) as Partial<Look>;
  return {
    size: Math.round(within(was.size, 0, SIZES.length - 1, 2)),
    up: within(was.up, 0, 100, 0),
    ground: was.ground === true,
    second: typeof was.second === "string" ? was.second : undefined,
  };
});

// How much later than written a file's subtitles are shown, in ms: that file's alone.
const shifts = listChoice("arroxy.playing.shift", (v): v is number => Number.isFinite(v));
const shiftKey = ({ of }: OpenFile) => ({ site: of._tag, id: of.id });
export const useShift = (file: OpenFile): number => shifts.use(shiftKey(file)) ?? 0;
export const putShift = (file: OpenFile, ms: number): void =>
  shifts.keep(shiftKey(file), ms === 0 ? undefined : ms);
