// What the extension's parts say to each other.  A page's script and the
// extension's own pages have messages apart, and the background checks who
// sent each (background/doors.ts).

import type { Permissions } from "./browser.ts";
import type { Standing } from "./channel.ts";

// ---- What a page has.

export type Kind = "video" | "sound" | "picture" | "file";
/** Something on a page that Arroxy could be asked for. */
/**
 * How near what a page lists is to what the person pointed at, or else to what
 * the page is about.  `likely`: it is that, as far as the page says; `maybe`: it
 * may be; `whole`: it is the page's own link, for Arroxy to look through, where
 * nothing says that the page is about that video; `linked`: the page only links
 * to it.  None: the page has it itself.
 */
export type Rank = "likely" | "maybe" | "whole" | "linked";
export interface Thing {
  readonly link: string;
  readonly title: string;
  readonly kind: Kind;
  /** How long it runs, in seconds, where the page says. */
  readonly secs?: number;
  /** What the page shows of it, for the person to know before they press: whether it can be downloaded is Arroxy's to say. */
  readonly live?: true;
  readonly locked?: true;
  readonly rank?: Rank;
}
/** The one thing to download where nothing else was said: the only one there, or the only likely one. */
export const mainOf = (things: ReadonlyArray<Thing>): Thing | undefined => {
  const likely = things.length === 1 ? things : things.filter((t) => t.rank === "likely");
  return likely.length === 1 ? likely[0] : undefined;
};
/** A page as its script reads it.  `list`: the page is one.  `things`: what the page is about first. */
export interface PageLook {
  readonly url: string;
  readonly title: string;
  readonly shape: "some" | "list";
  readonly things: ReadonlyArray<Thing>;
  /** The list a video's page is watched in. */
  readonly beside?: { readonly title: string; readonly things: ReadonlyArray<Thing> };
  /** A video stands there that the button could stand at. */
  readonly player: boolean;
  /** Where the page's own video stands in the window, for a picture of it. */
  readonly at?: Box;
}
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The window's own width, which a picture of it may have in finer dots. */
  readonly wide: number;
}

// ---- The page's script and the background.

/**
 * What a page's script sends.  `doc` names its document, chosen as it
 * starts.  Nothing here can start a download: the most a page's own process
 * could say falsely is where a video stands and what its link is.
 */
export type FromPage = { readonly doc: string } & (
  | { readonly is: "here" }
  /** How many things the page has, for the toolbar's number. */
  | { readonly is: "count"; readonly count: number }
  /**
   * Asks for a button for the video `at`, a number of the script's own.
   * `thing` is absent where the link isn't sure.
   */
  | {
      readonly is: "stand";
      readonly at: number;
      readonly thing?: Thing;
      readonly pointed: boolean;
      readonly dark: boolean;
      /** The video has no room for the button's words. */
      readonly small: boolean;
    }
  /** The pointer came to the video of this button, which stood there before. */
  | { readonly is: "pointed"; readonly at: number }
  /** The video, its link or its button is gone. */
  | { readonly is: "gone"; readonly at: number }
  /** A press or Escape on the page beside what hangs there. */
  | { readonly is: "away" }
);
/** Answers `here`: whether the button may stand on this page, and when it shows. */
export interface MayStand {
  readonly on: boolean;
  readonly show: "always" | "point";
}
/**
 * Answers `stand`: the button's frame, as a path in the extension with its
 * one-time key; the page's script makes the address, since Chrome gives a
 * page one of its own for each session.
 */
