// The log a person reads and may post (log.ts), over its file (sizedLog.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, type Schema, type SchemaAST, Scope } from "effect";
import { TestClock } from "effect/testing";
import { failures, holds } from "@arroxy/contract/codes";
import { dataFolderFiles, type Files } from "../src/files.ts";
import { lineOf, makeLog } from "../src/log.ts";
import { LOG_BYTES, makeSizedLog } from "../src/sizedLog.ts";
import { rules } from "./rules.ts";

// Whether a param's type is fixed words, numbers or yes and no alone.
const isClosed = (type: Schema.Top): boolean => {
  const closed = (ast: SchemaAST.AST): boolean =>
    ast._tag === "Number" ||
    ast._tag === "Boolean" ||
    ast._tag === "Literal" ||
    (ast._tag === "Union" && ast.types.every(closed)) ||
    (ast._tag === "Arrays" && [...ast.elements, ...ast.rest].every(closed));
  return closed(type.ast);
};

const folder = Effect.acquireRelease(
  Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-log-"))),
  (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
);

it("no failure, hold or crash, whatever its params hold, puts a folder, a link, a title or a name someone gave in the log", () => {
  const PRIVATE = "Ann's wedding";
  const lines = [
    ...Object.entries(failures).map(([code, e]) => ({ of: "failure" as const, code, e })),
    ...Object.entries(holds).map(([code, e]) => ({ of: "hold" as const, code, e })),
  ].map(({ of, code, e }) => {
    const open = Object.entries(e.params).filter(([, type]) => !isClosed(type));
    return lineOf(
      { of, code, params: Object.fromEntries(open.map(([k]) => [k, PRIVATE])) },
      (site) => (site === "youtube" ? site : undefined),
    );
  });
  lines.push(lineOf({ of: "crash", client: PRIVATE }, () => undefined));
  expect(lines.filter((l) => l !== undefined).length).toBeGreaterThan(50);
  expect(lines.filter((l) => JSON.stringify(l)?.includes("Ann"))).toEqual([]);
});

it.effect(
  "trouble is told once an hour for each site, in words that name known sites and tools alone, and a normal wait not at all",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const log = yield* makeLog(dataFolderFiles, dir, rules.ruled);
      const refused = (site: string) =>
        log.tell({ of: "hold", code: "blocked", params: { site, proof: true } });
      yield* refused("youtube");
      yield* log.tell({ of: "hold", code: "pacing", params: { site: "youtube" } });
      yield* TestClock.adjust("59 minutes");
      yield* refused("youtube");
      yield* refused("nas.local");
      yield* log.tell({
        of: "failure",
        code: "own_tool_missing",
        params: { tool: "ffmpeg", path: "/home/ann/bin" },
      });
      yield* TestClock.adjust("1 minute");
      yield* refused("youtube");
      yield* log.written;
      expect((yield* log.recent(10)).map((l) => [l.at, l.message])).toEqual([
        ["1970-01-01T01:00:00.000000Z", "YouTube refused Arroxy's requests"],
        ["1970-01-01T00:59:00.000000Z", "Your own FFmpeg isn't at …"],
        ["1970-01-01T00:59:00.000000Z", "… refused Arroxy's requests"],
        ["1970-01-01T00:00:00.000000Z", "YouTube refused Arroxy's requests"],
      ]);
      expect(yield* log.recent(1)).toHaveLength(1);
    }).pipe(Effect.scoped),
);

it.effect(
  "a disk with no room or no answer never holds up who tells the log, or a stop, and the lines after it are kept",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const stuck = yield* Deferred.make<void>();
      const writing = yield* Deferred.make<void>();
      const silent = yield* Deferred.make<void>();
      let gone = false; // the drive answers nothing any more, a close included
      let writes = 0;
      // The first write fails having written half a line, the second gets no answer until let go.
      const files: Files = {
        ...dataFolderFiles,
        writer: (p, append) =>
          Effect.map(dataFolderFiles.writer(p, append), (w) => ({
            close: Effect.suspend(() => (gone ? Effect.never : w.close)),
            write: (chunk) => {
              writes++;
              if (gone) return Effect.andThen(Deferred.succeed(silent, undefined), Effect.never);
              if (writes === 1)
                return Effect.andThen(
                  w.write(chunk.subarray(0, 3)),
                  Effect.fail(Object.assign(new Error("no space left"), { code: "ENOSPC" })),
                );
              if (writes === 2)
                return Deferred.succeed(writing, undefined).pipe(
                  Effect.andThen(Deferred.await(stuck)),
                  Effect.andThen(w.write(chunk)),
                );
              return w.write(chunk);
            },
          })),
      };
      const life = yield* Scope.make();
      const log = yield* makeSizedLog(files, dir, "core").pipe(Scope.provide(life));
      log.add("lost");
      yield* log.written;
      log.add("held");
      yield* Deferred.await(writing);
      for (let i = 0; i < 5000; i++) log.add(`after ${i}`);
      yield* Deferred.succeed(stuck, undefined);
      yield* log.written;
      const lines = yield* log.lines;
      expect(lines.slice(0, 2)).toEqual(["los", "held"]);
      expect(lines.at(-1)).toBe("after 4999");
      expect(lines.length).toBeLessThan(2000);
      gone = true;
      log.add("never written");
      yield* Deferred.await(silent);
      yield* Scope.close(life, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "a log keeps to its size while the core runs, with the full file before it, and comes back after both are deleted",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const log = yield* makeSizedLog(dataFolderFiles, dir, "logs/arroxy");
      const line = (n: number) => `${n} `.padEnd(1000, "x");
      for (let n = 0; n < 3000; n++) {
        log.add(line(n));
        if (n % 100 === 99) yield* log.written;
      }
      const at = (name: string) => path.join(dir, "logs", name);
      expect(fs.readdirSync(path.join(dir, "logs")).sort()).toEqual([
        "arroxy.log",
        "arroxy.previous.log",
      ]);
      for (const name of ["arroxy.log", "arroxy.previous.log"])
        expect(fs.statSync(at(name)).size).toBeLessThanOrEqual(LOG_BYTES);
      const kept = yield* log.lines;
      expect(kept.at(-1)).toBe(line(2999));
      expect(kept).toEqual(
        Array.from({ length: kept.length }, (_, i) => line(3000 - kept.length + i)),
      );
      fs.rmSync(path.join(dir, "logs"), { recursive: true });
      log.add("again");
      yield* log.written;
      expect(yield* log.lines).toEqual(["again"]);
    }).pipe(Effect.scoped),
);
