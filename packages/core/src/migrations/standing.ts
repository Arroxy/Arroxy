// What the Library shows and what a trash may take (standing.ts): how each
// thing came, what a person took out, and what each list holds.  Not
// released yet, so it may still be edited until a release ships it (db.ts,
// `migrations`).
//
// Nothing recorded before it reads as "came only through a list": the tasks
// and adds that would say otherwise may be gone.  So every item starts
// unknown, and is `added` only where the add is still there to show it.

// The adds a person made for their links themselves, `a`: none brought from
// an earlier Arroxy (client "core"), nor Add it again of a list's entry, nor
// one that only gets a result's transcript, nor a removal under way.
const ownAdd = `a.client <> 'core' AND json_extract(a.facts, '$.entry') IS NULL
  AND json_extract(a.facts, '$.ofResult') IS NULL AND a.removing IS NULL`;
// A pasted link's task, `t`, counts once its Download covered it or it began.
const asked = `(json_extract(a.facts, '$.lookUp') IS NOT 1
  OR t.covered IS NOT NULL OR t.started IS NOT NULL OR t.end_state = 'done')`;
// Task `t` of add `a` only looked up a song's lyrics, which says nothing of
// whose the song is (shown.ts, `Own`).
const looksUp = `(json_extract(t.input, '$._tag') = 'result'
  AND json_extract(a.choices, '$."extras.lyrics"') IS 1)`;
const topTask = `NOT EXISTS (SELECT 1 FROM tasks_decisions d WHERE d.task = t.id)`;

