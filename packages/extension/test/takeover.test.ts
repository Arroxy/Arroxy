// Taking over a download of the browser's: how it goes in each everyday case,
// and that no two things that go wrong in any order cost the person the file.

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Item } from "../src/browser.ts";
import { isComing, type Standing } from "../src/channel.ts";
import { LINK, SIZE, type Ways, World } from "./copies.ts";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2027-01-01T10:00:00Z") }));
afterEach(() => void vi.useRealTimers());

/** Past every wait, and each of the two's whole download. */
const LONG = 900;

interface Case extends Ways {
  /** What happens as it begins. */
  readonly begins?: (w: World) => unknown;
  /** What the person, the browser or Arroxy does ten seconds after it began. */
  readonly after?: (w: World) => unknown;
  /** Who has the file whole at the end. */
  readonly has: "the browser" | "Arroxy";
  /** What was asked of the browser, where that is part of the promise. */
  readonly did?: ReadonlyArray<string>;
}
const cases: { readonly [why: string]: Case } = {
  "the same file": { has: "Arroxy", did: ["pause", "cancel", "erase"] },
  "the same file, where a paused download may not go on": {
    firefox: true,
    has: "Arroxy",
    did: ["cancel", "erase"],
  },

  // What Arroxy finds, or can't.
  "a page to sign in, or another file": { finds: "other", has: "the browser", did: [] },
  "several things": { finds: "several", has: "the browser", did: [] },
  "a link Arroxy can't read": { finds: "failed", has: "the browser", did: [] },
  "a file behind a sign-in Arroxy has and asks about first": {
    finds: "sign_in",
    // Nobody waits for the answer: it is let go of at once.
    after: (w) => expect(w.pressed).toEqual(["discard"]),
    has: "the browser",
    did: [],
  },
  "a site that never answers": { finds: "nothing", has: "the browser", did: [] },
  "its limits reached": { finds: "refused", has: "the browser", did: [] },
  closed: { is: "closed", has: "the browser", did: [] },
  missing: { is: "missing", has: "the browser", did: [] },

  "the look alone ends the browser's for good": {
    begins: (w) => setTimeout(() => w.breaks(undefined, true), 1_000),
    has: "Arroxy",
  },

  // What becomes of its download: the browser's goes on meanwhile.
  "it fails": { gets: "fails", has: "the browser", did: ["pause", "resume"] },
  "it fails, beside one that goes on": {
    firefox: true,
    gets: "fails",
    has: "the browser",
    did: [],
  },
  "nothing comes": { gets: "nothing", has: "the browser", did: ["pause", "resume"] },
  "it asks for the sign-in only then, and nobody waits for the answer": {
    after: (w) => w.sticks(),
    has: "the browser",
    did: ["pause", "resume"],
  },
  "Arroxy quits": { after: (w) => w.opens("closed"), has: "the browser" },
  "Arroxy quits, is opened again and never comes up": {
    after: (w) => {
      w.opens("starting");
      setTimeout(() => w.opens("late"), 120_000);
    },
    has: "the browser",
    did: ["pause", "resume"],
  },
  "Arroxy quits and can't start again": { after: (w) => w.opens("failed"), has: "the browser" },
  "Arroxy is replaced by one too old for the extension": {
    after: (w) => w.opens("core_older"),
    has: "the browser",
  },
  "the browser's breaks for good while Arroxy is told to pause": {
    after: async (w) => {
      w.slow = 5_000;
      w.resumes();
      await w.pass(1);
      w.breaks(undefined, true);
    },
    has: "Arroxy",
  },
  "the browser calls it dangerous": { after: (w) => w.flags(), has: "the browser" },
  "the browser has it back and is closed, which cancels it there": {
    after: async (w) => {
      w.resumes();
      await w.pass(5);
      expect(w.its?.phase).toBe("paused");
      w.restarts();
    },
    has: "Arroxy",
  },
  "it fails, or Arroxy quits, while the browser lets nobody look": {
    firefox: true,
    begins: (w) => setTimeout(() => w.permit(false), 2_500),
    after: async (w) => {
      w.fails();
      await w.pass(1);
      w.permit(true);
    },
    has: "the browser",
    did: [],
  },
  "its permission taken back while it waits, and given again": {
    gets: "nothing",
    after: async (w) => {
      w.permit(false);
      await w.pass(200);
      expect([w.takeover.lost(), w.item?.paused]).toEqual(["paused", true]);
      w.permit(true);
    },
    has: "the browser",
  },
};
it.each(Object.entries(cases))(
  "a download taken over ends whole with one of the two, and the other goes: %s",
  async (_, { begins, after, has, did, ...ways }) => {
    const w = new World(ways);
    w.begins();
    begins?.(w);
    await w.pass(10);
    await after?.(w);
    await w.pass(LONG);
    expect(w.lost).toEqual([]);
    expect([w.item?.state, w.its?.phase === "done"]).toEqual(
      has === "Arroxy" ? [undefined, true] : ["complete", false],
    );
    // What is left of the other is a row that says why it failed, or nothing.
    const left = has === "Arroxy" || w.arroxy !== "ready" ? undefined : w.its?.phase;
    expect([undefined, "gone", "failed"]).toContain(left);
    expect(w.did).toEqual(did ?? w.did);
    expect(w.permitted).toBe(true);
  },
);

