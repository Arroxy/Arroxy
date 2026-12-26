// What a look at every task's offer asks of it: the link and the title a
// search and the order by name read, who made it, and whether its link is a
// file's own.  The index holds them all, worked out by SQLite as an offer is
// stored, so an order over thousands of downloads reads none of their offers,
// tens of KB each.  Text damaged on its drive, which SQLite would refuse to
// read as JSON, says nothing.  No columns: adding one to a table with a CHECK
// makes SQLite check every row again, and fail on such a text.
//
// The query below says each word just as the index does, or SQLite reads every
// offer again without a word, so both are fixed once released: another word
// is another migration's index, with a query of its own.
const said = (value: string) => `CASE WHEN json_valid(offer) THEN ${value} END`;
const words = {
  link: said("offer ->> '$.link'"),
  title: said("offer ->> '$.catalog.title'"),
  artist: said("offer ->> '$.catalog.artist'"),
  uploader: said("offer ->> '$.catalog.uploader'"),
  file: said("json_type(offer, '$.file') IS NOT NULL"),
};

/** A row of what the index holds. */
export interface OfferWords {
  readonly task: string;
  readonly link: string | null;
  readonly title: string | null;
  readonly artist: string | null;
  readonly uploader: string | null;
  readonly file: number | null;
}
/** The words of these tasks' offers (SQL, a JSON list of ids its parameter), read from the index alone. */
export const wordsOfOffers = `SELECT task, ${Object.entries(words)
  .map(([name, value]) => `${value} AS ${name}`)
  .join(", ")} FROM tasks_offers INDEXED BY tasks_offers_words
  WHERE task IN (SELECT value FROM json_each(?))`;

export const offersWords: ReadonlyArray<string> = [
  `CREATE INDEX tasks_offers_words ON tasks_offers (task, ${Object.values(words).join(", ")})`,
];
