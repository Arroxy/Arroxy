// An update in the middle of downloads (CONTRIBUTING.md, Non-negotiables 5):
// a queue that a released core left with work in flight
// (scripts/save-in-flight.ts, packages/dev/src/inFlight.ts) opens in this
// one, which keeps what a person saw of each download, and then brings all of
// it to its end: what Arroxy moves by itself, and what a person sets going.
// The core's clock starts a moment after the queue was saved, or hours later,
// whenever the test runs.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import { onTestFinished } from "vitest";
import { Effect, Stream } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { hostOf, type InFlight, inFlightSite, toldOf, troubled } from "@arroxy/dev/inFlight";
import * as fixture from "@arroxy/fixture-site/site";
import { startDaemon } from "./daemon.ts";

type Obj = { readonly [k: string]: any };
const saves = fileURLToPath(new URL("../../core/test/captured/in-flight/", import.meta.url));
// Windows names its drives and paths its own way, so it opens the queues saved there.
const system = process.platform === "win32" ? "-windows" : "";
const releases = [
  ...new Set(
    fs
      .readdirSync(saves)
      .filter((f) => f.endsWith(`${system}-quit.db`))
      .map((f) => f.split("-")[0]!),
  ),
];

// Opens the queue `name` in this core, `hours` after it was saved.  `calm`:
// each site's trouble is over.
const open = async (name: string, hours: number, calm: boolean) => {
  const note = JSON.parse(fs.readFileSync(path.join(saves, `${name}.json`), "utf8")) as InFlight;
  const { items, lists } = inFlightSite(calm);
  const site = await fixture.start(items, { lists });
  onTestFinished(() => site.close());
  if (!calm) troubled(site, note.saved);
  // Beside where it was saved, so that only the folder's own name differs.
  const folder = fs.mkdtempSync(path.join(path.dirname(note.folder), "arroxy-bb-in-flight-"));
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10 }));
  const data = path.join(folder, "data");
  const out = path.join(folder, "out");
  fs.mkdirSync(data);
  for (const f of note.files) {
    const to = path.join(out, f.path);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const bytes =
      "text" in f
        ? f.text
        : items.find((i) => i.id === f.item)!.formats[0]!.bytes.subarray(0, f.bytes);
    fs.writeFileSync(to, bytes);
  }
  // The proxy, the folder and the cookie are others each time: only their
  // names change in the database, wherever it holds them.
  fs.copyFileSync(path.join(saves, `${name}.db`), path.join(data, "arroxy.db"));
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  const names = [
    [note.proxy, site.proxy],
    [note.cookie, site.signIn("alice", hostOf("b")).value],
    [path.basename(note.folder), path.basename(folder)],
  ] as const;
  const columns = db
    .prepare(
      `SELECT t.name AS tbl, c.name AS col FROM sqlite_master t, pragma_table_info(t.name) c
        WHERE t.type = 'table' AND t.sql NOT LIKE 'CREATE VIRTUAL%' AND c.type = 'TEXT'`,
    )
    .all() as unknown as ReadonlyArray<{ readonly tbl: string; readonly col: string }>;
  for (const { tbl, col } of columns)
    for (const [was, is] of names)
      db.prepare(
        `UPDATE "${tbl}" SET "${col}" = replace("${col}", ?, ?) WHERE instr("${col}", ?) > 0`,
      ).run(was, is, was);
  // Windows knows a drive by its serial number, here this machine's.
  if (process.platform === "win32") {
    const root = path.parse(folder).root;
    const serial = Number(fs.statSync(root, { bigint: true }).dev).toString(16);
    const { changes } = db
      .prepare("UPDATE host_volumes SET fs_id = ? WHERE mount = ?")
      .run(serial, root);
    if (changes !== 1) throw new Error(`the queue names no drive ${root}`);
  }
  // What the older core had looked up, which needs no second look.
  const lookedUp = db
    .prepare(
      `SELECT t.item_id AS id FROM tasks_tasks t JOIN tasks_offers o ON o.task = t.id AND o.epoch = t.epoch
        WHERE o.offer IS NOT NULL AND t.item_id IS NOT NULL`,
    )
    .all()
    .map((r) => String(r["id"]));
  db.close();

  // Nobody has read what Arroxy is for yet: what was added before the update goes on.
  const daemon = startDaemon(
    data,
    ["--clock-shift", String(note.saved + 1000 + hours * 3_600_000 - Date.now())],
    { profile: false, terms: false },
  );
  let ready = false;
  onTestFinished(async () => {
    if (ready) await Effect.runPromise(Effect.ignore(stop(data, "cli")));
    else daemon.process.kill("SIGKILL");
    await daemon.exited;
  });
  // An upgrade that fails says so at once, and the core stays up to tell why.
  await Promise.race([
    daemon.next("ready"),
    daemon.next("failed").then((e) => Promise.reject(new Error(JSON.stringify(e)))),
  ]);
  ready = true;
  const run = <A>(e: (s: any) => Effect.Effect<A, unknown>) =>
    Effect.runPromise(Effect.scoped(Effect.flatMap(connect(data, "cli"), e)));
  const call = (method: string, payload: unknown): Promise<Obj> =>
    run((s) => s.call(method, payload));
  const find = async (of: string): Promise<ReadonlyArray<Obj>> =>
    (await call("find", { of: { _tag: of, where: {} }, page: { limit: 200 } }))["records"];
  // Once the queue's record says so of its sections' counts.
  const counted = (ok: (count: (section: string) => number) => boolean) =>
    run((s) =>
      (s.watch({ of: { _tag: "queue" } }) as Stream.Stream<Obj, unknown>).pipe(
        Stream.filter((e) => e["_tag"] === "record"),
        Stream.filter((e) =>
          ok(
            (section) =>
              e["record"]["sections"].find((x: Obj) => x["key"]["section"] === section)?.count ?? 0,
          ),
        ),
        Stream.runHead,
      ),
    );
  return { note, site, items, lookedUp, out, call, find, counted };
};

