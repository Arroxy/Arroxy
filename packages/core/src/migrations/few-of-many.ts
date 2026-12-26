// An entry's decisions, asked for each entry a client shows (lists.ts,
// `decisionsOf`), found without reading every decision there is.
export const fewOfMany: ReadonlyArray<string> = [
  `CREATE INDEX tasks_decisions_by_entry ON tasks_decisions (entry)`,
];
