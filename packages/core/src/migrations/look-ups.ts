// What each change of a download asks for (tasks.ts, `lookUpsOf`), found without
// reading the thousands of pasted links that wait: the adds that still ask what
// to do with their links, as every paste of several does even once downloaded;
// and by its add each of the adds' own inputs that wait or failed, whose item no
// probe has found, but for those a Download covers, which no look-up shows any
// more.  In place of all such inputs, in no order of use.
export const lookUps: ReadonlyArray<string> = [
  `CREATE INDEX tasks_adds_look_ups ON tasks_adds (key)
   WHERE json_extract(facts, '$.lookUp') IS 1
     AND coalesce(json_extract(choices, '$."*"'), 'ask') = 'ask'`,
  `CREATE INDEX tasks_tasks_unkeyed_by_add ON tasks_tasks (add_key)
   WHERE item_site IS NULL AND input_index IS NOT NULL AND covered IS NULL
     AND (ended IS NULL OR end_state = 'failed')`,
  `DROP INDEX tasks_tasks_unkeyed`,
];