export interface Stood {
  readonly frame?: string;
}
/** What the background sends a page's script. */
export type ToPage =
  | ({ readonly is: "may" } & MayStand)
  /** The button `at` is drawn, so it may come into sight. */
  | { readonly is: "drawn"; readonly at: number }
  /** The pointer came on the button `at`, or left it. */
  | { readonly is: "over"; readonly at: number; readonly over: boolean }
  /** The button `at` stays though nobody points: it is in use. */
  | { readonly is: "stay"; readonly at: number; readonly stay: boolean }
  /** Takes the button away, as the person hid it. */
  | { readonly is: "leave"; readonly at: number }
  /** Hangs a frame from the button `at`; with none, in the corner. */
  | {
      readonly is: "hang";
      readonly what: Hung;
      readonly frame: string;
      readonly at?: number;
    }
  | { readonly is: "height"; readonly what: Hung; readonly height: number }
  | { readonly is: "close"; readonly what: Hung }
  /** Whether the button or what hangs stood still, in view and on top for the last half second: answered true or false. */
  | { readonly is: "still"; readonly what: "button" | Hung; readonly at?: number }
  /** Reads the page: answered with a `PageLook`.  `choose`: for a video whose link wasn't sure, that of the button `at` or else the one right-clicked last. */
  | { readonly is: "look"; readonly choose?: true; readonly at?: number }
  /** The words of the link that was right-clicked: answered with a text. */
  | { readonly is: "words"; readonly link: string }
  /** The video that was right-clicked, as the browser tells of it: answered with a `Pointed`. */
  | ({ readonly is: "clicked" } & Clicked)
  /** The links in what is selected: answered with `Thing`s. */
  | { readonly is: "selected" }
  /** How far the video of button `at` has played, in seconds: answered with a number. */
  | { readonly is: "moment"; readonly at: number };
export type Hung = "menu" | "card";
/** What the browser says of a right-click on a video: its file, and the frame's address where it was in one. */
export interface Clicked {
  readonly src?: string;
  readonly frame?: string;
}
/** What was right-clicked.  `unsure`: a video whose link isn't sure. */
export type Pointed = { readonly thing: Thing } | { readonly unsure: true };

// ---- The extension's own pages and the background.

/** How many of a page's things the toolbar's window lists; a window of their own has all. */
export const LISTED = 4;

/** What a frame in a page is for.  `hide` is the menu that takes the button away. */
export type FrameKind = "button" | "menu" | "hide" | "card";
/** The extension's own windows, which no page holds. */
export type OwnKind = "popup" | "window" | "first";

export type Question = "where" | "show" | "big";
/** Whether Arroxy takes over the browser's own downloads, of at least `from` bytes, but at the sites in `not`. */
export interface BigFiles {
  readonly on: boolean;
  readonly from: number;
  readonly not: ReadonlyArray<string>;
}
export interface Settings {
  /** Where the button may stand: at every site, only at `sites`, or nowhere. */
  readonly where: "all" | "picked" | "off";
  readonly sites: ReadonlyArray<string>;
  /** Sites the person hid it on. */
  readonly hidden: ReadonlyArray<string>;
  readonly show: "always" | "point";
  /** The first page's questions that have an answer. */
  readonly answered: ReadonlyArray<Question>;
  /** The profiles used last, the latest first. */
  readonly recent: ReadonlyArray<string>;
  readonly big: BigFiles;
}

/** What the extension says of a link or a download, which its button, rows and cards word. */
export type Mark =
  /** Nothing of it in Arroxy. */
  | { readonly is: "new" }
  | { readonly is: "opening" }
  /** It was going on as Arroxy closed, and goes on once Arroxy is open. */
  | { readonly is: "closed" }
  | { readonly is: "looking" }
  | { readonly is: "line" }
  /** `finishing`: all of it is here, and its file is being made ready, of which nothing says how far it is. */
  | { readonly is: "running"; readonly share?: number; readonly finishing?: true }
  | { readonly is: "paused"; readonly share?: number }
  /** Waits by itself, such as for a site that refused it. */
  | { readonly is: "waits"; readonly code: string }
  /** Waits for the person, in Arroxy's window; `code`: why, the core's or, where the link has nothing of the kind asked for, `lacks_` and that kind. */
  | { readonly is: "person"; readonly code?: string; readonly signIn?: SignInAsked }
  | { readonly is: "failed"; readonly code: string }
  /** The link doesn't lead to one video: what it holds is picked in a window of ours. */
  | { readonly is: "several" }
  | { readonly is: "done" }
  /** Arroxy has downloaded it before, or by another way in. */
  | { readonly is: "had" }
  /** Another way in added it, and it is in Arroxy's downloads still. */
  | { readonly is: "there" };

