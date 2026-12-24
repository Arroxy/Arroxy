// What a person made in old Arroxy, rather than set there, and may bring
// over: their old downloads and the sign-ins they made in Explore.  Each is
// a group of the import's question (ARCHITECTURE.md, Updates, "The import
// from old Arroxy waits for the user's answer") that takes longer than the
// answer may, so the answer only decides it and it comes over after.
//
// This module holds what is decided of each and what follows, as pure steps
// on the part of Host's upgrade record it owns (`OldData`); Host stores the
// record, asks, and runs `bring`.  How a group is found and brought is its
// `Part`'s, passed by the daemon: **a group with no `Part` is never
// offered**, so nothing asks for what this core can't do.
//
// A group is undecided until an answer covers it: one that ticks it makes
// it `waiting`, one that leaves it `left`, and neither is ever asked about
// again.  That holds for an old list that can't be read as the answer
// comes: a yes to it is tried then, and again at each start until it can be.
// Sign-ins are live accounts on the core's own computer, so an answer that
// brings everything else without a word on them, or comes from another
// device, leaves them undecided.  While an answered question
// has an undecided group with something to bring, it is asked a second time,
// about those groups alone: that is how a person who answered in a release
// that knew neither is reached.  Nothing records that it is open: each
// start looks (`lookFor`).
//
// Each group brought has one account of how it went (`Account`): in What's
// new for the first question's, in a notice of its own for the second's.  A
// group that ends badly after its account was dismissed is told again, once
// however often it is tried again, and so is one that comes over after all.
//
// `waiting` outlives the process: the work is done again from the record at
// the next start, so a `Part` must bear being run twice.

import { Effect } from "effect";
import type { Imported } from "@arroxy/contract/codes";
import type { ImportQuestion } from "./host.ts";

type Report = typeof Imported.strict.Type;
export type OldDownloads = NonNullable<Report["downloads"]>;
export type OldSignIns = NonNullable<Report["signIns"]>;
type Failed = NonNullable<OldDownloads["failed"]>;
export type OldDownloadsFound = Pick<OldDownloads, "finished" | "unfinished" | "unreadable">;
/** Which sites old Explore held sign-ins for, by name, and whether others. */
export type OldSites = Pick<OldSignIns, "sites" | "others">;
/** `unticked`: the person had turned Explore off there, so its box starts empty. */
export type OldSignInsFound = OldSites & { readonly unticked?: true };

/**
 * What a look in old Arroxy's folder found: something to bring; nothing; or
 * no answer now, and why.  Never an error.
 */
export type Look<A> =
  | { readonly _tag: "found"; readonly found: A }
  | { readonly _tag: "none" }
  | { readonly _tag: "failed"; readonly why: Failed };

/** How each group is found in old Arroxy's folder `place`, and brought over. */
export interface OldDataParts {
  readonly downloads?: {
    readonly look: (place: string) => Effect.Effect<Look<OldDownloadsFound>>;
    /** Brings them all, going on from where an earlier run stopped; interruptible. */
    readonly bring: (
      place: string,
    ) => Effect.Effect<
      { readonly came: NonNullable<OldDownloads["came"]> } | { readonly failed: Failed }
    >;
  };
  /** The desktop app copies them and says so (`copied`): the core never holds the cookies on the way. */
  readonly signIns?: {
    /** Found with no `sites` where it can't tell now what is there. */
    readonly look: (place: string) => Effect.Effect<undefined | OldSignInsFound>;
    /** The hosts whose cookies the copy leaves alone: those signed in here. */
    readonly keep: Effect.Effect<ReadonlyArray<string>>;
    /**
     * What became of each site `found` once the copy is in, which left the
     * hosts `spared` alone; what the look couldn't tell is looked for again.
     */
    readonly copied: (
      place: string,
      found: OldSites,
      spared: ReadonlyArray<string>,
    ) => Effect.Effect<OldSites>;
  };
}

/** Where a group's account stands: What's new, its own notice, or dismissed. */
export type Account = "news" | "own" | "told";
/**
 * What Host's upgrade record keeps of the two groups: each one's decision,
 * absent while undecided, and its account, absent where nothing was brought.
 */
