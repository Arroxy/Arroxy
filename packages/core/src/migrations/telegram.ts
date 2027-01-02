// The person's Telegram bot (telegram.ts).  Its key is never here: it lies in
// a file of its own (`@arroxy/os/keys`), since copies of the database travel.

export const telegram: ReadonlyArray<string> = [
  // `bot`: the Telegram bot's own device, no computer or phone of the person's.
  `ALTER TABLE settings_devices ADD COLUMN bot INTEGER NOT NULL DEFAULT 0 CHECK (bot IN (0, 1))`,
  // The bot and how the person wants it to work, which outlives the bot.
  // `bot`: its number at Telegram, NULL while there is none; `device`: its own,
  // kept for the next bot, as it holds its profile; `person`: who it answers,
  // NULL until their Start, and then their private chat's number too; `trouble`:
  // what keeps it from working until the person acts, since `trouble_at`, and
  // whether they dismissed the queue's notice of it.
  `CREATE TABLE telegram_bot (
  one             INTEGER PRIMARY KEY CHECK (one = 1),
  bot             INTEGER,
  username        TEXT,
  device          TEXT,
  person          INTEGER,
  person_name     TEXT,
  person_username TEXT,
  trouble         TEXT CHECK (trouble IN ('key', 'taken', 'stopped')),
  trouble_at      INTEGER,                                  -- microseconds
  trouble_seen    INTEGER NOT NULL DEFAULT 0 CHECK (trouble_seen IN (0, 1)),
  asks_first      TEXT,
  about           TEXT,
  progress        TEXT,
  night           TEXT CHECK (json_valid(night)),           -- {on, from, to}
  CHECK ((bot IS NULL) = (username IS NULL)),
  CHECK ((trouble IS NULL) = (trouble_at IS NULL)),
  CHECK (bot IS NULL OR device IS NOT NULL),
  CHECK ((person IS NULL) = (person_name IS NULL)),
  CHECK (bot IS NOT NULL OR person IS NULL)
) STRICT`,
  `INSERT INTO telegram_bot (one) VALUES (1)`,
  // What Telegram sent and may send again: its number, how many times the bot
  // began on it, and whether it is dealt with.  Gone once Telegram forgets it.
  `CREATE TABLE telegram_updates (
  id     INTEGER PRIMARY KEY,
  tries  INTEGER NOT NULL DEFAULT 0 CHECK (tries >= 0),
  done   INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
) STRICT`,
  // The messages that show a download still to come, which go on being changed
  // after a restart: `message`, its number in the person's chat; `task`, the
  // download's id, which may be gone by then; `asked`, 1 where the person sent
  // its link here, 0 where the bot told them of it; `link`, the number of that
  // message of theirs; `ends`, what is still to be done to one that shows it no
  // more, in the bot's own words.
  `CREATE TABLE telegram_cards (
  message  INTEGER PRIMARY KEY,
  task     TEXT NOT NULL,
  asked    INTEGER NOT NULL CHECK (asked IN (0, 1)),
  link     INTEGER,
  ends     TEXT
) STRICT`,
  // What waits for the person that the bot told them of, so none is told again
  // after a restart: a hold and what it is about, or a question and its round.
  `CREATE TABLE telegram_needs (
  key TEXT PRIMARY KEY
) STRICT, WITHOUT ROWID`,
];
