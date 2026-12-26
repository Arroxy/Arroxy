// Each folder picked in the Flatpak's dialog as a volume of its own
// (documents.ts).  All were on one, the document portal's mount, with paths
// from there: `<document>/<name>/…`.  Moved here at once, not as each is met: a
// folder on two volumes would let one result take another's file.

// Where in `p` its folder ends: `<document>/<name>`.
const start = (p: string) =>
  `substr(${p}, 1, instr(${p}, '/') + instr(substr(${p}, instr(${p}, '/') + 1) || '/', '/') - 1)`;
// A delivery's work folder, in its request.
const REQUEST = "CASE WHEN json_valid(request) THEN request END";
const WORK = [
  "library_delivering",
  `${REQUEST} ->> '$.work.volume'`,
  `${REQUEST} ->> '$.work.within'`,
] as const;
// What names a file on a volume: a table, its volume's column and its paths'.
// A file picked alone is a document with no folder, and stays, and so does a
// path out of the portal's mount and back, which older versions wrote for a
// folder reached by a link: the next start's search mends it, on that mount.
const FILES = [
  ["library_files", "volume", "path"],
  ["library_results", "volume", "stem"],
  ["library_making", "stem_volume", "stem"],
  ["library_making_files", "volume", "dest", "source", "was"],
  ["library_replacing", "volume", "dest", "source", "old", "aside"],
  ["library_list_files", "volume", "path"],
  ["library_playlists", "volume", "path"],
  ["tasks_work_folders", "volume", "path"],
] as const;
// Where a work folder was being renamed to (moved-work.ts), a path on its own
// volume.  Another picked folder's goes: the portal renames nothing from one
// document to another, so the files are still where they were.
const TO = "moving ->> '$.to'";
// What names a folder, which may be the picked one itself.
const FOLDERS = [
  ["library_results", "root_volume", "root"],
  ["library_nearby", "from_volume", "from_within", "except_within"],
  ["library_nearby", "to_volume", "to_within"],
] as const;
const find = (
  shape: string,
  [table, volume, path]: readonly [string, string, string, ...unknown[]],
) =>
  `INSERT OR IGNORE INTO picked_folders (portal, start)
  SELECT ${volume}, ${start(path)} FROM ${table} WHERE ${path} GLOB '${shape}' AND ${path} NOT GLOB '../*'
    AND ${volume} IN (SELECT key FROM host_volumes
      WHERE mount = '/run/flatpak/doc' OR mount GLOB '/run/user/*/doc')`;
// A row whose new place another has stays where it was.
const move = ([table, volume, path, ...more]: readonly [string, string, string, ...string[]]) =>
  `UPDATE OR IGNORE ${table} SET ${[path, ...more]
    .map(
      (p) =>
        `${p} = CASE WHEN ${start(p)} = f.start THEN substr(${p}, length(f.start) + 2) ELSE ${p} END`,
    )
    .join(", ")}, ${volume} = f.key
  FROM picked_folders f WHERE f.portal = ${table}.${volume} AND f.start = ${start(path)}`;

export const pickedFolders: ReadonlyArray<string> = [
  `CREATE TABLE picked_folders (portal TEXT NOT NULL, start TEXT NOT NULL, key TEXT,
  PRIMARY KEY (portal, start)) STRICT`,
  ...[...FILES, WORK].map((t) => find("*/*/*", t)),
  ...FOLDERS.map((t) => find("*/*", t)),
  `UPDATE picked_folders SET key = 'v_' || (rowid +
  (SELECT max(CAST(substr(key, 3) AS INTEGER)) FROM host_volumes))`,
  `INSERT INTO host_volumes (key, mount, name_limit, seen_at)
  SELECT f.key, v.mount || '/' || f.start, v.name_limit, v.seen_at
  FROM picked_folders f JOIN host_volumes v ON v.key = f.portal`,
  `INSERT OR REPLACE INTO host_mount_points (point, volume, seen_at)
  SELECT v.mount, v.key, v.seen_at FROM picked_folders f JOIN host_volumes v ON v.key = f.key`,
  ...FILES.map(move),
  `UPDATE tasks_work_folders SET moving = CASE WHEN ${start(TO)} = f.start
    THEN json_set(moving, '$.to', substr(${TO}, length(f.start) + 2))
    ELSE json_remove(moving, '$.to') END
  FROM picked_folders f WHERE f.key = tasks_work_folders.volume AND ${TO} IS NOT NULL`,
  `UPDATE library_delivering SET request = json_set(request, '$.work.volume', f.key,
    '$.work.within', substr(${WORK[2]}, length(f.start) + 2))
  FROM picked_folders f WHERE f.portal = ${WORK[1]} AND f.start = ${start(WORK[2])}`,
  ...FOLDERS.map(move),
  "DROP TABLE picked_folders",
];
