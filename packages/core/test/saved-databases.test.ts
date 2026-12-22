// Upgrading loses nothing (CONTRIBUTING.md, Non-negotiables 5): each release's
// database, saved by scripts/save-database.ts, is opened by the current core,
// which serves all it held.  The migrations a saved database ran are kept
// as they were.  Until one is saved, the migration list is `first` alone
// (db.ts, `migrations`).

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { onTestFinished } from "vitest";
import { Effect, Fiber } from "effect";
import { DatabaseSync } from "node:sqlite";
import { readDiscovery } from "@arroxy/os/discovery";
import { runDaemon } from "../src/daemon.ts";
import { migrations, SCHEMA } from "../src/db.ts";
import { greet } from "./greet.ts";

type Obj = { readonly [k: string]: any };

const saved = path.join(import.meta.dirname, "captured/databases");
const releases = (fs.existsSync(saved) ? fs.readdirSync(saved) : [])
  .filter((f) => f.endsWith(".json"))
  .map((f) => path.basename(f, ".json"))
  .toSorted();

const noted = (version: string) =>
  JSON.parse(fs.readFileSync(path.join(saved, `${version}.json`), "utf8")) as {
    readonly schema: number;
    readonly migrations: ReadonlyArray<string>;
    readonly inventory: {
      readonly tasks: ReadonlyArray<{
        id: string;
        state: string;
        wait: Obj | null;
        link: string;
      }>;
      readonly results: ReadonlyArray<string>;
      readonly profiles: ReadonlyArray<{ key: string; name: string; layer: Obj }>;
      readonly settings: Obj;
    };
  };

const sha256 = (statements: ReadonlyArray<string>) =>
  createHash("sha256").update(JSON.stringify(statements)).digest("hex");

it("a second migration comes only once a release's database is saved: until then the schema is one migration", () => {
  expect(
    releases.length > 0 || migrations.length === 1,
    "No release's database is saved, so no user holds an older schema: fold the new migration into migrations/first.ts. If a release has shipped, save its database first, from its tag: `node scripts/save-database.ts <version>`.",
  ).toBe(true);
});

