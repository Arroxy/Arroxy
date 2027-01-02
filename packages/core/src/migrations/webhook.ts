// The web address the core calls (webhook.ts).  The address is never here: it
// often holds a secret, and copies of the database travel.

export const webhook: ReadonlyArray<string> = [
  // What it is called for, and how the last call went.
  `CREATE TABLE webhook (
  one       INTEGER PRIMARY KEY CHECK (one = 1),
  done      INTEGER NOT NULL DEFAULT 1 CHECK (done IN (0, 1)),
  failed    INTEGER NOT NULL DEFAULT 1 CHECK (failed IN (0, 1)),
  needs_you INTEGER NOT NULL DEFAULT 0 CHECK (needs_you IN (0, 1)),
  last_at   INTEGER,
  outcome   TEXT CHECK (outcome IN ('taken', 'refused', 'unreachable')),
  status    INTEGER,
  CHECK ((last_at IS NULL) = (outcome IS NULL))
) STRICT`,
  `INSERT INTO webhook (one) VALUES (1)`,
  // The calls still to arrive.  `body`: what is sent, written as it happened,
  // since the download may be gone by the time it arrives; `at`: when that was;
  // `next`: not tried again before.
  `CREATE TABLE webhook_calls (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  body   TEXT NOT NULL CHECK (json_type(body) = 'object'),
  at     INTEGER NOT NULL,
  tries  INTEGER NOT NULL DEFAULT 0 CHECK (tries >= 0),
  next   INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX webhook_calls_next ON webhook_calls (next, id)`,
  // What waits for the person that it was called for (contract, waiting.ts).
  `CREATE TABLE webhook_needs (
  key TEXT PRIMARY KEY
) STRICT, WITHOUT ROWID`,
];
