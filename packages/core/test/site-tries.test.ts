// Which of a site's waiting downloads tries first (site-tries.ts).

import { expect, it } from "vitest";
import { makeTries } from "../src/site-tries.ts";

const M = 60 * 1_000_000;
const wait = { since: 0, stamp: 0, versions: { "yt-dlp": "2" }, fresh: true, pressed: false };

it("a try that never says how it ended passes its turn on after ten minutes", () => {
  const tries = makeTries([]);
  const ask = (id: string, at: number) => tries.turn("site", { ...wait, id }, at);
  expect(ask("a", M)).toEqual({ _tag: "go" });
  expect(ask("b", 2 * M)).toEqual({ _tag: "wait", until: 11 * M });
  expect(ask("b", 11 * M)).toEqual({ _tag: "go" });
});

it("a try the user pressed for counts toward no three failures in a row, and three that weren't leave the versions to the next", () => {
  const tries = makeTries([]);
  const fails = (id: string, pressed: boolean) => {
    const t = tries.turn("site", { ...wait, id, pressed }, M);
    tries.ended("site", id, "same", M, M);
    return t._tag;
  };
  for (const id of ["a", "b", "c"]) expect(fails(id, true)).toBe("go");
  for (const id of ["d", "e", "f"]) expect(fails(id, false)).toBe("go");
  expect(fails("g", false)).toBe("passed_over");
});

it("with nothing newer to try, each wait lasts as long as the next of the paces, the last repeating, and a clock set back starts the one it is in again", () => {
  const tries = makeTries([30 * M, 60 * M]);
  const next = (at: number) => {
    const t = tries.turn("site", { ...wait, id: "a", fresh: false }, at);
    return t._tag === "wait" ? t.until : t._tag;
  };
  const fails = (at: number) => tries.ended("site", "a", "same", at, at);
  fails(100 * M);
  expect(next(101 * M)).toBe(130 * M);
  for (const at of [130, 190, 250]) {
    expect(next(at * M)).toBe("go");
    fails(at * M);
    expect(next(at * M)).toBe((at + 60) * M);
  }
  expect(next(10 * M)).toBe(70 * M);
  expect(next(20 * M)).toBe(70 * M);
});

// Bug: one unreadable page, tried again and again by time, used up a new
// version's three tries for downloads that never had one.
it("tries that only time let go count toward no three failures in a row: a version new to another download still gets its try", () => {
  const tries = makeTries([30 * M]);
  const ask = (id: string, fresh: boolean, at: number) =>
    tries.turn("site", { ...wait, id, fresh }, at)._tag;
  const fails = (id: string, at: number) => tries.ended("site", id, "same", at, at);
  expect(ask("a", true, M)).toBe("go");
  fails("a", M);
  for (const at of [31, 61, 91]) {
    expect(ask("a", false, at * M)).toBe("go");
    fails("a", at * M);
  }
  expect(ask("b", true, 92 * M)).toBe("go");
});