export const standing: ReadonlyArray<string> = [
  // An item's revision, which every write a person can make to it moves.
  `ALTER TABLE library_items ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)`,
  // How the person came by it other than through a list, and when: added it,
  // acted on its file, or downloaded it again; `unknown`, nobody recorded
  // it, which has no time; NULL, only through a list.
  `ALTER TABLE library_items ADD COLUMN came TEXT`,
  `ALTER TABLE library_items ADD COLUMN came_at INTEGER
    CHECK ((came_at IS NULL) = (came IS NULL OR came = 'unknown'))`,
  // When the person took it out of the Library; its files stay.
  `ALTER TABLE library_items ADD COLUMN taken_out INTEGER`,
  // Worked out from the rest (\`due\`), never set alone:
  // where it shows (`src/standing.ts`, `Shown`; NULL: it has no files), its newest
  // result or that of what it holds, and how many things with files it
  // holds, lists aside.
  `ALTER TABLE library_items ADD COLUMN shown TEXT`,
  `ALTER TABLE library_items ADD COLUMN newest INTEGER`,
  // The chip it is sorted under (the contract's \`Chip\`), while it shows.
  `ALTER TABLE library_items ADD COLUMN chip TEXT`,
  `ALTER TABLE library_items ADD COLUMN things INTEGER NOT NULL DEFAULT 0 CHECK (things >= 0)`,
  `CREATE INDEX library_items_shown ON library_items (shown, newest) WHERE shown IS NOT NULL`,
  // Whether those of this item are still to be worked out: a list's, since
  // what it holds changed, until somebody reads them, and every item's after
  // this migration, which can't follow lists that hold each other.
  `ALTER TABLE library_items ADD COLUMN due INTEGER NOT NULL DEFAULT 0 CHECK (due IN (0, 1))`,
  `CREATE INDEX library_items_due ON library_items (due) WHERE due = 1`,
  // The list an entry turned out to be, once a task of it found one.
  `ALTER TABLE library_entries ADD COLUMN became_site TEXT`,
  `ALTER TABLE library_entries ADD COLUMN became_id TEXT
    CHECK ((became_id IS NULL) = (became_site IS NULL))`,
  // A list's decisions, whichever adds made them, so what one lacks is read
  // without every other list's.
  `CREATE INDEX tasks_decisions_of_list ON tasks_decisions (list_site, list_id, leads_site, leads_id)`,
  // What each list holds: what an add kept of it, what was added from its
  // entry, and the list an entry turned out to be.  A row goes only when the
  // list is trashed, never with a task, an add or a change at the site; the
  // list's entry stays, with its place.  It says what a list's add kept,
  // never what an album holds: a song got by itself is on one too.  A thing
  // held may have no item yet, until a probe finds it.
  `CREATE TABLE library_holds (
  list_site  TEXT NOT NULL,
  list_id    TEXT NOT NULL,
  site       TEXT NOT NULL,
  id         TEXT NOT NULL,
  since      INTEGER NOT NULL,
  PRIMARY KEY (list_site, list_id, site, id),
  CHECK (NOT (list_site = site AND list_id = id)),
  FOREIGN KEY (list_site, list_id) REFERENCES library_lists (site, id)
) STRICT, WITHOUT ROWID`,
  `CREATE INDEX library_holds_by_thing ON library_holds (site, id)`,

  // A trash of a thing or a list under way, with whether the unknown go
  // too: what it leaves without a reason ends at the next start after a
  // crash.  NULL: that is done, and the list's own files are left to go.
  `CREATE TABLE library_trashing (
  site         TEXT NOT NULL,
  id           TEXT NOT NULL,
  unknown_too  INTEGER CHECK (unknown_too IN (0, 1)),
  PRIMARY KEY (site, id)
) STRICT, WITHOUT ROWID`,

  // ---- What was recorded before.
  `UPDATE library_items SET came = 'unknown', due = 1`,
  // The things a person's own tasks are for: an item's, a list's, by its
  // walk or its decisions, and the one another task makes for a link sent
  // twice.  An action's task names its source's item.
  `UPDATE library_items SET came = found.came, came_at = found.at
  FROM (
    SELECT site, id, came, at,
      row_number() OVER (PARTITION BY site, id ORDER BY at, came) AS nth
    FROM (
      SELECT t.item_site AS site, t.item_id AS id, a.added AS at,
        CASE json_extract(t.input, '$._tag') WHEN 'result' THEN 'acted_on' ELSE 'added' END AS came
      FROM tasks_tasks t JOIN tasks_adds a ON a.key = t.add_key
      WHERE t.item_site IS NOT NULL AND ${topTask} AND ${ownAdd} AND ${asked} AND NOT ${looksUp}
      UNION ALL
      SELECT w.list_site, w.list_id, a.added, 'added'
      FROM tasks_walked w JOIN tasks_tasks t ON t.id = w.task JOIN tasks_adds a ON a.key = t.add_key
      WHERE w.row = 'list' AND w.entry = '' AND ${topTask} AND ${ownAdd} AND ${asked}
      UNION ALL
      SELECT k.list_site, k.list_id, a.added, 'added'
      FROM tasks_decisions k JOIN tasks_tasks t ON t.id = k.walk_task
        JOIN tasks_adds a ON a.key = t.add_key
      WHERE k.via = '' AND ${topTask} AND ${ownAdd} AND ${asked}
      UNION ALL
      SELECT t.item_site, t.item_id, a.added, 'added'
      FROM tasks_adds a, json_each(a.repeats) r
        JOIN tasks_tasks t ON t.id = json_extract(r.value, '$.task')
      WHERE t.item_site IS NOT NULL AND ${ownAdd}
        AND json_extract(a.facts, '$.lookUp') IS NOT 1
    )
  ) AS found
  WHERE found.nth = 1 AND library_items.site = found.site AND library_items.id = found.id`,
  `UPDATE library_entries SET became_site = d.walks_site, became_id = d.walks_id
  FROM (
    SELECT entry, walks_site, walks_id, row_number() OVER (PARTITION BY entry ORDER BY at DESC) AS nth
    FROM tasks_decisions WHERE decision = 'kept' AND walks_site IS NOT NULL AND walks_id IS NOT NULL
  ) AS d
  WHERE d.nth = 1 AND library_entries.id = d.entry`,
  `INSERT OR IGNORE INTO library_holds (list_site, list_id, site, id, since)
  SELECT h.list_site, h.list_id, h.site, h.id, min(h.at)
  FROM (
    SELECT list_site, list_id, leads_site AS site, leads_id AS id, at
    FROM tasks_decisions WHERE decision = 'kept'
    UNION ALL
    SELECT list_site, list_id, walks_site, walks_id, at
    FROM tasks_decisions WHERE decision = 'kept' AND walks_site IS NOT NULL AND walks_id IS NOT NULL
    UNION ALL
    SELECT d.list_site, d.list_id, t.item_site, t.item_id, d.at
    FROM tasks_decisions d JOIN tasks_tasks t ON t.id = d.task
    WHERE d.decision = 'kept' AND t.item_site IS NOT NULL
    UNION ALL
    SELECT e.list_site, e.list_id, e.leads_site, e.leads_id, a.added
    FROM tasks_adds a JOIN library_entries e ON e.id = json_extract(a.facts, '$.entry')
    UNION ALL
    SELECT e.list_site, e.list_id, t.item_site, t.item_id, a.added
    FROM tasks_adds a JOIN library_entries e ON e.id = json_extract(a.facts, '$.entry')
      JOIN tasks_tasks t ON t.add_key = a.key AND t.input_index IS NOT NULL
    WHERE t.item_site IS NOT NULL
  ) h
  WHERE NOT (h.list_site = h.site AND h.list_id = h.id)
    AND EXISTS (SELECT 1 FROM library_lists l WHERE l.site = h.list_site AND l.id = h.list_id)
  GROUP BY h.list_site, h.list_id, h.site, h.id`,
];
