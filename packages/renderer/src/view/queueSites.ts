// The queue by site, as Downloads' In line view and a download's In line tab
// show it: which downloads run and wait at each site, and what its gate says.
// The core decides what holds a download and who goes next; this only puts
// what it said side by side.
import type { Gate, Task } from "../store.ts";
import { waitOf } from "./task.ts";

export type { Gate };

/** How much of a limit is used, and what it is; an hour's `most` of 0 is no limit. */
export type Count = NonNullable<Gate["hour"]>;

/** The group of downloads that wait for no site: made from a file here, or with all their files in. */
export const HERE = "";

/**
 * What the view needs of a download to place it. It has nothing that moves by
 * the second, so a file's progress changes no `Queued` (`sameQueued`).
 */
export interface Queued {
  readonly id: string;
  /** Its site's key, or `HERE`. */
  readonly site: string;
  readonly is: "running" | "waiting" | "paused";
  /** The site is asked about it now. */
  readonly looking: boolean;
  /** The site said what it is, so only its files are left to fetch. */
  readonly looked: boolean;
  /** The hold it waits on, by its code. */
  readonly hold: string | undefined;
  /** All downloads are paused, which keeps it at its place in line. */
  readonly halted: boolean;
  /** The list it came from, by its task's id. */
  readonly list: string | undefined;
  /** When it was added and its place among the links added with it. */
  readonly added: string;
  readonly index: number;
}

const runs = (t: Task, kind: string) =>
  t.steps.some((s) => s.kind === kind && s.state === "running");

/**
 * `t` as the view places it; none for one that has no row in Downloads, needs
 * the person, which Needs you shows, or is over.
 */
export const queuedOf = (t: Task): Queued | undefined => {
  if (t.section !== "downloading" && t.section !== "inLine" && t.section !== "paused")
    return undefined;
  const fetching = runs(t, "fetch");
  const passes = t.steps.some(
    (s) => s.kind === "pass" && (s.state === "running" || s.state === "waiting"),
  );
  const asks = t.steps.some(
    (s) =>
      (s.kind === "probe" || s.kind === "fetch") && s.state !== "done" && s.state !== "skipped",
  );
  const site = t.item?.site ?? t.site;
  const wait = waitOf(t);
  const halted = wait?._tag === "paused" && wait.by === "queue";
  return {
    id: t.ref.id,
    site: site === undefined || (passes && !asks) ? HERE : site,
    is:
      t.section === "paused" && !halted
        ? "paused"
        : fetching || (passes && !asks && runs(t, "pass"))
          ? "running"
          : "waiting",
    looking: runs(t, "probe"),
    looked: t.steps.some((s) => s.kind === "probe" && s.state === "done"),
    hold: wait?._tag === "held" ? wait.hold.code : undefined,
    halted,
    list: t.origin?.[0]?.task,
    added: String(t.added.at),
    index: t.inputIndex ?? 0,
  };
};

/** Whether two say the same, so what is drawn from the one still stands. */
export const sameQueued = (a: Queued, b: Queued): boolean =>
  (Object.keys(a) as ReadonlyArray<keyof Queued>).every((k) => a[k] === b[k]);

/** One site's part of the queue. */
export interface QueueSite {
  readonly site: string;
  readonly gate: Gate | undefined;
  readonly running: ReadonlyArray<Queued>;
  /** Those that wait: first those whose place the core said (`placesIn`), then the others, the oldest first. */
  readonly waiting: ReadonlyArray<Queued>;
  /** Those paused by themselves or with their add, which hold no place. */
  readonly paused: ReadonlyArray<Queued>;
}

const sameItems = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
/** Whether two of a site say the same, so what is drawn from the one still stands. */
export const sameSite = (a: QueueSite, b: QueueSite): boolean =>
  a.site === b.site &&
  a.gate === b.gate &&
  sameItems(a.running, b.running) &&
  sameItems(a.waiting, b.waiting) &&
  sameItems(a.paused, b.paused);

const oldest = (a: Queued, b: Queued) =>
  a.added < b.added ? -1 : a.added > b.added ? 1 : a.index - b.index;

