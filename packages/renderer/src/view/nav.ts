// The window's screens, and how a screen shows another one.
import { createContext, useContext, useEffect, useRef } from "react";
import type { Feature } from "@arroxy/contract/features";
import { Covered } from "@/components/cover";
import { shared } from "@/lib/shared";
import type { Action, BesideFile, Result } from "@/store";
import type { LineId } from "./siteProfile";

export type Screen =
  | "queue"
  // What is downloaded from other people by BitTorrent, and shared with them.
  | "torrents"
  | "library"
  | "profiles"
  | "signIns"
  | "explore"
  | "transcripts"
  | "agents"
  | "settings"
  // The preview page of a feature that isn't built yet: the one `At.coming` names.
  | "coming"
  // What Arroxy can do, each feature with its demonstration.
  | "canDo"
  // A checkout's app's contact sheet (dev/Scenarios.tsx), never in a package's.
  | "scenarios";
/** Where on a screen to land, such as the profile a pencil edits. */
/** `settings`: `about`, `updates`, `appearance`, `sidebar`, `ai` and `speed`, the pages that hold them; `hotkey` and `command`, the rows of the shortcut and of the `arroxy` command; `choice.<key>`, that one of the user's defaults; `route`, the proxy's row; `encoders`, the row that converts on the graphics card; `asks.vote`, the switch of a vote's question; `links`, Profiles for links; `site_key.<site>`, that site's own key's row. */
/** `coming`: the id of the coming entry (view/coming.ts) whose page shows. */
export type At = {
  readonly profile?: string;
  readonly coming?: string;
  /** With `coming`: the page opens with its vote's question showing. */
  readonly ask?: boolean;
  readonly settings?: SettingsAt;
  /** With `canDo`: the feature it opens on. */
  readonly feature?: Feature;
  /** With `queue`: the link box, ready to type in; Several links; or the More menu, opened. */
  readonly downloads?: "box" | "several" | "more";
  /** With `settings: "links"`: the lines of Profiles for links it marks. */
  readonly lines?: ReadonlyArray<LineId>;
  /** With `settings: "links"`: the profile whose page led there, which the page leads back to. */
  readonly from?: string;
  /** With `library`: the list whose page shows, such as a course; none, the entries.  With `transcripts`: the playlist whose page of texts shows, or, with `item`, the one it was opened from. */
  readonly list?: { readonly site: string; readonly id: string };
  /** With `queue`: the download whose details open, such as the copy Watch's Already in Downloads shows. */
  readonly task?: string;
  /** With `task`: its details open on the field for a new link. */
  readonly newLink?: true;
  /** With `task`: its details open on that tab. */
  readonly tab?: "transcript";
  /** With `transcripts`: the thing whose transcript shows, that of its file `result` or `own`. */
  readonly item?: { readonly site: string; readonly id: string };
  /** With `item`: the download's file, in that download's details where `task` still shows it. */
  readonly result?: string;
  /** With `item`: the file in a folder of the person's own, in the Library's details. */
  readonly own?: string;
  /** With `tab`, `result` or `own`: the moment its transcript opens at. */
  readonly moment?: Moment;
  /** With `transcripts`, and `item` or `list`: where in the Library it was opened, which it leads back to. */
  readonly inLibrary?: At;
  /** With `transcripts` and `item`: what stands beside the text. */
  readonly side?: "summary" | "chat";
  /** With `transcripts` and `item`: the text opens on the languages it can be translated into. */
  readonly languages?: true;
  /** With `task`, a list: its details open on the files it left out. */
  readonly leftOut?: true;
  /** With `task`: its details open on that row of its choices. */
  readonly row?: ChoicesRow;
  /** With `signIns`: the site whose row shows, as a sign-in's Sign in on Sites names it. */
  readonly site?: string;
  /** With `signIns`: Sign in to a site… opens, as Choose sites does.  With `transcripts` and a `list`: its search box is ready to type in. */
  readonly search?: boolean;
};
/** A moment a search found: when, or none for all of them, the words that found it, and which transcript says them where the current one doesn't. */
export type Moment = {
  readonly at?: number;
  readonly words: string;
  readonly transcript?: { readonly source: string; readonly language?: string };
};
/** Where Settings opens: see `At.settings`. */
export type SettingsAt =
  | "route"
  | "about"
  | "asks.vote"
  | "encoders"
  | "links"
  | "ai"
  | "updates"
  | "appearance"
  | "sidebar"
  | "speed"
  | "limits"
  | "hotkey"
  | "command"
  | "torrents"
  | `torrents.${string}` // one setting of theirs, by its key
  | `limits.${string}` // one site's, by its key
  | `choice.${string}`
  | `site_key.${string}`;
