// What Save to's Custom… stores for a folder it was given: a place's own
// folder, or one under it, as that place, so it is the same folder on every
// computer; any other path as written.  The places' folders are
// hand-written, modeled on what the core serves on a Mac and on Windows.
import { expect, it } from "vitest";
import { asPlace } from "../src/view/places.ts";

const mac = new Map([
  ["downloads", "/Users/ann/Downloads"],
  ["videos", "/Users/ann/Movies"],
]);
const windows = new Map([["videos", "C:\\Users\\ann\\Videos\\"]]);

it.each([
  ["a place's own folder", mac, "/Users/ann/Movies", "videos"],
  ["a folder under a place", mac, "/Users/ann/Movies/Channels/Live", "videos/Channels/Live"],
  ["a trailing separator", mac, "/Users/ann/Downloads/Talks/", "downloads/Talks"],
  ["Windows' separators", windows, "C:\\Users\\ann\\Videos\\Channels", "videos/Channels"],
  [
    "a sibling whose name starts with the place's folder",
    mac,
    "/Users/ann/Movies old/x",
    undefined,
  ],
  ["a folder in no place", mac, "/srv/media", undefined],
])("%s", (_n, served, path, stored) => {
  expect(asPlace(path, [...served.keys()], (p) => served.get(p))).toBe(stored);
});
