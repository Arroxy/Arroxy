// A YouTube hashtag's page was recorded as a search until searches began to
// keep their top result alone; it is a playlist (sites.ts, `youtubeNames`),
// in Library's record of it, in what its task's look-up found, and in a
// listing under way, which goes on from the header it saved.  Text damaged on
// its drive, which SQLite would refuse to read as JSON, stays as it is.
//
// What a search found is the person's own and never held by the search
// (shown.ts, `hold`), so what the searches before it kept becomes that.  Where
// each item shows is worked out after every migration (standing.ts, `due`).
import { saidIn } from "./damaged-words.ts";

export const searches: ReadonlyArray<string> = [
  `UPDATE library_lists SET kind = 'playlist'
    WHERE site = 'youtube' AND id LIKE 'hashtag/%' AND kind = 'search'`,
  `UPDATE tasks_offers SET offer = json_set(offer, '$.list.kind', 'playlist')
    WHERE task IN (SELECT id FROM tasks_tasks
        WHERE item_site = 'youtube' AND item_id LIKE 'hashtag/%')
      AND ${saidIn("offer", "$.list.kind")} = 'search'`,
  `UPDATE tasks_walked SET data = json_set(data, '$.header.kind', 'playlist')
    WHERE row = 'list' AND list_site = 'youtube' AND list_id LIKE 'hashtag/%'
      AND ${saidIn("data", "$.header.kind")} = 'search'`,
  // X's and Bluesky's searches were recorded as galleries.
  `UPDATE library_lists SET kind = 'search'
    WHERE site IN ('x', 'bluesky') AND kind = 'gallery' AND id LIKE 'search?%'`,
  `UPDATE library_items SET came = 'added', came_at = found.at
  FROM (
    SELECT h.site, h.id, min(h.since) AS at FROM library_holds h
      JOIN library_lists l ON l.site = h.list_site AND l.id = h.list_id
    WHERE l.kind = 'search' GROUP BY h.site, h.id
  ) AS found
  WHERE library_items.site = found.site AND library_items.id = found.id
    AND (library_items.came IS NULL OR library_items.came = 'unknown')`,
  `DELETE FROM library_holds WHERE (list_site, list_id) IN (
    SELECT site, id FROM library_lists WHERE kind = 'search')`,
  // The search a device's typed words go to (DeviceW's `searchOn`); NULL is
  // the one Arroxy ships.
  `ALTER TABLE settings_devices ADD COLUMN search_on TEXT`,
];
