// The places of the files of a list's posts that hold several (tasks.ts,
// `turnOrderOf`): an earlier core gave each the place its number in the post has
// in the list, so a late post's files went with the list's first posts.  Each
// gets the one it would get now, so a list half downloaded goes on in its order,
// with the files it finds from here on.  Nothing but the order changes.  The
// entries of a list such a file turned out to be stay where they are, as do the
// files of a post found only as its entry was looked up.
//
// `d`: how such a file was decided; `p`: the entry that led to its post.  Only a
// place made the old way moves, 2048 apart on either side of its link's middle,
// and a Reversed list's, below it, stays Reversed.
const LINK = 4294967296;
const middle = `(t.turn_order / ${LINK} * ${LINK} + ${LINK / 2})`;
export const postTurns: ReadonlyArray<string> = [
  `UPDATE tasks_tasks SET turn_order = found.place
  FROM (
    SELECT t.id, ${middle} + iif(t.turn_order < ${middle}, -1, 1) * p.position * 2048
      + 1024 + min(d.position, 1023) AS place
    FROM library_lists l
      JOIN tasks_decisions d ON d.list_site = l.site AND d.list_id = l.id
      JOIN tasks_decisions p ON p.add_key = d.add_key AND p.entry = d.via
      JOIN tasks_tasks t ON t.id = d.task
    WHERE l.kind = 'post' AND d.via <> '' AND d.position > 0
      AND abs(t.turn_order - ${middle}) = d.position * 2048
  ) AS found
  WHERE tasks_tasks.id = found.id`,
];
