// What the README's screenshots show (packages/renderer/dev/readme.ts), on
// the catalog's README items, whose plain titles name no one.  `readmeShots`:
// four finished downloads in ~/Videos; a playlist partly done, its next video
// stopped partway, and two files running beside it, each stopped partway, on
// a download limit of three, with two in line behind them; and a playlist's
// add waiting on which of its videos to take.  `readmeAsks`:
// videos waiting on their questions, for the quality, the sound languages,
// Dolby sound and a part.
// Hand-written, from the full queue, the ended downloads, the item and list
// questions and the part picker.

import { Effect, Stream } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { holdOf, type Obj, type Scenario, until, untilAll, waitsOn } from "../build.ts";
import { intake } from "./feedbackIntake.ts";
import { readme, readmeAsked, readmeRunningIds } from "../catalog.ts";

// A plain file, under Everything, which finishes with no tool.
const add = (ctx: Parameters<Scenario["build"]>[0], id: string) =>
  Effect.map(
    ctx.call("add", {
      profile: "builtin.everything",
      inputs: [{ _tag: "link", url: fixture.link(id) }],
    }),
    (added) => added["tasks"][0]["ref"] as Obj,
  );

const MB = 1024 * 1024;

const fetching = (r: Obj, pred: (step: Obj) => boolean) =>
  (r["steps"] as ReadonlyArray<Obj>).some((s) => s["kind"] === "fetch" && pred(s));

export const readmeShots: Scenario = {
  // As people get it: the pictures show nothing a release turns off.
  releaseAreas: true,
  about:
    "the README's state: four finished downloads, a playlist with 14 of its 60 videos done and two files running partway, two waiting for a free download slot, and a playlist waiting on its question",
  // Offers Feedback, as the app people get does.
  daemon: () => intake,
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
            patch: { value: readme.running.length + 1 },
          },
        ],
      });
      // Each added once the one before runs, so each holds its own slot, and
      // stopped at its own share, so their bars differ.
      const running: Array<Obj> = [];
      for (const [i, { id, size }] of readme.running.entries()) {
        yield* ctx.pull("stall", id, String(Math.round(size * [0.62, 0.38][i]!)));
        const ref = yield* add(ctx, id);
        yield* until(ctx, ref, (r) => fetching(r, (s) => s["state"] === "running"));
        running.push(ref);
      }
      // The one slot left runs the playlist's videos one after another, in the
      // order their look-ups end. Each stops partway and is let go once it
      // runs, until the playlist's count is reached: the next stays stopped.
      for (const id of readmeRunningIds) yield* ctx.pull("stall", id, String(Math.round(MB / 20)));
      const listAdd = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink(readme.runningList.id) }],
      });
      const list = listAdd["tasks"][0]["ref"] as Obj;
      const seen = new Set<string>();
      yield* ctx.watch({ of: { _tag: "task", where: { origin: [list["id"]] } } }).pipe(
        Stream.filter((e) => e["_tag"] === "record"),
        Stream.map((e) => e["record"] as Obj),
        Stream.filter(
          (r) => !seen.has(r["ref"]["id"]) && fetching(r, (x) => x["state"] === "running"),
        ),
        Stream.tap((r) =>
          Effect.gen(function* () {
            seen.add(r["ref"]["id"]);
            if (seen.size > readme.runningList.done) return;
            const id = String(r["input"]["url"]).split("/").at(-1)!;
            // A request not yet made would still meet its stall: `behave`
            // drops that, `unstall` lets go of one already met.
            yield* ctx.pull("behave", id);
            yield* ctx.pull("unstall", id);
          }),
        ),
        Stream.takeUntil(() => seen.size > readme.runningList.done),
        Stream.runDrain,
      );
      // Those let go, and no other, end: the list's own task ended once it had
      // listed its videos, and its record goes on counting them.
      yield* ctx.watch({ of: list }).pipe(
        Stream.filter((e) => e["record"]?.["downloads"]?.["done"] === readme.runningList.done),
        Stream.take(1),
        Stream.runDrain,
      );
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
      return { refs: [...refs, ...running, list, ...waiting, asked] };
    }),
};

export const readmeAsks: Scenario = {
  // As people get it: the pictures show nothing a release turns off.
  releaseAreas: true,
  about:
    "the README's questions: videos waiting on their choices, for the quality, the sound languages, Dolby sound and a part",
  // Offers Feedback, as the app people get does.
  daemon: () => intake,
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
