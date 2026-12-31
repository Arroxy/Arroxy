// `alone`: 1 where the entry was taken as a link added by itself is (lists.ts,
// `takenAlone`), kept with its decision, since its list may take more later or
// be removed.  Of those kept before, a pasted post's own and a search's only
// one are, so a Retry of one doesn't fail for its language.
export const alone: ReadonlyArray<string> = [
  `ALTER TABLE tasks_decisions ADD COLUMN alone INTEGER NOT NULL DEFAULT 0 CHECK (alone IN (0, 1))`,
  `UPDATE tasks_decisions SET alone = 1
    WHERE decision = 'kept' AND is_list = 0 AND via = '' AND (
      (list_site, list_id) IN (SELECT site, id FROM library_lists WHERE kind = 'post')
      OR (add_key, list_site, list_id) IN (
        SELECT d.add_key, d.list_site, d.list_id FROM tasks_decisions d
          JOIN library_lists l ON l.site = d.list_site AND l.id = d.list_id
        WHERE l.kind = 'search' AND d.decision = 'kept' AND d.is_list = 0 AND d.via = ''
        GROUP BY d.add_key, d.list_site, d.list_id HAVING count(*) = 1))`,
];