/** What may go wrong, or what the person may do, at any moment. */
const events: { readonly [what: string]: (w: World) => void } = {
  "the background stops": (w) => w.stop(),
  "turned off": (w) => w.off(),
  "the permission is taken back": (w) => w.permit(false),
  "the permission is taken back and given again": (w) => {
    w.permit(false);
    // The browser asks for it only with the choice on.
    setTimeout(() => w.big.on && w.permit(true), 20_000);
  },
  "Arroxy quits": (w) => w.opens("closed"),
  "Arroxy quits and can't start": (w) => w.opens("failed"),
  "Arroxy quits and is too old by then": (w) => w.opens("core_older"),
  "Arroxy quits and never comes up": (w) => {
    w.opens("starting");
    setTimeout(() => w.opens("late"), 120_000);
  },
  "Arroxy keeps browsers away": (w) => w.opens("off"),
  "Arroxy opens again": (w) => {
    w.opens("closed");
    setTimeout(() => w.opens("ready"), 5_000);
  },
  "Arroxy is slow to answer": (w) => void (w.slow = 40_000),
  "Arroxy refuses what it is told for a while": (w) => void (w.refuses = 5),
  "Arroxy's fails": (w) => w.fails(),
  "Arroxy's waits for the person": (w) => w.sticks(),
  "the extension is updated": (w) => w.updates(),
  "the browser's breaks": (w) => w.breaks(),
  "the browser's breaks for good": (w) => w.breaks(undefined, true),
  "the browser's ends short": (w) => w.endsShort(),
  "the browser's is taken away as it ends": (w) => w.isTakenAway(),
  "the browser is closed and opened": (w) => w.restarts(),
  "the browser is killed and opened": (w) => w.restarts(true),
  "the browser calls it dangerous": (w) => w.flags(),
  "paused in the browser": (w) => w.pauses(),
  "let go on in the browser": (w) => w.resumes(),
  "cancelled in the browser": (w) => w.cancels(),
  "paused in Arroxy": (w) => w.pausesHere(),
  "let go on in Arroxy": (w) => w.resumesHere(),
  "cancelled in Arroxy": (w) => w.cancelsHere(),
  "sent back to the browser, pressed twice": (w) => {
    const [id] = [...w.tasks.keys()];
    if (id === undefined || w.arroxy !== "ready") return;
    w.resumes();
    void w.takeover.toBrowser(id);
    void w.takeover.toBrowser(id);
  },
};
/** Why the file is lost after all that, or stands still with nobody to blame; none where it isn't. */
const wrongWith = (w: World, what: ReadonlyArray<string>): string | undefined => {
  if (w.lost.length) return `let go of: ${w.lost.join(", ")}`;
  if (!w.big.on && w.permitted) return "off, with its permission kept";
  const t = w.its;
  const items = [...w.items.values()].filter((i) => i.holds === "file");
  const isWhole = items.some((i) => i.state === "complete");
  if (isWhole || t?.phase === "done") {
    const isLeft =
      w.stopped.size === 0 &&
      w.permitted &&
      w.arroxy === "ready" &&
      // Nothing tells that one of Firefox's from a stranger's.
      (isWhole && !w.isAnother
        ? t?.begun && ["works", "paused", "stuck"].includes(t.phase)
        : items.some((i) => i.paused));
    return isLeft ? "the other is left there" : undefined;
  }
  // The browser's broke by itself before Arroxy had begun, or Arroxy's failed too.
  const broke = items.every((i) => i.state === "interrupted" && i.error !== "USER_CANCELED");
  const isAlone =
    t === undefined || (!t.begun && !what.every((x) => x.startsWith("the browser's breaks")));
  if (broke && (isAlone || t?.phase === "failed")) return undefined;
  const browsersMay = items.some((i) => i.state === "in_progress" || i.canResume === true);
  // One that failed once the browser's was given up for its part keeps that, and its Retry.
  const arroxysMay =
    ["works", "paused", "stuck"].includes(t?.phase ?? "") || (t?.phase === "failed" && t.part);
  const cancelled = w.stopped.size > 0 && what.some((x) => x.startsWith("cancelled"));
  // Chrome's own way, whoever takes over: a download it is closed with is lost, where
  // Arroxy hadn't begun one of its own, or its own had failed by itself.
  if (w.threwAway && !browsersMay && (!t?.begun || t.phase === "failed")) return undefined;
  if (!browsersMay && !arroxysMay) return cancelled ? undefined : "lost";
  // Where Arroxy's waits for the person, or for an Arroxy that isn't there, the
  // browser's has to go on.  One it let go on that broke by itself after stands in
  // its list with its Resume, as it would had nobody taken it over, and so does one
  // of Firefox's, which was never held.
  const isOurs = (i: (typeof items)[number]) =>
    i.paused || (!w.ways.firefox && t?.begun === true && i.canResume === true && !i.letGo);
  const isHeldBack =
    w.stopped.size > 0 ||
    !w.permitted ||
    isComing({ is: w.arroxy } as Standing) ||
    ((w.arroxy !== "ready" || ["stuck", "failed"].includes(t?.phase ?? "")) && !items.some(isOurs));
  return isHeldBack ? undefined : "stands still";
};
/** Numbers that are the same each run. */
const seeded = (seed: number) => () => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed / 2_147_483_647;
};
const comes = ["goes", "refuses", "dies", "page"] as const;
/**
 * A download to which `first` happens as the `n`th thing is asked of the browser
 * or of Arroxy, and `second` `more` of them later, or `ms` later: what went wrong.
 */
