// What stands in the Library and what a trash takes, on things alone
// (standing.ts).  Timing, drives, shared files and a list's own files need
// Library and a disk, so their cases are Library's tests.

import { describe, expect, it } from "@effect/vitest";
import {
  afterListTrash,
  type Came,
  listTrash,
  shownOf,
  type Thing,
  type Things,
  trashed,
} from "../src/standing.ts";

// The Library in short: things in the order they were recorded, each with
// what differs from a thing with a file that came only through a list.
interface Told {
  readonly came?: Came;
  readonly out?: true;
  readonly busy?: true;
  readonly file?: boolean; // has a result of its own; a list has none unless said
  readonly holds?: string; // keys, one space between them
}
const library = (told: { readonly [key: string]: Told }): Map<string, Thing> =>
  new Map(
    Object.entries(told).map(([key, t], recorded) => [
      key,
      {
        came: t.came ?? "held",
        takenOut: t.out === true,
        hasResult: t.file ?? t.holds === undefined,
        busy: t.busy === true,
        recorded,
        holds: new Set(t.holds?.split(" ") ?? []),
      },
    ]),
  );

// Trashes a list as Library does; `fails`: the things whose files can't go.
const trashList = (
  before: Things,
  list: string,
  { unknownToo = false, fails = [] as ReadonlyArray<string> } = {},
) => {
  const { takes, loose } = listTrash(before, list, unknownToo);
  const took = [...takes].filter((k) => !fails.includes(k));
  const after = new Map(before);
  for (const k of took) after.set(k, { ...after.get(k)!, hasResult: false });
  for (const [k, t] of afterListTrash(after, loose)) after.set(k, t);
  return { took, after };
};

// What shows, as a person would tell it: `entry` by itself, `inside`, `out`.
const shows = (things: Things) => {
  const told: Record<"entry" | "inside" | "out", Array<string>> = {
    entry: [],
    inside: [],
    out: [],
  };
  for (const [k, s] of shownOf(things)) told[s === "taken_out" ? "out" : s].push(k);
  const words = (keys: ReadonlyArray<string>) => keys.toSorted().join(" ");
  return { entry: words(told.entry), inside: words(told.inside), out: words(told.out) };
};

const direct = { came: "direct" } as const;
const unknown = { came: "unknown" } as const;

