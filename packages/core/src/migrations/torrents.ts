// Torrents (`torrents/torrents.ts`), and where each lies with each file of it
// (`torrents/places.ts`).  A torrent is no task: it is shared for months after
// its download, from where its files lie.
export const torrents: ReadonlyArray<string> = [
  `CREATE TABLE torrents (
  id         TEXT PRIMARY KEY,                            -- 16 hex digits, the program's name for it too
  v1         TEXT,                                        -- its hashes, in hex; one of them at least
  v2         TEXT,
  name       TEXT NOT NULL,                               -- a stranger's text, or the person's own
  file       BLOB,                                        -- the torrent file, written anew; NULL: others are still asked for it
  trackers   TEXT NOT NULL CHECK (json_type(trackers) = 'array'),
  web_seeds  TEXT NOT NULL CHECK (json_type(web_seeds) = 'array'),
  about      TEXT NOT NULL CHECK (json_type(about) = 'object'),  -- what it says of itself: comment, madeBy, madeAt, private, pieces
  folder     TEXT NOT NULL,                               -- where it goes, until its files have names
  size       INTEGER,                                     -- of all its files
  added      INTEGER NOT NULL,
  client     TEXT,                                        -- the kind of client that asked for it
  place      TEXT NOT NULL,                               -- in line
  stage      TEXT NOT NULL CHECK (stage IN ('looking', 'choosing', 'downloading', 'finished', 'ended')),
  glance     INTEGER NOT NULL CHECK (glance IN (0, 1)),   -- 1: a look at what it holds, gone with this start
  asks       INTEGER NOT NULL CHECK (asks IN (0, 1)),     -- 1: waits for the person's pick once its files are known
  paused     INTEGER NOT NULL CHECK (paused IN (0, 1)),
  first      INTEGER NOT NULL CHECK (first IN (0, 1)),    -- 1: never waits in line
  compare    INTEGER NOT NULL CHECK (compare IN (0, 1, 2)),  -- 1: what lies there is read through before anything else; 2: and what isn't its own any more is given up before that
  moving     TEXT,                                        -- to which folder; NULL: nowhere
  leaving    TEXT CHECK (leaving IN ('keep', 'trash', 'for_good')),  -- being removed, and what becomes of its files
  finished   INTEGER,
  ended      INTEGER,
  why        TEXT,                                        -- its sharing ended
  tuning     TEXT NOT NULL CHECK (json_type(tuning) = 'object'),
  rule       TEXT CHECK (rule IS NULL OR json_type(rule) = 'object'),  -- of sharing; NULL: as the settings say
  needs      TEXT CHECK (needs IS NULL OR json_type(needs) = 'object'),  -- why it can't go on
  done       INTEGER NOT NULL,                            -- bytes there, when last told
  received   INTEGER NOT NULL,
  sent       INTEGER NOT NULL,
  active     INTEGER NOT NULL,                            -- ms it downloaded
  shared     INTEGER NOT NULL,                            -- ms it was shared
  category   TEXT,                                        -- one that was removed stands here too, until it is gone
  tags       TEXT NOT NULL CHECK (json_type(tags) = 'array'),
  lent       INTEGER NOT NULL CHECK (lent IN (0, 1))      -- 1: its rule is its removed category's, and goes as that comes back
) STRICT`,
  "CREATE UNIQUE INDEX torrents_by_v1 ON torrents (v1) WHERE v1 IS NOT NULL",
  "CREATE UNIQUE INDEX torrents_by_v2 ON torrents (v2) WHERE v2 IS NOT NULL",
  "CREATE INDEX torrents_by_place ON torrents (place)",
  `CREATE TABLE torrents_places (
  torrent    TEXT PRIMARY KEY,
  folder     TEXT NOT NULL,                               -- the person's, as they chose it
  top        TEXT NOT NULL,                               -- its name there: its own folder, or its only file
  alone      INTEGER NOT NULL CHECK (alone IN (0, 1)),    -- 1: that is its only file
  given      TEXT NOT NULL,                               -- the torrent's own name for it, a stranger's text
  state      TEXT NOT NULL CHECK (state IN ('named', 'making', 'made')),  -- of its own folder
  longest    INTEGER NOT NULL,                            -- bytes its names may have at most, each
  stale      INTEGER NOT NULL CHECK (stale IN (0, 1)),    -- 1: what the program noted of it holds no longer
  to_folder  TEXT,                                        -- where it is moving; NULL: nowhere
  to_top     TEXT,
  by         TEXT CHECK (by IN ('rename', 'copy'))        -- how
) STRICT`,
  `CREATE TABLE torrents_files (
  torrent    TEXT NOT NULL REFERENCES torrents_places (torrent) ON DELETE CASCADE,
  n          INTEGER NOT NULL,                            -- its place in the torrent
  name       TEXT NOT NULL,                               -- below the torrent's own folder, '/' between; '' for an only file
  given      TEXT NOT NULL CHECK (json_type(given) = 'array'),  -- the torrent's own path for it, a stranger's text
  size       INTEGER NOT NULL,
  link       INTEGER NOT NULL CHECK (link IN (0, 1)),     -- 1: a link to another, never made
  priority   TEXT NOT NULL CHECK (priority IN ('off', 'normal', 'high', 'top')),
  state      TEXT NOT NULL CHECK (state IN ('named', 'making', 'ours', 'theirs')),  -- 'theirs': it was there before
  whole      INTEGER NOT NULL CHECK (whole IN (0, 1)),    -- 1: it was finished, so nothing writes to it unasked
  seen       TEXT CHECK (seen IS NULL OR json_type(seen) = 'object'),  -- what it was when last looked at
  other      TEXT CHECK (other IS NULL OR json_type(other) = 'object'), -- its copy, while it moves, and what that was made from
  PRIMARY KEY (torrent, n)
) STRICT, WITHOUT ROWID`,
  // It outlives its torrent: a drive may be away for long.
  `CREATE TABLE torrents_left (
  n          INTEGER PRIMARY KEY,                         -- files first, then their folders, the deepest first
  torrent    TEXT NOT NULL,
  folder     TEXT NOT NULL,
  name       TEXT NOT NULL,                               -- below that
  seen       TEXT CHECK (seen IS NULL OR json_type(seen) = 'object')  -- what the file was; '{}': a name only a move gives; NULL: a folder
) STRICT`,
  // What a person sorts them into (`torrents/categories.ts`).
  `CREATE TABLE torrents_categories (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,                               -- the person's; no two of them are one, whatever the case
  folder     TEXT,                                        -- where torrents added to it go; NULL: where the settings say
  rule       TEXT CHECK (rule IS NULL OR json_type(rule) = 'object'),  -- of sharing; NULL: as the settings say
  removed    INTEGER                                      -- when; gone with the next start, until which it may come back
) STRICT`,
  // What each did, and when (`torrents/log.ts`): each time it came to stand otherwise.
  `CREATE TABLE torrents_log (
  n          INTEGER PRIMARY KEY,                         -- the later the higher
  torrent    TEXT NOT NULL REFERENCES torrents (id) ON DELETE CASCADE,
  at         INTEGER NOT NULL,
  state      TEXT NOT NULL,                               -- of its record
  need       TEXT                                         -- why it can't go on
) STRICT`,
  "CREATE INDEX torrents_log_of ON torrents_log (torrent, n)",
];