const tried = async (
  ways: Ways,
  [first, second]: readonly [string, string],
  { n, more, ms = 0 }: { readonly n: number; readonly more: number; readonly ms?: number },
): Promise<ReadonlyArray<string>> => {
  const w = new World(ways);
  const does = (what: string) => queueMicrotask(() => events[what]!(w));
  w.at = () => {
    if (w.asked === n) {
      does(first);
      if (ms) setTimeout(() => events[second]!(w), ms);
    }
    if (!ms && w.asked === n + more) does(second);
  };
  w.begins();
  await w.pass(LONG);
  vi.clearAllTimers();
  const why = wrongWith(w, [first, second]);
  if (why === undefined) return [];
  const when = ms ? `after ${ms} ms` : `${more} later`;
  return [
    `${why}: ${JSON.stringify(ways)} ${first} at ${n}, ${second} ${when}; asked ${w.did}; ${w.pressed}`,
  ];
};
/** As many as it asks of the two until one of them is whole. */
const STEPS = 45;

/** Each of `pairs` at every step, the second right after the first. */
const atEveryStep = async (pairs: ReadonlyArray<readonly [string, string]>, ways: Ways = {}) => {
  const wrong: Array<string> = [];
  for (const firefox of [false, true])
    for (const [p, pair] of pairs.entries())
      for (let n = 1; n <= STEPS; n++)
        for (const more of [0, 1, 2])
          wrong.push(
            ...(await tried(
              { ...ways, firefox, resumes: comes[(n + more + p) % comes.length]! },
              pair,
              {
                n,
                more,
              },
            )),
          );
  return wrong;
};

it("turned off at any moment, whatever becomes of the browser's right after it, the file is never lost, and the permission goes back", async () => {
  const then = [
    "the browser's breaks",
    "the browser's breaks for good",
    "the browser's ends short",
    "the browser is closed and opened",
    "the background stops",
    "Arroxy quits",
  ];
  expect(await atEveryStep(then.map((t) => ["turned off", t]))).toEqual([]);
});

