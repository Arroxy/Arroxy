// A paste looked up, waiting for its Download.  Hand-written, modeled on a
// person pasting three links into the window's bar: the plan of the
// links answers Look up, sent as the bar sends it, so one add holds a video,
// a playlist and a link to a video the site removed, each task quietly
// looked up, outside Needs you.

import { Effect, Stream } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import type { Obj, Scenario } from "../build.ts";

export const pasted: Scenario = {
  about:
    "a paste of a video, a playlist and a removed video, looked up and waiting for its Download, the removed one failed",
  window: true,
  build: (ctx) =>
    Effect.gen(function* () {
      const inputs = [
        fixture.link("video"),
        fixture.listLink("playlist"),
        fixture.link("missing"),
      ].map((url) => ({ _tag: "link", url }));
      const plan = yield* ctx.call("plan", { of: { _tag: "links", inputs } });
      const look = (plan["actions"] as ReadonlyArray<Obj> | undefined)?.find(
        (a) => a["code"] === "look_up",
      );
      if (look === undefined)
        return yield* Effect.fail(new Error(`expected Look up, got ${JSON.stringify(plan)}`));
      const { _tag, ...payload } = look["call"];
      const added = yield* ctx.call(_tag, payload);
      const refs = (added["tasks"] as ReadonlyArray<Obj>).map((t) => t["ref"]);
      // Looked up: the two that exist ask their question, the removed one failed.
      const settled = (r: Obj) =>
        r["quietLookUp"] === true &&
        (r["state"]?.["wait"]?.["_tag"] === "looked_up" || r["state"]?.["_tag"] === "failed");
      // Watched until each has settled or ended, since one of them is meant to end.
      const ids = refs.map((r) => r["id"]);
      const done = (r: Obj) =>
        settled(r) || ["done", "failed", "cancelled"].includes(r["state"]?.["_tag"]);
      yield* ctx.watch({ of: { _tag: "task", where: { ids } } }).pipe(
        Stream.filter((e) => e["_tag"] === "record"),
        Stream.scan(
          () => new Map<string, Obj>(),
          (seen: Map<string, Obj>, e) => new Map(seen).set(e["record"]["ref"]["id"], e["record"]),
        ),
        Stream.takeUntil((seen) => seen.size === ids.length && [...seen.values()].every(done)),
        Stream.runDrain,
      );
      const records = yield* Effect.forEach(refs, (ref) => ctx.call("get", { ref }));
      if (
        !records.every(settled) ||
        records.filter((r) => r["state"]["_tag"] === "failed").length !== 1
      )
        return yield* Effect.fail(
          new Error(
            `expected two looked up and one failed, got ${JSON.stringify(records.map((r) => r["state"]))}`,
          ),
        );
      return { refs };
    }),
};
