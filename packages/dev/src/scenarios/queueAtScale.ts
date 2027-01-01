// A queue at scale: about 150 downloads over the fixture site and its seven
// siblings at once, with each kind of trouble present.  Hand-written, modeled
// on a person who pasted a few long lists of links from many sites on a bad
// day, and on the smaller scenarios each trouble comes from (heldStep.ts,
// signInWall.ts, failedDownload.ts, fullQueue.ts, pausedAdd.ts,
// toolNotices.ts).  By site:
//   fixture.test    3 running, a byte at a time, holding the 3 download
//                   slots for as long as it is open; the rest waiting for one
//   b.fixture.test  held in a cooldown (rate-limit for 10 minutes)
//   c.fixture.test  held on a quota (rate-limit for 2 hours)
//   d.fixture.test  held for a sign-in (members-only videos)
//   e.fixture.test  held with no answer (the host is silent, as Try now found)
//   f.fixture.test  held for room in their folder (files listed bigger than any disk)
//   g.fixture.test  failed for good: removed at the site, and a folder path too long
//                   (folders nested deep in Downloads)
//   h.fixture.test  half paused by their add, half waiting for a slot
// And its tools list is out of date, so Arroxy couldn't check for newer
// tools: a list that names no tool, so no tool is missing, as on a user's
// computer.

import * as path from "node:path";
import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { holdOf, type Obj, type Scenario, until, untilAll } from "../build.ts";
import { staleList } from "./toolNotices.ts";

const host = (x: string) => fixture.SIBLINGS.find((s) => s.site === `fixture-${x}`)!.host;
const A = fixture.HOST;
const [B, C, D, E, F, G, H] = ["b", "c", "d", "e", "f", "g", "h"].map(host) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