describe("a list's trash takes only what that list alone brought", () => {
  interface Case {
    readonly name: string;
    readonly before: { readonly [key: string]: Told };
    readonly trash?: string; // L unless said
    readonly unknownToo?: true;
    readonly fails?: ReadonlyArray<string>;
    readonly takes: string;
    readonly entry?: string;
    readonly inside?: string;
    readonly out?: string;
  }
  const L3 = { L: { ...direct, holds: "V a b" }, V: {}, a: {}, b: {} };
  // C holds A; A and B hold each other; A holds V.
  const loopUnderC = {
    C: { ...direct, holds: "A" },
    A: { holds: "B V" },
    B: { holds: "A" },
    V: {},
  };
  it.each<Case>([
    { name: "everything it brought", before: L3, takes: "V a b" },
    {
      name: "a video also added by itself stays, and stands",
      before: { ...L3, V: direct },
      takes: "a b",
      entry: "V",
    },
    {
      name: "a video another playlist holds stays inside that one",
      before: { ...L3, M: { ...direct, holds: "V" } },
      takes: "a b",
      entry: "M",
      inside: "V",
    },
    {
      name: "a video in a playlist taken out stays under Taken out",
      before: { ...L3, M: { ...direct, out: true, holds: "V" } },
      takes: "a b",
      out: "M V",
    },
    {
      name: "a video taken out by itself stays under Taken out",
      before: { ...L3, V: { out: true } },
      takes: "a b",
      out: "V",
    },
    {
      name: "a playlist trashed from Taken out goes as any other",
      before: { ...L3, L: { ...direct, out: true, holds: "V a b" }, V: direct },
      takes: "a b",
      entry: "V",
    },
    {
      name: "a video in two playlists of a trashed channel goes",
      before: { C: { ...direct, holds: "L M" }, L: { holds: "V" }, M: { holds: "V" }, V: {} },
      trash: "C",
      takes: "V",
    },
    {
      name: "a playlist of a channel, also added by itself, stays with its videos",
      before: { C: { ...direct, holds: "L c" }, L: { ...direct, holds: "V" }, V: {}, c: {} },
      trash: "C",
      takes: "c",
      entry: "L",
      inside: "V",
    },
    {
      name: "a playlist another list holds stays inside that one",
      before: {
        C: { ...direct, holds: "L c" },
        D: { ...direct, holds: "L" },
        L: { holds: "V" },
        V: {},
        c: {},
      },
      trash: "C",
      takes: "c",
      entry: "D",
      inside: "L V",
    },
    {
      name: "a video of a channel's playlist, held by a list outside, stays",
      before: {
        C: { ...direct, holds: "L" },
        L: { holds: "V a" },
        M: { ...direct, holds: "V" },
        V: {},
        a: {},
      },
      trash: "C",
      takes: "a",
      entry: "M",
      inside: "V",
    },
    {
      name: "two lists that hold each other both go",
      before: { A: { ...direct, holds: "B a" }, B: { holds: "A b" }, a: {}, b: {} },
      trash: "A",
      takes: "a b",
    },
    {
      name: "of two lists that hold each other, one added by itself stays",
      before: { A: { ...direct, holds: "B a" }, B: { ...direct, holds: "A b" }, a: {}, b: {} },
      trash: "A",
      takes: "a",
      entry: "B",
      inside: "b",
    },
    {
      name: "a file that couldn't go keeps the list, with it alone",
      before: L3,
      fails: ["V"],
      takes: "a b",
      entry: "L",
      inside: "V",
    },
    {
      name: "a video still on its way for the first time stays",
      before: { ...L3, V: { busy: true, file: false } },
      takes: "a b",
    },
    {
      name: "a video downloading again keeps the file it has",
      before: { ...L3, V: { busy: true } },
      takes: "a b",
      entry: "L",
      inside: "V",
    },
    {
      name: "a video of unknown origin stays, and stands",
      before: { ...L3, V: unknown },
      takes: "a b",
      entry: "V",
    },
    {
      name: "a video of unknown origin goes once the person says so",
      before: { ...L3, V: unknown },
      unknownToo: true,
      takes: "V a b",
    },
    { name: "a loop under a trashed channel goes", before: loopUnderC, trash: "C", takes: "V" },
    {
      name: "a loop a list outside holds stays inside that one",
      before: { ...loopUnderC, D: { ...direct, holds: "B" } },
      trash: "C",
      takes: "",
      entry: "D",
      inside: "A B V",
    },
    {
      name: "a post goes with its own images and its video",
      before: { L: { ...direct, holds: "V", file: true }, V: {} },
      takes: "L V",
    },
  ])("$name", (c) => {
    const { took, after } = trashList(library(c.before), c.trash ?? "L", {
      ...(c.unknownToo === undefined ? {} : { unknownToo: true }),
      ...(c.fails === undefined ? {} : { fails: c.fails }),
    });
    expect({ takes: took.toSorted().join(" "), ...shows(after) }).toEqual({
      takes: c.takes,
      entry: c.entry ?? "",
      inside: c.inside ?? "",
      out: c.out ?? "",
    });
  });

  it("a video two playlists held goes with the second", () => {
    const first = trashList(
      library({ L: { ...direct, holds: "V a" }, M: { ...direct, holds: "V" }, V: {}, a: {} }),
      "L",
    );
    expect(first.took).toEqual(["a"]);
    expect(trashList(first.after, "M").took).toEqual(["V"]);
  });

  it("the video that was on its way shows in its playlist once it arrives, and goes with the next trash", () => {
    const { after } = trashList(
      library({ L: { ...direct, holds: "V a" }, V: { busy: true, file: false }, a: {} }),
      "L",
    );
    after.set("V", { ...after.get("V")!, busy: false, hasResult: true });
    expect(shows(after)).toEqual({ entry: "L", inside: "V", out: "" });
    expect(trashList(after, "L").took).toEqual(["V"]);
  });
});

