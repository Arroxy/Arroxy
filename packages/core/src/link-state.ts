// What becomes of a download of a person's own link to one file when that link
// can't simply go on: it is asked again, waits for a new link, or starts over
// (ARCHITECTURE.md, Failures, "A link that stopped working").  Of any other
// download it holds only what `driveLost` writes: how often its drive lost the
// finished file.
//
// The rules alone, as steps from one state to the next, with no request and no
// write: Tasks keeps the state with the task and does what it says.

import type { Micros } from "./time.ts";

/** Why a download starts over: its site can't continue it, or its file changed. */
export type StartOverWhy = "cannot_continue" | "file_changed";

/**
 * A link that changed nothing, a new one or the download's own asked again: it
 * leads to another file, doesn't work either, or its site can't continue the
 * file.
 */
export interface RefusedLink {
  readonly why: "another_file" | "not_working" | "cannot_continue";
  readonly size?: number; // of the file it leads to
  // Where a person's Start over begins from it: one whose site can't continue
  // the file, or the download's own, whose file changed.
  readonly link?: string;
}

export interface LinkState {
  /** The link it goes on from, once a new one took its own link's place. */
  readonly link?: string;
  /**
   * No look-up found its file, or nothing is left of it, and its link gives way
   * to another until one does: its site refused the link, or `link` took its
   * own link's place so.
   */
  readonly first?: true;
  /**
   * The link before `link`, none for its own, until the first new bytes come
   * through that one: its site's second answer may still refuse it.
   */
  readonly was?: { readonly link?: string };
  /** A new link the person gave, not looked up yet. */
  readonly tries?: string;
  /** The site of the new link didn't answer once: a second time refuses the link. */
  readonly silent?: true;
  /** Its link is looked up before it goes on. */
  readonly asks?: true;
  /** Its link was asked again after a refusal, and no byte came since. */
  readonly asked?: true;
  /** It waits for a person since then: its link stopped working. */
  readonly stopped?: Micros;
  readonly refused?: RefusedLink;
  /** It goes on after such a wait, and no byte came since. */
  readonly waited?: true;
  /** One answer said that it can't go on; the same again starts it over. */
  readonly odd?: true;
  /**
   * It begins again, for this reason, and what it kept is deleted first, once
   * its link answered that it still can't go on (`Sites.fetch`, `own.fresh`).
   */
  // `drive_lost`: its drive lost what a finished fetch wrote, and the
  // downloader's notes of it are gone; `asked`: by a person's press.
  readonly fresh?: StartOverWhy | "drive_lost" | "asked";
  /**
   * An added link's: the download waiting for a new link that this one is
   * asked about first, whether it goes on with what that one kept.
   */
  readonly for?: string;
  /** It was asked, and goes on with none: it is a download of its own. */
  readonly alone?: true;
  /** How often it started over since a person last began it. */
  readonly overs?: number;
  /**
   * How often its drive lost what a finished fetch wrote, since a person last
   * began it or gave it a link.  Any download's, not only a link's to one file.
   */
  readonly lost?: number;
  /** The volume it is counted for: another drive counts from the start. */
  readonly lostOn?: string;
  /**
   * It did so, and no byte came since: where the downloader has no notes of
   * what is here, that is the drive's doing.
   */
  readonly fromLoss?: true;
  /** It asks its site nothing until then. */
  readonly wait?: { readonly since: Micros; readonly until: Micros };
}

const MINUTE = 60_000_000;
/** How long after one odd answer its site is asked a second time. */
export const ASK_AGAIN = MINUTE / 2;
/**
 * The wait before each start over: a site that breaks off in the middle every
 * time must not send the same gigabytes for ever, so past the last the
 * download fails.
 */
export const OVER_WAITS: ReadonlyArray<Micros> = [0, 5 * MINUTE, 30 * MINUTE];

/**
 * The wait before each start over that its drive is the cause of, whatever its
 * site or network did between: past the last the download fails, or a drive
 * that loses every file would have it fetched whole for ever.
 */
const LOST_WAITS: ReadonlyArray<Micros> = [0, MINUTE / 2, 2 * MINUTE, 10 * MINUTE];

type Without = keyof LinkState;
const but = (s: LinkState, ...keys: ReadonlyArray<Without>): LinkState =>
  Object.fromEntries(Object.entries(s).filter(([k]) => !keys.includes(k as Without)));

/** Its link was refused while bytes were on their way or about to be. */
export const linkRefused = (s: LinkState, at: Micros): LinkState =>
  s.asked === true ? linkStopped(s, at) : { ...s, asks: true, asked: true };

/** The look-up says that the link being asked leads to the file no more. */
export const linkStopped = (s: LinkState, at: Micros): LinkState =>
  s.tries === undefined
    ? {
        // A person who asked it again knows what became of the new link.  A
        // start over that was due waits for them too (`hasWaited`).
        ...but(
          s,
          "asked",
          "odd",
          "wait",
          "fresh",
          ...(s.stopped === undefined ? [] : ["refused" as const]),
        ),
        asks: true,
        stopped: at,
      }
    : newLinkRefused(s, { why: "not_working" }, at);

/**
 * It waited for a person, who read that what was downloaded is kept: until new
 * bytes come, nothing of it goes but by their press.
 */
export const hasWaited = (s: LinkState): boolean => s.stopped !== undefined || s.waited === true;

/** The link a person gave that no new bytes came through yet; none for one that works. */
export const givenLink = (s: LinkState): string | undefined =>
  s.tries ?? (s.was === undefined ? undefined : s.link);

