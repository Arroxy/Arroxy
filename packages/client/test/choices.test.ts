// The editor's groups every client lists: no choice a profile holds goes
// without a row, so a pick's reason never names a choice no screen sets.
import { profileFields } from "@arroxy/contract/choices";
import { expect, it } from "vitest";
import { choiceGroups, quickSettings } from "../src/choices.ts";
import en from "../src/locales/en.json" with { type: "json" };

const listed = choiceGroups.flatMap((g) => g.keys as ReadonlyArray<string>);

it("lists every choice a profile holds in exactly one group", () => {
  const counts = Object.keys(profileFields).map((k) => [k, listed.filter((l) => l === k).length]);
  expect(counts.filter(([, n]) => n !== 1)).toEqual([]);
});

it("splits picture, sound and file types into their own groups, each row under its users' name", () => {
  const group = (id: string) => choiceGroups.find((g) => g.id === id)?.keys;
  const name = (k: string) =>
    k.split(".").reduce<unknown>((o, p) => (o as Record<string, unknown>)?.[p], en.value.ChoiceKey);
  expect(choiceGroups.map((g) => g.id)).not.toContain("formats");
  expect(group("picture")?.map(name)).toEqual([
    "Highest frame rate",
    "HDR",
    "Video codec",
    "Convert when the site doesn't have it",
    "Conversion quality",
    "Conversion speed",
    "AI-upscaled pictures",
  ]);
  expect(group("sound")?.map(name)).toEqual([
    "Sound quality",
    "Sound channels",
    "Bitrate when converting",
  ]);
  expect(group("fileTypes")?.map(name)).toEqual([
    "Video file type",
    "Audio file type",
    "Image file type",
    "Document file type",
  ]);
  expect(quickSettings.map(name)).toEqual([
    "What to download",
    "Highest quality",
    "Subtitle languages",
    "Folder",
  ]);
});