describe("a trashed list is no longer the person's own once nothing of it is left", () => {
  // What a later add or check keeps of a list, its file arrived: `own`, one
  // of the list itself, the person's or their subscription to it.
  const keeps = (things: Map<string, Thing>, list: string, thing: string, own: boolean) => {
    const l = things.get(list)!;
    things.set(list, {
      ...l,
      ...(own ? { came: "direct" as const } : {}),
      holds: new Set([...l.holds, thing]),
    });
  };
  const arrives = (things: Map<string, Thing>, thing: string) =>
    things.set(thing, { ...things.get(thing)!, hasResult: true });

  it("what a check brings to a channel trashed from Taken out shows in the Library", () => {
    const { after } = trashList(library({ L: { ...direct, out: true, holds: "V" }, V: {} }), "L");
    keeps(after, "L", "V", false);
    arrives(after, "V");
    expect(shows(after)).toEqual({ entry: "L", inside: "V", out: "" });
  });

  it.each([
    ["brought back by a channel goes with that channel", false, ["V"], ""],
    ["brought back by the person's own add of it stays", true, [], "L"],
  ] as const)("a trashed playlist %s", (_name, own, takes, entry) => {
    const { after } = trashList(
      library({ L: { ...direct, holds: "V" }, C: { ...direct, holds: "c" }, V: {}, c: {} }),
      "L",
    );
    keeps(after, "C", "L", true);
    keeps(after, "L", "V", own);
    arrives(after, "V");
    const then = trashList(after, "C");
    expect(then.took.filter((k) => k !== "c")).toEqual(takes);
    expect(shows(then.after).entry).toBe(entry);
  });

  it("a playlist taken out whose one file couldn't go stays under Taken out", () => {
    const { after } = trashList(library({ L: { ...direct, out: true, holds: "V" }, V: {} }), "L", {
      fails: ["V"],
    });
    expect(shows(after)).toEqual({ entry: "", inside: "", out: "L V" });
    expect(after.get("L")!.came).toBe("direct");
  });
});

describe("a thing shows once, by itself or inside the lists that hold it", () => {
  interface Case {
    readonly name: string;
    readonly things: { readonly [key: string]: Told };
    readonly entry?: string;
    readonly inside?: string;
    readonly out?: string;
  }
  it.each<Case>([
    { name: "a video taken out", things: { V: { ...direct, out: true } }, out: "V" },
    {
      name: "a playlist whose one video was trashed shows with the rest",
      things: { L: { ...direct, holds: "V a" }, V: { file: false }, a: {} },
      entry: "L",
      inside: "a",
    },
    {
      name: "a post whose video was trashed shows with its images",
      things: { P: { ...direct, holds: "V", file: true }, V: { file: false } },
      entry: "P",
    },
    {
      name: "a video got alone and later in a playlist is inside the playlist only",
      things: { V: direct, L: { ...direct, holds: "V" } },
      entry: "L",
      inside: "V",
    },
    {
      name: "a playlist nothing arrived of is nowhere",
      things: { L: { ...direct, holds: "V" }, V: { file: false } },
    },
    {
      name: "a playlist taken out leaves the video also added by itself",
      things: { L: { ...direct, out: true, holds: "V a" }, V: direct, a: {} },
      entry: "V",
      out: "L a",
    },
    {
      name: "a video of a playlist taken out shows inside the other that holds it",
      things: {
        L: { ...direct, out: true, holds: "V a" },
        M: { ...direct, holds: "V" },
        V: {},
        a: {},
      },
      entry: "M",
      inside: "V",
      out: "L a",
    },
    {
      name: "a video taken out of a playlist leaves the playlist",
      things: { L: { ...direct, holds: "V a" }, V: { out: true }, a: {} },
      entry: "L",
      inside: "a",
      out: "V",
    },
    {
      name: "a playlist whose every video was taken out is nowhere, each video under Taken out",
      things: { L: { ...direct, holds: "V a" }, V: { out: true }, a: { out: true } },
      out: "V a",
    },
    {
      name: "a playlist of a channel taken out is under it",
      things: { C: { ...direct, out: true, holds: "L" }, L: { holds: "V" }, V: {} },
      out: "C L V",
    },
    {
      name: "a playlist of a channel taken out, added by itself, stands",
      things: { C: { ...direct, out: true, holds: "L" }, L: { ...direct, holds: "V" }, V: {} },
      entry: "L",
      inside: "V",
      out: "C",
    },
    {
      name: "a video put back in a playlist taken out stays under it",
      things: { L: { ...direct, out: true, holds: "V" }, V: {} },
      out: "L V",
    },
    {
      name: "of two lists that hold each other, neither added, the first recorded stands",
      things: { A: { holds: "B V" }, B: { holds: "A" }, V: {} },
      entry: "A",
      inside: "B V",
    },
    {
      name: "of two lists that hold each other under one taken out, the one added stands",
      things: {
        D: { out: true, holds: "A" },
        A: { ...direct, holds: "B V" },
        B: { holds: "A" },
        V: {},
      },
      entry: "A",
      inside: "B V",
      out: "D",
    },
  ])("$name", (c) => {
    expect(shows(library(c.things))).toEqual({
      entry: c.entry ?? "",
      inside: c.inside ?? "",
      out: c.out ?? "",
    });
  });
});

