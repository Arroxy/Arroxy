// Which profile a link gets when nobody picked one (ARCHITECTURE.md, Adds and
// subscriptions, "Which profile a link gets"): the lines a person sees and
// changes, and the one order they are read in.  The rules alone: Settings
// keeps the lines, Tasks reads the links and writes what they get.
//
// A line chooses a profile and nothing else, so a choice is never explained by
// two of them.  They are read from the link, never from its look-up, but for
// the last two, which step in once a look-up found that the profile takes
// nothing of what the link holds.

import { kindLines, lineSettings, type onlyLines } from "@arroxy/contract/values";

/** A kind of link with a line of its own, by the library type its site gives it. */
export type KindLine = (typeof kindLines)[number];
/** What a link may hold alone that has a line of its own. */
export type OnlyLine = (typeof onlyLines)[number];
/** Whether a setting's key is such a line's. */
export const isLineSetting = (key: unknown): boolean =>
  (Object.values(lineSettings) as ReadonlyArray<unknown>).includes(key);
/** The line a link came by; its names are the contract's `ProfileFrom`, less a pick. */
export type LineName = "site" | KindLine | "yours" | OnlyLine;

/**
 * The lines as they act for one device: none that is off, whose profile is
 * hidden or removed, or that sleeps while the device gives every link its own
 * profile.
 */
export interface LinkLines extends Readonly<Partial<Record<KindLine | OnlyLine, string>>> {
  /** Each site's, by the key its links' profile goes by (`LinkAt.site`). */
  readonly sites: ReadonlyMap<string, string>;
  /** Everything else's: the device's own. */
  readonly yours: string;
}

/** What a link says of itself that a line goes by. */
export interface LinkAt {
  /** The site whose line it is, which may be a part of the site it is keyed at. */
  readonly site: string;
  readonly libraryType?: string;
}

/** The profile a link gets, and the line it came by; `undefined` for an input that is no link. */
export const lineFor = (
  lines: LinkLines,
  link: LinkAt | undefined,
): { readonly profile: string; readonly from: Exclude<LineName, OnlyLine> } => {
  const site = link && lines.sites.get(link.site);
  if (site !== undefined) return { profile: site, from: "site" };
  const kind = kindLines.find((k) => k === link?.libraryType);
  const given = kind && lines[kind];
  return given === undefined
    ? { profile: lines.yours, from: "yours" }
    : { profile: given, from: kind! };
};

/**
 * The line for a link that holds `has` alone, each a kind a profile makes,
 * where its profile was to make `kind`; none where a person has a choice to
 * make, or asked for its words alone.
 */
export const onlyLineFor = (kind: string, has: ReadonlyArray<string>): OnlyLine | undefined =>
  has.length !== 1 || kind === "subtitles"
    ? undefined
    : has[0] === "images"
      ? "pictures"
      : has[0] === "audio"
        ? "sound"
        : undefined;
