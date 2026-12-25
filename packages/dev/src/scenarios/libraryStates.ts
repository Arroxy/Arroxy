// The Library's screen with each state it shows, on titled plain files.
// Hand-written, modeled on a person who got a course, an album and a few
// single things, then deleted one's file by hand and took two things out.
// Plain files finish with no tool, so a single one is under Documents here
// unless its library type has a chip of its own.

import { rmSync } from "node:fs";
import { Effect, Option, Stream } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import type { Context, Obj, Scenario } from "../build.ts";
import { readme } from "../catalog.ts";
import { cancelFetching } from "./endedDownloads.ts";

// Making bread at home, A short history of maps, Spring garden tour.
const [kept, lost, hidden] = readme.done.map((f) => f.id) as [string, string, string];
const missing = "l-course3";
const out = "l-course5";

// Adds `url` and answers its task once it and what it lists have ended, the
// download of the item `cancelled` as one cancelled mid-fetch.
const got = (ctx: Context, url: string, libraryType: string, cancelled?: string) =>
  Effect.gen(function* () {
    if (cancelled !== undefined) yield* ctx.pull("stall", cancelled);
    const added = yield* ctx.call("add", {
      profile: "builtin.everything",
      inputs: [{ _tag: "link", url }],
      choices: { libraryType },
    });
    const ref = added["tasks"][0]["ref"] as Obj;
    if (cancelled !== undefined) {
      const one = yield* ctx.watch({ of: { _tag: "task", where: { origin: [ref["id"]] } } }).pipe(
        Stream.filter((e) =>
          String(e["record"]?.["input"]?.["url"] ?? "").endsWith(`/${cancelled}`),
        ),
        Stream.runHead,
      );
      if (Option.isNone(one)) return yield* Effect.fail(new Error(`${cancelled} isn't listed`));
      yield* cancelFetching(ctx, one.value["record"]["ref"]);
      // Gotten again, it arrives.
      yield* ctx.pull("unstall", cancelled);
    }
    // A list ends once all it lists has.
    yield* ctx.call("wait", { ref });
    return ref;
  });
const itemOf = (id: string) => ({ _tag: "item", site: "fixture", id });
// Presses the action `code` that the item offers.
const press = (ctx: Context, id: string, code: string) =>
  Effect.gen(function* () {
    const item = yield* ctx.call("get", { ref: itemOf(id) });
    const action = (item["actions"] as ReadonlyArray<Obj> | undefined)?.find(
      (a) => a["code"] === code,
    );
    if (action === undefined) return yield* Effect.fail(new Error(`${id} offers no ${code}`));
    const { _tag, ...payload } = action["call"];
    yield* ctx.call(_tag, payload);
  });

export const library: Scenario = {
  about:
    "a library: the course Watercolour from zero with its third lesson cancelled and its fifth taken out, the album Dusk, the film Making bread at home, A short history of maps with its file deleted by hand, and Spring garden tour taken out",
  build: (ctx) =>
    Effect.gen(function* () {
      const refs = [
        yield* got(ctx, fixture.link(hidden), "general"),
        yield* got(ctx, fixture.link(lost), "general"),
        yield* got(ctx, fixture.listLink("l-album"), "music"),
        yield* got(ctx, fixture.link(kept), "films"),
        yield* got(ctx, fixture.listLink("l-course"), "courses", missing),
      ];
      yield* press(ctx, hidden, "take_out");
      yield* press(ctx, out, "take_out");
      const [result] = (yield* ctx.call("find", {
        of: { _tag: "result", where: { item: [{ site: "fixture", id: lost }] } },
      }))["records"] as ReadonlyArray<Obj>;
      for (const f of result!["files"] as ReadonlyArray<Obj>) rmSync(f["path"], { force: true });
      // Looked for in vain, so it reads as not found.
      yield* ctx.call("edit", { batch: [{ ref: result!["ref"], patch: { locate: {} } }] });

      const shown = (yield* ctx.call("find", {
        of: { _tag: "item", where: { shown: ["entry", "taken_out"] } },
      }))["records"] as ReadonlyArray<Obj>;
      const said = shown.map(
        (r) => `${r["ref"]["id"]} ${r["library"]["shown"]} ${r["library"]["chip"]}`,
      );
      const expected = [
        `${out} taken_out courses`,
        "/list/l-course entry courses",
        `${kept} entry films`,
        "/list/l-album entry music",
        `${lost} entry documents`,
        `${hidden} taken_out documents`,
      ];
      // Its lessons download side by side, so which ended last varies.
      if (said.toSorted().join() !== expected.toSorted().join())
        return yield* Effect.fail(new Error(`expected ${expected}, got ${said}`));
      return { refs };
    }),
};