describe("whatever a person does, in any order", () => {
  // Whether the trash of `list` may take `x`, worked out apart from
  // `listTrash`: nothing protects it, nor any list above it other than
  // through the trashed one.
  const mayGo = (before: Things, list: string, x: string, unknownToo: boolean): boolean => {
    if (x === list) return true;
    const reached = new Set([list]);
    for (const k of reached) for (const h of before.get(k)!.holds) reached.add(h);
    const holders = (k: string) =>
      [...before].filter(([, t]) => t.holds.has(k)).map(([key]) => key);
    const above = new Set([x]);
    for (const k of above) {
      const t = before.get(k)!;
      if (t.came === "direct" || (t.came === "unknown" && !unknownToo) || t.takenOut) return false;
      for (const h of holders(k)) {
        if (!reached.has(h)) return false;
        if (h !== list) above.add(h);
      }
    }
    return true;
  };
  // The things with files a person could find nowhere: not an entry, not
  // marked, and in no list that is found.
  const lost = (things: Things): ReadonlyArray<string> => {
    const shown = shownOf(things);
    const found = new Set(
      [...shown].filter(([k, s]) => s === "entry" || things.get(k)!.takenOut).map(([k]) => k),
    );
    for (const k of found) for (const h of things.get(k)!.holds) if (shown.has(h)) found.add(h);
    return [...shown.keys()].filter((k) => !found.has(k));
  };

  it("a list's trash takes no protected file, and no thing with files is lost from sight", () => {
    // A seeded generator (a linear congruential one), so a failure repeats.
    let seed = 20261224;
    const pick = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    let trashes = 0;
    for (let round = 0; round < 2_000; round++) {
      const lists = 1 + pick(4);
      const n = lists + 1 + pick(4);
      let things: Map<string, Thing> = new Map(
        Array.from({ length: n }, (_, i) => [
          String(i),
          {
            came: "held",
            takenOut: false,
            hasResult: false,
            busy: false,
            recorded: i,
            holds: new Set<string>(),
          },
        ]),
      );
      for (let act = 0; act < 30; act++) {
        const before = things;
        things = new Map(before);
        const x = String(pick(n));
        const l = String(pick(lists));
        const t = before.get(x)!;
        const isList = Number(x) < lists;
        let wronglyTook: ReadonlyArray<string> = [];
        let did = `nothing to ${x}`;
        switch (pick(9)) {
          case 0:
          case 1:
            if (x === l) break;
            things.set(l, {
              ...before.get(l)!,
              // An add of the list itself, one time in three.
              ...(pick(3) === 0 ? { came: "direct" as const } : {}),
              holds: new Set([...before.get(l)!.holds, x]),
            });
            if (!isList || pick(4) === 0) things.set(x, { ...things.get(x)!, hasResult: true });
            did = `${l} keeps ${x}`;
            break;
          case 2: {
            const came = pick(3) === 0 ? "unknown" : "direct";
            things.set(x, { ...t, came, takenOut: false, hasResult: t.hasResult || !isList });
            did = `${x} is added, ${came}`;
            break;
          }
          case 3:
            if (shownOf(before).has(x)) things.set(x, { ...t, takenOut: true });
            did = `${x} is taken out`;
            break;
          case 4:
            things.set(x, { ...t, takenOut: false });
            did = `${x} is put back`;
            break;
          case 5:
            if (!isList) things.set(x, { ...t, busy: true });
            did = `${x} starts downloading`;
            break;
          case 6:
            if (t.busy) things.set(x, { ...t, busy: false, hasResult: true });
            did = `${x} arrives`;
            break;
          case 7:
            if (!isList && t.hasResult) things.set(x, trashed(t));
            did = `${x} is trashed`;
            break;
          default: {
            const unknownToo = pick(3) === 0;
            const fails = pick(2) === 0 ? [] : [...before.keys()].filter(() => pick(2) === 0);
            const r = trashList(before, l, { unknownToo, fails });
            trashes++;
            did = `list ${l} is trashed${unknownToo ? ", unknown too" : ""}, but for ${fails}`;
            wronglyTook = r.took.filter((k) => !mayGo(before, l, k, unknownToo));
            things = r.after;
          }
        }
        expect({ wronglyTook, lost: lost(things) }, `round ${round}, act ${act}: ${did}`).toEqual({
          wronglyTook: [],
          lost: [],
        });
      }
    }
    expect(trashes).toBeGreaterThan(5_000);
  });
});
