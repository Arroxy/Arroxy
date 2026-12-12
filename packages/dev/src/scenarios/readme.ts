// What the README's screenshots show (packages/renderer/dev/readme.ts), on
// the catalog's README items, whose plain titles name no one.  `readmeShots`:
// four finished downloads in ~/Videos; three running at once, each stopped
// partway, on a download limit of three, with two in line behind them; and a
// playlist's add waiting on which of its videos to take.  `readmeAsks`:
// videos waiting on their questions, for the quality, the sound languages,
// Dolby sound and a part.
// Hand-written, from the full queue, the ended downloads, the item and list
// questions and the part picker.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { holdOf, type Obj, type Scenario, until, untilAll, waitsOn } from "../build.ts";
import { readme, readmeAsked } from "../catalog.ts";

// A plain file, under Everything, which finishes with no tool.
const add = (ctx: Parameters<Scenario["build"]>[0], id: string) =>
  Effect.map(
    ctx.call("add", {
      profile: "builtin.everything",
      inputs: [{ _tag: "link", url: fixture.link(id) }],
    }),
    (added) => added["tasks"][0]["ref"] as Obj,
  );

const fetching = (r: Obj, pred: (step: Obj) => boolean) =>
  (r["steps"] as ReadonlyArray<Obj>).some((s) => s["kind"] === "fetch" && pred(s));

export const readmeShots: Scenario = {
  about:
    "the README's state: four finished downloads, three running partway with two waiting for a free download slot, and a playlist waiting on its question",
  build: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { folder: "~/Videos" } } }],
      });
      const refs: Array<Obj> = [];
      for (const { id } of readme.done) {
        const ref = yield* add(ctx, id);
        yield* ctx.call("wait", { ref });
        refs.push(ref);
      }
      yield* ctx.call("edit", {
        batch: [
          {
            ref: { _tag: "setting", key: "slots.network" },
            patch: { value: readme.running.length },
          },
        ],
      });
      // Each added once the one before runs, so each holds its own slot, and
      // stopped at its own share, so their bars differ.
      const running: Array<Obj> = [];
      for (const [i, { id, size }] of readme.running.entries()) {
        yield* ctx.pull("stall", id, String(Math.round(size * [0.62, 0.38, 0.17][i]!)));
        const ref = yield* add(ctx, id);
        yield* until(ctx, ref, (r) => fetching(r, (s) => s["state"] === "running"));
        running.push(ref);
      }
      const waiting: Array<Obj> = [];
      for (const { id } of readme.waiting) waiting.push(yield* add(ctx, id));
      yield* untilAll(ctx, waiting, (records) =>
        records.every(
          (r) =>
            holdOf(r)?.["code"] === "slot" &&
            fetching(r, (s) => s["id"] === r["state"]["wait"]["step"]),
        ),
      );
      // An add of the playlist with "Ask me", under the person's own profile.
      const added = yield* ctx.call("add", {
        inputs: [{ _tag: "link", url: fixture.listLink(readme.listId) }],
        choices: { "*": "ask" },
      });
      const asked = added["tasks"][0]["ref"] as Obj;
      yield* ctx.call("wait", { ref: asked });
      yield* waitsOn(yield* ctx.call("get", { ref: asked }), "question");
      return { refs: [...refs, ...running, ...waiting, asked] };
    }),
};

export const readmeAsks: Scenario = {
  about:
    "the README's questions: videos waiting on their choices, for the quality, the sound languages, Dolby sound and a part",
  build: (ctx) =>
    Effect.gen(function* () {
      const refs: Array<Obj> = [];
      const { quality, sound, dolby, part } = readmeAsked;
      // Added last first, so the queue lists them quality first.
      for (const { id } of [part, dolby, sound, quality]) {
        const added = yield* ctx.call("add", {
          inputs: [{ _tag: "link", url: fixture.link(id) }],
          choices: { "*": "ask" },
        });
        const ref = added["tasks"][0]["ref"] as Obj;
        yield* ctx.call("wait", { ref });
        yield* waitsOn(yield* ctx.call("get", { ref }), "question");
        refs.push(ref);
      }
      return { refs };
    }),
};
