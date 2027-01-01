// The pictures of a person's own files (own-pictures.ts), on a real database
// and a real cache folder.  What makes a picture is the test's own: it writes
// the file's name, so a test sees whose picture it got.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { openDatabase } from "../src/db.ts";
import { makeHost } from "../src/host.ts";
import { OWN_SITE } from "../src/library.ts";
import type { ShownBy } from "../src/own-folders.ts";
import { makeOwnPictures } from "../src/own-pictures.ts";
import { makePictureCache } from "../src/picture-cache.ts";

const setup = Effect.gen(function* () {
  const root = fs.realpathSync(tempFolder("own-pictures"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const db = yield* openDatabase(data, 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const { files } = makeHost(() => Effect.void, undefined, { home: root, own: [{ at: data }] });
  let served = 0;
  const cache = yield* makePictureCache({
    sql: db.sql,
    files,
    dataFolder: data,
    stamp: Effect.sync(() => ++served),
  });
  yield* db.sql`INSERT INTO library_folders (id, volume, path, added, state)
    VALUES ('d_1', 'disk', '', 0, 'idle')`;
  const found = new Map<string, ShownBy>();
  const made: Array<string> = [];
  const ended: Array<string> = []; // those whose making was stopped
  const hangs = new Set<string>(); // the drives whose files never answer
  const begun = new Map<string, Deferred.Deferred<void>>();
  const pictures = makeOwnPictures({
    sql: db.sql,
    cache,
    files,
    folders: () => ({
      shownBy: (item) => Effect.succeed([...found.values()].filter((f) => f.id === item.id)),
      fileAt: (id) => Effect.succeed({ path: path.join(root, id), driveAway: false }),
    }),
    make: ({ file, to }) =>
      Effect.gen(function* () {
        const id = path.basename(file);
        made.push(id);
        const at = begun.get(id);
        if (at !== undefined) yield* Deferred.succeed(at, undefined);
        if (hangs.has(found.get(id)!.volume))
          return yield* Effect.onInterrupt(Effect.never, () =>
            Effect.sync(() => void ended.push(id)),
          );
        if (id.startsWith("bare")) return "none" as const;
        fs.writeFileSync(to, `${id} ${found.get(id)!.version}`);
        return "made" as const;
      }),
  });
  const put = (id: string, volume = "disk") =>
    Effect.gen(function* () {
      fs.writeFileSync(path.join(root, id), "media");
      found.set(id, { id, kind: "video", volume, length: 10, version: "v1", found: true });
      begun.set(id, yield* Deferred.make<void>());
      yield* db.sql`INSERT INTO library_found (id, folder, path, size, mtime, kind, since, seen_in)
        VALUES (${id}, 'd_1', ${id}, 5, 0, 'video', 0, 1)`;
    });
  const get = (id: string) =>
    Effect.map(pictures.of({ site: OWN_SITE, id }), (p) =>
      p._tag === "thumbnail" ? Buffer.from(p.bytes).toString() : undefined,
    );
  const kept = () => fs.readdirSync(path.join(data, "thumbnails")).length;
  return {
    db,
    pictures,
    found,
    made,
    ended,
    hangs,
    put,
    get,
    kept,
    started: (id: string) => Deferred.await(begun.get(id)!),
  };
});

it.live(
  "a drive that doesn't answer holds up no other drive's pictures, and a list that scrolled on lets go of its turn there",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.hangs.add("nas");
      const slow = ["n1", "n2", "n3", "n4", "n5", "n6"];
      for (const id of slow) yield* h.put(id, "nas");
      yield* h.put("here");
      const asks = [];
      for (const id of slow) asks.push(yield* Effect.forkChild(h.get(id)));
      yield* h.started("n1");
      yield* h.started("n2");
      expect(yield* h.get("here")).toBe("here v1");
      // The two it reads end as they are scrolled away, and the next begin.
      yield* Fiber.interrupt(asks[0]!);
      yield* Fiber.interrupt(asks[1]!);
      yield* h.started("n3");
      yield* h.started("n4");
      expect(h.ended.toSorted()).toEqual(["n1", "n2"]);
      // One scrolled away before its turn is never read.
      yield* Fiber.interrupt(asks[4]!);
      yield* Fiber.interrupt(asks[2]!);
      yield* h.started("n6");
      expect(h.made).not.toContain("n5");
      for (const a of asks) yield* Fiber.interrupt(a);
    }).pipe(Effect.scoped),
);

it.live(
  "a picture is made once and kept, made anew once its file changed, and gone from the disk with the file's record, one being made then too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.put("one");
      yield* h.put("bare");
      expect([yield* h.get("one"), yield* h.get("one")]).toEqual(["one v1", "one v1"]);
      expect([yield* h.get("bare"), yield* h.get("bare")]).toEqual([undefined, undefined]);
      expect(h.made).toEqual(["one", "bare"]);
      h.found.set("one", { ...h.found.get("one")!, version: "v2" });
      expect(yield* h.get("one")).toBe("one v2");
      expect(h.kept()).toBe(1);
      yield* h.db.sql`DELETE FROM library_found`;
      yield* h.pictures.forget;
      expect(h.kept()).toBe(0);
      // Asked for before its record went, made after.
      h.found.set("one", { ...h.found.get("one")!, version: "v3" });
      yield* h.get("one");
      expect(h.kept()).toBe(0);
    }).pipe(Effect.scoped),
);