it("the two that change at the same moment cost the person the file at none", async () => {
  expect(
    await atEveryStep([
      ["the permission is taken back and given again", "Arroxy's fails"],
      ["the permission is taken back and given again", "paused in Arroxy"],
      ["the permission is taken back and given again", "Arroxy quits"],
      ["Arroxy's waits for the person", "the browser's breaks for good"],
      ["Arroxy's fails", "the browser's ends short"],
      ["the background stops", "paused in Arroxy"],
    ]),
  ).toEqual([]);
  const slow = { slow: 3_000 };
  expect(
    await atEveryStep([["Arroxy's waits for the person", "the browser's breaks for good"]], slow),
  ).toEqual([]);
});

it("the browser closed with a download it had back, and the background stopped at any moment as it opens, leaves Arroxy's going on", async () => {
  for (let n = 1; n < 25; n++) {
    const w = new World({});
    w.begins();
    await w.pass(10);
    w.resumes();
    await w.pass(5);
    const from = w.asked;
    w.at = () => w.asked === from + n && queueMicrotask(() => w.stop());
    w.restarts();
    await w.pass(5);
    // Whatever wakes it next.
    w.begins();
    await w.pass(LONG);
    expect([n, w.tasks.get("t1")?.phase, w.lost]).toEqual([n, "done", []]);
  }
});

it("no two things that go wrong, in any order and at any moment, cost the person the file", async () => {
  const wrong: Array<string> = [];
  const names = Object.keys(events);
  const next = seeded(Number(process.env["SEED"] ?? 7));
  const some = (n: number) => Math.floor(next() * n);
  for (let round = 0; round < Number(process.env["ROUNDS"] ?? 2); round++)
    for (const firefox of [false, true])
      for (const first of names)
        for (const second of names)
          wrong.push(
            ...(await tried({ firefox, resumes: comes[some(comes.length)]! }, [first, second], {
              n: 1 + some(STEPS),
              more: some(6),
              ms: some(2) * some(150_000),
            })),
          );
  expect(wrong).toEqual([]);
});

it("a download that failed in Arroxy goes back to the browser by a press, once however often pressed, and stays in Arroxy until the browser's is whole", async () => {
  const went = async (ways: Ways) => {
    const w = new World({
      firefox: true,
      item: { url: "https://kites.example/get?plans" },
      ...ways,
    });
    w.begins();
    await w.pass(20);
    expect([w.did, w.told, w.takeover.mayReturn("t1")]).toEqual([["cancel"], ["t1"], true]);
    w.sticks();
    await w.pass(1);
    const pressed = await Promise.all([w.takeover.toBrowser("t1"), w.takeover.toBrowser("t1")]);
    expect(pressed).toEqual([undefined, { no: "stale" }]);
    expect(w.did.slice(1)).toEqual(["download https://kites.example/get?plans", "erase"]);
    await w.pass(10);
    return w;
  };
  const whole = await went({});
  expect([whole.its?.phase, whole.why]).toEqual(["paused", ["given_back"]]);
  await whole.pass(LONG);
  expect([whole.item?.state, whole.its?.phase, whole.lost]).toEqual(["complete", "gone", []]);

  // The link gives a page by now: Arroxy's goes on.
  const page = await went({ resumes: "page" });
  page.becomes("works");
  await page.pass(LONG);
  expect([page.its?.phase, page.lost]).toEqual(["done", []]);
});

it("turned off midway, Arroxy's download says so and waits, and the browser's goes on", async () => {
  for (const firefox of [false, true]) {
    const w = new World({ firefox });
    w.begins();
    await w.pass(2.5);
    w.off();
    await w.pass(1);
    expect([w.its?.phase, w.why, w.item?.paused, w.permitted]).toEqual([
      "paused",
      ["turned_off"],
      false,
      false,
    ]);
  }
  // One its site lets the browser go on with no more stays Arroxy's.
  const w = new World({ resumes: "refuses" });
  w.begins();
  await w.pass(10);
  w.breaks();
  w.off();
  await w.pass(1);
  expect([w.its?.phase, w.why, w.permitted]).toEqual(["works", [], false]);
});

