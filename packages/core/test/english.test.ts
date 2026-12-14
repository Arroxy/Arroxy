// The core's English (english.ts): what a client that doesn't know a code,
// and an agent reading a record, reads.

import { expect, it } from "vitest";
import { actions, holds, notices, skips } from "@arroxy/contract/codes";
import { english } from "../src/english.ts";

it.each([
  // The client catalog's English (`action.rework`, `make_extra`, `drop_extra`).
  ["rework", "media", actions.rework, "Make the download again"],
  ["make_extra", "subtitles", actions.make_extra, "Make the subtitles"],
  ["drop_extra", "thumbnail", actions.drop_extra, "Don't make the thumbnail"],
  // A notice about a plural output reads as English, its first word a capital.
  ["extra_not_made", "subtitles", notices.extra_not_made, "Didn't make the subtitles"],
  ["rework_not_made", "subtitles", notices.rework_not_made, "Didn't make the subtitles again"],
  [
    "output_missing",
    "list_files",
    notices.output_missing,
    "Made the list's own files again: not found where it was",
  ],
])(
  "the core's English names an output as a sentence does, never by its code: %s of %s",
  (_code, output, entry, said) => {
    expect(english(entry, { output })).toBe(said);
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
    expect(english(holds.pacing, params)).toBe(said);
  },
);

// A param whose value is one of a `phrasesOf` enum's reads as that
// value's message, written to stand there; any other enum's message
// describes its value for a list, so the value itself stays.
it("the core's English puts in a phrase enum's message for its value, and keeps any other enum's value", () => {
  expect(english(skips.no_part_format, { reason: "no_index" })).toBe(
    "Nothing here can be fetched in part: the site serves it as one file that can't be cut while downloading",
  );
  expect(english(notices.picture_converted, { to: "hevc", from: "vp9" })).toBe(
    "Converted the picture to H.265 (HEVC): the site serves this video only as VP9",
  );
  expect(english(holds.slot, { resource: "network" })).toBe("Waiting for a free network slot");
});