export interface OldData {
  readonly downloads?: OldDownloads;
  readonly signIns?: OldSignIns;
  readonly accounts?: { readonly downloads?: Account; readonly signIns?: Account };
}

/** What a question offers of the groups still undecided. */
export interface Offers {
  readonly downloads?: Look<OldDownloadsFound>;
  readonly signIns?: OldSignInsFound | undefined;
}

export const DOWNLOADS = "old_downloads";
export const SIGN_INS = "explore_sign_ins";
const NONE: OldDownloadsFound = { finished: 0, unfinished: 0, unreadable: 0 };

/** Looks for each undecided group this core can bring. */
export const lookFor = (parts: OldDataParts, place: string, u: OldData): Effect.Effect<Offers> =>
  Effect.gen(function* () {
    const { downloads, signIns } = parts;
    return {
      ...(downloads === undefined || u.downloads !== undefined
        ? {}
        : { downloads: yield* downloads.look(place) }),
      ...(signIns === undefined || u.signIns !== undefined
        ? {}
        : { signIns: yield* signIns.look(place) }),
    };
  });

/** Whether the offers hold something to bring. */
export const offersSome = (o: Offers) => o.downloads?._tag === "found" || o.signIns !== undefined;
/** Whether the offers hold Explore's sign-ins, and nothing else to bring (`only`). */
export const signInsIn = (o: Offers): boolean | "only" =>
  o.signIns === undefined ? false : o.downloads?._tag === "found" ? true : "only";
/** The offers less the groups decided since they were looked for. */
export const undecided = (o: Offers, u: OldData): Offers => ({
  ...(o.downloads === undefined || u.downloads !== undefined ? {} : { downloads: o.downloads }),
  ...(o.signIns === undefined || u.signIns !== undefined ? {} : { signIns: o.signIns }),
});
/** Whether a later try at the old list may do better than one that failed so. */
export const mayPass = (why: Failed | undefined) =>
  why === "permission" || why === "io" || why === "timed_out" || why === "error";

type Entry = ImportQuestion["groups"][number];
const entry = (group: Entry["group"], more: Partial<Entry>): Entry => ({
  group,
  changes: [],
  left: [],
  ...more,
});

/** The offers as groups of the question.  One that can't be read is there, `failed`, to say so. */
export const offered = ({ downloads, signIns: found }: Offers): ReadonlyArray<Entry> => {
  const { unticked, ...signIns } = found ?? { sites: [] };
  return [
    ...(downloads === undefined || downloads._tag === "none"
      ? []
      : [
          entry(DOWNLOADS, {
            downloads:
              downloads._tag === "found"
                ? { state: "offered", ...downloads.found }
                : { state: "failed", ...NONE, failed: downloads.why },
          }),
        ]),
    ...(found === undefined
      ? []
      : [
          entry(SIGN_INS, {
            signIns: { state: "offered", ...signIns },
            ...(unticked === undefined ? {} : { unticked }),
          }),
        ]),
  ];
};

/**
 * What stays behind whatever is ticked, less what this core can bring:
 * its groups say what becomes of the queue, the history and Explore's
 * sign-ins.
 */
export const stillLeft = <L extends { readonly code: string }>(
  parts: OldDataParts,
  left: ReadonlyArray<L>,
): ReadonlyArray<L> =>
  left.filter(
    (l) =>
      !(
        (parts.downloads !== undefined && (l.code === "queue" || l.code === "history")) ||
        (parts.signIns !== undefined && l.code === "explore_sign_ins")
      ),
  );

/** The answer's say on the two groups: `everything`, and the groups it names. */
export interface Said {
  readonly everything: boolean;
  readonly groups: ReadonlyArray<string>;
  /** It came from the core's own computer, which alone decides the sign-ins. */
  readonly own: boolean;
}

/**
 * The record after an answer to `o`, the accounts of what it brings going to
 * `account`.  What was decided before stays.
 */
