import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import type { Finished, Has, Held, Stretch } from "@arroxy/engine/hold";
import { dataFolderFiles, type Files } from "../src/files.ts";
import { holdsIn } from "../src/holds.ts";

const SIZE = 400_000;
// The site's file, no two stretches of it alike.
const bytes = (version: number) =>
  Buffer.from(Array.from({ length: SIZE }, (_, i) => (i * 31 + (i >> 8) * 7 + version) % 251));

// A work folder, and a tool that writes as aria2-next does: the file at its full
// length first, then wherever a connection is, with what it has kept in mind.
const setup = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "holds-"));
  let at = "";
  let has: Has | undefined;
  const write = (stretches: ReadonlyArray<Stretch>, version = 1) => {
    if (!fs.existsSync(at)) fs.writeFileSync(at, "");
    if (fs.statSync(at).size !== SIZE) fs.truncateSync(at, SIZE);
    const h = fs.openSync(at, "r+");
    for (const [from, to] of stretches) fs.writeSync(h, bytes(version), from, to - from, from);
    fs.closeSync(h);
  };
  const empty = () => {
    fs.truncateSync(at, 0);
    fs.truncateSync(at, SIZE);
  };
  const tool = {
    write,
    empty,
    // Written, and the tool says so.
    got: (stretches: ReadonlyArray<Stretch>, version = 1) => {
      write(stretches, version);
      has = { of: `v${version}`, stretches };
    },
  };
  // Tells each time a note was made.
  const noted = Effect.runSync(Queue.unbounded<void>());
  const telling = (files: Files): Files => ({
    ...files,
    rename: (from, to) =>
      Effect.andThen(
        files.rename(from, to),
        from.endsWith(".new") ? Queue.offer(noted, undefined) : Effect.void,
      ),
  });
  const run = (
    body: (held: Held) => Effect.Effect<Finished, "refused" | "disk">,
    files: Files = dataFolderFiles,
    look: Effect.Effect<Has | undefined> = Effect.sync(() => has),
  ) =>
    holdsIn(telling(files), folder)(
      { name: "137", look, keeps: (e: "refused" | "disk") => e === "refused" },
      (held) => {
        at = held.path;
        has = held.has;
        return body(held);
      },
    );
  // What the next run is given, and whether all of that is in the file.
  const next = Effect.gen(function* () {
    let given: Held | undefined;
    const holds = holdsIn(dataFolderFiles, folder);
    yield* Effect.exit(
      holds({ name: "137", look: Effect.succeed(undefined), keeps: () => false }, (held) => {
        given = held;
        return Effect.fail("over" as const);
      }),
    );
    const { path: file, has: kept } = given!;
    if (kept === undefined) return { nothing: !fs.existsSync(file) };
    const is = fs.readFileSync(file);
    return {
      of: kept.of,
      stretches: kept.stretches,
      right: kept.stretches.every(([from, to]) =>
        is.subarray(from, to).equals(bytes(Number(kept.of.slice(1))).subarray(from, to)),
      ),
    };
  });
  // A run that goes on until it is stopped or `end` says how it ends, once it began.
  const running = (
    files?: Files,
    end: Effect.Effect<Finished, "refused" | "disk"> = Effect.never,
    look?: Effect.Effect<Has | undefined>,
  ) =>
    Effect.gen(function* () {
      const began = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(
        run(() => Effect.andThen(Deferred.succeed(began, undefined), end), files, look),
      );
      yield* Deferred.await(began);
      yield* Queue.clear(noted);
      return fiber;
    });
  const save = Effect.andThen(TestClock.adjust("4 seconds"), Queue.take(noted));
  // As a power cut leaves the folder: the note as it was last made, whatever the
  // core and the tool would still have done.
  const cut = (fiber: Fiber.Fiber<unknown, unknown>) =>
    Effect.gen(function* () {
      const kept = fs.readdirSync(folder).map((f) => {
        const p = path.join(folder, f);
        return [p, fs.readFileSync(p)] as const;
      });
      yield* Fiber.interrupt(fiber);
      for (const f of fs.readdirSync(folder)) fs.rmSync(path.join(folder, f));
      for (const [p, b] of kept) fs.writeFileSync(p, b);
    });
  return { folder, tool, run, running, save, cut, next };
};
const first: Stretch = [0, 100_000];
const third: Stretch = [200_000, 300_000];

