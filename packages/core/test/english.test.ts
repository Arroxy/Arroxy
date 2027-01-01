// The core's English (english.ts): what a client that doesn't know a code,
// and an agent reading a record, reads.

import { expect, it } from "vitest";
import * as codes from "@arroxy/contract/codes";
import { phraseFor } from "@arroxy/contract/codec";
import { english } from "../src/english.ts";

const { actions, failures, holds, inactive, notices, reasons, skips } = codes;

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
  [{ site: "youtube", cap: false, hour: true }, "This hour's requests to YouTube are used up"],
])(
  "the core's English words a site's pacing wait as the client catalog's English does: %o",
  (params, said) => {
    expect(english(holds.pacing, params)).toBe(said);
  },
);

// Bug: one download read "1 downloads stop and resume".
it.each([
  [codes.ifStopped.running, 1, "1 download stops and resumes at the next start"],
  [codes.ifStopped.running, 3, "3 downloads stop and resume at the next start"],
  [codes.ifStopped.running, 0, "0 downloads stop and resume at the next start"],
  [notices.sites_refused, 1, "1 entry is at a site Arroxy doesn't download from"],
  [notices.sites_refused, 2, "2 entries are at sites Arroxy doesn't download from"],
])("the core's English agrees with a message's count: %s %i", (entry, count, said) => {
  expect(english(entry, { count })).toBe(said);
});

// A param's value reads as its message's own words for it, else as its
// enum's phrases (contract codec.ts, `enumOf`), else as itself: an enum's
// messages describe its values for a list, and read wrong in a message.
it("the core's English puts in a value's words: its message's own, else its enum's, else the value itself", () => {
  expect(english(skips.no_part_format, { reason: "no_index" })).toBe(
    "Nothing here can be fetched in part: the site serves it as one file that can't be cut while downloading",
  );
  expect(english(notices.picture_converted, { to: "hevc", from: "vp9" })).toBe(
    "Converted the picture to H.265 (HEVC): the site serves this video only as VP9",
  );
  expect(english(holds.slot, { resource: "network" })).toBe("Waiting for a free download slot");
  expect(english(actions.rework, { output: "media" })).toBe("Make the download again");
  expect(english(failures.wrong_kind, { kind: "audio" })).toBe("The item has no sound part");
  expect(english(inactive.not_for_kind, { kind: "audio" })).toBe("Not used for audio only");
  expect(english(inactive.replaced, { choice: "quality.height" })).toBe(
    "Replaced by quality.height",
  );
  expect(english(reasons.layer, { layer: "type_defaults" })).toBe(
    "Set in your defaults for this library type",
  );
  expect(english(actions.download_list, { kind: "uploads" })).toBe("Download the channel");
});

it("every message that puts in one of an enum's values has words for each, so none shows a key, but a choice, which reads as the name it is set by", () => {
  type Param = {
    readonly ast?: {
      readonly annotations?: {
        readonly identifier?: string;
        readonly "x-values"?: { readonly [value: string]: string };
      };
    };
  };
  type Entry = {
    readonly message?: unknown;
    readonly params?: { readonly [param: string]: Param };
    readonly phrases?: { readonly [param: string]: { readonly [value: string]: string } };
  };
  let checked = 0;
  const bare = Object.entries(codes).flatMap(([table, entries]) =>
    Object.entries((entries ?? {}) as { readonly [code: string]: Entry }).flatMap(([code, e]) =>
      typeof e?.message !== "string" || e.params === undefined
        ? []
        : Object.entries(e.params).flatMap(([param, schema]) => {
            const { identifier, "x-values": values } = schema?.ast?.annotations ?? {};
            // A pause's words are the core's own, by whose pause it is.
            if (
              values === undefined ||
              identifier === "ChoiceKey" ||
              identifier === "PausedBy" ||
              !(e.message as string).includes(`{${param}}`)
            )
              return [];
            checked++;
            return Object.keys(values)
              .filter((v) => (e.phrases?.[param]?.[v] ?? phraseFor(schema, v)) === undefined)
              .map((v) => `${table}.${code} {${param}}: ${v}`);
          }),
    ),
  );
  expect(checked).toBeGreaterThan(0);
  expect(bare).toEqual([]);
});
