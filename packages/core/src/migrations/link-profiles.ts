// The lines that pick a link's profile by themselves (link-profiles.ts).  A
// database a person already used keeps giving each link what it gave: its
// lines start off, and Arroxy offers them.  A new one has no device yet when
// it gets here (`seed`, db.ts), so it starts with what Arroxy ships.

export const linkProfiles: ReadonlyArray<string> = [
  // The line a task's profile came by, where a line gave it one of its own
  // (`profile_site` 1); NULL for its site's.
  "ALTER TABLE tasks_tasks ADD COLUMN profile_line TEXT",
  // 1 for a clip without sound, taken as it is by a profile that makes video.
  "ALTER TABLE tasks_tasks ADD COLUMN silent_clip INTEGER NOT NULL DEFAULT 0 CHECK (silent_clip IN (0, 1))",
  // 1 while the site keeps its profile but its links go by the next line.
  "ALTER TABLE settings_sites ADD COLUMN off INTEGER NOT NULL DEFAULT 0 CHECK (off IN (0, 1))",
  // 1 while every link of the device gets its profile, whatever the lines say.
  "ALTER TABLE settings_devices ADD COLUMN one_profile INTEGER CHECK (one_profile IN (0, 1))",
  // When the lines were first offered (settings.ts, `linesStart`): NULL for a
  // person who has them from the first day, whose unset lines read as Arroxy
  // ships them; else they read as off.  1 once the offer got a Not now.
  "ALTER TABLE host_heartbeat ADD COLUMN lines_offered_at INTEGER",
  "ALTER TABLE host_heartbeat ADD COLUMN lines_declined INTEGER NOT NULL DEFAULT 0 CHECK (lines_declined IN (0, 1))",
  `UPDATE host_heartbeat SET lines_offered_at = (SELECT last_stamp FROM core_clock)
   WHERE EXISTS (SELECT 1 FROM settings_devices)`,
  // YouTube's profile was YouTube Music's too, which now has its own.
  `INSERT INTO settings_sites (site, profile, revision)
   SELECT 'music.youtube.com', profile, 1 FROM settings_sites
   WHERE site = 'youtube' AND profile IS NOT NULL
   ON CONFLICT (site) DO NOTHING`,
];
