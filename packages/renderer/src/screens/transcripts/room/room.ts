// What an open text gives everything that stands in it: whose file it is, its
// lines, the player, and what is shown.  The parts beside the text (ask/,
// translate/, notes/, speech/) read it here and are given nothing else.
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Action, FileOwner, Passage, Result } from "@/store";
import type { Place } from "./places";
import type { Line, Player } from "./player";

export type Kept = NonNullable<Result["transcripts"]>[number];

/** The file whose text is open, a download's or one of the person's own. */
export interface OpenFile {
  readonly of: FileOwner;
  readonly item: { readonly site: string; readonly id: string };
  readonly title: string;
  /** Moves whenever its texts do. */
  readonly revision: string;
  /** Where its media is; none for one whose files are gone. */
  readonly path: string | undefined;
  /** Whether it is a video or a sound; a download of subtitles alone has nothing to play. */
  readonly plays: boolean;
  /** Whether it is known to have sound. */
  readonly sounds: boolean;
  /** Whether it is there to be played: `offline`, its drive isn't connected. */
  readonly state: Result["state"];
  readonly texts: ReadonlyArray<Kept>;
  /** What the core offers on it, of the file and of its text alike. */
  readonly actions: ReadonlyArray<Action>;
  /** Of a download: its record, and the download that shows it in Downloads. */
  readonly result: Result | undefined;
  readonly task: string | undefined;
  readonly making: Result["makingText"];
}

/** A place in the text: a line by its number, and in it a word by its characters; without, the whole line. */
export interface Spot {
  readonly line: number;
  readonly word?: { readonly from: number; readonly to: number };
}

export interface Room {
  readonly file: OpenFile;
  /** The transcript shown. */
  readonly shown: Kept;
  /** Shows the file's current transcript in place of one picked. */
  readonly showCurrent: () => void;
  /** Whether whoever led here wants the languages it can be translated into at once. */
  readonly languages: boolean;
  /** What is read of it so far, and whether that is all: one of hours comes a piece at a time. */
  readonly passages: ReadonlyArray<Passage>;
  readonly whole: boolean;
  /** Every line of it in order, each with its translation where `under` names a language. */
  readonly lines: ReadonlyArray<Line>;
  readonly player: Player;
  /** The language each line's translation stands under it in; none shows none. */
  readonly under: string | undefined;
  /** What is shown, where that is a translation of an earlier text: it reads alone, since no text has its lines now. */
  readonly earlier: Kept | undefined;
  /** Whether the lines read hold that translation, so that one without it has none. */
  readonly underRead: boolean;
  /** Shows it in a language, one it is translated into from an earlier text alone; none shows the text by itself. */
  readonly setUnder: (language: string | undefined) => void;
  /** Plays from a moment, in ms of the file, and shows its line. */
  readonly playFrom: (ms: number) => void;
  /** Says what a word or a line means, beside the text; absent while nothing answers (ask/). */
  readonly explain: ((spot: Spot) => void) | undefined;
}
/** The translation of `text` into `language`, line for line, where the file has one. */
export const translationOf = (
  file: OpenFile,
  text: Kept,
  language: string | undefined,
): Kept | undefined =>
  file.texts.find(
    (t) =>
      t.source === "translated" &&
      t.language === language &&
      t.of?.source === text.source &&
      t.of.language === text.language,
  );
/** The one it has in that language of an earlier text. */
export const earlierIn = (file: OpenFile, language: string | undefined): Kept | undefined =>
  file.texts.find((t) => t.earlier === true && t.language === language);
/** Whether its translation into `language` is being made. */
export const isTranslating = (file: OpenFile, language: string | undefined): boolean =>
  file.making?.some(
    (w) => w.does === "translation" && w.to === language && w.state !== "unwritten",
  ) === true;
/**
 * What is read in the place of `text` once it is shown in `language`: a
 * translation of an earlier text, which stands under none, until the one that
 * replaces it is under way.  Undefined where `text` itself is read.
 */
export const insteadOf = (
  file: OpenFile,
  text: Kept,
  language: string | undefined,
): Kept | undefined =>
  language === undefined ||
  isTranslating(file, language) ||
  translationOf(file, text, language) !== undefined
    ? undefined
    : earlierIn(file, language);
/** What the video and its controls are drawn from: an open text's room, or a thing's details with no lines. */
export type Played = Pick<Room, "file" | "player" | "lines"> & {
  /** The transcript `lines` are of, where that isn't the file's current one. */
  readonly shown?: Kept;
  /** It plays without its text, whose keys go line by line. */
  readonly keyless?: boolean;
  /** Where it stands and what puts it elsewhere, of one that plays without its text; an open text has its own (places.ts). */
  readonly stand?: { readonly at: Place; readonly put: (to: Place) => void };
  /** Once it stands outside its details (screens/playing), with its own way back and its end. */
  readonly alone?: {
    readonly place: Exclude<Place, "side">;
    readonly put: (to: "float" | "sound") => void;
    readonly show: () => void;
    readonly stop: () => void;
  };
};
export const PlayedCtx = createContext<Played | undefined>(undefined);
export const usePlayed = (): Played => {
  const played = useContext(PlayedCtx);
  if (played === undefined) throw new Error("usePlayed outside what plays");
  return played;
};
export const RoomCtx = createContext<Room | undefined>(undefined);
export const useRoom = (): Room => {
  const room = useContext(RoomCtx);
  if (room === undefined) throw new Error("useRoom outside an open text");
  return room;
};
/** What `read` gives of the player, drawn again only as that changes. */
export const usePlayer = <T>(player: Player, read: () => T): T =>
  useSyncExternalStore(player.subscribe, read);

/** The action the core offers under `code`, where it can be done now. */
export const offered = (file: OpenFile, code: string): Action | undefined =>
  file.actions.find((a) => a.code === code && a.unavailable === undefined);
export const textOf = ({ lines }: Room, { line, word }: Spot): string => {
  const said = lines[line]?.text ?? "";
  return word === undefined ? said : said.slice(word.from, word.to);
};
