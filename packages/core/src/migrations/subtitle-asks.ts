// Getting subtitles for a finished download (tasks.ts, "A result's own
// task").  `languages`: those asked for that its site has none in, a list,
// where the reason is `no_language`.  `not_sent`: those it has that
// didn't come, a list, beside whatever else the reason tells of.
export const subtitleAsks: ReadonlyArray<string> = [
  `ALTER TABLE library_transcript_checks ADD COLUMN languages TEXT
    CHECK (languages IS NULL OR json_type(languages) = 'array')`,
  `ALTER TABLE library_transcript_checks ADD COLUMN not_sent TEXT
    CHECK (not_sent IS NULL OR json_type(not_sent) = 'array')`,
];