export const decided = (u: OldData, o: Offers, said: Said, account: Account): OldData => {
  const named = (g: string) => said.groups.includes(g);
  const open = undecided(o, u);
  const { downloads } = open;
  const brings = said.everything || named(DOWNLOADS);
  const signIns = said.own && (named(SIGN_INS) || !said.everything) ? open.signIns : undefined;
  return {
    ...u,
    accounts: {
      ...u.accounts,
      ...(downloads !== undefined && downloads._tag !== "none" && brings
        ? { downloads: account }
        : {}),
      ...(signIns !== undefined && named(SIGN_INS) ? { signIns: account } : {}),
    },
    ...(downloads === undefined || downloads._tag === "none"
      ? {}
      : {
          downloads: {
            state: brings ? "waiting" : "left",
            ...(downloads._tag === "found" ? downloads.found : NONE),
          },
        }),
    ...(signIns === undefined
      ? {}
      : {
          signIns: {
            state: named(SIGN_INS) ? "waiting" : "left",
            sites: signIns.sites,
            ...(signIns.others === undefined ? {} : { others: signIns.others }),
          },
        }),
  };
};

/** The decided groups, as an answered question's record shows them. */
export const decidedGroups = (u: OldData): ReadonlyArray<Entry> => [
  ...(u.downloads === undefined ? [] : [entry(DOWNLOADS, { downloads: u.downloads })]),
  ...(u.signIns === undefined ? [] : [entry(SIGN_INS, { signIns: u.signIns })]),
];

/** The groups whose account stands at `where`, as a notice's report carries them. */
export const accountsAt = (
  u: OldData | undefined,
  where: Account,
): Pick<OldData, "downloads" | "signIns"> => ({
  ...(u?.downloads === undefined || u.accounts?.downloads !== where
    ? {}
    : { downloads: u.downloads }),
  ...(u?.signIns === undefined || u.accounts?.signIns !== where ? {} : { signIns: u.signIns }),
});

const failedNow = (u: Pick<OldData, "downloads" | "signIns">) =>
  (u.downloads ?? u.signIns)?.state === "failed";
const troubled = (u: Pick<OldData, "downloads" | "signIns">) =>
  u.downloads?.state === "failed" ||
  u.signIns?.state === "failed" ||
  u.signIns?.sites.some((s) => s.state === "again") === true;

/**
 * Whether the account in What's new must stay for the person: something is
 * still coming, didn't come, or a site needs signing in again.
 */
export const newsStands = (u: OldData | undefined): boolean => {
  const at = accountsAt(u, "news");
  return troubled(at) || at.downloads?.state === "waiting" || at.signIns?.state === "waiting";
};

/**
 * The record at a start of the core: sign-ins whose copy failed and may do
 * better now wait for the desktop app again, `failed` kept until it ends.
 */
export const retried = (u: OldData): OldData | undefined =>
  u.signIns?.state === "failed" && mayPass(u.signIns.failed)
    ? { ...u, signIns: { ...u.signIns, state: "waiting" } }
    : undefined;

/**
 * The record once Reset Arroxy took what `group` would add to: left behind
 * where it hasn't come over yet; undefined where it has nothing to come.
 */
export const leftBehind = (u: OldData, group: "downloads" | "signIns"): OldData | undefined => {
  const at = u[group];
  if (at?.state !== "waiting" && at?.state !== "failed") return undefined;
  const { failed: _, ...rest } = at;
  return { ...u, [group]: { ...rest, state: "left" } };
};

/** The record once the person dismissed the groups' own notice. */
export const dismissed = (u: OldData): OldData => ({
  ...u,
  accounts: {
    ...u.accounts,
    ...(u.accounts?.downloads === "own" ? { downloads: "told" } : {}),
    ...(u.accounts?.signIns === "own" ? { signIns: "told" } : {}),
  },
});

/**
 * The record once the group in `now` ended so.  Where its account no longer
 * shows (dismissed, or in a What's new that is gone; `news`: it still
 * stands), a notice of its own tells what the person doesn't know: that it
 * failed, the first time, or that it came over after it had failed.
 */
export const ended = (
  u: OldData,
  now: Pick<OldData, "downloads"> | Pick<OldData, "signIns">,
  news: boolean,
): OldData => {
  const group = "downloads" in now ? "downloads" : "signIns";
  const at = u.accounts?.[group];
  const hidden = at === "told" || (at === "news" && !news);
  const failedBefore = u[group]?.failed !== undefined;
  return {
    ...u,
    ...now,
    ...(hidden && (failedBefore ? !failedNow(now) : troubled(now))
      ? { accounts: { ...u.accounts, [group]: "own" } }
      : {}),
  };
};
