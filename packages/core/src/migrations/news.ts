// The ends of downloads still to be told (news.ts).

export const news: ReadonlyArray<string> = [
  // `task`: the download that ended, or the list it came from, either of which
  // may be gone by the time it is told, so what it is called is kept here;
  // `asked`: 1 where the person asked for it where the reader tells them;
  // `epoch`: the attempt that ended; `waits`: 1 while something of the list is to
  // come.  `AUTOINCREMENT`: no later end, of the same download either, takes an
  // id its reader may still hold.
  `CREATE TABLE news (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  reader  TEXT NOT NULL CHECK (reader IN ('telegram', 'webhook')),
  task    TEXT NOT NULL,
  asked   INTEGER NOT NULL CHECK (asked IN (0, 1)),
  epoch   INTEGER NOT NULL,
  what    TEXT NOT NULL CHECK (what IN ('done', 'failed', 'list')),
  code    TEXT,
  name    TEXT NOT NULL,
  site    TEXT,
  link    TEXT,
  at      INTEGER NOT NULL,
  waits   INTEGER NOT NULL CHECK (waits IN (0, 1)),
  UNIQUE (reader, task)
) STRICT`,
];