/** What a download wants of the person's sign-in at a site, by the core's name for it: its `cookies`, or their `yes` to the one Arroxy has. */
export interface SignInAsked {
  readonly site: string;
  readonly ask: "cookies" | "yes";
  /** Of a `yes`, in the core's words for each: why it asks, whose sign-in it is, and the host of the page the download was added from. */
  readonly because?: string;
  readonly source?: "explore" | "extension" | "file" | "browser";
  readonly page?: string;
  /** Of a `yes`: the core's name for that very sign-in. */
  readonly account?: string;
}
/** A site whose sign-in Arroxy may use from this browser, and what became of it there, where that is known. */
export interface SignedIn {
  /** The core's name for the site. */
  readonly site: string;
  /** The domains it covers, the one a person knows it by first. */
  readonly domains: ReadonlyArray<string>;
  /** Arroxy can't tell a sign-in there from a visit. */
  readonly unsure?: true;
  /** `stopping`: the person stopped it, and Arroxy hasn't said yet that it is gone there. */
  readonly state?: "kept" | "signed_out" | "unread" | "stopping";
}
/** What the window that asks for a sign-in shows. */
export interface SignInWindow {
  /** The core's name for the site. */
  readonly site: string;
  /** The download it is for. */
  readonly task?: string;
  /** The domains whose cookies it takes, the one a person knows the site by first; none where it can't, or isn't known yet. */
  readonly domains?: ReadonlyArray<string>;
  readonly unsure?: true;
  readonly no?: string;
  readonly busy?: true;
  /** What the person said that was done: the site's cookies may be read, or the download goes on with their account, or without. */
  readonly said?: "on" | "with" | "without";
}

/** A download of the extension's own, as a list shows it. */
export interface Row {
  readonly id: string;
  readonly link: string;
  readonly title: string;
  readonly site: string;
  readonly mark: Mark;
  /** In bytes, each where the core says. */
  readonly done?: number;
  readonly total?: number;
  readonly rate?: number;
  /** The presses it offers now, by their codes. */
  readonly presses: ReadonlyArray<string>;
}
export interface Downloads {
  /** What goes on, needs someone or ended last, a few of each. */
  readonly rows: ReadonlyArray<Row>;
  readonly total: number;
}

export interface Profile {
  readonly key: string;
  /** The person's own name for it; else its name by `builtIn`. */
  readonly name?: string;
  readonly builtIn?: string;
  readonly icon?: string;
}
export interface ProfileGroup {
  readonly key: string;
  readonly name?: string;
  readonly starting?: string;
  readonly profiles: ReadonlyArray<Profile>;
}
/** What a profile comes to for one video: its file's size in bytes, where that is known, or that the video has nothing of its kind, by the core's word for that. */
export type Comes = { readonly bytes: number; readonly about?: true } | { readonly lacks: string };

/** A short word in the corner, with its ways on. */
export interface Note {
  readonly id: number;
  /** A key of the catalog's `note`, and what it names. */
  readonly says: string;
  readonly params?: { readonly [name: string]: string | number };
  readonly ways: ReadonlyArray<Way>;
  /** Arroxy is about to say more, such as the title: it stays until then. */
  readonly waits?: true;
}
/** What a card's button does. */
export type Way =
  | { readonly is: "cancel"; readonly task: string }
  | { readonly is: "change"; readonly task: string }
  /** Opens the window to pick from: what the page has, or what one link holds. */
  | { readonly is: "choose"; readonly several?: Thing }
  /** Opens Arroxy, at this download where one is meant. */
  | { readonly is: "show"; readonly task?: string }
  /** Shows a download's file in its folder. */
  | { readonly is: "folder"; readonly task: string }
  /** Opens the window that asks for a sign-in. */
  | { readonly is: "signIn"; readonly task: string; readonly site: string }
  /** Leaves the big files of a site to the browser from now on. */
  | { readonly is: "leave"; readonly site: string }
  /** Brings the button back where it was taken from, and changes nothing else. */
  | { readonly is: "unhide"; readonly from: Hidden };
/** Where the person took the button from: one video, one site, or everywhere. */
export type Hidden =
  | { readonly video: string }
  | { readonly site: string }
  | { readonly all: true };

