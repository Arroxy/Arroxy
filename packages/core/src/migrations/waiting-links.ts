// What each link added asks for (tasks.ts, `unendedOf`), found without reading
// every download that waits: the tasks no probe has keyed yet by the item their
// link names (`link_item`, link-items.ts; NULL, those that noted none, are found
// together and read), and those whose link another took the place of, few ever.
// The first is in place of the one it read before, which no other query used.
export const waitingLinks: ReadonlyArray<string> = [
  `CREATE INDEX tasks_tasks_waiting_by_link ON tasks_tasks (link_item)
   WHERE item_site IS NULL AND ended IS NULL`,
  "DROP INDEX tasks_tasks_unprobed",
  `CREATE INDEX tasks_tasks_link_state ON tasks_tasks (added)
   WHERE link_state IS NOT NULL AND ended IS NULL`,
];
