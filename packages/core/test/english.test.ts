// The core's English (english.ts): what a client that doesn't know a code,
// and an agent reading a record, reads.

import { expect, it } from "vitest";
import { actions, holds, notices } from "@arroxy/contract/codes";
import { english } from "../src/english.ts";

it.each([
  // The client catalog's English (`action.rework`, `make_extra`, `drop_extra`).
  ["rework", "media", actions.rework.message, "Make the download again"],
  ["make_extra", "subtitles", actions.make_extra.message, "Make the subtitles"],
  ["drop_extra", "thumbnail", actions.drop_extra.message, "Don't make the thumbnail"],
  // A notice about a plural output reads as English, its first word a capital.
  ["extra_not_made", "subtitles", notices.extra_not_made.message, "Didn't make the subtitles"],
  [
    "rework_not_made",
    "subtitles",
    notices.rework_not_made.message,
    "Didn't make the subtitles again",
  ],
  [
    "output_missing",
    "list_files",
    notices.output_missing.message,
    "Made the list's own files again: not found where it was",
  ],
])(
  "the core's English names an output as a sentence does, never by its code: %s of %s",
  (_code, output, message, said) => {
    expect(english(message, { output })).toBe(said);
  },
);

// Bug: a download the site's request cap held read "Spacing requests to
// YouTube" to an agent too, which reads as seconds.
it.each([
  [{ site: "youtube", cap: true }, "Waiting for another download from YouTube to finish"],
  [{ site: "youtube", cap: false }, "Spacing requests to YouTube"],
])(
  "the core's English words a site's pacing wait as the client catalog's English does: %o",
  (params, said) => {
    expect(english(holds.pacing.message, params)).toBe(said);
  },
);
