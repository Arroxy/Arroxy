// A queue with work in flight, as a person leaves it when Arroxy updates:
// the fixture site it was made against, and what a saved one holds
// (scripts/save-in-flight.ts makes it with a release's own core;
// packages/blackbox/test/inFlight.test.ts opens it in this one).
//
// Each site has one trouble of its own, named by its host's letter:
//   (none) a plain site: files done, paused before and partway, cancelled,
//          to start later, started over; lists done partway, paused partway,
//          read partway (`pages`), and whose files are still looked up
//          (`judge`); two questions; downloads that wait for their turn
//   b      asked Arroxy to slow down, for an hour; signed in
//   c      the same, signed out
//   d      asks whether Arroxy is a bot
//   e      refuses without saying why
//   f      asks for a sign-in
//   g      its downloader's allowance is spent, for two hours
//   h      still makes an ended stream's recording

import * as fixture from "@arroxy/fixture-site/site";

export const hostOf = (letter: string) => `${letter}.fixture.test`;
/** How many bytes a download cut short had of its 48 KiB. */
export const CUT = 20_000;
/** The longest a file of `judge` may be, in milliseconds: every other one is longer. */
export const LONGEST = 300_000;

const numbered = (name: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${name}${i + 1}`);
const file = (id: string): fixture.Item => fixture.item(id, 48 * 1024);

/** Every item and list; `calm`: once each site's trouble that is an item's own is over. */
export const inFlightSite = (
  calm: boolean,
): { readonly items: ReadonlyArray<fixture.Item>; readonly lists: ReadonlyArray<fixture.List> } => {
  const trouble = (id: string, how: Partial<fixture.Item>) => ({
    ...file(id),
    ...(calm ? {} : how),
  });
  const list = (id: string, n: number, more: Partial<fixture.List> = {}): fixture.List => ({
    id,
    kind: "playlist",
    title: `List ${id}`,
    pageSize: 10,
    entries: numbered(id, n).map((item) => ({ item, title: `Fixture ${item}` })),
    ...more,
  });
  return {
    items: [
      ...["had", "cut", "cancelled", "paused", "later", "limited", "over", "turn1", "turn2"].map(
        file,
      ),
      ...["c1", "c2", "c3", "g1"].map(file),
      ...[...numbered("half", 6), ...numbered("mixed", 5), ...numbered("pages", 6)].map(file),
      ...[...numbered("held", 4), ...numbered("asks", 3)].map(file),
      ...numbered("judge", 6).map((id, i) => ({
        ...trouble(id, { probeStalls: true }),
        duration: i % 2 === 0 ? 600 : 60,
      })),
      ...["b1", "b2", "b3", "b4"].map((id) => ({ ...file(id), signIn: true as const })),
      ...["d1", "d2"].map((id) => trouble(id, { turnsAway: true })),
      { ...file("e1"), signIn: true, quietWall: true },
      { ...file("f1"), signIn: true },
      trouble("h1", { recording: "processing" }),
      fixture.muxedOnly("choose"),
    ],
    lists: [
      list("half", 6),
      list("mixed", 5),
      list("held", 4),
      list("asks", 3),
      list("judge", 6),
      list("pages", 6, { pageSize: 2, ...(calm ? {} : { laterPagesStall: true }) }),
    ],
  };
};

/** Sets the troubles that are a whole site's, as they stood when the queue was saved at `saved`. */
export const troubled = (site: fixture.Site, saved: number) => {
  site.rateLimit(true, 3600, hostOf("b"));
  site.rateLimit(true, 3600, hostOf("c"));
  site.allowance(true, new Date(saved + 2 * 3_600_000).toISOString(), hostOf("g"));
};

/** What a person sees of a download that an upgrade must not change. */
export interface Told {
  readonly id: string;
  readonly link: string;
  readonly state: string;
  readonly wait: string | null;
  readonly hold: string | null;
  readonly until: string | null;
  readonly section: string | null;
  readonly speedLimit: number | null;
}
type Obj = { readonly [k: string]: any };
export const toldOf = (r: Obj): Told => {
  const wait = r["state"]["wait"];
  return {
    id: r["ref"]["id"],
    link: r["input"]["url"],
    state: r["state"]["_tag"],
    wait: wait?.["_tag"] ?? null,
    hold: wait?.["hold"]?.["code"] ?? null,
    until: wait?.["hold"]?.["until"] ?? null,
    section: r["section"] ?? null,
    speedLimit: r["followsSpeedLimit"]?.["limit"] ?? null,
  };
};

/** The note beside a saved queue: where it came from, and what it held. */
export interface InFlight {
  readonly provenance: string;
  readonly saved: number; // when, on the core's clock
  /** The hash of each migration its core had run, in order (scripts/saved-databases.ts, `migrationHash`). */
  readonly migrations: ReadonlyArray<string>;
  // What the database names that is another one each time: the site's proxy,
  // the folder everything was in, the site's cookie.
  readonly proxy: string;
  readonly folder: string;
  readonly cookie: string;
  readonly tasks: ReadonlyArray<Told>;
  readonly settings: Obj;
  // Every file in the folder for downloads: a small text whole, any other as
  // the first `bytes` of an item's.
  readonly files: ReadonlyArray<
    { readonly path: string } & (
      | { readonly text: string }
      | { readonly item: string; readonly bytes: number }
    )
  >;
}
