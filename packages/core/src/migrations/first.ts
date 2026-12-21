// Migration 1: the tables the first release reads and writes.  Never edited
// once released (CONTRIBUTING.md, Tests); until then it is the one
// migration (db.ts, `migrations`).  One statement per string: node:sqlite
// prepares one at a time.
//
// Conventions:
//   * STRICT tables, foreign keys on, WAL; the lock is a database of its own
//     (ARCHITECTURE.md, Daemon, "The daemon owns its uniqueness").
//   * Each table belongs to one module, which its prefix names.  No foreign
//     key, and no query, crosses modules: an id from another module is
//     plain text.
//   * Times are INTEGER microseconds since the Unix epoch, UTC.  A stamp is
//     the core's stamp time, strictly increasing (core_clock), so "newer
//     than" is one comparison; RFC 3339 exists only on the wire.
//   * A JSON column holds a value its owner decodes leniently with a storage
//     schema of its own, never the wire's strict decoder: a newer core reads
//     what an older one wrote.  An engine's own JSON (fetch data) carries
//     the downloader and tool version that wrote it, and a reader that
//     doesn't match ignores it.  Whatever a query filters, joins
//     or compares on is a column or a child table, never JSON.
//   * CHECK only what can never grow: booleans, singletons, pairs that are
//     set together, bounds.  Enums that releases may extend (wants, end
//     states, codes, kinds) are checked in code, since changing a CHECK
//     means rebuilding the table.
//   * revision counts changes a user can write and a task's ending or
//     restart, never progress (ARCHITECTURE.md, Contract and handshake,
//     "`edit` takes a batch").
//   * Each singleton row exists from creation, which seeds them.

