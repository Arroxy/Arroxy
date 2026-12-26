// What the Library knows of a database from before it recorded how things
// came (migrations/standing.ts).  The rows are hand-written, modelled on the
// tables schema 6 (1.1.0) has: the databases saved from releases hold no
// list, so they can't show this.

import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { migrations } from "../src/db.ts";
import { standing } from "../src/migrations/standing.ts";

const S = "fixture";
/** A database at schema 6, to fill as an older core would and then migrate. */
const older = () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const own = migrations.indexOf(standing);
  for (const s of migrations.slice(0, own).flat()) db.exec(s);
  const run = (sql: string, ...values: ReadonlyArray<string | number | null>) =>
    void db.prepare(sql).run(...values);
  const item = (id: string) =>
    run("INSERT INTO library_items (site, id, link) VALUES (?, ?, ?)", S, id, `http://f/${id}`);
  return {
    item,
    list: (id: string) => {
      item(id);
      run(
        `INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
          VALUES (?, ?, 'playlist', 0, 0, 1)`,
        S,
        id,
      );
    },
    entry: (list: string, to: string, recorded: number) =>
      run(
        `INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id, is_list, recorded,
          first_listed) VALUES (?, ?, ?, ?, ?, 0, ?, 1)`,
        `${list}:${to}`,
        S,
        list,
        S,
        to,
        recorded,
      ),
    add: (
      key: string,
      more: { client?: string; facts?: object; repeats?: object; choices?: object } = {},
    ) =>
      run(
        `INSERT INTO tasks_adds (key, inputs, profile, client, added, facts, repeats, choices,
          choices_at) VALUES (?, '[]', 'p', ?, 10, ?, ?, ?, ?)`,
        key,
        more.client ?? "desktop",
        JSON.stringify(more.facts ?? {}),
        JSON.stringify(more.repeats ?? []),
        more.choices === undefined ? null : JSON.stringify(more.choices),
        more.choices === undefined ? null : 10,
      ),
    task: (id: string, add: string, to: string | null, input = "link", index: number | null = 0) =>
      run(
        `INSERT INTO tasks_tasks (id, add_key, input, input_index, item_site, item_id, added)
          VALUES (?, ?, ?, ?, ?, ?, 10)`,
        id,
        add,
        JSON.stringify({ _tag: input }),
        index,
        to === null ? null : S,
        to,
      ),
    // A decision about the entry of `list` that leads to `to`.
    decision: (
      add: string,
      list: string,
      to: string,
      d: { walk: string; task?: string; walks?: string; away?: true },
    ) =>
      run(
        `INSERT INTO tasks_decisions (add_key, entry, list_site, list_id, leads_site, leads_id,
          is_list, link, walk_task, walk_epoch, at, decision, task, position, kind, reason, about,
          walks_site, walks_id) VALUES (?, ?, ?, ?, ?, ?, 0, '', ?, 1, 20, ?, ?, 1, ?, ?, ?, ?, ?)`,
        add,
        `${list}:${to}`,
        S,
        list,
        S,
        to,
        d.walk,
        d.away ? "turned_away" : "kept",
        d.task ?? null,
        d.away ? null : "video",
        d.away ? '{"code":"filtered"}' : null,
        d.away ? "entry" : null,
        d.walks === undefined ? null : S,
        d.walks ?? null,
      ),
    migrated: () => {
      for (const s of standing) db.exec(s);
      const rows = <R>(sql: string) => db.prepare(sql).all() as unknown as ReadonlyArray<R>;
      const came = rows<{ id: string; came: string | null }>("SELECT id, came FROM library_items");
      const holds = rows<{ list_id: string; id: string }>(
        "SELECT list_id, id FROM library_holds ORDER BY list_id, id",
      );
      const became = rows<{ id: string; became_id: string }>(
        "SELECT id, became_id FROM library_entries WHERE became_id IS NOT NULL",
      );
      db.close();
      return {
        came: Object.fromEntries(came.map((r) => [r.id, r.came])),
        holds: holds.map((h) => `${h.list_id} holds ${h.id}`),
        became: became.map((e) => `${e.id} is ${e.became_id}`),
      };
    },
  };
};

it("what an older core recorded is unknown unless the person's own add of it is still there", () => {
  const db = older();
  for (const id of ["added", "cut", "twice", "pasted", "old", "again", "gone", "sung", "read"])
    db.item(id);
  db.list("L");
  db.entry("L", "again", 1);
  db.add("a1");
  db.task("t1", "a1", "added");
  db.add("a2");
  db.task("t2", "a2", "cut", "result");
  // The add of a link whose download a task of an old Arroxy's add makes.
  db.add("a3", { client: "core" });
  db.task("t3", "a3", "twice");
  db.add("a4", { repeats: [{ input: 0, task: "t3" }] });
  // Pasted and looked up, its Download not pressed.
  db.add("a5", { facts: { lookUp: true } });
  db.task("t5", "a5", "pasted");
  db.add("a6", { client: "core" });
  db.task("t6", "a6", "old");
  db.add("a7", { facts: { entry: "L:again" } });
  db.task("t7", "a7", "again");
  db.add("a8", { choices: { "extras.lyrics": true } });
  db.task("t8", "a8", "sung", "result");
  // The transcript of a playlist's video, still being got.
  db.add("a9", { facts: { ofResult: 1 } });
  db.task("t9", "a9", "read");
  expect(db.migrated().came).toEqual({
    added: "added",
    cut: "acted_on",
    twice: "added",
    pasted: "unknown",
    old: "unknown",
    again: "unknown",
    gone: "unknown",
    sung: "unknown",
    read: "unknown",
    L: "unknown",
  });
});

it("a list holds what its adds kept and what was added from its entries, their tasks removed or not", () => {
  const db = older();
  for (const id of ["kept", "removed", "away", "again"]) db.item(id);
  db.list("L");
  db.list("inner");
  for (const [i, to] of ["kept", "removed", "away", "again", "link"].entries())
    db.entry("L", to, i + 1);
  db.add("a1");
  db.task("walk", "a1", null);
  db.task("t1", "a1", "kept", "link", null);
  db.decision("a1", "L", "kept", { walk: "walk", task: "t1" });
  // Its task is gone, as after Clear.
  db.decision("a1", "L", "removed", { walk: "walk", task: "t2" });
  db.decision("a1", "L", "away", { walk: "walk", away: true });
  // An entry that turned out to be a list.
  db.decision("a1", "L", "link", { walk: "walk", walks: "inner" });
  db.add("a2", { facts: { entry: "L:again" } });
  db.task("t3", "a2", "again");
  const now = db.migrated();
  expect(now.holds).toEqual([
    "L holds again",
    "L holds inner",
    "L holds kept",
    "L holds link",
    "L holds removed",
  ]);
  expect(now.became).toEqual(["L:link is inner"]);
  expect(now.came).toMatchObject({ L: "added", kept: "unknown", inner: "unknown" });
});
