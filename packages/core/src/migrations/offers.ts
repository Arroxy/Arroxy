// What a task's probe found, in a table of its own: tens of KB each, beside
// a row of a few hundred bytes that every look at a set reads and every change
// of a task writes whole.  An offer is its epoch's: a task that goes again has
// none until its probe finds one, or until the offer is carried over with it.
// `size` and `list` say of an offer what such a look asks, and
// `tasks_offers_light` holds them, so the look reads no offer.
//
// The old offer column stays, always NULL and under a name no query uses: a
// CHECK of the whole table names it, so only making the table again could drop
// it, and that deletes every row that refers to a task.  That CHECK, an offer
// only for a task whose item is known, is `storeProbed`'s to keep now (tasks.ts),
// the one place that adds a row here.
//
// The offers move in this many statements: the core answers nobody while one
// runs, and on a hard disk a large library's take many seconds.
const PIECES = 64;

export const offers: ReadonlyArray<string> = [
  `CREATE TABLE tasks_offers (
  task       TEXT PRIMARY KEY REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  epoch      INTEGER NOT NULL,
  offer      TEXT NOT NULL CHECK (json_type(offer) = 'object'),
  fetch_data TEXT CHECK (json_type(fetch_data) = 'object'),  -- {downloader, version, staleAt, data}
  size       INTEGER AS (octet_length(offer)) VIRTUAL,       -- in bytes
  list       INTEGER AS (json_type(offer, '$.list') IS NOT NULL) VIRTUAL
) STRICT`,
  // Before the offers come: built after them it would read each one again.
  "CREATE UNIQUE INDEX tasks_offers_light ON tasks_offers (task, epoch, size, list)",
  // Row by row, so that each offer takes the pages the one before it left:
  // copied all at once, they would double the database for good.
  `CREATE TRIGGER tasks_offers_moved AFTER UPDATE OF offer ON tasks_tasks
WHEN old.offer IS NOT NULL BEGIN
  INSERT INTO tasks_offers (task, epoch, offer, fetch_data)
  VALUES (old.id, old.epoch, old.offer, old.fetch_data);
END`,
  ...Array.from(
    { length: PIECES },
    (_, i) => `UPDATE tasks_tasks SET offer = NULL, fetch_data = NULL
   WHERE rowid > (SELECT max(rowid) FROM tasks_tasks) * ${i} / ${PIECES}
     AND rowid <= (SELECT max(rowid) FROM tasks_tasks) * ${i + 1} / ${PIECES}
     AND (offer IS NOT NULL OR fetch_data IS NOT NULL)`,
  ),
  "DROP TRIGGER tasks_offers_moved",
  "ALTER TABLE tasks_tasks DROP COLUMN fetch_data",
  "ALTER TABLE tasks_tasks RENAME COLUMN offer TO unused_offer",
];
