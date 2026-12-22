// A playlist of five with one download still running, stalled partway,
// and the other four done: its rows in Downloading and in Done; and the same
// with two still running, for what a list offers over several downloads.
// Hand-written, modeled on a person's paste of a playlist whose site sends
// one file slowly, as fullQueue.ts's stalled file.  Unstalling it lets it
// finish, which empties the list's Downloading row.  The others are
// stalled too and let go one at a time, each done before the next goes, so
// they end in their playlist's order, as Done lists them, on every run; a
// slot for each while they do, so none waits behind a stalled one, then the
// download limit back as it ships.

import { Effect, Option, Stream } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import type { Obj, Scenario } from "../build.ts";

const entries = ["p001", "p002", "p003", "p004", "p005"];

// The playlist with its first `running` downloads stalled partway.
const listWith = (running: number, about: string): Scenario => ({
  about,
  build: (ctx) =>
    Effect.gen(function* () {
      const slots = (value: number | null) =>
        ctx.call("edit", {
          batch: [{ ref: { _tag: "setting", key: "slots.network" }, patch: { value } }],
        });
      yield* slots(entries.length);
      for (const id of entries) yield* ctx.pull("stall", id);
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("playlist") }],
      });
      const task = added["tasks"][0]["ref"];
      // Its five downloads, once each is listed: none can end before it is
      // let go.  A watch's snapshot leaves out what has ended, so they are
      // taken now and read by `get` from then on.
      const urlOf = (r: Obj) => String(r["input"]?.["url"] ?? "");
      const listed = yield* ctx
        .watch({ of: { _tag: "task", where: { origin: [task["id"]] } } })
        .pipe(
          Stream.filter((e) => e["_tag"] === "record"),
          Stream.scan(
            () => new Map<string, Obj>(),
            (latest: Map<string, Obj>, e) =>
              new Map(latest).set(e["record"]["ref"]["id"], e["record"]),
          ),
          Stream.map((latest) => [...latest.values()]),
          Stream.takeUntil((records) => records.length === entries.length),
          Stream.runLast,
        );
      const downloads = Option.getOrElse(listed, () => []);
      const refOf = (id: string) =>
        downloads.find((r) => urlOf(r).endsWith(`/item/${id}`))?.["ref"] as Obj | undefined;
      for (const id of entries.slice(running)) {
        const ref = refOf(id);
        if (ref === undefined)
          return yield* Effect.fail(
            new Error(`the playlist listed no ${id}; seen: ${downloads.map(urlOf).join(", ")}`),
          );
        // A request not yet made would still meet its stall: `behave` drops
        // that, `unstall` lets go of one already met.
        yield* ctx.pull("behave", id);
        yield* ctx.pull("unstall", id);
        yield* ctx.call("wait", { ref });
      }
      yield* slots(null);
      const now = yield* Effect.forEach(downloads, (r) => ctx.call("get", { ref: r["ref"] }));
      const stalled = entries.slice(0, running);
      const isStalled = (r: Obj) => stalled.some((id) => urlOf(r).endsWith(`/item/${id}`));
      const fetching = (r: Obj) =>
        (r["steps"] as ReadonlyArray<Obj>).some(
          (s) => s["kind"] === "fetch" && s["state"] === "running",
        );
      const reached =
        now.length === entries.length &&
        now.filter((r) => isStalled(r) && fetching(r)).length === running &&
        now.filter((r) => !isStalled(r) && r["state"]?.["_tag"] === "done").length ===
          entries.length - running;
      if (!reached)
        return yield* Effect.fail(
          new Error(
            `the playlist's downloads stopped short of the state: ${JSON.stringify(
              now.map((r) => [urlOf(r), r["state"]]),
            )}`,
          ),
        );
      return { refs: [task], next: stalled.map((id) => ({ site: ["unstall", id] })) };
    }),
});

export const listDownloading = listWith(
  1,
  "a playlist of five: one download running, stalled partway, and the other four done",
);
export const listTwoDownloading = listWith(
  2,
  "a playlist of five: two downloads running, stalled partway, and the other three done",
);
