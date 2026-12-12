// A queue with one download running and the rest waiting for its slot.
// Hand-written, modeled on a download limit of one (the `slots.network`
// setting) and a site whose files stop sending partway, as a slow one's do
// (blackbox/test/pacing.test.ts).  The first download is added alone and
// takes the slot before the other three are added, so the same one runs on
// every run: in one add, the one whose look-up ends first takes it.
// Unstalling its file lets it finish, and the next starts.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { holdOf, type Obj, type Scenario, until, untilAll } from "../build.ts";

const ids = ["q001", "q002", "q003", "q004"];

export const fullQueue: Scenario = {
  about:
    "a queue with one download slot: one download running, stalled partway, three waiting for a free download slot",
  build: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "slots.network" }, patch: { value: 1 } }],
      });
      for (const id of ids) yield* ctx.pull("stall", id);
      const fetch = (r: Obj, pred: (step: Obj) => boolean) =>
        (r["steps"] as ReadonlyArray<Obj>).some((s) => s["kind"] === "fetch" && pred(s));
      const running = (r: Obj) => fetch(r, (s) => s["state"] === "running");
      const add = (some: ReadonlyArray<string>) =>
        Effect.map(
          ctx.call("add", {
            profile: "builtin.everything",
            inputs: some.map((id) => ({ _tag: "link", url: fixture.link(id) })),
          }),
          (added) => (added["tasks"] as ReadonlyArray<{ readonly ref: Obj }>).map((t) => t.ref),
        );
      const first = yield* add(ids.slice(0, 1));
      yield* until(ctx, first[0]!, running);
      const refs = [...first, ...(yield* add(ids.slice(1)))];
      // Held on the slot, not passing through a turn: a fetch without the
      // network's one slot is held while the slot stays taken.
      const slotHeld = (r: Obj) =>
        holdOf(r)?.["code"] === "slot" && fetch(r, (s) => s["id"] === r["state"]["wait"]["step"]);
      const full = (records: ReadonlyArray<Obj>) =>
        records.filter(running).length === 1 && records.filter(slotHeld).length === 3;
      yield* untilAll(ctx, refs, full);
      // Still so once the watch has moved on: the stalled download keeps
      // its slot, where one that finished would have let the next start.
      const now = yield* Effect.forEach(refs, (ref) => ctx.call("get", { ref }));
      if (!full(now))
        return yield* Effect.fail(
          new Error(`the queue moved on: ${JSON.stringify(now.map((r) => r["state"]))}`),
        );
      // The running one's file is the one stalled: unstalling it frees the slot.
      const url = String(now.find(running)!["input"]["url"]);
      return { refs, next: [{ site: ["unstall", url.slice(fixture.link("").length)] }] };
    }),
};
