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
  -- NULL: a file a person opens by itself, which lies in no folder of theirs.
  folder     TEXT REFERENCES library_folders (id),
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
  text       TEXT NOT NULL DEFAULT 'due' CHECK (text IN ('due', 'done')), -- whether its own subtitles were read
  UNIQUE (folder, path),
  CHECK ((item_site IS NULL) = (item_id IS NULL))
) STRICT`,
  `CREATE INDEX library_found_of_item ON library_found (item_site, item_id)`,
  `CREATE INDEX library_found_by_file ON library_found (folder, file_id) WHERE file_id IS NOT NULL`,
  `CREATE INDEX library_found_to_read ON library_found (folder) WHERE inspect = 'due'`,
  `CREATE INDEX library_found_text_due ON library_found (folder) WHERE text = 'due'`,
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
      (f.holds ->> '$.arrived.duration') * 1000 AS lasts
    FROM library_found f JOIN library_folders d ON d.id = f.folder`,
  // A transcript is of a result or of a found file, its `owner`.  Made anew,
  // since SQLite before 3.53 lets no column go without a value it had to
  // have; each row keeps its id, so the index over their text stays as it is.
  `CREATE TABLE library_transcripts_anew (
  id        INTEGER PRIMARY KEY,                           -- the index's rowid
  result    TEXT REFERENCES library_results (id) ON DELETE CASCADE,
  found     TEXT REFERENCES library_found (id) ON DELETE CASCADE,
  owner     TEXT GENERATED ALWAYS AS (coalesce(result, found)) VIRTUAL,
  source    TEXT NOT NULL,                                 -- uploaded, automatic, file
  language  TEXT,                                          -- BCP 47, as its source says
  in_spoken_language INTEGER NOT NULL CHECK (in_spoken_language IN (0, 1)),
  made_by   TEXT NOT NULL CHECK (json_type(made_by) = 'object'),
  timed_to  TEXT,                                          -- the file whose timeline it follows; NULL: the site's
  made      INTEGER NOT NULL,
  current   INTEGER NOT NULL CHECK (current IN (0, 1)),
  text      TEXT NOT NULL,                                 -- each line's text, one per line, as indexed
  times     BLOB NOT NULL,                                 -- per line: start and end ms, int32 little-endian
  words     BLOB,                                          -- per word, where its source times words
  CHECK ((result IS NULL) <> (found IS NULL))
) STRICT`,
  `INSERT INTO library_transcripts_anew
    (id, result, source, language, in_spoken_language, made_by, timed_to, made, current, text, times, words)
    SELECT id, result, source, language, in_spoken_language, made_by, timed_to, made, current, text, times, words
    FROM library_transcripts`,
  `DROP TABLE library_transcripts`,
  `ALTER TABLE library_transcripts_anew RENAME TO library_transcripts`,
  `CREATE INDEX library_transcripts_by_owner ON library_transcripts (owner)`,
  // For what each reference takes along as its row goes.
  `CREATE INDEX library_transcripts_by_result ON library_transcripts (result) WHERE result IS NOT NULL`,
  `CREATE INDEX library_transcripts_by_found ON library_transcripts (found) WHERE found IS NOT NULL`,
  `CREATE TRIGGER library_transcripts_indexed AFTER INSERT ON library_transcripts BEGIN
  INSERT INTO library_text (rowid, text) VALUES (new.id, new.text);
END`,
  `CREATE TRIGGER library_transcripts_unindexed AFTER DELETE ON library_transcripts BEGIN
  INSERT INTO library_text (library_text, rowid, text) VALUES ('delete', old.id, old.text);
END`,
  `CREATE TRIGGER library_transcripts_text_fixed BEFORE UPDATE OF text ON library_transcripts BEGIN
  SELECT raise(ABORT, 'a transcript is replaced, never edited');
END`,
];