/**
 * The places in a site's line the core said, by download, the next one's 0.
 * One this window doesn't hold, such as a pasted link's look-up, keeps its
 * own, so no other is called next in its stead.
 */
export const placesIn = (gate: Gate | undefined): ReadonlyMap<string, number> =>
  new Map((gate?.inLine?.first ?? []).map((id, i) => [id, i]));

/** The downloads by site, `HERE` last, else in no order. */
export const queueSites = (
  all: ReadonlyArray<Queued>,
  gates: ReadonlyArray<Gate>,
): ReadonlyArray<QueueSite> => {
  const by = new Map<string, { running: Queued[]; waiting: Queued[]; paused: Queued[] }>();
  for (const q of all) {
    let of = by.get(q.site);
    if (of === undefined) by.set(q.site, (of = { running: [], waiting: [], paused: [] }));
    of[q.is].push(q);
  }
  const gateOf = new Map(gates.map((g) => [String(g.ref.site), g]));
  return [...by]
    .map(([site, of]) => {
      const gate = gateOf.get(site);
      const at = placesIn(gate);
      return {
        site,
        gate,
        running: of.running.toSorted(oldest),
        waiting: of.waiting.toSorted(
          (a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || oldest(a, b),
        ),
        paused: of.paused,
      };
    })
    .toSorted((a, b) => Number(a.site === HERE) - Number(b.site === HERE));
};

type Closed = NonNullable<Gate["connections"][number]["closed"]>;
/** Whether a site lets Arroxy in: `account` where only that account is kept out. */
export type Door =
  | { readonly is: "open" }
  | {
      readonly is: "closed" | "trying";
      readonly why: Closed["why"];
      readonly until: string;
      /** The site named the time; else Arroxy guessed it. */
      readonly named: boolean;
      /** The download that tries it for all who wait. */
      readonly tries?: string;
      readonly account?: string;
    };

const shut = (c: Closed, account?: string): Door => ({
  is: c.tries === undefined ? "closed" : "trying",
  why: c.why,
  until: String(c.until),
  named: c.named,
  ...(c.tries === undefined ? {} : { tries: String(c.tries) }),
  ...(account === undefined ? {} : { account }),
});

const inUse = (g: Gate | undefined) => g?.connections.find((c) => c.current);

/** The door of the connection in use; an account's own closed door is `accountDoors`'. */
export const doorOf = (g: Gate | undefined): Door => {
  const closed = inUse(g)?.closed;
  return closed === undefined ? { is: "open" } : shut(closed);
};
/** The accounts kept out on the connection in use while the site itself is open. */
export const accountDoors = (g: Gate | undefined): ReadonlyArray<Door> =>
  (inUse(g)?.closedAccounts ?? []).map((a) => shut(a.closed, a.account));

/** What a site's colour says (DESIGN.md, Colors): it moves, it asks for a look, or it refused outright. */
export type DoorTone = "calm" | "moves" | "look" | "refused";
export const doorTone = (d: Door): DoorTone =>
  d.is === "open" ? "calm" : d.is === "trying" ? "moves" : d.why === "blocked" ? "refused" : "look";

type Line = Gate["connections"][number]["lines"][number];
/**
 * What the site's gate holds a download by, for the step it is at: the line of
 * its kind, and of `account` where given. Of several, the one that is held the
 * least, as the first to move. None where its line may go, nor for a pause where
 * the core says that the download waits for a free slot: pauses between
 * requests pass in moments, and come and go while it waits.
 */
export const heldBy = (
  g: Gate | undefined,
  q: Pick<Queued, "looked" | "hold">,
  account?: string,
): Line["held"] | undefined => {
  const kind = q.looked ? "download" : "look_up";
  const lines = (inUse(g)?.lines ?? []).filter(
    (l) => l.kind === kind && (account === undefined || l.account === account),
  );
  if (lines.length === 0 || lines.some((l) => l.held === undefined)) return undefined;
  const ends = (l: Line) => (l.held?.until === undefined ? Infinity : Date.parse(l.held.until));
  const held = lines.toSorted((a, b) => ends(a) - ends(b))[0]!.held;
  return held?.by === "pause" && q.hold === "slot" ? undefined : held;
};
