// What reading a file needs (ARCHITECTURE.md, Texts and answers): a translation's
// original, a person's own files opened by themselves, and where a file was
// left.  What makes texts and answers has its own (texts.ts).
//
// A row of a file names its owner as library_transcripts does: a result or a
// found file, one of the two.
export const ofFile = `result     TEXT REFERENCES library_results (id) ON DELETE CASCADE,
  found      TEXT REFERENCES library_found (id) ON DELETE CASCADE,
  owner      TEXT GENERATED ALWAYS AS (coalesce(result, found)) VIRTUAL`;
export const oneOwner = `CHECK ((result IS NULL) <> (found IS NULL))`;
// For what each reference takes along as its row goes.
export const byFile = (table: string): ReadonlyArray<string> => [
  `CREATE INDEX ${table}_by_result ON ${table} (result) WHERE result IS NOT NULL`,
  `CREATE INDEX ${table}_by_found ON ${table} (found) WHERE found IS NOT NULL`,
];

export const reading: ReadonlyArray<string> = [
  // Of a translation: the transcript it was made from, line for line; NULL once
  // that one is gone or replaced.  A transcript written again with the same
  // text keeps its row, so nothing made from it loses it.
  `ALTER TABLE library_transcripts ADD COLUMN of INTEGER
    REFERENCES library_transcripts (id) ON DELETE SET NULL`,
  `CREATE INDEX library_transcripts_by_of ON library_transcripts (of) WHERE of IS NOT NULL`,
  // With each one's source, so that who has only a translation is told without
  // reading a text.
  `DROP INDEX library_transcripts_by_result`,
  `DROP INDEX library_transcripts_by_found`,
  `CREATE INDEX library_transcripts_by_result ON library_transcripts (result, source)
    WHERE result IS NOT NULL`,
  `CREATE INDEX library_transcripts_by_found ON library_transcripts (found, source)
    WHERE found IS NOT NULL`,

  // A file opened by itself: when it was, and, while it lies in no folder of
  // the person's, its drive, its path then going from the drive's mount point.
  // In a folder it is that folder's row, opened or not.
  `ALTER TABLE library_found ADD COLUMN opened INTEGER
    CHECK (folder IS NOT NULL OR opened IS NOT NULL)`,
  `ALTER TABLE library_found ADD COLUMN volume TEXT
    CHECK ((folder IS NULL) = (volume IS NOT NULL))`,
  // A checksum of the sound a transcript was made from, so that new tags are
  // told from another recording.
  `ALTER TABLE library_found ADD COLUMN sound TEXT`,
  `CREATE UNIQUE INDEX library_found_opened_at ON library_found (volume, path)
    WHERE folder IS NULL`,
  `CREATE INDEX library_found_opened_by_file ON library_found (volume, file_id)
    WHERE folder IS NULL AND file_id IS NOT NULL`,
  `CREATE INDEX library_found_opened ON library_found (item_site, item_id) WHERE opened IS NOT NULL`,
  // What gives a thing files, as before (migrations/folders.ts), an opened file
  // aside: it is had by nobody, so the Library doesn't show it and the same
  // video still downloads.
  `DROP VIEW library_has`,
  `CREATE VIEW library_has (item_site, item_id, at, library_type, kind) AS
    SELECT item_site, item_id, made, library_type, kind FROM library_results WHERE deleted IS NULL
    UNION ALL
    SELECT item_site, item_id, min(mtime * 1000, since), NULL, kind FROM library_found
    WHERE item_site IS NOT NULL AND folder IS NOT NULL`,
  // Every file of the person's own that can be read, in a folder or opened,
  // with the columns of library_found_files, which holds those in folders
  // alone.  Search, passages and an item's own files read this one.
  // One join, never a UNION, which would be read whole for each item asked for.
  `CREATE VIEW library_readable_files AS
    SELECT f.id, f.folder, coalesce(d.volume, f.volume) AS volume,
      CASE WHEN d.path IS NULL OR d.path = '' THEN '' ELSE d.path || '/' END || f.path AS path,
      f.item_site, f.item_id, f.kind, f.size, f.not_found, f.holds, f.beside, f.inspect, f.since,
      (f.holds ->> '$.arrived.duration') * 1000 AS lasts, f.opened
    FROM library_found f LEFT JOIN library_folders d ON d.id = f.folder`,

  // Where a file was left, in ms from its start, when it was last played, whether
  // the person took it off what to go on with (go-on.ts), whether they only said
  // that it was played, whether it ever was to its end, and when its text was last opened.
  `CREATE TABLE play_places (
  id         INTEGER PRIMARY KEY,
  ${ofFile},
  at         INTEGER CHECK (at >= 0),                     -- NULL: nowhere, as once it was played to its end
  played     INTEGER,                                     -- NULL: never, or left at its start; with no \`at\`, it was played to its end
  off        INTEGER CHECK (off = 1),                     -- 1: taken off what to go on with, until it is played again
  marked     INTEGER CHECK (marked = 1),                  -- 1: played to its end by the person's word
  done       INTEGER CHECK (done = 1),                    -- 1: played to its end once, or said to be; played again or not, until the person takes that back
  read       INTEGER,                                     -- NULL: its text was never opened, or is no more among those read
  ${oneOwner},
  CHECK (played IS NOT NULL OR (at IS NULL AND off IS NULL)),
  CHECK (marked IS NULL OR (played IS NOT NULL AND at IS NULL)),
  CHECK (done IS NOT NULL OR played IS NULL OR at IS NOT NULL),
  CHECK (done IS NULL OR played IS NOT NULL),
  CHECK (played IS NOT NULL OR read IS NOT NULL)
) STRICT`,
  `CREATE UNIQUE INDEX play_places_of ON play_places (owner)`,
  `CREATE INDEX play_places_read ON play_places (read) WHERE read IS NOT NULL`,
  `CREATE INDEX play_places_played ON play_places (played) WHERE played IS NOT NULL`,
  ...byFile("play_places"),

  // The folders in a person's own folders that are courses, and those they said
  // are or aren't (folder-courses.ts).
  `CREATE TABLE library_folder_courses (
  folder     TEXT NOT NULL REFERENCES library_folders (id),
  path       TEXT NOT NULL,                       -- from its folder; '': the folder itself
  list       TEXT UNIQUE,                         -- its list's ID at the site \`folder\`; NULL: it is no course
  said       INTEGER CHECK (said IN (0, 1)),      -- the person's word; NULL: Arroxy found it
  held       TEXT NOT NULL DEFAULT '{}' CHECK (json_type(held) = 'object'), -- each of its files by ID, with its path as last seen
  PRIMARY KEY (folder, path),
  CHECK (list IS NOT NULL OR said IS NOT NULL)
) STRICT`,

  // The documents a sync passed in them, such as the PDFs beside a course's
  // lessons (beside-files.ts).
  `CREATE TABLE library_beside_files (
  id         TEXT PRIMARY KEY,
  folder     TEXT NOT NULL REFERENCES library_folders (id),
  path       TEXT NOT NULL,                       -- from its folder
  size       INTEGER NOT NULL CHECK (size >= 0),
  mtime      INTEGER NOT NULL,                    -- ms
  seen_in    INTEGER NOT NULL,                    -- the number of the sync that last saw it
  UNIQUE (folder, path)
) STRICT`,
];
