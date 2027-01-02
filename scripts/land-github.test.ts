// pnpm land with GitHub's side: which side's run moves `next`, what a dead
// driver leaves to the next one, and what may not go public.  The rule that
// picks a side is in queue/stack-test.test.ts.

import { describe, expect, it } from "vitest";
import type { Answer } from "./hosted-check.ts";
import { drive, EJECTED, land, LANDED, REFUSED, runCommand } from "./land.ts";
import {
  branchWith,
  branchWithFiles,
  type Fake,
  fake,
  main,
  nextLog,
  remoteRef,
  repos,
} from "./land.fake.ts";
import { readState } from "./queue/store.ts";

repos();

const link = "https://github.example/run/7";

/** GitHub answering `answer` for each stack it was asked about, and none for the others. */
const answering = (f: Fake, answer: (stack: string) => Answer) => {
  const asked: Array<string> = [];
  f.github = {
    ask: async (stack) => {
      asked.push(stack);
      return { answer: "none" };
    },
    look: async (stack) => (asked.includes(stack) ? answer(stack) : { answer: "none" }),
    moveMain: async () => ({ main: "off", said: "" }),
  };
  return asked;
};
const decides = async (f: Fake, side: "github" | "home") =>
  runCommand({ kind: "decides", side }, main, f.caller(90).deps);
const landings = () => readState(main).state.landings ?? [];

describe("pnpm land with GitHub's side", () => {
  it("while GitHub decides, its green lands a branch with no run at home", async () => {
    const f = fake();
    answering(f, () => ({ answer: "passed", run: 7, link }));
    await decides(f, "github");
    const a = f.caller(1);
    expect(await f.landed("a", { keep: false }, branchWith("a"), a)).toBe(LANDED);
    expect(nextLog()[0]).toContain("a");
    expect(landings()).toMatchObject([{ next: remoteRef("refs/heads/next"), open: true }]);
    expect(f.queue()).toEqual([]);
  });

  it("while GitHub decides, a branch it won't judge or can't be asked about runs at home, once, and home's red keeps it from landing", async () => {
    const f = fake();
    let answer: Answer = { answer: "none" };
    answering(f, () => answer);
    await decides(f, "github");
    f.breaks = [{ files: ["c.txt"], test: "c.test.ts" }];
    const codes: Array<number> = [];
    for (const [name, said] of [
      ["a", { answer: "unjudged", why: "private", said: "listed" }],
      ["b", { answer: "unknown", said: "no route" }],
      ["c", { answer: "none" }],
    ] as const) {
      answer = said;
      codes.push(await f.landed(name, { keep: false }, branchWith(name), f.caller(1)));
      expect(f.queue()).toHaveLength(codes.length);
    }
    expect(codes).toEqual([LANDED, LANDED, EJECTED]);
    expect(f.violations()).toEqual([]);
  });

  it("while home decides, GitHub is asked beside it and its red doesn't stop a landing", async () => {
    const f = fake();
    const asked = answering(f, () => ({ answer: "red", run: 7, link, failures: ["x failed:"] }));
    const a = f.caller(1);
    expect(await f.landed("a", { keep: false }, branchWith("a"), a)).toBe(LANDED);
    expect(new Set(asked)).toEqual(new Set([remoteRef("refs/heads/next")]));
    expect(f.violations()).toEqual([]);
  });

  it("a driver that died before it asked GitHub leaves that to the next one, and --status never asks", async () => {
    const f = fake();
    f.drives = false;
    const asked = answering(f, () => ({ answer: "passed", run: 7, link }));
    await decides(f, "github");
    f.queueRuns = () => "hang";
    f.kill = (pid, point) => pid === 1 && point === "after pushing queue";
    expect(await land("a", { keep: false }, branchWith("a"), f.caller(1).deps)).toBe(LANDED);
    await drive(main, f.caller(1).deps).catch(() => undefined);
    expect(asked).toEqual([]);
    await runCommand({ kind: "status" }, main, f.caller(2).deps);
    expect(asked).toEqual([]);
    await drive(main, f.caller(3).deps);
    expect(asked[0]).toBe(remoteRef("refs/heads/next"));
  });

  it("what GitHub found red doesn't land on home's green while GitHub can't be reached, and one more run is asked of GitHub", async () => {
    const f = fake();
    f.drives = false;
    f.probes = true;
    const asks: Array<number | undefined> = [];
    f.github = {
      ask: async (_, o) => {
        asks.push(o?.after);
        return { answer: "none" };
      },
      look: async (_, o) =>
        asks.length === 0
          ? { answer: "none" }
          : o?.after === undefined
            ? {
                answer: "red",
                run: 7,
                link,
                failures: ["windows suite failed:", "  FAIL  |in process| other.test.ts > breaks"],
              }
            : { answer: "unknown", said: "no route" },
      moveMain: async () => ({ main: "off", said: "" }),
    };
    await decides(f, "github");
    await land("a", { keep: false }, branchWith("a"), f.caller(1).deps);
    await land("b", { keep: false }, branchWith("b"), f.caller(2).deps);
    const next = remoteRef("refs/heads/next");
    f.onSleep = () => {
      if (asks.includes(7) && f.minutes() > 45) throw new Error("45 minutes passed");
    };
    await drive(main, f.caller(3).deps).catch(() => undefined);
    expect(asks).toContain(7);
    expect(remoteRef("refs/heads/next")).toBe(next);
  });

  it("a branch marked as not public yet lands held back, and keeps the mark when it joins again until --public", async () => {
    const f = fake();
    f.drives = false;
    const dir = branchWith("a");
    const opts = { keep: false, notPublic: "a hole, until its release" };
    const entry = () => readState(main).state.entries.at(-1);
    await land("a", opts, dir, f.caller(1).deps);
    await runCommand({ kind: "withdraw", branch: "a" }, main, f.caller(2).deps);
    await land("a", { keep: false }, dir, f.caller(3).deps);
    expect(entry()).toMatchObject({ notPublic: opts.notPublic });
    await land("a", { keep: false, notPublic: null }, dir, f.caller(4).deps);
    expect(entry()?.notPublic).toBeUndefined();
    await land("a", opts, dir, f.caller(5).deps);
    await drive(main, f.caller(6).deps);
    expect(landings()).toMatchObject([
      { next: remoteRef("refs/heads/next"), held: `a may not go public yet: ${opts.notPublic}` },
    ]);
  });

  it("a branch that adds a link joins once someone has said why it may be public, and is asked about no link twice", async () => {
    const f = fake();
    f.drives = false;
    const url = "https://www.w3.org/TR/css-color-4/";
    const dir = branchWithFiles("a", { "a.txt": `see ${url}\n` });
    const c = f.caller(1);
    expect(await land("a", { keep: false }, dir, c.deps)).toBe(REFUSED);
    expect(c.errors.join("\n")).toContain(`--link "${url} <why>"`);
    const links = [{ link: url, why: "a public standard" }];
    expect(await land("a", { keep: false, links }, dir, f.caller(2).deps)).toBe(LANDED);
    await runCommand({ kind: "withdraw", branch: "a" }, main, f.caller(3).deps);
    expect(await land("a", { keep: false }, dir, f.caller(4).deps)).toBe(LANDED);
    await drive(main, f.caller(5).deps);
    expect(landings()).toMatchObject([{ links: [url] }]);
  });
});
