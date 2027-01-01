// What texts Arroxy makes and translates, and what was asked of an AI, are kept
// in (ARCHITECTURE.md, Texts and answers).  No release has it while `speech` is
// off in one (db.ts, `migrations`), so until then each part may still change its
// own tables here.
import { byFile, ofFile, oneOwner } from "./reading.ts";

export const texts: ReadonlyArray<string> = [
  // What is still to be written, and what ended without its text, in the
  // order it was asked for.  A row goes as its text comes.
  `CREATE TABLE text_work (
  id         INTEGER PRIMARY KEY,
  ${ofFile},
  does       TEXT NOT NULL CHECK (does IN ('speech', 'translation')),
  language   TEXT,                                        -- a translation's; for speech, what the person says is spoken
  from_sound INTEGER NOT NULL DEFAULT 0 CHECK (from_sound IN (0, 1)),
  again      INTEGER NOT NULL DEFAULT 0 CHECK (again IN (0, 1)), -- a translation's: anew, though it is there
  spoken     TEXT,                                        -- a translation's: what the person says its text is in
  agreed     TEXT,                                        -- a translation's: who makes it, as it was asked for, in JSON: "computer", or a model as AiModelPick has it with its name
  alone      INTEGER NOT NULL CHECK (alone IN (0, 1)),    -- asked for this one video, so it goes before those of many
  round      INTEGER NOT NULL,                            -- the queue's figure counts one round
  asked      INTEGER NOT NULL,
  asked_site INTEGER,                                     -- when the site was asked for captions; only an answer since then counts
  -- due: to go on by itself; language: waits for the person to say it; ended: without its text.
  state      TEXT NOT NULL CHECK (state IN ('due', 'language', 'ended')),
  guess      TEXT,                                        -- the language Arroxy guesses is spoken
  why        TEXT CHECK (why IS NULL OR json_type(why) = 'object'), -- {code, failure?, ai?, language?}, as TextWork has them
  ended      INTEGER,
  dismissed  INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0, 1)),
  ${oneOwner},
  CHECK (does = 'speech' OR language IS NOT NULL),
  CHECK ((state = 'ended') = (ended IS NOT NULL)),
  CHECK ((state = 'ended') = (why IS NOT NULL))
) STRICT`,
  // A file has one work for its transcript, and one for each language it is translated into.
  `CREATE UNIQUE INDEX text_work_one ON text_work
    (owner, does, (CASE does WHEN 'speech' THEN '' ELSE language END))`,
  `CREATE INDEX text_work_due ON text_work (state, alone DESC, id)`,
  ...byFile("text_work"),

  // The lines translated so far of a translation that isn't whole yet, so that
  // none is done, or paid for, twice.  Apart for what translates them, so that
  // a text begun by one and gone on with by another is the other's alone.
  `CREATE TABLE translated_lines (
  of         INTEGER NOT NULL REFERENCES library_transcripts (id) ON DELETE CASCADE,
  language   TEXT NOT NULL,
  by         TEXT NOT NULL,
  line       INTEGER NOT NULL,                            -- its place among the lines of \`of\`, from 0
  text       TEXT NOT NULL,
  PRIMARY KEY (of, language, by, line)
) STRICT, WITHOUT ROWID`,

  // What was asked of an AI about a file, and its answers.  A summary is the
  // file's, whatever chat goes on; an explanation is kept nowhere.
  `CREATE TABLE ask_answers (
  id         TEXT PRIMARY KEY,
  ${ofFile},
  kind       TEXT NOT NULL CHECK (kind IN ('summary', 'question')),
  question   TEXT,
  language   TEXT,
  text       TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL CHECK (state IN ('writing', 'done', 'stopped', 'failed')),
  trouble    TEXT,
  until      INTEGER,                                     -- a limit's end, where the service said
  made_with  TEXT NOT NULL,                               -- the service and its model, by name
  at         INTEGER NOT NULL,
  ${oneOwner},
  CHECK ((kind = 'question') = (question IS NOT NULL)),
  CHECK ((state = 'failed') = (trouble IS NOT NULL))
) STRICT`,
  `CREATE INDEX ask_answers_of ON ask_answers (owner, kind, at)`,
  ...byFile("ask_answers"),

  // The services that answer, as the person set them; one Arroxy ships has a
  // row once they changed it.  Never a key, which lies in a file of its own.
  `CREATE TABLE ai_services (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('agent', 'computer', 'key', 'address')),
  name       TEXT,                                        -- NULL: its own
  colour     TEXT,
  program    TEXT,                                        -- of a second account: whose
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  address    TEXT,
  added      INTEGER NOT NULL
) STRICT`,
];
