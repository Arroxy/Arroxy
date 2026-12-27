// What a result's site says of its item, kept for a search over what
// downloads say (transcripts.ts): each line one line of `text`, as a
// transcript's, indexed whole by an external-content FTS5 table whose only
// writers are the triggers.
export const descriptions: ReadonlyArray<string> = [
  `CREATE TABLE library_descriptions (
    id INTEGER PRIMARY KEY,
    result TEXT NOT NULL UNIQUE REFERENCES library_results (id) ON DELETE CASCADE,
    text TEXT NOT NULL
  ) STRICT`,
  `CREATE VIRTUAL TABLE library_described USING fts5(
    text,
    content = 'library_descriptions', content_rowid = 'id',
    tokenize = "unicode61 remove_diacritics 2 categories 'L* N* Co Mn Mc'"
  )`,
  `CREATE TRIGGER library_descriptions_indexed AFTER INSERT ON library_descriptions BEGIN
    INSERT INTO library_described (rowid, text) VALUES (new.id, new.text);
  END`,
  `CREATE TRIGGER library_descriptions_unindexed AFTER DELETE ON library_descriptions BEGIN
    INSERT INTO library_described (library_described, rowid, text) VALUES ('delete', old.id, old.text);
  END`,
  `CREATE TRIGGER library_descriptions_fixed BEFORE UPDATE OF text ON library_descriptions BEGIN
    SELECT raise(ABORT, 'a description is replaced, never edited');
  END`,
];
