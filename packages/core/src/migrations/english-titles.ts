// The title a list gave an entry in English, while `title` holds its translation
// for the person's language (library.ts, `noteEntries`); NULL where none does.
export const englishTitles: ReadonlyArray<string> = [
  `ALTER TABLE library_entries ADD COLUMN english_title TEXT`,
];
