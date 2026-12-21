// Downloads that ended before the window opened: two finished, one after
// the other, one cancelled mid-fetch, and one failed, the last to end.
// Hand-written, modeled on blackbox/test/wants.test.ts (Cancel mid-fetch)
// and the failed-download scenario; what Done shows of the past, and what
// it leaves to Downloads.

import { Effect, Option, Stream } from "effect";
import { deep } from "./failedDownload.ts";
import * as fixture from "@arroxy/fixture-site/site";
import { type Obj, type Scenario, until } from "../build.ts";
import { readme } from "../catalog.ts";

const add = (ctx: Parameters<Scenario["build"]>[0], id: string, choices?: Obj) =>
  Effect.map(
    ctx.call("add", {
      profile: "builtin.everything",
      inputs: [{ _tag: "link", url: fixture.link(id) }],
      ...(choices ? { choices } : {}),
    }),
    (added) => added["tasks"][0]["ref"] as Obj,
  );

// Cancels the download `ref` once its file is being fetched, as its Cancel
// offers, and waits for it to end.
const cancelFetching = (ctx: Parameters<Scenario["build"]>[0], ref: Obj) =>
  Effect.gen(function* () {
    const fetching = yield* until(ctx, ref, (r) =>
      (r["steps"] as ReadonlyArray<Obj>).some(
        (s) => s["kind"] === "fetch" && s["state"] === "running",
      ),
    );
    const cancel = (fetching["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "cancel");
    if (cancel === undefined)
      return yield* Effect.fail(new Error("a fetching download offered no Cancel"));
    const { _tag, ...payload } = cancel["call"];
    yield* ctx.call(_tag, payload);
    yield* ctx.call("wait", { ref });
  });

// A download of `id` cancelled while its file is being fetched: stalled
// there, then cancelled.
const cancelledMidFetch = (ctx: Parameters<Scenario["build"]>[0], id: string) =>
  Effect.gen(function* () {
    yield* ctx.pull("stall", id);
    const ref = yield* add(ctx, id);
    yield* cancelFetching(ctx, ref);
    return ref;
  });

export const endedDownloads: Scenario = {
  about:
    "four downloads that ended: Fixture q001 and Fixture q002 finished in that order, then Fixture q003 cancelled mid-fetch, then Fixture q004 failed on a folder path too long",
  shows: { screen: "Done" },
  build: (ctx) =>
    Effect.gen(function* () {
      const refs: Array<Obj> = [];
      for (const id of ["q001", "q002"]) {
        const ref = yield* add(ctx, id);
        yield* ctx.call("wait", { ref });
        refs.push(ref);
      }
      const ref = yield* cancelledMidFetch(ctx, "q003");
      refs.push(ref);
      const failing = yield* add(ctx, "q004", { folder: deep });
      yield* ctx.call("wait", { ref: failing });
      refs.push(failing);
      const states = yield* Effect.forEach(refs, (r) =>
        Effect.map(ctx.call("get", { ref: r }), (x) => x["state"]?.["_tag"]),
      );
      if (states.join() !== "done,done,cancelled,failed")
        return yield* Effect.fail(
          new Error(`expected done, done, cancelled, failed, got ${states}`),
        );
      return { refs };
    }),
};

// A post of three images that finished, as served: what Done's row says
// of a download that got several images.
export const endedPost: Scenario = {
  about: "one download that finished: Post post, a post of three images, as served",
  shows: { screen: "Done" },
  build: (ctx) =>
    Effect.gen(function* () {
      const ref = yield* add(ctx, "post");
      yield* ctx.call("wait", { ref });
      const state = (yield* ctx.call("get", { ref }))["state"]?.["_tag"];
      if (state !== "done") return yield* Effect.fail(new Error(`expected done, got ${state}`));
      return { refs: [ref] };
    }),
};

// Done with nothing in it: the empty Done a first start shows.
export const doneEmpty: Scenario = {
  about: "a core with nothing finished: Done's empty state",
  shows: { screen: "Done" },
  build: () => Effect.succeed({ refs: [] }),
};

// One download cancelled while it was fetching, the only thing in Done.
export const doneCancelled: Scenario = {
  about: "one download cancelled mid-fetch, the only thing in Done",
  shows: { screen: "Done" },
  build: (ctx) =>
    Effect.gen(function* () {
      const ref = yield* cancelledMidFetch(ctx, "q001");
      const state = (yield* ctx.call("get", { ref }))["state"]?.["_tag"];
      if (state !== "cancelled")
        return yield* Effect.fail(new Error(`expected cancelled, got ${state}`));
      return { refs: [ref] };
    }),
};

// A playlist of five downloaded whole: its one row in Done, its five downloads counted.
export const doneList: Scenario = {
  about:
    "a playlist of five, all downloaded: Done holds its one row, and counts its five downloads",
  shows: { screen: "Done" },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("playlist") }],
      });
      const task = added["tasks"][0]["ref"];
      // Its downloads done too, as `wait` waits for a list's downloads.
      yield* ctx.call("wait", { ref: task });
      const state = (yield* ctx.call("get", { ref: task }))["state"]?.["_tag"];
      if (state !== "done") return yield* Effect.fail(new Error(`expected done, got ${state}`));
      return { refs: [task] };
    }),
};

