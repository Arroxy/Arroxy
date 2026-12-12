// The kind's rule of which choices can act (kindUses.ts) and the planner's
// `actsOn` read the same table, so a profile's editor narrowed to a kind
// never hides a choice the plan would act on.

import { describe, expect, it } from "@effect/vitest";
import { choiceMessages } from "@arroxy/contract/values";
import { madeKinds, partKindsOf, uses } from "../src/kindUses.ts";
import { type Acts, actsOn } from "../src/planner.ts";

const keys = Object.keys(choiceMessages);
// An offer and switches that let every choice act that any offer could.
const everything = (kind: (typeof madeKinds)[number]): Acts => ({
  section: true,
  sponsorBlock: true,
  sponsorBlockOn: true,
  sponsorBlockCuts: true,
  subtitleFiles: true,
  embedSubtitles: true,
  exactTracks: false,
  subtitles: true,
  convertible: true,
  converting: true,
  embedCover: true,
  chapters: true,
  splitting: true,
  takes: partKindsOf[kind],
});
// An offer with nothing of any: no section, no chapters, every switch off.
const nothing = (kind: (typeof madeKinds)[number]): Acts => ({
  ...everything(kind),
  section: false,
  sponsorBlock: false,
  sponsorBlockOn: false,
  sponsorBlockCuts: false,
  subtitleFiles: false,
  embedSubtitles: false,
  subtitles: false,
  convertible: false,
  converting: false,
  embedCover: false,
  chapters: false,
  splitting: false,
});

describe("the choices an explicit kind uses", () => {
  it.each(madeKinds)(
    "%s: the plan acts on exactly the choices it lists when the offer gives every switch, and on none outside them whatever the offer gives",
    (kind) => {
      const listed = new Set(uses(kind, keys));
      for (const key of keys) {
        expect(actsOn(key, kind, everything(kind)), `${key} under a full offer`).toBe(
          listed.has(key),
        );
        // Under a bare offer a choice acts only if the kind itself makes it act.
        expect(actsOn(key, kind, nothing(kind)) && !listed.has(key), `${key} under none`).toBe(
          false,
        );
      }
    },
  );

  it("lists what a user would expect of each kind: sound's choices for audio, the picture's for video, neither for documents", () => {
    const has = (kind: (typeof madeKinds)[number], key: string) => uses(kind, keys).includes(key);
    expect(has("audio", "quality.sound")).toBe(true);
    expect(has("audio", "quality.height")).toBe(false);
    expect(has("video", "quality.height")).toBe(true);
    expect(has("video", "quality.sound")).toBe(true);
    expect(has("documents", "quality.height")).toBe(false);
    expect(has("documents", "quality.sound")).toBe(false);
    expect(has("documents", "container.documents")).toBe(true);
    expect(has("documents", "folder")).toBe(true);
  });
});