const sum = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const idOf = (link: string) => link.split("/").at(-1)!;

it("a release's queue with work in flight is saved", () => {
  expect(releases.length).toBeGreaterThan(0);
});

describe.each(releases)("a queue %s left with work in flight", (version) => {
  it.each(["quit", "killed"])(
    "right after the update (%s), each download a site or a person holds, or that has ended, is as it was, with its reason, time and speed limit, and no such site is asked, but for a recording still being made",
    async (how) => {
      const { note, site, find } = await open(`${version}${system}-${how}`, 0, false);
      // The two lists still read go on: by then every held download was offered.
      await Promise.all([site.held("pages"), site.held("judge1")]);
      const now = new Map((await find("task")).map((r) => [r["ref"]["id"] as string, toldOf(r)]));
      // What moves by itself meanwhile: the downloads in line, the lists still read,
      // and the recording asked about again.
      const moves = /\/(half[2-6]|turn\d|pages\d?|judge\d?|h1)$/;
      const kept = note.tasks.filter((t) => !moves.test(t.link));
      expect(kept.map((t) => now.get(t.id))).toEqual(kept);
      expect(note.tasks.filter((t) => !now.has(t.id))).toEqual([]);
      const stay = new Set(kept.map((t) => idOf(t.link)));
      expect(site.requests.filter((r) => stay.has(r.split(/[ /?]/)[3] ?? ""))).toEqual([]);
    },
  );

  it.each(["quit", "killed"])(
    "hours after the update (%s), once a person resumes, signs in and answers, every download ends with its one file, fetched once, and the settings are theirs",
    async (how) => {
      const { note, site, items, lookedUp, out, call, find, counted } = await open(
        `${version}${system}-${how}`,
        8,
        true,
      );
      // All that Arroxy moves by itself has ended.
      await counted((n) => n("inLine") === 0 && n("downloading") === 0);
      for (const letter of ["e", "f"])
        await call("edit", {
          batch: [
            {
              ref: { _tag: "signin", site: `fixture-${letter}` },
              patch: {
                push: { source: "explore", cookies: [site.signIn("alice", hostOf(letter))] },
              },
            },
          ],
        });
      for (const r of await find("task")) {
        const id = idOf(r["input"]["url"]);
        const action = [...(r["state"]["question"]?.["actions"] ?? []), ...r["actions"]].find((a) =>
          ["accept", "resume", "resume_add"].includes(a["code"]),
        );
        if (r["state"]["wait"] === undefined || action === undefined || id === "choose") continue;
        const { _tag, ...payload } = action["call"];
        await call(_tag, payload);
      }
      // The download that failed and the question left open are the two that need a person.
      await counted(
        (n) =>
          n("inLine") === 0 && n("downloading") === 0 && n("paused") === 0 && n("needsYou") === 2,
      );

      const files = (fs.readdirSync(out, { recursive: true }) as Array<string>).filter(
        (f) => fs.statSync(path.join(out, f)).isFile() && !f.endsWith(".m3u"),
      );
      const tasks = await find("task");
      // Had whole when the older core stopped: in its place, or about to be put there.
      const whole = new Set(
        note.files.flatMap((f) =>
          "item" in f && f.bytes === items.find((i) => i.id === f.item)!.formats[0]!.bytes.length
            ? [f.item]
            : [],
        ),
      );
      const seen = items.map(({ id }) => ({
        id,
        tasks: tasks.filter((r) => idOf(r["input"]["url"]) === id).map((r) => r["state"]["_tag"]),
        files: files
          .filter((f) => f.includes(`[${id}]`))
          .map((f) => sum(fs.readFileSync(path.join(out, f)))),
        fetched: site.requests.filter((r) => r.split(" ")[1] === `/item/${id}/file`).length,
      }));
      expect(seen).toEqual(
        items.map((i) => {
          const none = { id: i.id, files: [], fetched: 0 };
          if (i.id === "cancelled") return { ...none, tasks: ["cancelled"] };
          if (i.id === "choose") return { ...none, tasks: ["queued"] };
          // Longer than its list takes.
          if (/^judge[135]$/.test(i.id)) return { ...none, tasks: [] };
          return {
            id: i.id,
            tasks: ["done"],
            files: [sum(i.formats[0]!.bytes)],
            fetched: whole.has(i.id) ? 0 : 1,
          };
        }),
      );
      expect(lookedUp.length).toBeGreaterThan(20);
      expect(
        lookedUp.filter((id) => site.requests.some((r) => r.split(" ")[1] === `/item/${id}`)),
      ).toEqual([]);
      // Nothing else is left in the folder, such as an unfinished file.
      expect(files.filter((f) => !/\[\w+\]\.\w+$/.test(f))).toEqual([]);
      // A download cut short goes on from what its note says it has.
      const partway = (id: string) =>
        site.requests.find((r) => r.startsWith(`GET /item/${id}/file`))?.split(" ")[2];
      for (const id of ["cut", "mixed3", ...(how === "quit" ? ["half3"] : [])])
        expect([id, partway(id)]).toEqual([id, "bytes=20000-"]);
      const settings = Object.fromEntries(
        (await find("setting"))
          .filter((r) => r["userSet"] === true && r["ref"]["key"] !== "route")
          .map((r) => [r["ref"]["key"], r["spec"]["value"]]),
      );
      const { route: _, ...theirs } = note.settings;
      expect(settings).toEqual(theirs);
    },
  );
});
