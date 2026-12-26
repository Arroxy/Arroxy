// Getting subtitles for a finished download (tasks.ts, "A result's own
// task").  `languages`: those asked for that its site has none in, a list,
// where the reason is `no_language`.
export const subtitleAsks: ReadonlyArray<string> = [
  `ALTER TABLE library_transcript_checks ADD COLUMN languages TEXT
    CHECK (languages IS NULL OR json_type(languages) = 'array')`,
];