/** One entry of what a link holds. */
export interface Entry {
  readonly id: string;
  readonly position: number;
  readonly title: string;
  readonly by?: string;
  readonly secs?: number;
  /** Arroxy has it already. */
  readonly had?: true;
  /** The person's own settings leave it out. */
  readonly out?: true;
  /** Ticked until the person picks. */
  readonly kept?: true;
}
/**
 * What a link holds, as Arroxy looks it up.  `waits`: the look-up waits, such
 * as for a sign-in; `one`: a single thing or a file, with nothing to pick;
 * `no`: it can't be had; `code` says why of these.  `left`: Arroxy no longer
 * has the look-up, as after it was closed, so it has to be looked up again.
 */
export interface Several {
  readonly is: "opening" | "looking" | "waits" | "asks" | "one" | "no" | "taken" | "left";
  readonly code?: string;
  /** Of `no`: Arroxy didn't take the link at all, so `code` is a refusal's and no failure's. */
  readonly refused?: true;
  readonly title?: string;
  readonly word?: string;
  readonly listed: number;
  readonly total?: number;
  /** More of it can be listed, or is being listed now. */
  readonly more?: true;
  readonly listing?: true;
  /** Listing it stopped short. */
  readonly stopped?: true;
  /** What the preselection takes of the entries not listed yet, at most. */
  readonly rest?: number;
  /** Looking it up waits for the person's sign-in, for this download. */
  readonly signIn?: SignInAsked & { readonly task: string };
}

/** What is told to one of the extension's pages: each field as it changes. */
export interface Told {
  /** What a frame in a page is for. */
  readonly kind?: FrameKind;
  /** What the frame names itself by after its one-time key is spent. */
  readonly token?: string;
  readonly several?: Several;
  /** Entries listed since; `fresh`: in place of all before. */
  readonly entries?: { readonly fresh?: true; readonly list: ReadonlyArray<Entry> };
  readonly standing?: Standing;
  /** To a frame in a page, only those it uses. */
  readonly settings?: Partial<Settings>;
  /** The browser lets the extension put a button on every site. */
  readonly every?: boolean;
  /** The person took back in the browser what the button needs on every site. */
  readonly lost?: boolean;
  /** They took back what taking over big files needs, and one may be `paused` in the browser's list still. */
  readonly bigLost?: "stays" | "paused";
  /** What the browser was asked for last was denied: what taking over big files needs, or the button. */
  readonly denied?: "files" | "button" | null;
  /** Picked sites the browser doesn't let the extension into, until the person is asked again. */
  readonly shut?: ReadonlyArray<string>;
  /** Of a private window: what is chosen there holds for its tab alone. */
  readonly privately?: boolean;
  /** The browser lets the extension into private windows. */
  readonly allowed?: boolean;
  readonly keys?: string;
  /** A frame's: the video it is for and how it stands. */
  readonly thing?: Thing | null;
  readonly mark?: Mark;
  readonly dark?: boolean;
  readonly host?: string;
  readonly groups?: ReadonlyArray<ProfileGroup>;
  /** The quick profiles the person chose in Arroxy, by key, in their order; empty where they chose none. */
  readonly quick?: ReadonlyArray<string>;
  /** The profile Arroxy gives the link, and what each comes to. */
  readonly given?: Profile;
  /** The button shows its icon alone. */
  readonly small?: boolean;
  readonly comes?: { readonly [profile: string]: Comes };
  /** None where the page can't be read, such as the browser's own. */
  readonly page?: PageLook | null;
  readonly marks?: { readonly [link: string]: Mark };
  readonly downloads?: Downloads;
  readonly signIns?: ReadonlyArray<SignedIn>;
  /** The browser couldn't read that list, so it may lack some. */
  readonly signInsUnread?: true;
  readonly signIn?: SignInWindow;
  /** The download that window is for; `null` once Arroxy has it no more. */
  readonly row?: Row | null;
  readonly note?: Note | null;
  /** What the window of ours is for. */
  readonly pick?: Picking;
  readonly moment?: number;
  /** Counts the presses that weren't taken, as the frame hadn't stood still: the person presses once more. */
  readonly again?: number;
}
/** What a window of ours picks from: links a page or a selection gave, or what one link holds. */
export type Picking = {
  readonly title: string;
  readonly page?: string;
  /** The tab it came from. */
  readonly tab?: number;
} &
  /**
   * `all`: the person chose these or their list already, so each is ticked; else
   * only the likely one is.  `unsaid`: they pointed at a video, and the page
   * doesn't say which of these it may be.
   */
  (
    | { readonly things: ReadonlyArray<Thing>; readonly all?: true; readonly unsaid?: true }
    | { readonly several: Thing }
    /** Nothing to pick: it asks for the sign-in at `site`, from the container its tab is in. */
    | { readonly signIn: { readonly site: string; readonly task?: string } }
  );