it("what the person does in the browser or in Arroxy stands", async () => {
  const did = async (at: number, what: string, firefox = false) => {
    const w = new World({ firefox });
    w.begins();
    await w.pass(at);
    events[what]!(w);
    await w.pass(20);
    return [w.item?.error ?? w.item?.paused, w.its?.phase];
  };
  const looks = 1;
  const goes = 10;
  // Nothing of it is Arroxy's yet: paused, it waits, and cancelled, it is over.
  expect(await did(looks, "paused in the browser")).toEqual([true, "asks"]);
  expect(await did(looks, "cancelled in the browser")).toEqual(["USER_CANCELED", "gone"]);
  expect(await did(looks, "the browser calls it dangerous")).toEqual([false, "gone"]);
  // One let go on in the browser is the browser's again; the row of one is only tidied up.
  expect(await did(goes, "let go on in the browser")).toEqual([false, "paused"]);
  expect(await did(goes, "cancelled in the browser")).toEqual(["USER_CANCELED", "works"]);
  // One it has back and cancels there ends there alone, whatever became of the
  // background or the browser before.
  for (const before of ["stopped", "updated", "killed"]) {
    const b = new World({});
    b.begins();
    await b.pass(goes);
    if (before === "killed") b.restarts(true);
    await b.pass(5);
    b.resumes();
    await b.pass(5);
    if (before === "stopped") b.stop();
    if (before === "updated") b.updates();
    await b.pass(5);
    b.cancels();
    await b.pass(20);
    expect([before, b.item?.error, b.its?.phase]).toEqual([before, "USER_CANCELED", "paused"]);
  }
  // Paused in Arroxy before it had part, it gives up nothing in Firefox.
  const w = new World({ firefox: true });
  w.begins();
  await w.pass(3);
  w.pausesHere();
  await w.pass(LONG);
  expect([w.item?.state, w.lost]).toEqual(["complete", []]);
});

it("a download that has an earlier one's number after the browser began anew is left alone", async () => {
  const w = new World({});
  w.begins();
  await w.pass(10);
  w.restarts(true);
  Object.assign(w.item!, {
    startTime: "2027-01-02T10:00:00.000Z",
    state: "in_progress",
    paused: true,
  });
  await w.pass(LONG);
  expect([w.did, w.item?.paused]).toEqual([["pause"], true]);
});

it("a closed Arroxy isn't asked again and again for what is owed", async () => {
  const w = new World({});
  w.begins();
  await w.pass(3);
  w.opens("closed");
  await w.pass(3 * LONG);
  expect([w.opened < 6, w.holds]).toEqual([true, 0]);
  // Where the person put its file away since, it was the browser's all the same.
  w.items.get(7)!.exists = false;
  w.opens("ready");
  // Whatever asks for Arroxy next has it told.
  w.begins();
  await w.pass(5);
  expect([w.items.get(7)?.state, w.tasks.get("t1")?.phase, w.lost]).toEqual([
    "complete",
    "gone",
    [],
  ]);
});

it("four are on their way to Arroxy at once, and one that comes meanwhile stays with the browser", async () => {
  const w = new World({ finds: "nothing" });
  for (let n = 0; n < 5; n++) w.begins();
  await w.pass(2);
  expect(w.adds).toHaveLength(4);
  // Forgotten as Arroxy quits, they are in nobody's way.
  w.opens("closed");
  await w.pass(1);
  w.opens("ready");
  w.begins();
  await w.pass(2);
  expect(w.adds).toHaveLength(5);
});

it("a download that isn't Arroxy's to take stays with the browser, and nothing of it reaches Arroxy", async () => {
  const left: ReadonlyArray<readonly [string, Partial<Item>]> = [
    ["below the size", { totalBytes: 49_999_999 }],
    ["of no known size", { totalBytes: 0 }],
    ["of no known size, in Firefox", { totalBytes: -1 }],
    ["past half", { bytesReceived: SIZE / 2 + 1 }],
    ["called dangerous", { danger: "file" }],
    ["in a private window", { incognito: true }],
    ["of another extension", { byExtensionId: "another" }],
    ["made by a page", { url: "blob:https://kites.example/1", finalUrl: "blob:x" }],
    ["data", { url: "data:application/zip;base64,AA", finalUrl: "data:x" }],
    ["without encryption", { url: "http://kites.example/a.zip", finalUrl: LINK }],
    [
      "led to one without, by a page that hid itself",
      { finalUrl: "http://kites.example/a.zip", referrer: "" },
    ],
    ["of a site left out", { referrer: "https://www.left.example/" }],
    ["a page", { mime: "text/html" }],
    ["paused by the person", { paused: true }],
  ];
  for (const [why, item] of left) {
    const w = new World({ item });
    w.begins();
    await w.pass(LONG);
    expect([why, w.did, w.adds]).toEqual([why, [], []]);
  }
  const w = new World({ big: { on: false } });
  w.begins();
  await w.pass(LONG);
  expect([w.did, w.adds]).toEqual([[], []]);
});
