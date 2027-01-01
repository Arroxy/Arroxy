// The whole download queue, played through made-up stories (story.ts).  A
// failure prints its seed, the fewest steps that still fail and the promise
// they break.  `pnpm stories` plays them by the thousand (scripts/stories.ts).
//
//   ARROXY_SEEDS=1000-1999   plays these seeds in place of the fixed ones
//   ARROXY_STORY=<file>      plays the steps in a file, a JSON list as a failure prints them
//   ARROXY_SIMULATION=look   says each seed's end in a line or two, with no shorter
//                            story sought, and fails for none
//   ARROXY_SIMULATION=tell   as `look`, with a shorter story for each that breaks
//   ARROXY_SIMULATION=trace  prints each step as it is played, and each request
import { expect, it, vi } from "vitest";
import { idBytes } from "./still.ts";
import * as fs from "node:fs";
import { changesIn, isStop, wholes } from "./crashes.ts";
import { seedsIn } from "./seeds.ts";
import { play, type Step, storyOf, tell } from "./story.ts";

// The ids a core makes come from the seed too, as some orders fall back on them.
vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  return { ...real, randomBytes: (n: number) => idBytes.next?.(n) ?? real.randomBytes(n) };
});
// The stories' proxies are names alone, which answer or don't as the story says.
vi.mock("../../src/proxyCheck.ts", async () => {
  const { Effect } = await import("effect");
  const { deadProxies } = await import("./sites.ts");
  return {
    proxyState: (url: string) => Effect.sync(() => (deadProxies.has(url) ? "down" : "up")),
  };
});

const seeds = seedsIn(process.env["ARROXY_SEEDS"] ?? "1,5,10,13,14,21,24");
const how = process.env["ARROXY_SIMULATION"];
const file = process.env["ARROXY_STORY"];
const given =
  file === undefined
    ? undefined
    : (JSON.parse(fs.readFileSync(file, "utf8")) as ReadonlyArray<Step>);
// How long a shorter story is sought, so that a failure is told well before its
// test's time is up; seeds named by hand bring a time limit of their own.
const within = process.env["ARROXY_SEEDS"] === undefined ? 20_000 : 200_000;
const say = (line: string) => void process.stderr.write(`${line}\n`);
// Says how one story went, whatever it broke.
const look = async (seed: number): Promise<undefined> => {
  if (how === "tell")
    return say(`${(await tell(seed, given ?? storyOf(seed), within)) ?? "kept"}\n`);
  const r = await play(seed, given ?? storyOf(seed), (at, s) => {
    if (how === "trace") say(`${at} ${JSON.stringify(s)}`);
  });
  if (how === "trace") for (const q of r.requests) say(JSON.stringify(q));
  const isMissed = isStop(seed) && !r.hasStruck;
  say(`SEED ${seed}: ${r.broken?.message ?? (isMissed ? "It ended before its crash" : "kept")}`);
  // How many changes a crash can come after, for whoever plays them all.
  if (wholes.includes(seed)) say(`CHANGES ${seed}: ${changesIn(r.spent)}`);
  if (how === "trace") say(`WORK ${seed}: ${r.work}`);
};

it.each(seeds)("the queue keeps its promises in the story of seed %i", async (seed) =>
  expect(
    await (how === undefined ? tell(seed, given ?? storyOf(seed), within) : look(seed)),
  ).toBeUndefined(),
);

// 12.  Counted, as a loaded machine changes the time: once a list is in line,
// what its site's next turns, a refusal and an opening cost.
it("a list four times as long has the queue ask no more for each request that goes out", async () => {
  const site = "example.org";
  const each = async (n: number) => {
    const videos = Array.from({ length: n }, (_, i) => `https://${site}/v${i + 1}`);
    const steps: ReadonlyArray<Step> = [
      { _tag: "limits", site, to: { atOnce: 2, pause: 5, hour: 0 } },
      { _tag: "list", link: `https://${site}/list0`, videos },
      { _tag: "wait", seconds: 30 },
      { _tag: "wait", seconds: 40 },
      { _tag: "mood", site, mood: { _tag: "refusing", why: "slow_down", named: 60 } },
      { _tag: "wait", seconds: 30 },
      { _tag: "mood", site, mood: { _tag: "open" } },
      { _tag: "wait", seconds: 60 },
    ];
    const { broken, spent } = await play(1, steps, undefined, true);
    expect(broken).toBeUndefined();
    const [from, to] = [spent[3]!, spent[8]!];
    return (to.offers - from.offers) / (to.requests - from.requests);
  };
  const [short, long] = [await each(9), await each(36)];
  expect(long).toBeLessThan(short * 1.5);
});
