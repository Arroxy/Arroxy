// What a start looks for among the adds before it answers anyone (tasks.ts,
// `resumeAll`): the look-ups a session held (`sessionHeld`), the pastes set
// aside and the adds a removal was cut short on.  Hardly any add is one of
// them, and each was looked for in all of them, from a disk that is cold then.
// And a task's work folder, which a read of every task asks for by its task
// (tasks.ts, `everyTask`), as each task removed does.
export const startScans: ReadonlyArray<string> = [
  `CREATE INDEX tasks_adds_held ON tasks_adds (key)
   WHERE json_extract(facts, '$.holder') IN ('watch', 'caller')`,
  `CREATE INDEX tasks_adds_shelved ON tasks_adds (shelved_until) WHERE shelved_until IS NOT NULL`,
  `CREATE INDEX tasks_adds_removing ON tasks_adds (key) WHERE removing = 1`,
  `CREATE INDEX tasks_work_folders_by_task ON tasks_work_folders (task)`,
];
