// The JSON texts of downloads and their adds, of the Library's items, of its
// lists' entries, of what made a transcript and of why a finished download got
// no subtitles, that a drive damaged, given a value an upgrade can read.  SQLite reads every row's JSON
// again when a migration adds a column to these tables, makes one anew or adds
// an index over such a text, so one text that is no JSON any more would stop the upgrade at every
// start.  A migration that does so to another table with JSON adds it here.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

// Pauses what a text went missing from that said how to download, or whether
// to: started by itself, a link only looked up would download, and another
// one would go to a folder nobody picked for it.
const pausedBy = (client: string) =>
  `want = 'paused', want_at = (SELECT last_stamp FROM core_clock), want_client = ${client}`;
const ADD_PAUSED = pausedBy("client");
const TASK_PAUSED = pausedBy("(SELECT client FROM tasks_adds WHERE key = add_key)");

// What each text becomes, in SQL: as if it had never been set, where a row can
// go without it.  A schema may lack some of these columns.
const MISSING: { readonly [table: string]: { readonly [column: string]: string } } = {
  // First, since a download's link is read from its add.
  tasks_adds: {
    inputs: "'[]'",
    choices: `'{}', ${ADD_PAUSED}`,
    saved: "NULL",
    facts: `'{}', ${ADD_PAUSED}`,
    repeats: "'[]'",
  },
  tasks_tasks: {
    // The result a remake makes again; else its add's link, but no result an
    // add names, which isn't always what its download reads (tasks.ts,
    // `addsToOf`), nor a search, whose download holds its link; else, for a list's entry, the link its list gave it.
    input: `coalesce(
      iif(json_valid(rework) AND rework ->> '$.action' = 1,
        json_object('_tag', 'result', 'id', rework ->> '$.result'), NULL),
      (SELECT i.value FROM tasks_adds a, json_each(a.inputs) i
        WHERE a.key = add_key AND i.key = input_index AND i.value ->> '$._tag' NOT IN ('result', 'search')),
      (SELECT json_object('_tag', 'link', 'url', d.link) FROM tasks_decisions d
        WHERE d.task = tasks_tasks.id LIMIT 1),
      '{"_tag":"link","url":""}')`,
    choices: `'{}', ${TASK_PAUSED}`,
    saved: "NULL",
    rework: `NULL, ${TASK_PAUSED}`,
    started_values: "NULL",
    offer: "NULL",
    unused_offer: "NULL",
    fetch_data: "NULL",
    // Its message can't be written without them, and one that can't be written
    // hides the download, so the reason goes with its details.
    failure_params: `'{"engine":"arroxy","output":"Why it failed was damaged on this drive"}',
      failure_code = 'engine_error'`,
    covered: "NULL",
  },
  library_items: {
    // As its fields' own rows have it: each that is a text or a number.
    catalog: `(SELECT json_group_object(c.field, c.value) FROM library_item_catalog c
      WHERE c.site = library_items.site AND c.id = library_items.id)`,
  },
  // Its title is a column of its own.
  library_entries: { catalog: "'{}'" },
  library_transcripts: { made_by: "'{}'" },
  // The reason it goes with stays, and says so without its details.
  library_transcript_checks: {
    failure: "NULL",
    languages: "NULL",
    not_sent: "NULL",
    batch: "NULL",
  },
};

/**
 * Replaces each text of these tables that is no JSON any more, and answers
 * which: one line for each row, with its table, its key and the columns.
 * Every other text of the row stays as it is.  Reads the tables whole, so it
 * is for a database whose upgrade has failed.
 */
export const replaceDamagedTexts = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const replaced: Array<string> = [];
    for (const [table, missing] of Object.entries(MISSING)) {
      const held = yield* sql.unsafe<{ name: string; pk: number }>(`PRAGMA table_info(${table})`);
      const key = held.filter((c) => c.pk > 0).toSorted((a, b) => a.pk - b.pk);
      const columns = held.map((c) => c.name).filter((c) => c in missing);
      if (key.length === 0 || columns.length === 0) continue;
      const damaged = (c: string) => `json_valid(${c}) IS 0`;
      const rows = yield* sql.unsafe<{ key: string; columns: string }>(
        `SELECT json_array(${key.map((k) => k.name).join(", ")}) AS key, concat_ws(', ', ${columns
          .map((c) => `iif(${damaged(c)}, '${c}', NULL)`)
          .join(", ")}) AS columns FROM ${table} WHERE ${columns.map(damaged).join(" OR ")}`,
      );
      for (const row of rows) {
        const of = JSON.parse(row.key) as ReadonlyArray<string>;
        // All of a row's in one statement: SQLite checks the whole row at each.
        yield* sql.unsafe(
          `UPDATE ${table} SET ${row.columns
            .split(", ")
            .map((c) => `${c} = ${missing[c]}`)
            .join(", ")} WHERE ${key.map((k) => `${k.name} = ?`).join(" AND ")}`,
          of,
        );
        replaced.push(`${table} ${of.join(" ")}: ${row.columns}`);
      }
    }
    return replaced;
  });
