// A place as a person types it and as the core stores it.
import { expect, it } from "vitest";
import { Schema } from "effect";
import { Folder, folderTyped, isPlace, parsePlace } from "../src/base.ts";

it("reads a place typed with either separator, in any case, and with separators at the end, and says it as the core stores it", () => {
  expect(parsePlace("Videos\\Talks/2024")).toEqual({ place: "videos", under: ["Talks", "2024"] });
  expect(folderTyped("Videos\\Talks")).toBe("videos/Talks");
  expect(folderTyped("DOWNLOADS")).toBe("downloads");
  // Separators at the end, tab completion's, name no folder.
  expect(folderTyped("Videos/")).toBe("videos");
  expect(folderTyped("Downloads/Talks//")).toBe("downloads/Talks");
  expect(folderTyped("Videos\\Talks\\")).toBe("videos/Talks");
  // Not a place: a path, or a name that isn't a folder, stays as typed.
  for (const typed of [
    "C:\\Videos\\Talks",
    "~/Videos",
    "Videos\\..",
    "videos/AUX",
    "Media\\music",
    "Videos//Talks",
  ])
    expect(folderTyped(typed)).toBe(typed);
});

it("stores only the place as its own name and `/`: a folder typed another way is refused, never kept as typed", () => {
  expect(isPlace("videos/Talks")).toBe(true);
  for (const typed of ["Videos/Talks", "videos\\Talks", "videos/"]) {
    expect(isPlace(typed)).toBe(false);
    expect(Schema.is(Folder)(typed)).toBe(false);
  }
  expect(Schema.is(Folder)(folderTyped("Videos\\Talks"))).toBe(true);
});
