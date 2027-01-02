// What two sides' answers make of one stack (stack-test.ts, `chosen`).  What
// the queue then does with it is in land-github.test.ts.

import { describe, expect, it } from "vitest";
import type { Answer } from "../hosted-check.ts";
import type { Forgejo } from "../ci-wait.ts";
import { chosen, judge, type Judged } from "./stack-test.ts";
import type { Stack } from "./store.ts";

const MINUTE = 60_000;
const link = "https://github.example/run/7";
const failures = [
  `windows suite failed:`,
  `  FAIL  |in process| packages/core/test/tasks.test.ts > breaks`,
];

const home = (verdict: Judged["verdict"]): Judged => ({
  verdict,
  ...(verdict === "none"
    ? {}
    : { run: { id: 1, link: "https://home.example/1", running: verdict === "going" } }),
  failures: async () => [],
});
const homeRun = {
  id: 1,
  status: "success",
  workflow_id: "check.yml",
  prettyref: "queue",
  html_url: "https://home.example/1",
};
const passed: Answer = { answer: "passed", run: 7, link };
const red = (run: number): Answer => ({ answer: "red", run, link, failures });
const unjudged: Answer = { answer: "unjudged", why: "busy", said: "a release has the machines" };
const unknown: Answer = { answer: "unknown", said: "no route" };
const none: Answer = { answer: "none" };

/** `st` whose silence of GitHub's began at time 0. */
const silent = (st: Stack): Stack => ({ ...st, test: { by: "github", ...st.test, silent: 0 } });
const pushed = (test: Stack["test"], more: Partial<Stack> = {}): Stack => ({
  sha: "a".repeat(40),
  ids: [1],
  tips: ["a".repeat(40)],
  pushed: 0,
  ...(test === undefined ? {} : { test }),
  ...more,
});
const fresh = pushed({ by: "github" });
/** Red once on GitHub, and one more run asked for. */
const askedAgain = pushed(
  { by: "github", told: { run: 7, answer: "red" } },
  { probe: { file: "", at: 0, tips: [], rerun: { at: 0, run: 7 } } },
);

describe("the side that decides a stack", () => {
  it.each<[string, Stack, Judged["verdict"], Answer, number, Judged["verdict"], "home" | "github"]>(
    [
      ["GitHub's green, home still going", fresh, "going", passed, 1, "passed", "github"],
      ["GitHub's red, home green", fresh, "passed", red(7), 1, "red", "github"],
      [
        "GitHub going, home green",
        fresh,
        "passed",
        { answer: "going", run: 7, link },
        1,
        "going",
        "github",
      ],
      ["GitHub won't judge it", fresh, "going", unjudged, 1, "going", "home"],
      ["no run on GitHub yet", silent(fresh), "passed", none, 4, "going", "github"],
      ["no run on GitHub after 5 minutes", silent(fresh), "passed", none, 5, "passed", "home"],
      ["GitHub out of reach for 4 minutes", silent(fresh), "none", unknown, 4, "going", "github"],
      // Home's green would stand against GitHub's red, so only an hour of silence, seen as such, hands it over.
      [
        "after a red, no run for 59 minutes",
        silent(askedAgain),
        "passed",
        none,
        59,
        "going",
        "github",
      ],
      [
        "after a red, out of reach 59 minutes",
        silent(askedAgain),
        "passed",
        unknown,
        59,
        "going",
        "github",
      ],
      [
        "after a red, out of reach an hour",
        silent(askedAgain),
        "passed",
        unknown,
        60,
        "passed",
        "home",
      ],
      [
        "after a red, first asked after a night's sleep",
        askedAgain,
        "passed",
        unknown,
        480,
        "going",
        "github",
      ],
      [
        "GitHub out of reach for 5 minutes, so home is to run it",
        silent(fresh),
        "none",
        unknown,
        5,
        "none",
        "home",
      ],
      [
        "after a red, GitHub won't judge one more",
        askedAgain,
        "passed",
        unjudged,
        1,
        "passed",
        "home",
      ],
      ["after a red, one more green", askedAgain, "going", passed, 1, "passed", "github"],
      ["home decides, GitHub red", pushed({ by: "home" }), "passed", red(7), 1, "passed", "home"],
    ],
  )("%s", (_, st, homeSays, github, minutes, verdict, by) => {
    // The run asked for after run 7 is run 8.
    const answer = st === askedAgain && github === passed ? { ...passed, run: 8 } : github;
    const j = chosen(st, home(homeSays), answer, { now: minutes * MINUTE, held: true });
    expect(j.verdict).toBe(verdict);
    expect(j.changed?.test.by ?? st.test?.by).toBe(by);
  });

  it("a stack queue doesn't hold is pushed again while GitHub says nothing of it, however long that lasts", () => {
    for (const answer of [none, unknown])
      for (const minutes of [0, 5, 600])
        expect(
          chosen(silent(fresh), home("none"), answer, { now: minutes * MINUTE, held: false })
            .verdict,
        ).toBe("none");
  });

  it("a stack whose record was dropped is judged by GitHub's run of it while GitHub decides, never by home's old green, and GitHub isn't asked about one queue doesn't hold", async () => {
    let looks = 0;
    const sides = (answer: Answer) => ({
      forgejo: {
        runs: async () => [homeRun],
        statuses: async () => [],
      } as unknown as Forgejo,
      github: {
        ask: async () => none,
        look: async () => {
          looks += 1;
          return answer;
        },
      },
    });
    const at = { now: 0, held: true };
    const verdict = async (answer: Answer, decides: "github" | "home") =>
      (await judge(sides(answer), "a".repeat(40), undefined, { ...at, decides })).verdict;
    expect(await verdict(red(7), "github")).toBe("red");
    expect(await verdict(none, "github")).toBe("none");
    expect(await verdict(unknown, "github")).toBe("none");
    expect(await verdict(red(7), "home")).toBe("passed");
    expect(looks).toBe(3);
    at.held = false;
    expect(await verdict(red(7), "github")).toBe("none");
    expect(looks).toBe(3);
  });

  it("each whole GitHub run is told once with both answers, whichever side decides", () => {
    for (const by of ["home", "github"] as const) {
      const st = pushed({ by });
      const first = chosen(st, home("going"), passed, { now: MINUTE, held: true });
      expect(first.changed?.lines).toEqual([
        `both aaaaaaaaaa: GitHub passed ${link}; home going https://home.example/1`,
      ]);
      const test = first.changed!.test;
      expect(
        chosen({ ...st, test }, home("going"), passed, { now: MINUTE, held: true }).changed,
      ).toBeUndefined();
    }
  });
});
