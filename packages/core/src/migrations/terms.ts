// New downloads wait until a person has read what Arroxy is for (terms.ts).

export const terms: ReadonlyArray<string> = [
  // Through which client a setting's value came (the contract's `ClientKind`),
  // NULL for one written before; read for no setting but `terms`, whose value
  // is a person's word.
  `ALTER TABLE settings_values ADD COLUMN client TEXT`,
  // The last stamp given before this core first asked: what was added by then
  // goes on unasked.  NULL on a core that asked from its first start.
  `ALTER TABLE host_heartbeat ADD COLUMN terms_since INTEGER`,
  `UPDATE host_heartbeat SET terms_since = (SELECT last_stamp FROM core_clock)
    WHERE first_start = 2 OR EXISTS (SELECT 1 FROM tasks_adds)`,
  // When links the add had only looked up were last downloaded, by its Download
  // or by one's own answer, however long after they were pasted; NULL on any
  // other add.
  `ALTER TABLE tasks_adds ADD COLUMN taken INTEGER`,
];
