// The areas a daemon turns off (ARCHITECTURE.md, Contract and handshake,
// "A release serves the areas it turns on"), as its start decides them:
// a user's core turns off what a release does, where dev and test cores
// turn every area on.  What an area off refuses and leaves out is tested
// in process (packages/core/test/tasks.test.ts).  And that a core with the
// Library on reads what one with it off wrote.

import * as fs from "node:fs";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { areaParts, offInRelease } from "@arroxy/contract/areas";
import * as fixture from "@arroxy/fixture-site/site";
import { startDaemon, tempFolder } from "./daemon.ts";

const run = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runPromise(e);

it("a daemon started as a user's core turns the release's areas off and refuses a ref of one as not built", async () => {
  const data = tempFolder("data");
  const daemon = startDaemon(data, [], { allAreas: false });
  await daemon.next("ready");
  const call = (method: string, payload: unknown) =>
    run(
      Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload))),
    ) as Promise<Record<string, any>>;
  const { fields: schema } = await call("get", { ref: { _tag: "schema" }, fields: ["off"] });
  expect([...schema["off"]].sort()).toEqual([...offInRelease].sort());
  const page = await run(
    Effect.flip(
      Effect.scoped(
        Effect.flatMap(connect(data, "cli"), (s) =>
          s.call("get", { ref: { _tag: "site_page", address: "https://www.youtube.com/" } }),
        ),
      ),
    ),
  );
  expect(page).toMatchObject({
    refusal: { _tag: "not_built", problems: [expect.objectContaining({ path: ["ref"] })] },
  });
  await run(stop(data, "cli"));
  expect(await daemon.exited).toBe(0);
});

it("what a user's core downloads shows no trace of the Library there, and is all in the Library of a core that has it on, which knows what the person added themselves", async () => {
  const site = await fixture.start(
    ["one", "two"].map((id) => fixture.item(id)),
    {
      lists: [
        {
          id: "pl",
          kind: "playlist",
          title: "Both",
          entries: ["one", "two"].map((item) => ({ item })),
        },
      ],
    },
  );
  const data = tempFolder("data");
  const folder = tempFolder("out");
  const call = (method: string, payload: unknown) =>
    run(
      Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload))),
    ) as Promise<Record<string, any>>;
  const items = async (extra: object = {}) =>
    (await call("find", { of: { _tag: "item", where: {} }, ...extra }))["records"] as ReadonlyArray<
      Record<string, any>
    >;
  const results = async () =>
    ((await call("find", { of: { _tag: "result", where: {} } }))["records"] as Array<any>)
      .map((r) => [r.ref.id, r.state, r.files.map((f: any) => f.path)])
      .sort();
  const onDisk = () => (fs.readdirSync(folder, { recursive: true }) as Array<string>).sort();
  try {
    const users = startDaemon(data, [], { allAreas: false });
    await users.next("ready");
    await call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    });
    for (const url of [fixture.listLink("pl"), fixture.link("two")]) {
      const { tasks } = await call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { folder },
      });
      expect(await call("wait", { ref: tasks[0].ref })).toMatchObject({ settled: true });
    }
    await call("remove", { batch: [{ ref: { _tag: "task", where: {} } }] });
    const kept = await results();
    expect(kept.map(([, state]) => state)).toEqual(["present", "present"]);
    const files = onDisk();
    const owned = new Set<string>(areaParts.library.actions);
    for (const r of await items()) {
      expect(r).not.toHaveProperty("library");
      expect(r["actions"].filter((a: any) => owned.has(a.code))).toEqual([]);
    }
    await run(stop(data, "cli"));
    expect(await users.exited).toBe(0);

    const later = startDaemon(data);
    await later.next("ready");
    expect(await results()).toEqual(kept);
    expect(onDisk()).toEqual(files);
    const shown = await items({ sort: "newest" });
    const of = (id: string) => shown.find((r) => r["ref"].id === id)!;
    expect(shown.map((r) => [r["message"], r["library"]?.shown]).sort()).toEqual([
      ["Both", "entry"],
      [of("one")["message"], "inside"],
      [of("two")["message"], "inside"],
    ]);
    const list = shown.find((r) => r["message"] === "Both")!;
    const { _tag, ...ask } = list["actions"].find((a: any) => a.code === "move_to_trash").call;
    const [asked] = (await call(_tag, ask))["results"];
    expect(asked.trash).toMatchObject({
      files: 1,
      stays: [{ item: { id: "two" }, why: "direct" }],
    });
    expect(asked.trash).not.toHaveProperty("unknown");
    await run(stop(data, "cli"));
    expect(await later.exited).toBe(0);
  } finally {
    await site.close();
  }
});