// More downloads ended than Done reads at once, so its first page ends
// before its last day does and the rest is read as the end comes in view.
// Added paused and cancelled together, each ended without a fetch, so
// that many cost a few calls instead of a download each.
const MANY = 105;

// `count` downloads, each added paused and cancelled with the others, so
// that each ended without a fetch.
const cancelledUnstarted = (ctx: Parameters<Scenario["build"]>[0], count: number) =>
  Effect.gen(function* () {
    const ids = Array.from({ length: count }, (_, i) => `b${String(i + 1).padStart(3, "0")}`);
    const added = yield* ctx.call("add", {
      profile: "builtin.everything",
      inputs: ids.map((id) => ({ _tag: "link", url: fixture.link(id) })),
      want: "paused",
    });
    const refs = (added["tasks"] as ReadonlyArray<Obj>).map((t) => t["ref"] as Obj);
    const where = { ids: refs.map((r) => r["id"]) };
    // Cancel, as the set's own action offers it: one call for all of them.
    const found = yield* ctx.call("find", { of: { _tag: "task", where }, page: { limit: 1 } });
    const cancel = (found["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "cancel");
    if (cancel === undefined)
      return yield* Effect.fail(new Error("the paused downloads offered no Cancel"));
    const { _tag, ...payload } = cancel["call"];
    yield* ctx.call(_tag, payload);
    const ended = yield* ctx.call("find", {
      of: { _tag: "task", where: { ...where, state: ["cancelled"] } },
      page: { limit: count + 1 },
    });
    const n = (ended["records"] as ReadonlyArray<Obj>).length;
    if (n !== count) return yield* Effect.fail(new Error(`expected ${count} cancelled, got ${n}`));
    return { refs };
  });

export const doneMany: Scenario = {
  about: `${MANY} downloads cancelled before they started, more than Done reads at a page`,
  shows: { screen: "Done" },
  build: (ctx) => cancelledUnstarted(ctx, MANY),
};

// A search nothing in Done matches, over one download there.
export const doneNoMatch: Scenario = {
  about: "one download cancelled before it started, and a search in Done that nothing matches",
  shows: { screen: "Done", noMatch: "no such title" },
  build: (ctx) => cancelledUnstarted(ctx, 1),
};

// A finished download's pane opened from Done, on the Files it made.
export const doneFiles: Scenario = {
  ...endedPost,
  about: "one download that finished, its pane open from Done on its files",
  shows: { screen: "Done", details: 1 },
};

// Done's day groups: one download finished the day before the other.  The
// first is made by a core whose clock runs behind, to yesterday noon on this
// computer's calendar: a day back from now is no day back near midnight or
// where a day isn't 24 hours long.  The core then restarts on the real clock.
const sinceYesterdayNoon = () => {
  const noon = new Date();
  noon.setDate(noon.getDate() - 1);
  noon.setHours(12, 0, 0, 0);
  return Date.now() - noon.getTime();
};
export const doneDays: Scenario = {
  about:
    "two downloads that finished, Fixture q001 a day ago and Fixture q002 now: Done's groups, Today and Yesterday",
  shows: { screen: "Done" },
  earlier: {
    by: sinceYesterdayNoon,
    build: (ctx) =>
      Effect.gen(function* () {
        const ref = yield* add(ctx, "q001");
        yield* ctx.call("wait", { ref });
        return [ref];
      }),
  },
  build: (ctx, before = []) =>
    Effect.gen(function* () {
      const ref = yield* add(ctx, "q002");
      yield* ctx.call("wait", { ref });
      const refs = [...before, ref];
      const states = yield* Effect.forEach(refs, (r) =>
        Effect.map(ctx.call("get", { ref: r }), (x) => x["state"]?.["_tag"]),
      );
      if (states.join() !== "done,done")
        return yield* Effect.fail(new Error(`expected done, done, got ${states}`));
      return { refs };
    }),
};

// A playlist of five whose third video was cancelled while it fetched, the
// others finished: how Done's row and counts say a list that ended in part.
export const doneListCancelled: Scenario = {
  about: "a playlist of five whose third video was cancelled mid-fetch, the other four finished",
  shows: { screen: "Done" },
  build: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.pull("stall", "p003");
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("playlist") }],
      });
      const task = added["tasks"][0]["ref"];
      // Its five downloads, once each is listed; a watch's snapshot leaves out
      // what has ended, so the third is found before it does.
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
          Stream.takeUntil((records) => records.length === 5),
          Stream.runLast,
        );
      const third = Option.getOrElse(listed, () => []).find((r) =>
        String(r["input"]?.["url"] ?? "").endsWith("/item/p003"),
      );
      if (third === undefined) return yield* Effect.fail(new Error("the playlist listed no p003"));
      yield* cancelFetching(ctx, third["ref"]);
      yield* ctx.call("wait", { ref: task });
      const state = (yield* ctx.call("get", { ref: third["ref"] }))["state"]?.["_tag"];
      if (state !== "cancelled")
        return yield* Effect.fail(new Error(`expected the third cancelled, got ${state}`));
      return { refs: [task] };
    }),
};

