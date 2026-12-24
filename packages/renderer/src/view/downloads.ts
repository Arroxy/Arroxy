// What Downloads shows: the one chip, the sites, the kinds, the time and
// Find's words picked, and the sets of the core that each part of the screen reads for
// them, so the cards, the table, the chips' counts and Clear never disagree
// on what a pick means.
//
// Sites, kinds and Find narrow every download; the time only the finished part,
// since what is still to come has no end yet, so it hides nothing that runs
// or needs the person.
import { type Span, startOf } from "./span.ts";

export const chips = ["all", "needsYou", "inProgress", "finished", "cancelled"] as const;
export type Chip = (typeof chips)[number];

export type Picked = {
  readonly chip: Chip;
  /** Site keys; none picked is every site. */
  readonly sites: ReadonlyArray<string>;
  /** Kinds, such as video and files; none picked is every kind. */
  readonly kinds: ReadonlyArray<string>;
  readonly span: Span;
  /** The span's start, fixed when it was picked, so the set read stays one set. */
  readonly after?: string | undefined;
  readonly text: string;
};

/** Nothing narrowed: what the app opens on, and what Show all goes back to. */
export const everything: Picked = { chip: "all", sites: [], kinds: [], span: "any", text: "" };

export const withSpan = (p: Picked, span: Span, now: Date): Picked => ({
  ...p,
  span,
  after: startOf(span, now),
});

/** Whether a pick hides anything. */
export const narrows = (p: Picked) =>
  p.chip !== "all" || p.sites.length > 0 || p.kinds.length > 0 || p.span !== "any" || p.text !== "";

/** The sections still to come that a chip shows, in no order. */
export const liveSections: Record<Chip, ReadonlyArray<string>> = {
  all: ["needsYou", "downloading", "inLine", "paused"],
  needsYou: ["needsYou"],
  inProgress: ["downloading", "inLine", "paused"],
  finished: [],
  cancelled: [],
};

/** How the finished part ended, by the chips that show it. */
const endsShown: Partial<Record<Chip, ReadonlyArray<string>>> = {
  all: ["done", "cancelled"],
  finished: ["done"],
  cancelled: ["cancelled"],
};

/** A download, as a count counts it: neither a list's own task nor a pasted link still waiting. */
const download = { listTask: false, quietLookUp: false } as const;

const anywhere = (p: Picked) => ({
  ...(p.sites.length === 0 ? {} : { site: [...p.sites] }),
  ...(p.kinds.length === 0 ? {} : { kind: [...p.kinds] }),
  ...(p.text === "" ? {} : { text: p.text }),
});
/** The filters of the core that the picks are on what a finished list's row holds: how it ended, sites, kinds, time and Find; empty where nothing narrows it. */
export const within = (p: Picked) => ({ ...endedAs(p), ...anywhere(p), ...ended(p) });
const endedAs = (p: Picked) => {
  const state = endsShown[p.chip];
  return state?.length === 1 ? { state: [...state] } : {};
};
const ended = (p: Picked) => (p.after === undefined ? {} : { ended: { after: p.after } });
const tasks = (where: object) => ({ _tag: "task" as const, where });

/**
 * The live tasks sites and Find leave, whatever the chip, which the core
 * picks and the window's own copies show; none when neither narrows, where
 * every live task shows.
 */
export const liveMatches = (p: Picked) =>
  Object.keys(anywhere(p)).length === 0
    ? undefined
    : tasks({ section: [...liveSections.all], ...anywhere(p) });

/** The live tasks the chip, sites, kinds and Find leave, whose actions the bar offers then; none under a chip without any. */
export const liveOf = (p: Picked) =>
  liveSections[p.chip].length === 0
    ? undefined
    : tasks({ section: [...liveSections[p.chip]], ...anywhere(p) });

/** The rows of the finished part, whose actions are what Clear reaches; none under a chip without one. */
export const finishedRows = (p: Picked) => {
  const state = endsShown[p.chip];
  return state === undefined
    ? undefined
    : tasks({
        finishedRow: true,
        ...within(p),
      });
};
/** Whether filters from `within` leave finished downloads, not only cancelled ones. */
export const leavesFinished = (narrowed: { readonly state?: ReadonlyArray<string> }) =>
  narrowed.state?.includes("done") !== false;
/** The finished downloads under these lists, by id, that `narrowed` leaves; none where it hides all that finished. */
export const finishedUnder = (lists: ReadonlyArray<string>, narrowed: object) =>
  leavesFinished(narrowed)
    ? tasks({
        ...narrowed,
        origin: lists,
        section: ["done"],
        state: ["done"],
        listTask: false,
      })
    : undefined;
/** These finished rows, by id, whose actions reach only what the picks leave of each (`narrowed`, from `within`). */
export const rowsWithin = (ids: ReadonlyArray<string>, narrowed: object) =>
  tasks({ ...narrowed, finishedRow: true, ids: [...ids].sort() });

/**
 * What finished so far of the lists still going, where a site, a kind or Find
 * narrows them: a list still going shows for it. None where nothing does, as
 * every list still going shows then, or under a chip that shows none.
 */
export const finishedOfGoing = (p: Picked, going: ReadonlyArray<string>) =>
  Object.keys(anywhere(p)).length === 0 ? undefined : doneOfGoing(p, going);

/** What finished so far of the lists still going, which a site or a kind may find a list by; none under a chip that shows none. */
export const doneOfGoing = (p: Picked, going: ReadonlyArray<string>) =>
  going.length === 0 || liveSections[p.chip].length === 0
    ? undefined
    : tasks({
        origin: [...going].sort(),
        section: ["done"],
        state: ["done"],
        ...download,
        ...anywhere(p),
      });

/**
 * The rows of the finished part that All, Finished or Cancelled counts under
 * the sites, kinds, time and Find picked, whichever chip is: a list is one of
 * them, however many downloads it holds.
 */
export const countedIn = (chip: "all" | "finished" | "cancelled", p: Picked) =>
  finishedRows({ ...p, chip })!;