/** The rows of a download's choices that an action asking for a value leads to. */
export type ChoicesRow = "speedLimit" | "startTime";
export const GoCtx = createContext<(s: Screen, at?: At) => void>(() => {});
/** Shows another of the window's screens, at `at` when given. */
export const useGo = () => useContext(GoCtx);
/** Where the last go landed, a new object each time. */
export const LandedCtx = createContext<{ readonly at: At }>({ at: {} });
/** The goes that landed, so what mounts again later doesn't land there again. */
const landings = new WeakSet<object>();
/** Closes the pane that lies over Downloads' main area, whichever it is. */
export const UncoverCtx = createContext<() => void>(() => {});
/**
 * Runs `land` once for each go to Downloads that lands on `place`
 * (`At.downloads`), also one that opened the screen.  A pane that covers the
 * main area, as in a narrow window, closes first for a place in that area;
 * one that stands beside it stays, with what the person began in it.
 */
export const useLanding = (place: NonNullable<At["downloads"]>, land: () => void) => {
  const landed = useContext(LandedCtx);
  // Several links is a pane itself, and takes the place of whichever shows.
  const under = useContext(Covered) !== undefined && place !== "several";
  const uncover = useContext(UncoverCtx);
  const now = useRef(land);
  now.current = land;
  useEffect(() => {
    if (landed.at.downloads !== place || landings.has(landed)) return;
    if (under) return uncover();
    landings.add(landed);
    now.current();
  }, [landed, place, under, uncover]);
};
/** The screen that is up, whatever pane or panel stands beside it. */
export const ScreenCtx = createContext<Screen>("queue");

/**
 * The feedback form in the side pane: `open` while it shows, `show`
 * opens it beside whatever screen is up, about the failed download with
 * that task id when given, and `offered` says whether this
 * core takes feedback at all, as the sidebar's Feedback does. It is the
 * window's own, so the actions that mean it, such as the ask's Send
 * feedback, reach it here.
 */
export const FeedbackCtx = createContext<{
  readonly open: boolean;
  readonly show: (about?: string) => void;
  readonly offered: boolean;
}>({
  open: false,
  show: () => {},
  offered: false,
});
export const useFeedbackPane = () => useContext(FeedbackCtx);

/**
 * The import's question after old Arroxy in the side pane: `open` while it
 * shows, `show` opens it beside the queue, as its notice's Choose does.
 */
export const ImportPaneCtx = createContext<{ readonly open: boolean; readonly show: () => void }>({
  open: false,
  show: () => {},
});
export const useImportPane = () => useContext(ImportPaneCtx);

/** The steps of going back to old Arroxy in the side pane, which About opens. */
export const GoBackPaneCtx = createContext<{ readonly open: boolean; readonly show: () => void }>({
  open: false,
  show: () => {},
});
export const useGoBackPane = () => useContext(GoBackPaneCtx);

/** What's new in the side pane, which the release-notes action opens beside any screen. */
export const NotesPaneCtx = createContext<{ readonly open: boolean; readonly show: () => void }>({
  open: false,
  show: () => {},
});
export const useNotesPane = () => useContext(NotesPaneCtx);

// The Library entry whose details the side pane shows, by its key (view/libraryEntries.ts).
const itemShown = shared<string | undefined>(undefined);
/**
 * The document that shows in the place of the details of the entry `of`, by its key, until
 * the person goes back to them or the pane shows something else.
 */
export const documentShown = shared<{ readonly of: string; readonly file: BesideFile } | undefined>(
  undefined,
);
/** Whether that entry's details show now, asked once something it waited for ended; not while a document is read in their place. */
export const itemPaneShows = (key: string) =>
  itemShown.get() === key && documentShown.get() === undefined;
const showItem = (key: string | undefined) => {
  documentShown.set(undefined);
  itemShown.set(key);
};
/** The Library entry whose details show beside the Library, and what shows another's, or with none closes them. */
export const useItemPane = () => ({ shown: itemShown.use(), show: showItem });
/** The list whose page shows, and whether a thing, by its key, stands on it: what is played from its details is played in it. */
export const pageShown = shared<
  | {
      readonly list: NonNullable<At["list"]>;
      readonly has: (key: string) => boolean;
    }
  | undefined
>(undefined);
/** In place of an entry's key: the pane holds the person's own folders. */
export const FOLDERS = "folders";

/**
 * An action that asks in the side pane (screens/actions) beside any screen:
 * one on a downloaded file, with the result it acts on, both as the row's
 * menu read them, the pane following the result from there, and with `also` on
 * others with it; or, with no
 * result, Limit speed… or Get subtitles on several downloads.
 */
export type ActionShown = {
  readonly action: Action;
  readonly result?: Result;
  /** Other results the same is made of, with the same choices, by id. */
  readonly also?: ReadonlyArray<string>;
};
/** What tells one shown action from another, so a new one opens fresh. */
export const shownKey = (a: ActionShown) =>
  `${a.result?.ref.id ?? JSON.stringify(a.action.call)} ${a.action.code}`;
export const ActionPaneCtx = createContext<{
  readonly shown: ActionShown | undefined;
  readonly show: (a: ActionShown) => void;
}>({ shown: undefined, show: () => {} });
export const useActionPane = () => useContext(ActionPaneCtx);