// A morning's Done as a person leaves it: titled downloads with their
// uploaders and pictures, two finished and one link cancelled three times
// over (Download pressed again while the first waited), after a download
// cancelled before Arroxy looked its link up, so it has no title.
export const doneMixed: Scenario = {
  about:
    "a morning's Done: Making bread at home and A short history of maps finished, Spring garden tour cancelled mid-fetch three times, and before them a download cancelled before its link was looked up",
  shows: { screen: "Done" },
  build: (ctx) =>
    Effect.gen(function* () {
      const [bread, maps, garden, lake] = readme.done.map((f) => f.id);
      const unlooked = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.link(lake!) }],
        want: "paused",
      });
      const first = unlooked["tasks"][0]["ref"] as Obj;
      const found = yield* ctx.call("get", { ref: first });
      const cancel = (found["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "cancel");
      if (cancel === undefined)
        return yield* Effect.fail(new Error("a paused add offered no Cancel"));
      const { _tag, ...payload } = cancel["call"];
      yield* ctx.call(_tag, payload);
      yield* ctx.call("wait", { ref: first });
      const refs: Array<Obj> = [first];
      const finished = yield* add(ctx, maps!);
      yield* ctx.call("wait", { ref: finished });
      refs.push(finished);
      for (let i = 0; i < 3; i++) refs.push(yield* cancelledMidFetch(ctx, garden!));
      const last = yield* add(ctx, bread!);
      yield* ctx.call("wait", { ref: last });
      refs.push(last);
      const states = yield* Effect.forEach(refs, (r) =>
        Effect.map(ctx.call("get", { ref: r }), (x) => x["state"]?.["_tag"]),
      );
      if (states.join() !== "cancelled,done,cancelled,cancelled,cancelled,done")
        return yield* Effect.fail(new Error(`expected the morning's states, got ${states}`));
      return { refs };
    }),
};
