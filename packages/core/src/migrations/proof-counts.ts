// Usage reports also count whether a site's tool asked for a site proof and was
// given one (reports.ts), by UTC day and by the answer the turn ended with.
export const proofCounts: ReadonlyArray<string> = [
  `CREATE TABLE host_proofs (
  day    TEXT NOT NULL,                                    -- 'YYYY-MM-DD'
  app    TEXT NOT NULL,                                    -- Arroxy's version that counted it
  site   TEXT NOT NULL,
  proof  TEXT NOT NULL,                                    -- 'sent', 'none' or 'not_asked'
  answer TEXT NOT NULL,
  count  INTEGER NOT NULL CHECK (count >= 1),
  PRIMARY KEY (day, app, site, proof, answer)
) STRICT`,
];