/** What one download takes beside its profile. */
export interface Take {
  readonly profile?: string;
  readonly part?: { readonly from: number; readonly to: number };
  readonly subtitles?: boolean;
}
/** Which entries an answer keeps, in the contract's own form. */
export type Keeping =
  | ReadonlyArray<string>
  | { readonly allBut: ReadonlyArray<string> }
  | {
      readonly preselected: {
        readonly but?: ReadonlyArray<string>;
        readonly also?: ReadonlyArray<string>;
      };
    };
/** What to set once the browser allows what these settings want. */
export interface OnYes {
  readonly settings: Partial<Settings>;
  readonly wants: Permissions;
}
/** What one of the extension's pages asks for. */
export type Ask =
  /** A frame's first word: its one-time key, or what it was given for the time after. */
  | { readonly is: "key"; readonly key: string }
  /** The button is drawn. */
  | { readonly is: "drawn" }
  /** How high a menu or a card has to be. */
  | { readonly is: "size"; readonly height: number }
  /** The pointer came on the button, or left it. */
  | { readonly is: "over"; readonly over: boolean }
  /** The button's press: what its words said as it was pressed. */
  | { readonly is: "press"; readonly said: Mark["is"] | "choose" }
  | { readonly is: "hang"; readonly what: "menu" | "hide" }
  /** Downloads what the frame is for, or `things` from a window of ours. */
  | ({ readonly is: "take"; readonly things?: ReadonlyArray<Thing>; readonly again?: true } & Take)
  /** Presses what a download offers. */
  | { readonly is: "row"; readonly task: string; readonly code: string }
  | { readonly is: "way"; readonly of: number; readonly way: number }
  /** Opens the window that asks for the sign-in at a site, for a download that waits for it or for any. */
  | { readonly is: "signIn"; readonly site: string; readonly task?: string }
  /** That window's: the person pressed, and the browser said yes or no to the cookies of `domains`. */
  | {
      readonly is: "signInUse";
      readonly site: string;
      readonly domains: ReadonlyArray<string>;
      readonly yes: boolean;
    }
  /** That window's: its download may use the very sign-in it showed, or goes on without. */
  | ({ readonly is: "signInMay"; readonly may: boolean } & Pick<
      SignInAsked,
      "site" | "source" | "account"
    >)
  | { readonly is: "signInAgain"; readonly site: string }
  | { readonly is: "signInOff"; readonly site: string }
  | { readonly is: "set"; readonly settings: Partial<Settings> }
  | { readonly is: "hide"; readonly where: "video" | "site" | "all" }
  /** Cancels the download of the video the frame is for. */
  | { readonly is: "cancel" }
  /** Lets the button stand only where one points. */
  | { readonly is: "point" }
  /** Asks what each profile comes to for one thing of the page; with none, no longer. */
  | { readonly is: "choices"; readonly thing?: Thing }
  /** Keeps these entries of what the window's link holds; none named: as they are ticked from the start. */
  | {
      readonly is: "answer";
      readonly keep?: Keeping;
      readonly profile?: string;
    }
  | { readonly is: "more" }
  /** Looks the window's link up again. */
  | { readonly is: "lookAgain" }
  /** Said before the browser is asked for a permission, as it may close the window that asks; `denied` once it said no. */
  | ({ readonly is: "asking" } & OnYes)
  | { readonly is: "denied" }
  | { readonly is: "start" }
  /** Opens Arroxy, at this download where one is meant. */
  | { readonly is: "show"; readonly task?: string }
  | { readonly is: "window"; readonly pick: Picking }
  | { readonly is: "first" }
  | { readonly is: "close" };