/**
 * The link asked changes nothing, a given one or the download's `own` asked
 * again: the link before a given one is the download's again.  It waits for the
 * person, though its link may work: its site may not be able to continue the
 * file, and nothing kept goes after a person gave or asked a link but by that
 * person's Start over, or where no link could go on from it, as its drive lost
 * part of it (`fromLoss`).
 */
export const newLinkRefused = (
  s: LinkState,
  refused: Omit<RefusedLink, "link">,
  at: Micros,
  own?: string,
): LinkState => {
  const link = givenLink(s) ?? own;
  const back = s.tries === undefined ? s.was : undefined;
  const begins =
    link !== undefined &&
    (refused.why === "cannot_continue" || (refused.why === "another_file" && link === own));
  return {
    ...but(
      s,
      "tries",
      "odd",
      "wait",
      "silent",
      "fresh",
      "asked",
      "waited",
      ...(back === undefined ? [] : (["was", "link"] as const)),
    ),
    ...back,
    asks: true,
    stopped: at,
    refused: { ...refused, ...(begins ? { link } : {}) },
  };
};

/** It is looked up at `link`, or its own, as one whose file was never found. */
export const firstLink = (link?: string): LinkState => ({
  ...(link === undefined ? {} : { link }),
  first: true,
});

/** A look-up found its file. */
export const fileFound = (s: LinkState): LinkState => but(s, "first");

/** A person gave a new link, or asked its own once more (none given). */
export const personAsks = (s: LinkState, link?: string): LinkState => ({
  // A start over due was its own link's: a new one says for itself whether
  // it goes on, so nothing kept goes before it answered.
  ...but(
    s,
    "tries",
    "asked",
    "odd",
    "wait",
    "stopped",
    "refused",
    "overs",
    "lost",
    "lostOn",
    "fresh",
    "for",
    "silent",
  ),
  // Until its answer the download stays one that takes another link.
  ...(s.stopped === undefined ? {} : { stopped: s.stopped }),
  asks: true,
  ...(link === undefined ? {} : { tries: link }),
});

/**
 * A person starts over from `link`, which is asked before anything kept goes:
 * once it leads to the file, the download begins anew.
 */
export const startsOver = (s: LinkState, link: string): LinkState => ({
  ...personAsks(s, link),
  fresh: "asked",
});

/** An added link is asked first whether it goes on with that waiting download. */
export const asksFor = (s: LinkState, id: string): LinkState => ({ ...s, asks: true, for: id });

/** It doesn't, or that download waits no more: it is a download of its own. */
export const onItsOwn = (s: LinkState): LinkState => ({ ...but(s, "asks", "for"), alone: true });

/** The look-up says that it goes on from where it stopped. */
export const goesOn = (s: LinkState): LinkState => ({
  ...but(s, "asks", "tries", "stopped", "refused", "wait", "silent"),
  ...(hasWaited(s) ? { waited: true } : {}),
  ...(s.tries === undefined
    ? {}
    : { link: s.tries, was: s.was ?? (s.link === undefined ? {} : { link: s.link }) }),
});

/**
 * An answer that it can't go on: asked a second time a little later, then it
 * starts over, or, having started over too often, fails.
 */
export const cannotGoOn = (
  s: LinkState,
  why: StartOverWhy,
  at: Micros,
): LinkState | "too_often" => {
  if (s.odd !== true)
    return { ...s, asks: true, odd: true, wait: { since: at, until: at + ASK_AGAIN } };
  const wait = OVER_WAITS[s.overs ?? 0];
  if (wait === undefined) return "too_often";
  return {
    ...but(goesOn(s), "odd", "asked"),
    fresh: why,
    overs: (s.overs ?? 0) + 1,
    ...(wait === 0 ? {} : { wait: { since: at, until: at + wait } }),
  };
};

/** Its drive lost what a finished fetch wrote: `tooOften` when it has to fail. */
export const driveLost = (
  s: LinkState,
  volume: string,
): { readonly next: LinkState; readonly tooOften: boolean } => {
  const lost = (s.lostOn === volume ? (s.lost ?? 0) : 0) + 1;
  return {
    next: { ...s, lost, lostOn: volume, fromLoss: true },
    tooOften: lost > LOST_WAITS.length,
  };
};
/**
 * It starts over for that: its site is asked nothing twice, nor is it counted
 * against the site.
 */
export const againAfterLoss = (s: LinkState, at: Micros): LinkState => {
  const wait = LOST_WAITS[Math.max(0, (s.lost ?? 0) - 1)] ?? 0;
  return {
    ...but(goesOn(s), "odd", "asked"),
    fresh: "drive_lost",
    ...(wait === 0 ? {} : { wait: { since: at, until: at + wait } }),
  };
};
/** Its first new bytes came: what it was asked for is over. */
export const bytesCame = (s: LinkState): LinkState =>
  but(s, "asked", "odd", "fresh", "fromLoss", "wait", "was", "waited");

/**
 * What a new attempt of the person's keeps of it: the link that works; from
 * the beginning (`fresh`), the refused one that can only start the file over.
 */
export const restartedLink = (s: LinkState, fresh: boolean): LinkState => {
  const link = (fresh ? s.refused?.link : undefined) ?? s.link;
  return {
    ...(link === undefined ? {} : { link }),
    ...(s.first === undefined ? {} : { first: true }),
    ...(fresh || s.was === undefined ? {} : { was: s.was }),
    ...(fresh || !hasWaited(s) ? {} : { waited: true }),
    ...(fresh || s.fromLoss === undefined ? {} : { fromLoss: true }),
  };
};