describe("a file its tool fills in many places", () => {
  it.effect("after a power cut, goes on only from what its drive was known to have", () =>
    Effect.gen(function* () {
      const t = setup();
      const fiber = yield* t.running();
      t.tool.got([first, third]);
      yield* t.save;
      // Its tool counts these, but no flush has.
      t.tool.got([[0, 400_000]]);
      t.tool.empty();
      t.tool.write([first, third]);
      yield* t.cut(fiber);
      expect(yield* t.next).toEqual({ of: "v1", stretches: [first, third], right: true });
    }),
  );

  it.effect("begins from nothing when its tool had emptied it since, though it looks as long", () =>
    Effect.gen(function* () {
      const t = setup();
      const fiber = yield* t.running();
      t.tool.got([first, third]);
      yield* t.save;
      t.tool.empty();
      t.tool.write([first, [200_000, 280_000]]);
      yield* t.cut(fiber);
      expect(yield* t.next).toEqual({ nothing: true });
    }),
  );

  it.effect(
    "keeps all a stopped or refused run got, but not the last of one that couldn't write",
    () =>
      Effect.gen(function* () {
        const kept: Array<unknown> = [];
        for (const how of ["stopped", "refused", "disk"] as const) {
          const t = setup();
          const end = yield* Deferred.make<never, "refused" | "disk">();
          const fiber = yield* t.running(undefined, Deferred.await(end));
          t.tool.got([first]);
          yield* t.save;
          t.tool.got([first, third]);
          if (how === "stopped") yield* Fiber.interrupt(fiber);
          else {
            yield* Deferred.fail(end, how);
            yield* Fiber.await(fiber);
          }
          kept.push(yield* t.next);
        }
        expect(kept).toEqual([
          { of: "v1", stretches: [first, third], right: true },
          { of: "v1", stretches: [first, third], right: true },
          { of: "v1", stretches: [first], right: true },
        ]);
      }),
  );

  it.effect("ends the run once its drive lost some of it, and keeps what was safe before", () =>
    Effect.gen(function* () {
      const ways = {
        // The OS tells of lost bytes once.
        "a flush failed": (n: number) => ({
          flush: n === 2 ? Effect.fail({ code: "EIO" }) : Effect.succeed("flushed" as const),
        }),
        "another file has its name": (n: number) => ({ isNamed: Effect.succeed(n < 2) }),
        "its handle is dead": (n: number) => ({
          isNamed: n < 2 ? Effect.succeed(true) : Effect.fail({ code: "EBADF" }),
        }),
      };
      for (const [way, change] of Object.entries(ways)) {
        const t = setup();
        let round = 0;
        const files: Files = {
          ...dataFolderFiles,
          open: (p) =>
            Effect.map(dataFolderFiles.open(p), (o) =>
              o === undefined
                ? o
                : {
                    ...o,
                    flush: Effect.suspend(() => ({ ...o, ...change(++round) }).flush),
                    isNamed: Effect.suspend(() => ({ ...o, ...change(round) }).isNamed),
                  },
            ),
        };
        const fiber = yield* t.running(files);
        t.tool.got([first]);
        yield* t.save;
        t.tool.got([first, third]);
        yield* TestClock.adjust("4 seconds");
        expect(yield* Effect.flip(Fiber.join(fiber)), way).toMatchObject({ why: "drive" });
        expect(yield* t.next, way).toEqual({ of: "v1", stretches: [first], right: true });
      }
    }),
  );

  it.effect("goes on where its drive has no room for the note", () =>
    Effect.gen(function* () {
      const t = setup();
      const asked = yield* Queue.unbounded<void>();
      let full = false;
      const fiber = yield* t.running({
        ...dataFolderFiles,
        write: (p, text) =>
          full
            ? Effect.andThen(Queue.offer(asked, undefined), Effect.fail({ code: "ENOSPC" }))
            : dataFolderFiles.write(p, text),
      });
      full = true;
      t.tool.got([first]);
      yield* TestClock.adjust("4 seconds");
      yield* Queue.take(asked);
      full = false;
      yield* t.save;
      yield* Fiber.interrupt(fiber);
      expect(yield* t.next).toEqual({ of: "v1", stretches: [first], right: true });
    }),
  );

  it.effect("counts nothing of a version its tool left while that was being made safe", () =>
    Effect.gen(function* () {
      const t = setup();
      const looks = yield* Queue.unbounded<void>();
      let n = 0;
      const fiber = yield* t.running(
        undefined,
        Effect.never,
        Effect.suspend(() => {
          // Between the two looks of one save the site's file changed, and all
          // that was counted came again.
          if (++n === 2) t.tool.write([first], 2);
          return Effect.as(Queue.offer(looks, undefined), {
            of: n === 1 ? "v1" : "v2",
            stretches: [first],
          });
        }),
      );
      t.tool.write([first]);
      yield* TestClock.adjust("4 seconds");
      yield* Queue.take(looks);
      yield* Queue.take(looks);
      yield* t.cut(fiber);
      expect(yield* t.next).toEqual({ nothing: true });
    }),
  );

  it.effect("gives a file its name only when it is whole and on its drive", () =>
    Effect.gen(function* () {
      const finish = (size: number, flush?: Effect.Effect<never, unknown>) =>
        Effect.gen(function* () {
          const t = setup();
          const files =
            flush === undefined
              ? dataFolderFiles
              : {
                  ...dataFolderFiles,
                  open: (p: string) =>
                    Effect.map(dataFolderFiles.open(p), (o) =>
                      o === undefined ? o : { ...o, flush },
                    ),
                };
          const end = yield* Effect.result(
            t.run(
              () =>
                Effect.sync(() => {
                  t.tool.got([[0, SIZE]]);
                  return { as: "137.mp4", size };
                }),
              files,
            ),
          );
          return [end._tag, fs.readdirSync(t.folder).filter((f) => !f.startsWith("."))];
        });
      expect(yield* finish(SIZE)).toEqual(["Success", ["137.mp4"]]);
      expect(yield* finish(SIZE + 1)).toEqual(["Failure", []]);
      expect(yield* finish(SIZE, Effect.fail({ code: "EIO" }))).toEqual(["Failure", []]);
    }),
  );

  it.effect("refuses a drive that can't tell what it has, and leaves nothing there", () =>
    Effect.gen(function* () {
      const t = setup();
      const ran = yield* Effect.flip(
        t.run(() => Effect.die("no tool may run"), {
          ...dataFolderFiles,
          sync: () => Effect.succeed("unable"),
        }),
      );
      expect(ran).toMatchObject({ why: "cannot" });
      expect(fs.readdirSync(t.folder)).toEqual([]);
    }),
  );
});
