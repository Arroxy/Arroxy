// Only what a client with the page adds waits for a person to read what Arroxy
// is for; any other is told once what using it means (terms.ts).
export const termsByClient: ReadonlyArray<string> = [
  // Who was told in the note: each kind of client without the page, by the
  // contract's `ClientKind`, and `log`, the daemon's own log.
  `CREATE TABLE host_terms_noted (
  reader TEXT PRIMARY KEY
) STRICT`,
  // The client that took what the add had only looked up, beside `taken`; NULL
  // for one taken before this was kept, which counts as the add's own.
  `ALTER TABLE tasks_adds ADD COLUMN taken_client TEXT`,
];
