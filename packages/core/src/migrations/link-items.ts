// The item each pasted link names, so that a change of that item finds the
// look-ups of it (tasks.ts, `lookUpsOf`) without reading every link that waits.
//
// `link_item`: `["site","id"]`; '' for a link that names none; NULL where
// nobody noted it, as on a task an older core made or an old Arroxy's download:
// a look-up's is then read each time, while no probe has keyed it.  Written
// once, with the link, by the rules the core that made the task had.  A later
// core's rules may read that link otherwise.  Then a change may miss the
// look-up, whose buttons stay as they were, but none is found wrongly, since
// what is found is read again; and only while the look-up asks, a failed one's
// Retry included: a Download, an answer or a removal ends it.  An add of that
// item may miss it too, while it waits on its probe (tasks.ts, `unendedOf`).
export const linkItems: ReadonlyArray<string> = [
  "ALTER TABLE tasks_tasks ADD COLUMN link_item TEXT",
  // One keyed too: a link naming a video and its list is keyed as the list,
  // and its look-up still says whether the video is in Downloads.
  `CREATE INDEX tasks_tasks_by_link_item ON tasks_tasks (link_item)
   WHERE link_item <> '' AND input_index IS NOT NULL AND covered IS NULL
     AND (ended IS NULL OR end_state = 'failed')`,
  "DROP INDEX tasks_tasks_unkeyed_by_add",
  `CREATE INDEX tasks_tasks_unread_by_add ON tasks_tasks (add_key)
   WHERE link_item IS NULL AND item_site IS NULL AND input_index IS NOT NULL AND covered IS NULL
     AND (ended IS NULL OR end_state = 'failed')`,
];
