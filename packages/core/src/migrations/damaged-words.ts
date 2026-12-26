// The words three indexes keep of a stored JSON text, guarded: once a drive had
// damaged such a text, SQLite, which works out a row's words anew at each write,
// refused every write of that row, and so the download could not be removed, nor
// the text replaced by a later upgrade (damaged-texts.ts).  A text that is no
// JSON any more says nothing now.  `offersWords`' index has been so from its start.
//
// A query gets an index's words from it only where it says them just as the
// index does, so these are fixed once released, as `offersWords`' are.
/** Column `path` of the JSON text `column` (SQL); NULL where that is no JSON. */
export const saidIn = (column: string, path: string) =>
  `CASE WHEN json_valid(${column}) THEN json_extract(${column}, '${path}') END`;
/** Whether an offer is a list's (SQL), as `tasks_offers_light` holds it. */
export const offerIsList =
  "CASE WHEN json_valid(offer) THEN json_type(offer, '$.list') IS NOT NULL END";

/** The indexes that read a text unguarded, which stand in the way of its mend. */
export const dropUnguarded: ReadonlyArray<string> = [
  "DROP INDEX IF EXISTS tasks_offers_light",
  "DROP INDEX IF EXISTS tasks_adds_look_ups",
  "DROP INDEX IF EXISTS tasks_adds_held",
];

export const damagedWords: ReadonlyArray<string> = [
  ...dropUnguarded,
  `CREATE UNIQUE INDEX tasks_offers_light ON tasks_offers (task, epoch, size, ${offerIsList})`,
  `CREATE INDEX tasks_adds_look_ups ON tasks_adds (key)
   WHERE ${saidIn("facts", "$.lookUp")} IS 1
     AND coalesce(${saidIn("choices", '$."*"')}, 'ask') = 'ask'`,
  `CREATE INDEX tasks_adds_held ON tasks_adds (key)
   WHERE ${saidIn("facts", "$.holder")} IN ('watch', 'caller')`,
];