// Ids `<prefix>001`… from `from`, as the catalog numbers its items (`h001`…,
// `s001`…, `o001`…), or ids no item has (`x001`…), which the site answers 404.
const ids = (prefix: string, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}${String(from + i).padStart(3, "0")}`);

const SLOTS = 3;
const running = ids("h", 1, SLOTS);

// Folders a person keeps sorting into, nested in `downloads` until the path
// is longer than this OS takes a whole path to be (MAX_PATH on Windows,
// PATH_MAX elsewhere), so no file name fits in it.
const nested = (downloads: string) => {
  const limit = process.platform === "win32" ? 260 : process.platform === "darwin" ? 1024 : 4096;
  const names = [
    "Saved from the old laptop before it was wiped",
    "Videos people sent me, to sort later",
    "Talks and lectures",
    "Keep these",
  ];
  let at = downloads;
  for (let i = 0; Buffer.byteLength(at) <= limit; i++) at = path.join(at, names[i % names.length]!);
  return at;
};

export const queueAtScale: Scenario = {
  about:
    "about 150 downloads over eight sites: some running, some waiting for a slot, some paused, one site in a cooldown, one on a quota, one needing a sign-in, one not answering, a full folder, removed and too-long-path failures, and an out-of-date tools list",
  daemon: (folder) => staleList(folder, {}),
  build: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "slots.network" }, patch: { value: SLOTS } }],
      });
      yield* ctx.pull("rate-limit", "on", "600", "--host", B);
      yield* ctx.pull("rate-limit", "on", "7200", "--host", C);
      yield* ctx.pull("silent", "on", "--host", E);
      for (const id of running) yield* ctx.pull("trickle", id);

      const add = (at: string, some: ReadonlyArray<string>, more: Obj = {}) =>
        Effect.map(
          ctx.call("add", {
            profile: "builtin.everything",
            inputs: some.map((id) => ({ _tag: "link", url: fixture.link(id, at) })),
            ...more,
          }),
          (added) => (added["tasks"] as ReadonlyArray<{ readonly ref: Obj }>).map((t) => t.ref),
        );
      const fetching = (r: Obj, state: string) =>
        (r["steps"] as ReadonlyArray<Obj>).some(
          (s) => s["kind"] === "fetch" && s["state"] === state,
        );
      const code = (r: Obj) => holdOf(r)?.["code"];

      // The running ones take the slots before anything else is added, so
      // the same ones run on every run.
      const first = yield* add(A, running);
      yield* untilAll(ctx, first, (rs) => rs.every((r) => fetching(r, "running")));

      const lined = [...(yield* add(A, ids("h", 10, 18))), ...(yield* add(H, ids("h", 300, 15)))];
      const paused = yield* add(H, ids("h", 400, 15), { want: "paused" });
      const cooling = yield* add(B, ids("h", 500, 20));
      const quota = yield* add(C, ids("h", 600, 20));
      const signIn = yield* add(D, ids("s", 1, 15));
      const silent = yield* add(E, ids("h", 700, 20));
      const full = yield* add(F, ids("o", 1, 10));
      const gone = yield* add(G, ids("x", 1, 8));
      const places = yield* ctx.call("find", { of: { _tag: "schema" }, fields: ["places"] });
      const downloads = (
        places["projected"][0]["fields"]["places"] as ReadonlyArray<{ place: string; path: string }>
      ).find((p) => p.place === "downloads")!.path;
      const tooLong = yield* add(G, ids("h", 800, 5), { choices: { folder: nested(downloads) } });

      const held = (refs: ReadonlyArray<Obj>, hold: string) =>
        untilAll(ctx, refs, (rs) => rs.every((r) => code(r) === hold));
      yield* held(lined, "slot");
      yield* held(cooling, "cooldown");
      yield* held(quota, "quota");
      yield* held(signIn, "sign_in");
      yield* held(full, "folder_full");
      // The second request in a row that got no answer says so; the first
      // holds `backoff` 5 s.  Try now on each, as a person presses it while
      // the host is still silent, makes the second at once instead of
      // waiting that out; one already past it waits on the quiet host,
      // which Try now leaves `no_answer`.
      yield* untilAll(ctx, silent, (rs) =>
        rs.every((r) => code(r) === "backoff" || code(r) === "no_answer"),
      );
      yield* ctx.call("edit", { batch: silent.map((ref) => ({ ref, patch: { tryAt: "now" } })) });
      yield* held(silent, "no_answer");
      for (const [refs, failure] of [
        [gone, "gone"],
        [tooLong, "path_too_long"],
      ] as const)
        for (const ref of refs) {
          yield* ctx.call("wait", { ref });
          const r = yield* ctx.call("get", { ref });
          if (r["state"]?.["failure"]?.["code"] !== failure)
            return yield* Effect.fail(
              new Error(`expected a ${failure} failure, got ${JSON.stringify(r["state"])}`),
            );
        }
      // Still so once the rest settled: the slow ones keep their slots.
      const now = yield* Effect.forEach(first, (ref) => ctx.call("get", { ref }));
      if (!now.every((r) => fetching(r, "running")))
        return yield* Effect.fail(
          new Error(`the running ones moved on: ${JSON.stringify(now.map((r) => r["state"]))}`),
        );
      for (const ref of paused)
        yield* until(ctx, ref, (r) => r["state"]?.["wait"]?.["_tag"] === "paused");

      const one = (refs: ReadonlyArray<Obj>) => String(refs[0]!["id"]);
      return {
        refs: [
          ...first,
          ...lined,
          ...paused,
          ...cooling,
          ...quota,
          ...signIn,
          ...silent,
          ...full,
          ...gone,
          ...tooLong,
        ],
        next: [
          { site: ["rate-limit", "off", "--host", B] },
          { cli: ["task", "try-now", one(cooling)] },
          // A quota is never tried now: its downloads go on when it resets.
          { site: ["rate-limit", "off", "--host", C] },
          { site: ["sign-in", "alice", "--host", D] },
          { site: ["silent", "off", "--host", E] },
          { cli: ["task", "try-now", one(silent)] },
          ...running.map((id) => ({ site: ["unstall", id] })),
        ],
      };
    }),
};
