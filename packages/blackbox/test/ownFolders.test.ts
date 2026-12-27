// A folder of the person's own (core, own-folders.ts) over the wire, on a
// core that never gets FFmpeg: its files are listed, and wait to be read.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { startDaemon, tempFolder } from "./daemon.ts";

// oxlint-disable-next-line typescript/no-explicit-any -- the contract's records, read as JSON
type Rec = Record<string, any>;

it("a folder of the person's own is added and listed as a watch tells, waits over a restart with its files still to be read, is refused twice, and is taken out with every file left as it was", async () => {
  const data = tempFolder("data");
  const folder = fs.realpathSync(tempFolder("movies"));
  for (const name of ["One.mp4", "Two.mkv", "One.en.srt"])
    fs.writeFileSync(path.join(folder, name), name);
  const session = <A>(f: (s: Rec) => Effect.Effect<A, unknown>) =>
    Effect.runPromise(
      Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => f(s as Rec))) as Effect.Effect<A>,
    );
  const call = (method: string, payload: unknown) =>
    session<Rec>((s) => s["call"](method, payload));
  // The folder's record once `ok` holds of it, as a watch tells it.
  const until = (ok: (f: Rec) => boolean) =>
    session((s) =>
      (s["watch"]({ of: { _tag: "own_folder", where: {} } }) as Stream.Stream<Rec, unknown>).pipe(
        Stream.filter((e) => e["_tag"] === "record" && ok(e["record"])),
        Stream.map((e) => e["record"] as Rec),
        Stream.runHead,
        Effect.map((o) => (o._tag === "Some" ? o.value : {})),
      ),
    );
  const add = { batch: [{ ref: { _tag: "own_folder" }, patch: { path: folder } }] };

  const first = startDaemon(data);
  await first.next("ready");
  const added = (await call("edit", add))["results"][0];
  expect(added).toMatchObject({ outcome: "changed", ref: { _tag: "own_folder" } });
  const listed = await until((f) => f["state"] === "reading");
  expect(listed).toMatchObject({ path: folder, files: 2, toRead: 2, lastSync: { new: 2 } });
  const again = (await call("edit", add))["results"][0];
  expect(again).toMatchObject({
    outcome: "refused",
    skipped: [{ code: "folder_listed", params: { path: folder } }],
  });
  const none = path.join(folder, "none");
  const missing = { batch: [{ ref: { _tag: "own_folder" }, patch: { path: none } }] };
  expect((await call("edit", missing))["results"][0]).toMatchObject({
    outcome: "refused",
    skipped: [{ code: "folder_unreadable", params: { path: none } }],
  });
  await Effect.runPromise(stop(data, "cli") as Effect.Effect<unknown>);
  expect(await first.exited).toBe(0);

  const second = startDaemon(data);
  await second.next("ready");
  const kept = await until(() => true);
  expect(kept).toMatchObject({ state: "reading", files: 2 });
  await call("edit", { batch: [{ ref: added["ref"], patch: { stopSync: true } }] });
  expect(await until((f) => f["state"] === "stopped")).toMatchObject({ files: 2 });
  expect((await call("remove", { batch: [{ ref: added["ref"] }] }))["results"][0]).toMatchObject({
    outcome: "removed",
  });
  expect((await call("find", { of: { _tag: "own_folder", where: {} } }))["records"]).toEqual([]);
  expect(fs.readdirSync(folder).toSorted()).toEqual(["One.en.srt", "One.mp4", "Two.mkv"]);
  await Effect.runPromise(stop(data, "cli") as Effect.Effect<unknown>);
  expect(await second.exited).toBe(0);
});
