// A person's own folders and the files found in them (own-folders.ts).  Not
// released yet, so it may still be edited until a release ships it (db.ts,
// `migrations`).
export const folders: ReadonlyArray<string> = [
  `CREATE TABLE library_folders (
  id         TEXT PRIMARY KEY,
  volume     TEXT NOT NULL,                       -- Host's volume key (host_volumes)
  path       TEXT NOT NULL,                       -- from its volume's mount point, links resolved
  added      INTEGER NOT NULL,
  -- syncing: a sync goes on, over a restart too; stopped: it was cut short by the person.
  state      TEXT NOT NULL CHECK (state IN ('idle', 'syncing', 'stopped')),
  sync       INTEGER NOT NULL DEFAULT 1,          -- the number of the running or last sync
  walked     INTEGER NOT NULL DEFAULT 0,          -- that of the last one that went through the whole folder
  synced     INTEGER,                             -- when it had
  -- What the running or last one found: seen, new, changed, gone.
  counts     TEXT NOT NULL DEFAULT '{}' CHECK (json_type(counts) = 'object'),
  -- What kept it from seeing all: {code, paths?}.
  trouble    TEXT CHECK (trouble IS NULL OR json_type(trouble) = 'object'),
  leaving    INTEGER NOT NULL DEFAULT 0 CHECK (leaving IN (0, 1)), -- its removal is under way
  UNIQUE (volume, path)
) STRICT`,
  `CREATE TABLE library_found (
  id         TEXT PRIMARY KEY,
  folder     TEXT NOT NULL REFERENCES library_folders (id),
  path       TEXT NOT NULL,                       -- from its folder
  size       INTEGER NOT NULL CHECK (size >= 0),
  mtime      INTEGER NOT NULL,                    -- ms
  file_id    TEXT,                                -- what stays of its identity on its volume; NULL where the drive gives none
  kind       TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
  beside     TEXT NOT NULL DEFAULT '[]' CHECK (json_type(beside) = 'array'), -- its subtitle files: path, language, forced, size, mtime
  since      INTEGER NOT NULL,
  seen_in    INTEGER NOT NULL,                    -- the number of the sync that last saw it
  not_found  INTEGER,                             -- when a sync that saw its whole folder missed it
  -- Its thing, once it was read.
  item_site  TEXT,
  item_id    TEXT,
  holds      TEXT CHECK (holds IS NULL OR json_type(holds) = 'object'), -- what reading it found
  inspect    TEXT NOT NULL DEFAULT 'due' CHECK (inspect IN ('due', 'done', 'failed')),
  text       TEXT NOT NULL DEFAULT 'due' CHECK (text IN ('due', 'done', 'failed')), -- its own subtitles
  UNIQUE (folder, path),
  CHECK ((item_site IS NULL) = (item_id IS NULL))
) STRICT`,
  `CREATE INDEX library_found_of_item ON library_found (item_site, item_id)`,
  `CREATE INDEX library_found_by_file ON library_found (folder, file_id) WHERE file_id IS NOT NULL`,
  `CREATE INDEX library_found_to_read ON library_found (folder) WHERE inspect = 'due'`,
  // What gives a thing files, Arroxy's results and the person's own found
  // files alike: whether it shows, where, and how new it is are asked here.
  // An old file is no newer for being found today.  What a trash may take is
  // asked of library_results alone.
  `CREATE VIEW library_has (item_site, item_id, at, library_type, kind) AS
    SELECT item_site, item_id, made, library_type, kind FROM library_results WHERE deleted IS NULL
    UNION ALL
    SELECT item_site, item_id, min(mtime * 1000, since), NULL, kind FROM library_found
    WHERE item_site IS NOT NULL`,
  // Each found file where it lies, its path from its volume's mount point as
  // library_files has one's, but joined by a slash; `lasts`: how long it is, in ms.
  `CREATE VIEW library_found_files AS
    SELECT f.id, f.folder, d.volume, CASE d.path WHEN '' THEN '' ELSE d.path || '/' END || f.path AS path,
      f.item_site, f.item_id, f.kind, f.size, f.not_found, f.holds, f.beside, f.inspect, f.since,
      (f.holds ->> '$.duration') * 1000 AS lasts
    FROM library_found f JOIN library_folders d ON d.id = f.folder`,
];