export const first: ReadonlyArray<string> = [
  // ---- The core's clock (clock.ts): `core_`, since it is the whole
  // core's time rather than one module's.
  `CREATE TABLE core_clock (
  one        INTEGER PRIMARY KEY CHECK (one = 1),
  last_stamp INTEGER NOT NULL
) STRICT`,
  `CREATE TRIGGER core_clock_forward BEFORE UPDATE ON core_clock
  WHEN NEW.last_stamp <= OLD.last_stamp
  BEGIN SELECT RAISE(ABORT, 'stamp time goes only forward'); END`,
  // ---- Tasks
  // A want is stamped with who wrote it, as the contract's Stamp says: the
  // device (NULL for the core's own, as a check's go) and the client kind.
  `CREATE TABLE tasks_queue (
  one          INTEGER PRIMARY KEY CHECK (one = 1),
  want         TEXT,                                       -- NULL reads as go
  want_at      INTEGER,
  want_device  TEXT,
  want_client  TEXT,
  revision     INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  CHECK ((want IS NULL) = (want_at IS NULL) AND (want IS NULL) = (want_client IS NULL))
) STRICT`,
  `CREATE TABLE tasks_adds (
  key            TEXT PRIMARY KEY,
  inputs         TEXT NOT NULL CHECK (json_type(inputs) = 'array'),  -- never changed
  profile        TEXT NOT NULL,                            -- the key it resolved
  -- Where it came from (tasks.ts, "Which profile a link gets"): 'download'
  -- (picked for it), 'site' (its one link's site's) or 'yours' (the
  -- device's); profile_named 1 when the add or an edit of it named it.
  profile_from   TEXT NOT NULL DEFAULT 'yours',
  profile_named  INTEGER NOT NULL DEFAULT 0 CHECK (profile_named IN (0, 1)),
  language       TEXT,                                     -- the BCP 47 language it resolved
  choices        TEXT CHECK (json_type(choices) = 'object'),         -- the add's layer
  choices_at     INTEGER,
  saved          TEXT CHECK (json_type(saved) = 'object'),           -- which of the layer's choices Update profile saved, into which version
  facts          TEXT NOT NULL DEFAULT '{}' CHECK (json_type(facts) = 'object'),
  device         TEXT,                                     -- the adding session's
  client         TEXT NOT NULL,
  added          INTEGER NOT NULL,                         -- stamp
  want           TEXT,
  want_at        INTEGER,
  want_device    TEXT,
  want_client    TEXT,
  revision       INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  -- Set once a removal of the add is under way, so the add goes once its
  -- last task does, a start after a crash included.
  removing       INTEGER CHECK (removing = 1),
  -- Each input whose download another task makes, and that task:
  -- [{"input": i, "task": id, "of": j}, …], by indexes in \`inputs\`,
  -- "of" only when the task is this add's own.
  repeats        TEXT NOT NULL DEFAULT '[]' CHECK (json_type(repeats) = 'array'),
  -- A paste the person changed, set aside when a new paste or its Clear
  -- replaced it: Undo brings it back until this stamp, after which its
  -- links still looked up go as Clear removes them.  \`shelved_by\`: the
  -- add that replaced it, NULL after its Clear.
  shelved_until  INTEGER,
  shelved_by     TEXT,
  CHECK (shelved_by IS NULL OR shelved_until IS NOT NULL),
  CHECK ((choices IS NULL) = (choices_at IS NULL)),
  CHECK ((want IS NULL) = (want_at IS NULL) AND (want IS NULL) = (want_client IS NULL))
) STRICT`,
  //-- The last want written on the task, alone or through a set, and its
  //-- stamp, which the pause rule compares the add's and the queue's pauses
  //-- with (verbs.ts, "One pause rule").
  //-- This epoch's offer, in Arroxy's terms, which the planner resolves
  //-- against; the downloader's data beside it, unread here.
  `CREATE TABLE tasks_tasks (
  id             TEXT PRIMARY KEY,
  add_key        TEXT NOT NULL REFERENCES tasks_adds (key),
  input          TEXT NOT NULL CHECK (json_type(input) = 'object'),
  input_index    INTEGER,                                  -- its input's in its add; NULL for one a list added
  choices        TEXT CHECK (json_type(choices) = 'object'),  -- the task layer; NULL on an add's only task
  choices_at     INTEGER,
  saved          TEXT CHECK (json_type(saved) = 'object'),    -- which of the layer's choices Update profile saved, into which version
  want           TEXT,
  want_at        INTEGER,
  want_device    TEXT,
  want_client    TEXT,
  try_at         INTEGER,                                  -- Try now's stamp
  -- A rework epoch's: {"outputs": [...], "result": "<id>", ...}, the outputs it
  -- makes again from that result's own file, which Library's record of the
  -- result gives each time; NULL for any other epoch.
  rework         TEXT CHECK (json_type(rework) = 'object'),
  epoch          INTEGER NOT NULL DEFAULT 1 CHECK (epoch >= 1),
  -- The first epoch whose results are the task's own: Download again moves
  -- it to its own epoch, so what the task made before is another copy.
  own_from       INTEGER NOT NULL DEFAULT 1 CHECK (own_from >= 1),
  library_type   TEXT,                                     -- the planner's pick, kept through restarts
  -- The version sequence it reads every profile and defaults layer at:
  -- each layer's latest version at or below it (Settings' versions).
  pin            INTEGER NOT NULL DEFAULT 0 CHECK (pin >= 0),
  -- What each step read when it started, by epoch and step, held as the
  -- layer \`started\`: {"<epoch>": {"<step>": {choice: value, …}}}.
  started_values TEXT CHECK (json_type(started_values) = 'object'),
  item_site      TEXT,
  item_id        TEXT,
  offer          TEXT CHECK (json_type(offer) = 'object'),
  fetch_data     TEXT CHECK (json_type(fetch_data) = 'object'),  -- {downloader, version, staleAt, data}
  added          INTEGER NOT NULL,                         -- stamp
  started        INTEGER,                                   -- when this epoch's first making step started
  ended          INTEGER,
  end_state      TEXT,
  failure_code   TEXT,
  failure_params TEXT CHECK (json_type(failure_params) = 'object'),
  revision       INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  -- 1 once its end counted as a finished download (Asks), so a task counts
  -- once however often it ends done.
  counted        INTEGER NOT NULL DEFAULT 0 CHECK (counted IN (0, 1)),
  -- Where it takes its turn among its add's tasks: a list's entry by its
  -- position in the walk's listing, negated under \`order: reversed\`.
  turn_order     INTEGER NOT NULL DEFAULT 0,
  -- The profile it reads in place of its add's, as a list's answer gives
  -- an entry.  \`profile_own\` is 1 when the task has a profile of its own, and 0 when it
  -- reads its add's.
  profile        TEXT,
  profile_own    INTEGER NOT NULL DEFAULT 0 CHECK (profile_own IN (0, 1)),
  -- 1 when its own profile is its link's site's, given as its add was made
  -- (tasks.ts, "Which profile a link gets"), not a person's pick.
  profile_site   INTEGER NOT NULL DEFAULT 0 CHECK (profile_site IN (0, 1)),
  -- Its add's Download covered it before an answer decided it:
  -- {"sizeOk"?: true | Size, "by": {device, client}, "refused"?: code}, the
  -- yes that Download got, as this task's own size it counted (a contract
  -- Size) or true for any size, who pressed it, and why its question's
  -- Accept, run once the question opens, was refused.  Its own deciding
  -- answer clears it.
  covered        TEXT CHECK (covered IS NULL OR json_type(covered) = 'object'),
  -- 1 when a quiet look-up's link is unticked in its paste: its add's
  -- Download leaves it out and removes it, as Clear does.
  unticked       INTEGER CHECK (unticked = 1),
  -- When the person last asked a list's task for Download the rest, until
  -- the task ends (tasks.ts, \`pausedOf\`): a rest asked after its add's
  -- pause lists through it.
  rest_at        INTEGER,
  CHECK (profile_own = 1 OR profile IS NULL),
  CHECK (profile_site = 0 OR profile_own = 1),
  CHECK ((choices IS NULL) = (choices_at IS NULL)),
  CHECK ((want IS NULL) = (want_at IS NULL) AND (want IS NULL) = (want_client IS NULL)),
  CHECK ((ended IS NULL) = (end_state IS NULL)),
  CHECK ((failure_code IS NULL) = (failure_params IS NULL)),
  CHECK (failure_code IS NULL OR ended IS NOT NULL),
  CHECK ((item_site IS NULL) = (item_id IS NULL) AND (offer IS NULL OR item_site IS NOT NULL))
) STRICT`,
  `CREATE INDEX tasks_tasks_by_add ON tasks_tasks (add_key)`,
  // An add's own inputs' tasks, which a paste's walks read per entry.
  `CREATE INDEX tasks_tasks_inputs ON tasks_tasks (add_key) WHERE input_index IS NOT NULL`,
  `CREATE INDEX tasks_tasks_unended ON tasks_tasks (added) WHERE ended IS NULL`,
  `CREATE INDEX tasks_tasks_by_item ON tasks_tasks (item_site, item_id) WHERE item_site IS NOT NULL`,
  `CREATE INDEX tasks_tasks_unprobed ON tasks_tasks (added) WHERE item_site IS NULL AND ended IS NULL`,
  `CREATE INDEX tasks_tasks_by_failure ON tasks_tasks (failure_code) WHERE failure_code IS NOT NULL`,
  // Each output of the task's current epoch and where it stands
  // (ARCHITECTURE.md, Tasks, "Each output is delivered when the last step
  // that writes it ends").  `result` is Library's id, as plain text.
  `CREATE TABLE tasks_outputs (
  task      TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  epoch     INTEGER NOT NULL,
  output    TEXT NOT NULL,                                 -- media, subtitles, thumbnail, …
  part      TEXT NOT NULL DEFAULT '',                      -- which track, '' when the output has one
  required  INTEGER NOT NULL CHECK (required IN (0, 1)),
  state     TEXT NOT NULL,                                 -- pending, delivered, not_made
  result    TEXT,
  at        INTEGER,
  PRIMARY KEY (task, epoch, output, part)
) STRICT`,
  // Recorded until deleted; at each start the core deletes every one no task
  // owns.  A removed task's folder stays recorded, with no task, until deleted.
  // Its path is from its volume's mount point, as library_files keeps its
  // own, so a drive mounted again elsewhere keeps its partial downloads.
  // \`made_by\` is never unset: Library's delivery of the files in it
  // is looked up by it.
  `CREATE TABLE tasks_work_folders (
  volume    TEXT NOT NULL,                                 -- Host's volume key
  path      TEXT NOT NULL,                                 -- from the volume's mount point
  task      TEXT REFERENCES tasks_tasks (id) ON DELETE SET NULL,
  made_by   TEXT NOT NULL,
  -- Fixed at \`begin\` and kept while its files carry across a restart.
  folder       TEXT,
  library_type TEXT,
  CHECK ((folder IS NULL) = (library_type IS NULL)),
  PRIMARY KEY (volume, path)
) STRICT`,
  // What each step of an epoch left in the work folder: a fetch's files and a
  // pass's output, with the parts each holds, so the next step is worked out
  // from what is on hand (ARCHITECTURE.md, Tasks, "Steps are worked out").
  // "complete" once the step that wrote it ended with it whole; "arrived"
  // is what Media read from a pass's output.
  `CREATE TABLE tasks_files (
  task      TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  epoch     INTEGER NOT NULL,
  step      TEXT NOT NULL,                                 -- its step's kind (fetch, split, …), pass or output
  -- Within the task's work folder, so it follows the folder's volume.
  path      TEXT NOT NULL CHECK (path <> '' AND substr(path, 1, 1) NOT IN ('/', '\\') AND NOT (path GLOB '[A-Za-z]:[/\\]*')
    AND path <> '..' AND path NOT LIKE '../%' AND path NOT LIKE '..\\%'),
  parts     TEXT NOT NULL CHECK (json_type(parts) = 'array'),
  format    TEXT,                                          -- the offer's format, for a fetched file
  container TEXT,                                          -- for a pass's output
  output    TEXT,                                          -- for a file of its own: the output it is
  starts    INTEGER,                                       -- a fetched part: the item's time (ms) at the file's time 0
  complete  INTEGER NOT NULL CHECK (complete IN (0, 1)),
  arrived   TEXT CHECK (arrived IS NULL OR json_type(arrived) = 'object'),
  -- A pass whose input already is the output records the fetched file's
  -- own path, so the step is part of the key.
  PRIMARY KEY (task, epoch, step, path)
) STRICT`,
  // A task's notices, each belonging to the epoch that raised it, so a
  // restart starts afresh; they go with their task.  Each module that stores
  // notices keeps them in a table of its own, beside its records.
  `CREATE TABLE tasks_notices (
  id        TEXT PRIMARY KEY,
  task      TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  epoch     INTEGER NOT NULL,
  code      TEXT NOT NULL,
  params    TEXT NOT NULL DEFAULT '{}' CHECK (json_type(params) = 'object'),
  at        INTEGER NOT NULL,
  dismissed INTEGER
) STRICT`,
  `CREATE INDEX tasks_notices_by_task ON tasks_notices (task, epoch)`,
  // How an epoch's steps that leave no file ended, or what was decided
  // about one: SponsorBlock's segments (`segments`, done with what Sites
  // got), an extra's step that ended without its file (`not_made`, with
  // the hold or failure that ended it), an embedded extra the pass went
  // without (`without:<step>`), and an input the pass found corrupt and had
  // fetched again (`refetched`).  Outcomes so far, which the steps are
  // worked out from; they go with the epoch.
  `CREATE TABLE tasks_steps (
  task      TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  epoch     INTEGER NOT NULL,
  step      TEXT NOT NULL,
  state     TEXT NOT NULL,                                 -- done, not_made, without
  data      TEXT CHECK (data IS NULL OR json_type(data) = 'object'),
  PRIMARY KEY (task, epoch, step)
) STRICT`,
  // Each round a task's questions opened, by epoch (ARCHITECTURE.md,
  // Questions): when it opened, which a restart keeps; whether an answer
  // came for it, after which Discard is an answer, never a removal; and
  // when it closed, so a question that appears again opens a round of its
  // own.  Everything else about a question is worked out (questions.ts),
  // what it answered included, which the layers hold.
  `CREATE TABLE tasks_questions (
  task      TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  epoch     INTEGER NOT NULL,
  round     INTEGER NOT NULL CHECK (round >= 1),
  opened    INTEGER NOT NULL,
  answered  INTEGER CHECK (answered = 1),
  keys      TEXT CHECK (keys IS NULL OR json_type(keys) = 'array'),  -- the choices its answer set
  -- An answer saved without answering, {"choices"?: {...}, "pick"?: {...}},
  -- which the question's composed answer and Accept carry while the round
  -- is open, so the add's Download sends it; it goes with its round.
  draft     TEXT CHECK (draft IS NULL OR json_type(draft) = 'object'),
  closed    INTEGER,
  PRIMARY KEY (task, epoch, round)
) STRICT`,
  // What each add decided about each entry, final for that add, naming the
  // walk that decided it (lists.ts, "An add decides an entry once"): kept,
  // with the task it added (none for a list entry, which the walk walks)
  // and, once that task passed `begin`, its plan's parts; or turned away
  // with its reason.  It outlives its task: `task` stays when
  // the task goes, and `removed` says when, and whether a result was left.
  `CREATE TABLE tasks_decisions (
  add_key     TEXT NOT NULL REFERENCES tasks_adds (key) ON DELETE CASCADE,
  entry       TEXT NOT NULL,                               -- Library's entry
  list_site   TEXT NOT NULL,                               -- the entry's list
  list_id     TEXT NOT NULL,
  leads_site  TEXT NOT NULL,                               -- what it leads to
  leads_id    TEXT NOT NULL,
  is_list     INTEGER NOT NULL CHECK (is_list IN (0, 1)),
  link        TEXT NOT NULL,                               -- the link its listing gave, for Add it again
  walk_task   TEXT NOT NULL,                               -- the list task whose walk decided it
  via         TEXT NOT NULL DEFAULT '',                    -- the entry that led that walk to its list, '' for its own
  walk_epoch  INTEGER NOT NULL,
  at          INTEGER NOT NULL,
  decision    TEXT NOT NULL CHECK (decision IN ('kept', 'turned_away')),
  task        TEXT,                                        -- a kept item entry's task
  position    INTEGER NOT NULL,                            -- in the listing that decided it
  kind        TEXT,                                        -- the kind choice its list task resolved
  made        TEXT,                                        -- the kind its task made, once it passed begin
  parts       TEXT CHECK (parts IS NULL OR json_type(parts) = 'array'),
  reason      TEXT CHECK (reason IS NULL OR json_type(reason) = 'object'),  -- {code, params}
  about       TEXT CHECK (about IN ('item', 'entry')),     -- a turn-away's: about its item, or its entry
  judged_under TEXT,                                       -- a turn-away about its item: the choices about items it was made under, hashed
  walks_site  TEXT,                                        -- the list its task walks, once its probe found one
  walks_id    TEXT,
  profile     TEXT,                                        -- the profile its list's task gave its entries, kept when that task is removed
  removed     INTEGER,                                     -- when its task was removed
  removed_with_result INTEGER CHECK (removed_with_result IN (0, 1)),
  PRIMARY KEY (add_key, entry),
  CHECK ((decision = 'turned_away') = (reason IS NOT NULL)),
  CHECK ((decision = 'turned_away') = (about IS NOT NULL)),
  CHECK ((decision = 'kept') = (kind IS NOT NULL))
) STRICT`,
  `CREATE INDEX tasks_decisions_by_task ON tasks_decisions (task) WHERE task IS NOT NULL`,
  `CREATE INDEX tasks_decisions_by_list ON tasks_decisions (add_key, list_site, list_id)`,
  `CREATE INDEX tasks_decisions_by_leads ON tasks_decisions (add_key, leads_site, leads_id)`,
  `CREATE INDEX tasks_decisions_by_walk ON tasks_decisions (walk_task)`,
  // How many entries of one list an add keeps, when something other than
  // the resolved choice says (ARCHITECTURE.md, Questions, "how many"): an
  // answered count, or one an answer without More closed at what was kept
  // (\`closed\`), or lifted by Download the rest (\`budget\` NULL: all);
  // \`asked\`: the list's question is over for the add, so no walk asks
  // about that list again.
  `CREATE TABLE tasks_budgets (
  add_key   TEXT NOT NULL REFERENCES tasks_adds (key) ON DELETE CASCADE,
  list_site TEXT NOT NULL,
  list_id   TEXT NOT NULL,
  budget    INTEGER CHECK (budget IS NULL OR budget >= 0),
  closed    INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
  asked     INTEGER NOT NULL DEFAULT 0 CHECK (asked IN (0, 1)),
  -- Whether an add's which-entries answer bounds the lists below it
  -- (lists.ts, \`boundsBelow\`): recorded with the answer, so Download the
  -- rest, which lifts the answer's budget, leaves it, and a list is bounded
  -- by the answer above it alone, never by another the walk holds.
  bounds_below INTEGER NOT NULL DEFAULT 0
    CHECK (bounds_below IN (0, 1)),
  -- When the person last asked Download the rest of this list (lists.ts,
  -- \`rest\`): it lists through the add's pause asked before it (tasks.ts,
  -- \`pausedOf\`).
  rest_at   INTEGER,
  PRIMARY KEY (add_key, list_site, list_id)
) STRICT`,
  // A walk's listing, per task and epoch (lists.ts): a `list` row per
  // list it walks (its state, cursor and header; `entry` the entry that
  // leads to it, '' for the task's own list), and an `entry` row per
  // entry it listed, in listing order, until that entry is decided.
  `CREATE TABLE tasks_walked (
  task      TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  add_key   TEXT NOT NULL,                                 -- the task's add
  epoch     INTEGER NOT NULL,
  row       TEXT NOT NULL CHECK (row IN ('list', 'entry')),
  list_site TEXT NOT NULL,
  list_id   TEXT NOT NULL,
  entry     TEXT NOT NULL,
  seq       INTEGER NOT NULL,                              -- listing order within the epoch
  position  INTEGER NOT NULL DEFAULT 0,
  state     TEXT NOT NULL,
  data      TEXT NOT NULL DEFAULT '{}' CHECK (json_type(data) = 'object'),
  PRIMARY KEY (task, epoch, row, list_site, list_id, entry)
) STRICT`,
  `CREATE INDEX tasks_walked_by_state ON tasks_walked (task, epoch, state)`,
  `CREATE INDEX tasks_walked_by_add ON tasks_walked (add_key, row)`,
  // A walked entry row's look-up, apart from its row (lists.ts, `RowData`):
  // the offer and the downloader's data of its entry probe, or of the whole
  // offer its listing gave.  Apart, since every read of a walk reads its
  // rows' `data`, on each pass and each read of a page that waits for its
  // answer, and a look-up can be megabytes (yt-dlp's for a YouTube video
  // lists every automatic caption track).
  `CREATE TABLE tasks_walked_probes (
  task      TEXT NOT NULL,
  epoch     INTEGER NOT NULL,
  row       TEXT NOT NULL CHECK (row = 'entry'),
  list_site TEXT NOT NULL,
  list_id   TEXT NOT NULL,
  entry     TEXT NOT NULL,
  offer     TEXT NOT NULL CHECK (json_type(offer) = 'object'),
  fetch     TEXT NOT NULL CHECK (json_type(fetch) = 'object'),  -- the downloader's data, read only when its task is added
  PRIMARY KEY (task, epoch, row, list_site, list_id, entry),
  FOREIGN KEY (task, epoch, row, list_site, list_id, entry)
    REFERENCES tasks_walked (task, epoch, row, list_site, list_id, entry) ON DELETE CASCADE
) STRICT`,
  // A list task's own layer, its one home from when the task first became a
  // list's: its entries' tasks read it as their \`list\` layer, and it stays
  // while they do, after the list task goes, until its add goes
  // (ARCHITECTURE.md, Lists, "An entry's task").
  `CREATE TABLE tasks_list_layers (
  task      TEXT PRIMARY KEY,
  add_key   TEXT NOT NULL REFERENCES tasks_adds (key) ON DELETE CASCADE,
  layer     TEXT CHECK (layer IS NULL OR json_type(layer) = 'object'),
  layer_at  INTEGER,
  saved     TEXT CHECK (json_type(saved) = 'object')  -- which of the layer's choices Update profile saved, into which version
) STRICT`,
  // ---- Library
  `CREATE TABLE library_items (
  site      TEXT NOT NULL,
  id        TEXT NOT NULL,
  link      TEXT NOT NULL,                                 -- its own link at its site
  catalog   TEXT NOT NULL DEFAULT '{}' CHECK (json_type(catalog) = 'object'),
  gone      INTEGER,                                       -- when marked gone at its site
  PRIMARY KEY (site, id)
) STRICT`,
  // Each item's catalog fields as rows, so a query filters and groups
  // results by them in SQL (Library's `narrowing` and its groups) rather
  // than decoding every item's JSON.  `library_items.catalog` stays the
  // record as written; `recordItem` keeps these rows equal to it.
  `CREATE TABLE library_item_catalog (
  site      TEXT NOT NULL,
  id        TEXT NOT NULL,
  field     TEXT NOT NULL,                                 -- a key of the item's catalog
  value     ANY NOT NULL,                                  -- its text or number, as the catalog holds it
  PRIMARY KEY (site, id, field),
  FOREIGN KEY (site, id) REFERENCES library_items (site, id) ON DELETE CASCADE
) STRICT`,
  `CREATE INDEX library_item_catalog_by_value ON library_item_catalog (field, value)`,
  // The lists a person follows.  A follow is a mark on an item's record,
  // keyed by the site's id so a renamed channel stays followed; `since` is
  // when it was set.
  `CREATE TABLE library_following (
  site   TEXT NOT NULL,
  id     TEXT NOT NULL,
  since  INTEGER NOT NULL,
  PRIMARY KEY (site, id),
  FOREIGN KEY (site, id) REFERENCES library_items (site, id)
) STRICT`,
  // From `begin` to `deliver` or `abandon`: what a task is making, so a second
  // task for the same parts holds, and `state` answers "being made" for its
  // kind.  The folder is fixed here, at `begin` (ARCHITECTURE.md, Tasks, "The
  // folder is fixed at `begin`").
  `CREATE TABLE library_making (
  task         TEXT PRIMARY KEY,
  epoch        INTEGER NOT NULL,
  item_site    TEXT NOT NULL,
  item_id      TEXT NOT NULL,
  kind         TEXT NOT NULL,
  part_copy    INTEGER NOT NULL CHECK (part_copy IN (0, 1)),
  library_type TEXT NOT NULL,
  folder       TEXT NOT NULL,
  since        INTEGER NOT NULL,
  stem         TEXT,                                       -- the result's stem, once its delivery chose it, from its volume's mount point
  stem_volume  TEXT,                                       -- Host's volume key it is on
  stem_number  INTEGER CHECK (stem_number >= 1),           -- the clash number it took, 1 for none
  stem_shortened INTEGER CHECK (stem_shortened IN (0, 1)), -- whether the name was cut to fit
  -- An entry's task: {origin: [list keys], under?: the list whose folder
  -- the result goes under, playlist?: {list, title?}} (library.ts, ListsOf).
  lists        TEXT CHECK (lists IS NULL OR json_type(lists) = 'object'),
  -- What a copy an action made beside its source was made from: JSON
  -- \`{results: [id…], set: {…}}\`, the source results and the choices the
  -- action set, moved to the result once delivered; NULL for a link's
  -- download.
  made_from    TEXT,
  CHECK ((stem IS NULL) = (stem_number IS NULL) AND (stem IS NULL) = (stem_shortened IS NULL) AND (stem IS NULL) = (stem_volume IS NULL)),
  FOREIGN KEY (item_site, item_id) REFERENCES library_items (site, id)
) STRICT`,
  `CREATE TABLE library_making_parts (
  task      TEXT NOT NULL REFERENCES library_making (task) ON DELETE CASCADE,
  part      TEXT NOT NULL,
  PRIMARY KEY (task, part)
) STRICT`,
  `CREATE INDEX library_making_by_item ON library_making (item_site, item_id)`,
  // Each file a delivery is moving, written before the move: the name it
  // reserved (unique, so two deliveries never take one name), the hash it
  // must hold, and whether an empty placeholder holds the name, so a restart
  // finishes the move instead of delivering a second copy (ARCHITECTURE.md,
  // Tasks, "Each output is delivered").
  // Outlives its making record: a task that gives up mid-delivery settles it.
  `CREATE TABLE library_making_files (
  task        TEXT NOT NULL,
  source      TEXT NOT NULL,                               -- the work file, from its own volume's mount point
  volume      TEXT NOT NULL,                               -- Host's volume key \`dest\` and \`was\` are on
  dest        TEXT NOT NULL,                               -- from that volume's mount point, wherever it is now
  hash        TEXT NOT NULL,
  size        INTEGER NOT NULL CHECK (size >= 0),
  placeholder INTEGER NOT NULL CHECK (placeholder IN (0, 1)),
  moved       INTEGER NOT NULL DEFAULT 0 CHECK (moved IN (0, 1)),
  was         TEXT,                                        -- a placed file's name while it moves to a new stem
  -- A file delivered beside a result already recorded (an extra made
  -- later): the result it joins.  Settled by its next delivery or its
  -- task's end, never by the start's sweep of orphaned moves.
  result      TEXT,
  -- A list's own file or its playlist (\`site/id\`, or the playlist's own
  -- key as its task): likewise never swept at start; a playlist's is
  -- settled by its next write.
  list        TEXT,
  PRIMARY KEY (task, source),
  UNIQUE (volume, dest)
) STRICT`,
  // A delivery Library carries out on its own: written once every
  // file is hashed, before its first journal row, and deleted with the
  // record of what it delivered, so Cancel, Remove or a crash never leave
  // it half done.  `request`: what to deliver and where, as JSON.
  `CREATE TABLE library_delivering (
  task    TEXT PRIMARY KEY,
  epoch   INTEGER NOT NULL,
  request TEXT NOT NULL
) STRICT`,
  // A rework's replace of a result's file, written before it: the file
  // renamed over (`dest`), or the new file beside it when the container
  // changes (then `old` goes to the trash), with both hashes, so a crash is
  // settled at start (ARCHITECTURE.md, Library, "Rework remakes").  Its
  // paths are from the volume's mount point, as library_files keeps them,
  // and a replace whose volume isn't mounted waits for it.
  `CREATE TABLE library_replacing (
  result    TEXT PRIMARY KEY,
  task      TEXT NOT NULL,
  volume    TEXT NOT NULL,                                 -- Host's volume key all three are on
  source    TEXT NOT NULL,                                 -- the new file, in the work folder beside it
  dest      TEXT NOT NULL,                                 -- where it goes
  old       TEXT NOT NULL,                                 -- the file it replaces
  old_hash  TEXT NOT NULL,                                 -- the hash Library recorded for old, which it must still hold
  new_hash  TEXT NOT NULL,
  -- Set once its rework ended before the new file was in place: never
  -- finished then, unless a crash had already put the file there.
  revoked   INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  size      INTEGER NOT NULL CHECK (size >= 0),
  arrived   TEXT CHECK (arrived IS NULL OR json_type(arrived) = 'object'),
  record    TEXT NOT NULL CHECK (json_type(record) = 'object'), -- what it embeds and cuts now
  -- The place its old file was moved aside to, so one a crash or a silent
  -- drive cut short puts the old file back or the remade file in its name,
  -- and sends the old file to the trash from there.
  aside     TEXT
) STRICT`,
  // A result is inserted when its main output is delivered and never replaced
  // or deleted; removing one marks it deleted (ARCHITECTURE.md, Library).
  `CREATE TABLE library_results (
  id           TEXT PRIMARY KEY,
  item_site    TEXT NOT NULL,
  item_id      TEXT NOT NULL,
  kind         TEXT NOT NULL,
  part_copy    INTEGER NOT NULL CHECK (part_copy IN (0, 1)),
  library_type TEXT NOT NULL,
  task         TEXT,                                       -- the task that made it, as plain text
  epoch        INTEGER,                                    -- that task's attempt epoch
  made         INTEGER NOT NULL,
  deleted      INTEGER CHECK (deleted IS NULL OR deleted >= made),
  engine       TEXT,                                       -- NULL for a file on disk
  identity     TEXT,
  formats      TEXT NOT NULL DEFAULT '[]' CHECK (json_type(formats) = 'array'),
  left_out     TEXT NOT NULL DEFAULT '[]' CHECK (json_type(left_out) = 'array'),
  -- What its media file holds beside its parts, which rework starts from:
  -- {container?, embedded: {subtitles, chapters, tags, cover}, cut:
  -- {section?, segments?, marked?}}.
  record       TEXT NOT NULL DEFAULT '{}' CHECK (json_type(record) = 'object'),
  volume       TEXT NOT NULL,                              -- Host's volume key its files are on
  stem         TEXT NOT NULL,                              -- every output's path but its suffix and extension, from the volume's mount point
  revision     INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  -- The folder choice it was delivered under, from its volume's mount
  -- point, from which Library learns the look-in folders for a file the
  -- user's own apps moved.
  root         TEXT,
  root_volume  TEXT CHECK ((root IS NULL) = (root_volume IS NULL)),
  made_from    TEXT,                                       -- as library_making's, once delivered
  CHECK ((engine IS NULL) = (identity IS NULL)),
  FOREIGN KEY (item_site, item_id) REFERENCES library_items (site, id)
) STRICT`,
  `CREATE INDEX library_results_by_item ON library_results (item_site, item_id, kind)`,
  // Results in the order they are listed in, newest first, so a page of
  // them reads only its own rows (Library's `pageResults`) however many
  // the library holds.
  `CREATE INDEX library_results_by_made ON library_results (made)`,
  `CREATE TABLE library_result_parts (
  result    TEXT NOT NULL REFERENCES library_results (id),
  part      TEXT NOT NULL,
  PRIMARY KEY (result, part)
) STRICT`,
  `CREATE TABLE library_files (
  result    TEXT NOT NULL REFERENCES library_results (id),
  output    TEXT NOT NULL,
  part      TEXT NOT NULL DEFAULT '',
  path      TEXT NOT NULL,                                 -- from its volume's mount point, wherever that is now
  volume    TEXT NOT NULL,                                 -- Host's volume key (host_volumes), never a device number
  size      INTEGER NOT NULL CHECK (size >= 0),
  hash      TEXT NOT NULL,
  mtime     INTEGER NOT NULL,                              -- ms, as the file was delivered: a cheap look for a change
  arrived   TEXT CHECK (arrived IS NULL OR json_type(arrived) = 'object'), -- the quality read from it
  not_found INTEGER,                                       -- when the reconcile pass last missed it
  -- Its last check (Library's \`check\`): when it was last seen at its
  -- path, and its identity on its volume as the OS gave it then.
  seen      INTEGER,
  file_id   TEXT,                                          -- dev:ino when last seen
  relocated INTEGER,                                       -- when Arroxy relocated it to its path
  -- Relocated by Arroxy's key in it, the user's pick, or a file ID whose hash differs.
  changed   INTEGER NOT NULL DEFAULT 0 CHECK (changed IN (0, 1)),
  PRIMARY KEY (result, path)
) STRICT`,
  `CREATE INDEX library_files_by_path ON library_files (volume, path)`,
  `CREATE INDEX library_files_by_hash ON library_files (hash)`,
  // The files not found, listed by result without reading every file row
  // (Library's search for the files missing, and the counts of results not
  // found): partial, so it holds only the files missing now.
  `CREATE INDEX library_files_not_found ON library_files (result, path) WHERE not_found IS NOT NULL`,
  // The transcripts Library keeps and their full-text index
  // (transcripts.ts).  One row per transcript, its lines one per line of
  // `text`, indexed whole by an external-content FTS5 table, so a phrase
  // across two lines is found and the text is stored once.  The triggers
  // are the index's only writers: a transcript is replaced, never edited,
  // so an UPDATE of its text is refused rather than left to drift from the
  // index.
  `CREATE TABLE library_transcripts (
  id        INTEGER PRIMARY KEY,                           -- the index's rowid
  result    TEXT NOT NULL REFERENCES library_results (id) ON DELETE CASCADE,
  source    TEXT NOT NULL,                                 -- uploaded, automatic
  language  TEXT,                                          -- BCP 47, as its source says
  in_spoken_language INTEGER NOT NULL CHECK (in_spoken_language IN (0, 1)),
  made_by   TEXT NOT NULL CHECK (json_type(made_by) = 'object'),
  timed_to  TEXT,                                          -- the result's file whose timeline it follows; NULL: the site's
  made      INTEGER NOT NULL,
  current   INTEGER NOT NULL CHECK (current IN (0, 1)),
  text      TEXT NOT NULL,                                 -- each line's text, one per line, as indexed
  times     BLOB NOT NULL,                                 -- per line: start and end ms, int32 little-endian
  words     BLOB                                           -- per word, where its source times words
) STRICT`,
  `CREATE INDEX library_transcripts_by_result ON library_transcripts (result)`,
  `CREATE VIRTUAL TABLE library_text USING fts5(
  text,
  content = 'library_transcripts', content_rowid = 'id',
  tokenize = "unicode61 remove_diacritics 2 categories 'L* N* Co Mn Mc'"
)`,
  `CREATE TRIGGER library_transcripts_indexed AFTER INSERT ON library_transcripts BEGIN
  INSERT INTO library_text (rowid, text) VALUES (new.id, new.text);
END`,
  `CREATE TRIGGER library_transcripts_unindexed AFTER DELETE ON library_transcripts BEGIN
  INSERT INTO library_text (library_text, rowid, text) VALUES ('delete', old.id, old.text);
END`,
  `CREATE TRIGGER library_transcripts_text_fixed BEFORE UPDATE OF text ON library_transcripts BEGIN
  SELECT raise(ABORT, 'a transcript is replaced, never edited');
END`,
  // Why a result has no transcript, and when that was found; gone once
  // one is made.
  `CREATE TABLE library_transcript_checks (
  result    TEXT PRIMARY KEY REFERENCES library_results (id) ON DELETE CASCADE,
  reason    TEXT NOT NULL,
  at        INTEGER NOT NULL
) STRICT`,
  // The files nearby a pick Library was asked to look for and has not
  // finished looking for: the pick moved a file from a folder to another,
  // and the other missing files of the first are looked for at the same
  // places under the second.  Each folder is on its volume, from its mount
  // point.  A core that quits meanwhile takes the ask up again once both
  // volumes are mounted.
  `CREATE TABLE library_nearby (
    from_volume TEXT NOT NULL,
    from_within TEXT NOT NULL,
    to_volume TEXT NOT NULL,
    to_within TEXT NOT NULL,
    except_within TEXT NOT NULL,
    PRIMARY KEY (from_volume, from_within, to_volume, to_within)
  ) STRICT, WITHOUT ROWID`,
  // Every list a task found, apart from the task, which outlives it
  // (ARCHITECTURE.md, Lists, "Library keeps every list a task found").  Its
  // header's facts follow its latest listing; `library_type` and
  // `first_place` are set once.
  `CREATE TABLE library_lists (
  site         TEXT NOT NULL,
  id           TEXT NOT NULL,
  kind         TEXT NOT NULL,                              -- playlist, album, channel, tab, …
  changes      INTEGER NOT NULL CHECK (changes IN (0, 1)), -- a Mix: different at each listing
  newest_first INTEGER NOT NULL CHECK (newest_first IN (0, 1)),
  total        INTEGER CHECK (total >= 0),                 -- only when the site says
  title        TEXT,
  library_type TEXT,                                       -- the type it was first delivered under
  -- The place its first placed entry took: 1, or that row's position when
  -- the listing that first placed one began later; the places below it
  -- stay reserved for rows found before that entry.
  first_place  INTEGER CHECK (first_place >= 1),
  first_listed INTEGER NOT NULL,
  PRIMARY KEY (site, id),
  FOREIGN KEY (site, id) REFERENCES library_items (site, id)
) STRICT`,
  // One place a list holds an item or a list: an item it lists twice is one
  // entry (ARCHITECTURE.md, Lists).  Its numbers (`site_number`, `date_day`
  // with `date_count`, `place`) are set once and never change; a count is
  // NULL while its day is open.  The entry that leads to its own list is
  // the list's own parts (`selfEntry`), with no position.
  `CREATE TABLE library_entries (
  id             TEXT PRIMARY KEY,
  list_site      TEXT NOT NULL,
  list_id        TEXT NOT NULL,
  leads_site     TEXT NOT NULL,
  leads_id       TEXT NOT NULL,
  is_list        INTEGER NOT NULL CHECK (is_list IN (0, 1)),
  recorded       INTEGER NOT NULL CHECK (recorded >= 1),  -- the order the list's entries were recorded in
  list_kind      TEXT,                                    -- a list entry's kind
  tab            TEXT,                                    -- a tab entry's tab
  site_number    TEXT,
  date_day       TEXT,                                    -- RFC 3339 full-date
  date_count     INTEGER CHECK (date_count >= 1),
  place          INTEGER CHECK (place >= 1),
  first_position INTEGER CHECK (first_position >= 1),     -- where the listing that recorded it put it
  last_position  INTEGER CHECK (last_position >= 1),      -- where the latest listing of it put it, at its first row there
  last_listing   TEXT,                                    -- that listing's id, as noteEntries' caller names it
  title          TEXT,
  catalog        TEXT NOT NULL DEFAULT '{}' CHECK (json_type(catalog) = 'object'),
  duration       INTEGER CHECK (duration >= 0),           -- ms
  views          INTEGER CHECK (views >= 0),
  live           TEXT,
  first_listed   INTEGER NOT NULL,
  CHECK (date_count IS NULL OR date_day IS NOT NULL),
  CHECK (place IS NULL OR is_list = 0),
  UNIQUE (list_site, list_id, leads_site, leads_id),
  UNIQUE (list_site, list_id, place),
  UNIQUE (list_site, list_id, date_day, date_count),
  UNIQUE (list_site, list_id, recorded),
  FOREIGN KEY (list_site, list_id) REFERENCES library_lists (site, id)
) STRICT`,
  `CREATE INDEX library_entries_by_leads ON library_entries (leads_site, leads_id)`,
  // The folder Library keeps for a list's own level, per library type and
  // folder choice (ARCHITECTURE.md, Lists, "Library keeps every list a task
  // found"): `names`, the folders under `folder` it was first placed at,
  // as a JSON array, set once.  A list placed under another folder choice
  // gets a row of its own.
  `CREATE TABLE library_list_folders (
  list_site    TEXT NOT NULL,
  list_id      TEXT NOT NULL,
  library_type TEXT NOT NULL,
  folder       TEXT NOT NULL,                              -- the folder choice, absolute
  names        TEXT NOT NULL CHECK (json_type(names) = 'array'),
  placed       INTEGER NOT NULL,
  PRIMARY KEY (list_site, list_id, library_type, folder),
  FOREIGN KEY (list_site, list_id) REFERENCES library_lists (site, id)
) STRICT`,
  // A list's own files, such as a show's `tvshow.nfo` and poster, in the
  // folder it keeps under that type and folder choice (ARCHITECTURE.md,
  // Library types, "A list's own files"): where Library wrote each, from
  // its volume's mount point, and the hash it wrote, so a later walk
  // rewrites in place only a file still holding it.
  `CREATE TABLE library_list_files (
  list_site    TEXT NOT NULL,
  list_id      TEXT NOT NULL,
  library_type TEXT NOT NULL,
  folder       TEXT NOT NULL,                              -- the folder choice, absolute
  name         TEXT NOT NULL,                              -- tvshow.nfo, poster.jpg, …
  volume       TEXT NOT NULL,
  path         TEXT NOT NULL,
  hash         TEXT NOT NULL,
  PRIMARY KEY (list_site, list_id, library_type, folder, name),
  FOREIGN KEY (list_site, list_id) REFERENCES library_lists (site, id)
) STRICT`,
  // A list's `.m3u`, one per list and kind (library.ts, "A list's
  // folder, its own files and its `.m3u`"): where Library wrote it, from
  // its volume's mount point, and the hash it wrote, so it rewrites in place
  // only a file still holding it.  Kept until the list's record goes.
  `CREATE TABLE library_playlists (
  list_site TEXT NOT NULL,
  list_id   TEXT NOT NULL,
  kind      TEXT NOT NULL,
  volume    TEXT NOT NULL,
  path      TEXT NOT NULL,
  stem      TEXT NOT NULL,                                 -- its name before any clash number
  hash      TEXT NOT NULL,
  PRIMARY KEY (list_site, list_id, kind),
  FOREIGN KEY (list_site, list_id) REFERENCES library_lists (site, id)
) STRICT`,
  // A list's `.m3u` of a kind that a result recorded since its last write
  // leaves to write again: marked in the transaction that records
  // the result, cleared by the write that lists it, so a crash, an offline
  // drive or a refused write leaves it for the next.  `marks` counts the
  // marks, so a write clears only what it read; `dir` and `base`: where a
  // list with no `.m3u` yet makes its first, and the folder that must exist;
  // `second`: whether that first is the list's second kind's, which takes
  // its kind in its name, as decided when it was first marked.
  `CREATE TABLE library_playlists_due (
  list_site TEXT NOT NULL,
  list_id   TEXT NOT NULL,
  kind      TEXT NOT NULL,
  marks     INTEGER NOT NULL,
  dir       TEXT,
  base      TEXT,
  second    INTEGER,
  PRIMARY KEY (list_site, list_id, kind),
  FOREIGN KEY (list_site, list_id) REFERENCES library_lists (site, id)
) STRICT`,
  // ---- Settings
  // The clients proving with the daemon's own token are one device, created
  // with the database; each paired device is another.  Its preferences are
  // its own; the active profile carries the stamp of its last change.
  `CREATE TABLE settings_devices (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  active_profile  TEXT NOT NULL,                           -- a profile's key; a device always has one
  active_at       INTEGER,                                 -- stamp of its last change
  active_device   TEXT,
  active_client   TEXT,
  theme           TEXT,
  language        TEXT,                                    -- the user's own pick, BCP 47
  locale          TEXT,                                    -- what its own app reports
  clipboard_watch INTEGER CHECK (clipboard_watch IN (0, 1)),
  close_to_tray   INTEGER CHECK (close_to_tray IN (0, 1)),
  hotkey_on       INTEGER CHECK (hotkey_on IN (0, 1)),
  hotkey          TEXT CHECK (json_valid(hotkey)),         -- {key, modifiers}
  zoom            INTEGER,                                 -- percent
  notifications   INTEGER CHECK (notifications IN (0, 1)),
  search_engine   TEXT,                                    -- Explore's search engine
  -- The active profile a removal cleared, by its key, and when, until the
  -- device picks one again or a client dismisses the notice.
  removed_profile TEXT,
  removed_at      INTEGER,
  -- The device's first start: NULL before its window first opened or on a
  -- device that predates it, 'open' while its welcome notice stands
  -- (opened at welcome_at), 'done' once it was dismissed.
  welcome         TEXT CHECK (welcome IN ('open', 'done')),
  welcome_at      INTEGER,
  revision        INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  -- Whether its person dismissed first start's offer to ask for a language
  -- Arroxy has no words for (settings.ts), which then never returns.
  language_dismissed INTEGER NOT NULL DEFAULT 0
    CHECK (language_dismissed IN (0, 1)),
  CHECK ((active_at IS NULL) = (active_client IS NULL)),
  CHECK ((removed_profile IS NULL) = (removed_at IS NULL)),
  CHECK ((welcome IS NULL) = (welcome_at IS NULL))
) STRICT`,
  // One row per setting a user set; an absent row is the shipped value.
  `CREATE TABLE settings_values (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL CHECK (json_valid(value)),
  at         INTEGER NOT NULL,
  revision   INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT`,
  // The user's layers, profiles and defaults alike: 'profile:<key>',
  // 'defaults', 'defaults:<library type>'.  A built-in profile has a row
  // only once the user wrote to it; until then its shipped order and
  // removed state apply.  `ord` is a profile's fractional order key,
  // compared as a string.  `grp` is the profile group it names, NULL for
  // the one it starts in; a key naming no group reads as NULL.
  `CREATE TABLE settings_layers (
  key        TEXT PRIMARY KEY,
  name       TEXT,
  icon       TEXT,
  ord        TEXT,
  removed    INTEGER,                                      -- when it was removed
  managed_by TEXT,
  grp        TEXT,
  revision   INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT`,
  // The profile groups: each of the user's, and a starting group once the
  // user renamed or moved it; until then its shipped name and order apply.
  // `name` NULL is a starting group's own; `ord` the groups' fractional
  // order key, compared as a string.  Which groups a client shows closed is
  // that client's, never stored here.
  `CREATE TABLE settings_groups (
  key        TEXT PRIMARY KEY,
  name       TEXT,
  ord        TEXT NOT NULL,
  managed_by TEXT,
  revision   INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT`,
  // Each layer's immutable versions of its choices, numbered from one
  // sequence across every layer, which a task's pin points into.  A
  // version is made only when the choices change.
  `CREATE TABLE settings_versions (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  layer      TEXT NOT NULL REFERENCES settings_layers (key),
  choices    TEXT NOT NULL CHECK (json_type(choices) = 'object'),
  at         INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX settings_versions_by_layer ON settings_versions (layer, seq)`,
  // A site's own settings, apart from its sign-in (settings.ts, "A site's
  // record"): the profile its links get when an add names none.  A row
  // stays once its profile is forgotten, keeping its revision.
  `CREATE TABLE settings_sites (
  site       TEXT PRIMARY KEY,
  profile    TEXT,
  revision   INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT`,
  // ---- Sites
  // Sites' wall-clock state, kept so a restart escapes no cooldown or
  // backoff (ARCHITECTURE.md, Waits, "A held step is offered again").
  // Each cooldown until it ends: it holds every step at its site on its
  // route, narrowed to one identity, one kind of request or one
  // downloader's own allowance when set.  The unique index coalesces each
  // NULL, since SQLite's UNIQUE lets NULLs repeat, so a scope has one.
  // `since` and `until` are wall-clock times; `stamp` is the core's stamp
  // time when it began, which a Try now's must be newer than.
  `CREATE TABLE sites_cooldowns (
  site       TEXT NOT NULL,
  route      TEXT NOT NULL,                                -- 'direct' or the proxy's URL
  identity   TEXT,                                         -- NULL: every identity
  request    TEXT,                                         -- NULL: every kind of request
  downloader TEXT,                                         -- NULL: every downloader
  since      INTEGER NOT NULL,
  until      INTEGER NOT NULL,
  stamp      INTEGER NOT NULL,
  blocked    INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0, 1)) -- 1: the site refused this network
) STRICT`,
  `CREATE UNIQUE INDEX sites_cooldowns_by_scope
  ON sites_cooldowns (site, route, coalesce(identity, ''), coalesce(request, ''), coalesce(downloader, ''))`,
  // Each step's own retries since it last got an answer: its backoffs in a
  // row, which pick its next wait, its reprobes, and the backoff holding
  // it, timed as a cooldown is, on the route it met it on, which alone it
  // holds.  Deleted when the step ends or a later
  // epoch of its task comes; otherwise, as for a cancelled task's, at
  // `expires`.
  `CREATE TABLE sites_retries (
  task      TEXT NOT NULL,
  epoch     INTEGER NOT NULL,
  step      TEXT NOT NULL,
  backoffs  INTEGER NOT NULL CHECK (backoffs >= 0),
  reprobes  INTEGER NOT NULL CHECK (reprobes >= 0),
  since     INTEGER,
  until     INTEGER,
  stamp     INTEGER,
  route     TEXT,
  expires   INTEGER NOT NULL,
  CHECK ((since IS NULL) = (until IS NULL) AND (since IS NULL) = (stamp IS NULL)
    AND (since IS NULL) = (route IS NULL)),
  PRIMARY KEY (task, epoch, step)
) STRICT`,
  `CREATE INDEX sites_retries_by_expiry ON sites_retries (expires)`,
  // The identity a task's steps for one item go out as once one of them
  // switched (sites.ts, "Who a step's attempt goes out as"): it stays with
  // that item's later steps and their resumes, and a step meeting an
  // identity error again switches no more.  `item` is the item's site and
  // id as JSON.  `why`, {why, tried}, is why the switch to the sign-in was
  // made and the turns before it, written with the switch, so a hold
  // recomputed after a restart says the same; NULL when nothing recorded
  // one.  A Retry's later epoch starts over; rows older than a month go at
  // start.
  `CREATE TABLE sites_identities (
  task      TEXT NOT NULL,
  epoch     INTEGER NOT NULL,
  item      TEXT NOT NULL,
  identity  TEXT NOT NULL,                                 -- 'anonymous' or 'signed_in'
  at        INTEGER NOT NULL,
  why       TEXT CHECK (why IS NULL OR json_type(why) = 'object'),
  PRIMARY KEY (task, item)
) STRICT`,
  // Each signed-in request's start within the last hour, by site: the
  // account's hourly budget, which a restart doesn't reset.
  `CREATE TABLE sites_account_starts (
  site      TEXT NOT NULL,
  at        INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX sites_account_starts_by_site ON sites_account_starts (site, at)`,
  // The thumbnail link the newest probe or listing showed for an item, by
  // the item's site and id (see docs/adr/0011-every-request-on-the-users-route.md).  Past a cap the oldest go.
  `CREATE TABLE sites_thumbnail_links (
  site      TEXT NOT NULL,
  id        TEXT NOT NULL,
  url       TEXT NOT NULL,
  at        INTEGER NOT NULL,
  PRIMARY KEY (site, id)
) STRICT`,
  `CREATE INDEX sites_thumbnail_links_by_age ON sites_thumbnail_links (at)`,
  // Each item's thumbnail in the data folder's `thumbnails` folder (see docs/adr/0011-every-request-on-the-users-route.md):
  // the link it was fetched from, its file's name, its content type, its
  // size and its revision (the bytes' SHA-256), and when it was last
  // served, a stamp: past the cache's budget the least recently served go.
  `CREATE TABLE sites_thumbnails (
  site      TEXT NOT NULL,
  id        TEXT NOT NULL,
  url       TEXT NOT NULL,
  file      TEXT NOT NULL,
  type      TEXT NOT NULL,
  size      INTEGER NOT NULL CHECK (size >= 0),
  revision  TEXT NOT NULL,
  served    INTEGER NOT NULL,
  PRIMARY KEY (site, id)
) STRICT`,
  `CREATE INDEX sites_thumbnails_by_served ON sites_thumbnails (served)`,
  // What the newest read of a followed channel's Videos tab gave, kept so
  // Following shows at once.  A cache: it holds nothing the site wouldn't
  // give again, so a migration may drop it.  `gone`: the channel read as
  // missing at its newest check.
  `CREATE TABLE sites_channel_rows (
  site     TEXT NOT NULL,
  id       TEXT NOT NULL,
  checked  INTEGER NOT NULL,
  gone     INTEGER NOT NULL DEFAULT 0 CHECK (gone IN (0, 1)),
  rows     TEXT NOT NULL CHECK (json_type(rows) = 'array'),
  PRIMARY KEY (site, id)
) STRICT`,
  `CREATE INDEX sites_channel_rows_by_check ON sites_channel_rows (checked)`,
  // ---- Sign-ins
  // Each site's sign-in as the user set it (ARCHITECTURE.md, Sign-ins): its
  // mode and when its downloads use the sign-in (`needed`, `better` or
  // `always`), NULL where the setting applies, and when its state or source last changed.  A row exists once
  // either was written or the state changed.
  `CREATE TABLE signins_sites (
  site            TEXT PRIMARY KEY,
  mode            TEXT,
  use             TEXT CHECK (use IN ('needed', 'better', 'always')),
  revision        INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  changed         INTEGER
) STRICT`,
  // Each pushing source's (Explore's) jar: every cookie it
  // pushed, for any site, as JSON, and the user agent they came with; each
  // site's sign-in reads those for its hosts.  Read only into a
  // run's copy.
  `CREATE TABLE signins_pushed (
  source     TEXT PRIMARY KEY,
  cookies    TEXT NOT NULL CHECK (json_valid(cookies)),
  user_agent TEXT,
  at         INTEGER NOT NULL
) STRICT`,
  // A site whose sign-in was removed or turned Off while Explore held its
  // cookies: Explore's pushes keep none for it until one carries none, so
  // its next push can't bring the sign-in back before Explore clears it.
  `CREATE TABLE signins_cleared (
  site       TEXT NOT NULL,
  source     TEXT NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (site, source)
) STRICT`,
  // The cookies of each source a site signed out, by their hash: they stay
  // expired, and any others from that source work.
  `CREATE TABLE signins_expired (
  site       TEXT NOT NULL,
  source     TEXT NOT NULL,
  hash       TEXT NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (site, source)
) STRICT`,
  // ---- Host
  // Each process the spawner started, with its scope, so what a crashed
  // daemon left is killed at start while its start time and image match
  // (spawner.ts).
  `CREATE TABLE host_processes (
  pid        INTEGER NOT NULL,
  started_at TEXT NOT NULL,                                -- '<ms>..<ms>': the daemon's clock just before and after the spawn
  image      TEXT NOT NULL,
  scope      TEXT NOT NULL,                                -- '<module>:<step>', such as 'sites:t_1.1.fetch'
  PRIMARY KEY (pid, started_at)
) STRICT`,
  // Each volume Host has seen mounted, under a key of its own, with what it
  // matches a mounted filesystem by, and the lower name limit a
  // failure taught it.
  `CREATE TABLE host_volumes (
  key        TEXT PRIMARY KEY,                             -- 'v_<n>'
  fs_id      TEXT,                                         -- macOS's VolumeUUID, Linux's '<uuid>[:<root>]', Windows' volume serial; a clone shares one
  share      TEXT,                                         -- a network mount's '<server><path>'
  mount      TEXT NOT NULL,                                -- where it was last seen mounted
  name_limit INTEGER CHECK (name_limit IS NULL OR name_limit >= 1), -- bytes per name
  seen_at    INTEGER NOT NULL
) STRICT`,
  // Every folder a volume was seen mounted at, and the volume last seen
  // there: a folder under one with nothing mounted there now follows that
  // volume to where it is mounted, and is offline while it isn't.
  `CREATE TABLE host_mount_points (
  point   TEXT PRIMARY KEY,
  volume  TEXT NOT NULL,                                   -- host_volumes.key
  seen_at INTEGER NOT NULL
) STRICT`,
  // The UTC days of the first and the last heartbeat (reports.ts).
  // A database that never sent one starts its install's age at its first;
  // a first day unknown while a last day is set reads as of unknown age
  // (`existing`).  The upgrade from old Arroxy writes both from its
  // heartbeat history, a last day alone when it lacks the first, and with
  // no day known a made-up last day, the one before the database's
  // creation, so an upgrade never reports as a new install (host.ts,
  // `seedUpgrade`).
  // `told_version`: the version whose What's new a client last dismissed;
  // NULL until a version first reads it, which takes its own, so a new
  // install tells none; the upgrade sets Host's `PREDECESSOR`.  The core
  // record's `updated` notice stands while it isn't the running version.
  // `upgrade`: the import's report and old Arroxy's download
  // folders, NULL on a new install.  `update_dismissed`: the newer version
  // whose `update_available` notice a client dismissed; a still newer one
  // is offered again.  `first_start`: 1 while the core's own first start is
  // open, from a database's creation until any device's `welcome` notice is
  // dismissed, then 2: a device that comes later still has its own first
  // start.
  `CREATE TABLE host_heartbeat (
  one              INTEGER PRIMARY KEY CHECK (one = 1),
  first_day        TEXT,                                   -- 'YYYY-MM-DD'
  last_day         TEXT,                                   -- 'YYYY-MM-DD'
  told_version     TEXT,
  upgrade          TEXT,                                   -- JSON, written once
  update_dismissed TEXT,
  first_start      INTEGER NOT NULL DEFAULT 1 CHECK (first_start IN (1, 2)),
  -- When a client first answered two of the core's own first-start
  -- questions (first-start.ts, \`coreQuestions\`), which their values can't
  -- tell, since each stands for a default: where downloads go, NULL until a
  -- write of the defaults' folder or Keep sorted by kind; whether a login
  -- starts Arroxy, NULL until a write of \`start_at_login\`.
  first_start_folder INTEGER,
  first_start_login  INTEGER
) STRICT`,
  `INSERT INTO host_heartbeat (one) VALUES (1)`,
  // Asks' state (asks.ts), one row: `finished`, the finished downloads
  // counted; `feedback_answered`, the last feedback milestone answered;
  // `star_answered`, the last star milestone answered (0, 25 or 250);
  // `starred`, 1 once the person pressed Star on GitHub, which ends star
  // asks for good; `answered_finished`, the `finished` count when either ask
  // was last answered, so the star ask waits for a download finished after it.
  `CREATE TABLE asks (
  one               INTEGER PRIMARY KEY CHECK (one = 1),
  finished          INTEGER NOT NULL DEFAULT 0,
  feedback_answered INTEGER NOT NULL DEFAULT 0,
  star_answered     INTEGER NOT NULL DEFAULT 0,
  starred           INTEGER NOT NULL DEFAULT 0,
  answered_finished INTEGER NOT NULL DEFAULT 0
) STRICT`,
  `INSERT INTO asks (one) VALUES (1)`,
  // The contact the last feedback report carried, which the next form opens
  // with; NULL when that report had none.
  `CREATE TABLE feedback_contact (
  one     INTEGER PRIMARY KEY CHECK (one = 1),
  contact TEXT
) STRICT`,
  `INSERT INTO feedback_contact (one) VALUES (1)`,
  // The votes this core sent to Arroxy's maintainers through its feedback
  // address (feedback.ts), so every client shows them as sent: a coming
  // feature by its id, a language by its language and script.  `at` is
  // when it went; they read in the order they were kept.
  `CREATE TABLE feedback_votes (
    kind TEXT NOT NULL CHECK (kind IN ('feature', 'language')),
    id TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (kind, id)
  ) STRICT`,
  // Each downloader's answers counted by UTC day, for the day's usage
  // report (reports.ts): the site, the downloader and its tool version,
  // the identity it went out as, and its answer, `ok` or why it couldn't.
  `CREATE TABLE host_answers (
  day        TEXT NOT NULL,                                -- 'YYYY-MM-DD'
  site       TEXT NOT NULL,
  downloader TEXT NOT NULL,
  version    TEXT NOT NULL,
  app        TEXT NOT NULL,                                -- Arroxy's version that counted it
  identity   TEXT NOT NULL,                                -- 'anonymous' or 'signed_in'
  answer     TEXT NOT NULL,
  count      INTEGER NOT NULL CHECK (count >= 1),
  PRIMARY KEY (day, site, downloader, version, app, identity, answer)
) STRICT`,
  // Setup reports the collector hasn't taken yet, as their query strings.
  `CREATE TABLE host_reports (
  id    INTEGER PRIMARY KEY,
  at    INTEGER NOT NULL,                                  -- when it was made
  query TEXT NOT NULL
) STRICT`,
];
