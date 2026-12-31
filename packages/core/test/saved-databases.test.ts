// Upgrading loses nothing (CONTRIBUTING.md, Non-negotiables 5): each release's
// database, saved by scripts/save-database.ts, is opened by the current core,
// which serves all it held.  The migrations a saved database ran are kept
// as they were (db.ts, `migrations`).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { onTestFinished } from "vitest";
import { Effect, Fiber } from "effect";
import { DatabaseSync } from "node:sqlite";
import { readDiscovery } from "@arroxy/os/discovery";
import { runDaemon } from "../src/daemon.ts";
import { migrations, openDatabase, SCHEMA } from "../src/db.ts";
import { offers as offersMoved } from "../src/migrations/offers.ts";
import {
  migrationHash,
  readSaved,
  savedFolder,
  savedReleases,
} from "../../../scripts/saved-databases.ts";
import { greet } from "./greet.ts";

type Obj = { readonly [k: string]: any };

const releases = savedReleases();
// The first schema with offers in a table of their own.
const OFFERS = migrations.indexOf(offersMoved) + 1;
/** The releases the core has notes for: each that shipped, and the next once its notes are assembled. */
const noted: ReadonlyArray<{ readonly version: string }> = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "../src/release-notes.json"), "utf8"),
);

it("every release with notes has its database saved, so what its users hold is kept from edits", () => {
  expect(noted.length).toBeGreaterThan(0);
  expect(
    noted.map((n) => n.version).filter((v) => !releases.includes(v)),
    "Save each one's database, from its tag once it has shipped: `node scripts/save-database.ts <version>`.",
  ).toEqual([]);
});

describe.each(releases)("the database saved from %s", (version) => {
  const note = readSaved(version);

  it("holds the schema its note names, which its migrations still build", () => {
    // Opened as a copy, so reading it leaves nothing beside the saved file.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-saved-schema-"));
    fs.copyFileSync(path.join(savedFolder, `${version}.db`), path.join(dir, "saved.db"));
    const held = new DatabaseSync(path.join(dir, "saved.db"));
    const built = new DatabaseSync(":memory:");
    try {
      for (const s of migrations.slice(0, note.schema).flat()) built.exec(s);
      const tables = (db: DatabaseSync) =>
        db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all();
      expect(held.prepare("PRAGMA user_version").get()).toEqual({ user_version: note.schema });
      expect(tables(held)).toEqual(tables(built));
    } finally {
      held.close();
      built.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ran migrations that are unchanged", () => {
    const now = migrations.slice(0, note.schema).map(migrationHash);
    expect(
      now,
      `A released migration never changes: add a new migration instead. If ${version} isn't tagged yet, save its database again with \`node scripts/save-database.ts ${version}\`.`,
    ).toEqual(note.migrations);
  });

  it("opens in the current core, upgraded to its schema, serving every download, profile and setting it held, what each look-up found, its results with no transcripts", async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-saved-database-"));
    fs.copyFileSync(path.join(savedFolder, `${version}.db`), path.join(data, "arroxy.db"));
    // What each task's look-up found, on the task's own row until the schema gave it a table.
    const offersOf = (table: string, id: string) => {
      const db = new DatabaseSync(path.join(data, "arroxy.db"));
      try {
        return db
          .prepare(
            `SELECT ${id} AS task, epoch, offer, fetch_data FROM ${table} WHERE offer IS NOT NULL ORDER BY 1`,
          )
          .all();
      } finally {
        db.close();
      }
    };
    const offers =
      note.schema < OFFERS ? offersOf("tasks_tasks", "id") : offersOf("tasks_offers", "task");
    expect(offers.length).toBeGreaterThan(0);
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
      // Go easy on sites is gone: each site has limits of its own.
      const { gentle: _, ...settings } = held.settings as Obj;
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
      ).toEqual(settings);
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
      expect(offersOf("tasks_offers", "task")).toEqual(offers);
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

// 1.1.0 recorded a YouTube hashtag as a search.  One under way when Arroxy
// updates keeps its first 100 videos, as it began, where a search stops at one.
it("a YouTube hashtag in 1.1.0's database is a playlist after the upgrade, in the library, on its task and in a listing under way, and nothing else of them changes, nor a search", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-saved-hashtag-"));
  const file = path.join(data, "arroxy.db");
  onTestFinished(() => fs.rmSync(data, { recursive: true, force: true }));
  fs.copyFileSync(path.join(savedFolder, "1.1.0.db"), file);
  const ids = ["hashtag/blender", "search?q=blender"];
  const rows = (table: string, id: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare(`SELECT * FROM ${table} WHERE ${id} IN (?, ?) ORDER BY ${id}`).all(...ids);
    } finally {
      db.close();
    }
  };
  const held = new DatabaseSync(file);
  try {
    const task = held.prepare("SELECT id, add_key FROM tasks_tasks LIMIT 1").get()!;
    for (const id of ids) {
      held
        .prepare("INSERT INTO library_items (site, id, link) VALUES ('youtube', ?, ?)")
        .run(id, `https://www.youtube.com/${id}`);
      held
        .prepare(
          `INSERT INTO library_lists (site, id, kind, changes, newest_first, title, library_type, first_listed)
            VALUES ('youtube', ?, 'search', 0, 0, 'Blender', 'general', 1)`,
        )
        .run(id);
      held
        .prepare(
          `INSERT INTO tasks_walked (task, add_key, epoch, row, list_site, list_id, entry, seq, state, data)
            VALUES (?, ?, 1, 'list', 'youtube', ?, '', 1, 'listing', ?)`,
        )
        .run(
          task["id"]!,
          task["add_key"]!,
          id,
          JSON.stringify({ link: "x", header: { kind: "search", title: "Blender" } }),
        );
    }
    held
      .prepare(
        `UPDATE tasks_tasks SET item_site = 'youtube', item_id = 'hashtag/blender',
          offer = json_object('link', 'hashtag/blender', 'list', json_object('kind', 'search')) WHERE id = ?`,
      )
      .run(task["id"]!);
  } finally {
    held.close();
  }
  const [hashtag, search] = rows("library_lists", "id");
  const [listing, searching] = rows("tasks_walked", "list_id");
  const opened = await Effect.runPromise(
    Effect.scoped(
      Effect.map(
        openDatabase(data, 1, () => Effect.void),
        (o) => o._tag,
      ),
    ),
  );
  expect(opened).toBe("open");
  expect(rows("library_lists", "id")).toEqual([{ ...hashtag, kind: "playlist" }, search]);
  expect(rows("tasks_offers", "json_extract(offer, '$.link')")).toEqual([
    expect.objectContaining({
      offer: JSON.stringify({ link: ids[0], list: { kind: "playlist" } }),
    }),
  ]);
  expect(rows("tasks_walked", "list_id")).toEqual([
    {
      ...listing,
      data: JSON.stringify({ link: "x", header: { kind: "playlist", title: "Blender" } }),
    },
    searching,
  ]);
});