describe.each(releases)("the database saved from %s", (version) => {
  const note = noted(version);

  it("ran migrations that are unchanged", () => {
    const now = migrations.slice(0, note.schema).map(sha256);
    expect(
      now,
      `A released migration never changes: add a new migration instead. If ${version} isn't tagged yet, save its database again with \`node scripts/save-database.ts ${version}\`.`,
    ).toEqual(note.migrations);
  });

  it("opens in the current core, upgraded to its schema, serving every download, profile and setting it held, its results with no transcripts", async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-saved-database-"));
    fs.copyFileSync(path.join(saved, `${version}.db`), path.join(data, "arroxy.db"));
    // The database was saved on macOS, whose volume is `/`: on Windows it is also a
    // data folder moved from another OS, whose records it still serves.
    // The daemon's own signal handlers, which this process must not keep.
    const handlers = new Set([...process.listeners("SIGTERM"), ...process.listeners("SIGINT")]);
    const ready = Promise.withResolvers<void>();
    const failed = Promise.withResolvers<never>();
    const write = process.stdout.write.bind(process.stdout);
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation((chunk, ...rest) => {
      const text = String(chunk);
      if (!text.startsWith('{"event"')) return write(chunk, ...(rest as []));
      for (const l of text.split("\n").filter((x) => x !== "")) {
        const { event } = JSON.parse(l) as { event: string };
        if (event === "ready") ready.resolve();
        if (event === "failed") failed.reject(new Error(`the core failed to start: ${l}`));
      }
      return true;
    });
    const daemon = Effect.runFork(
      runDaemon(data, undefined, {
        toolSearch: false,
        systemProxy: () => Promise.resolve({ _tag: "none" }),
      }),
    );
    const d = () => readDiscovery(data)!;
    let client: Awaited<ReturnType<typeof greet>> | undefined;
    try {
      await Promise.race([ready.promise, failed.promise]);
      client = await greet(d().endpoint, d().token);
      const c = client;
      c.send({ _tag: "session" });
      await c.next();
      let id = 0;
      // A call, as a client frames it (packages/contract/test/rpc-lines.ts).
      const find = async (of: string): Promise<ReadonlyArray<Obj>> => {
        const requestId = id++;
        c.socket.write(
          `${JSON.stringify({
            _tag: "Request",
            id: requestId,
            tag: "call",
            payload: {
              method: "find",
              payload: { of: { _tag: of, where: {} }, page: { limit: 100 } },
            },
            traceId: "00000000000000000000000000000000",
            spanId: "0000000000000000",
            sampled: true,
            headers: [],
          })}\n`,
        );
        for (;;) {
          const m = (await c.next()) as Obj | undefined;
          if (m === undefined) throw new Error("the core closed the connection");
          if (m["_tag"] === "Exit" && m["requestId"] === requestId) {
            if (m["exit"]["_tag"] !== "Success")
              throw new Error(`find ${of} failed: ${JSON.stringify(m["exit"])}`);
            return m["exit"]["value"]["records"];
          }
        }
      };
      const { inventory: held } = note;
      const byId = <T extends { id: string }>(xs: ReadonlyArray<T>) =>
        xs.toSorted((a, b) => a.id.localeCompare(b.id));
      expect(
        byId(
          (await find("task")).map((t) => ({
            id: t["ref"]["id"] as string,
            state: t["state"]["_tag"] as string,
            // A pause is on the add's want, which the task's own state reports as its wait.
            wait:
              t["state"]["wait"] === undefined
                ? null
                : { _tag: t["state"]["wait"]["_tag"], by: t["state"]["wait"]["by"] },
            link: t["input"]["url"] as string,
          })),
        ),
      ).toEqual(byId(held.tasks));
      const results = await find("result");
      expect(results.map((r) => r["message"]).toSorted()).toEqual(held.results.toSorted());
      // No release before transcripts made one, nor found why there was none.
      expect(results.map((r) => [r["transcripts"], r["transcriptChecked"]])).toEqual(
        held.results.map(() => [[], undefined]),
      );
      const profiles = (await find("profile")).filter((p) => p["builtIn"] === undefined);
      expect(
        profiles.map((p) => ({ key: p["ref"]["key"], name: p["message"], layer: p["layer"] })),
      ).toEqual(held.profiles);
      expect(
        Object.fromEntries(
          (await find("setting"))
            .filter((r) => r["userSet"] === true && r["ref"]["key"] !== "route")
            .map((r) => [r["ref"]["key"], r["spec"]["value"]]),
        ),
      ).toEqual(held.settings);
      // `stop` on a connection in session mode is ignored: a fresh one sends it.
      const stopper = await greet(d().endpoint, d().token);
      stopper.send({ _tag: "stop" });
      expect(await Effect.runPromise(Fiber.join(daemon))).toBe(0);
      stopper.socket.destroy();
      c.socket.destroy();
      const db = new DatabaseSync(path.join(data, "arroxy.db"), { readOnly: true });
      try {
        expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA });
      } finally {
        db.close();
      }
    } finally {
      // The lock a daemon takes is this process's until it exits, which keeps `lock.db`
      // open: Windows won't delete that file meanwhile, so the folder is left to the OS.
      onTestFinished(() => {
        try {
          fs.rmSync(data, { recursive: true, force: true });
        } catch {}
      });
      client?.socket.destroy();
      stdout.mockRestore();
      await Effect.runPromise(Fiber.interrupt(daemon));
      for (const l of [...process.listeners("SIGTERM"), ...process.listeners("SIGINT")])
        if (!handlers.has(l)) {
          process.off("SIGTERM", l);
          process.off("SIGINT", l);
        }
    }
  });
});
