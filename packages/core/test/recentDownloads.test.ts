// What a report says of a download by itself (recentDownloads.ts): the names
// it may give a site, and the choices whose value it tells.  The rows of real
// downloads are tested with the tasks (tasks.test.ts).

import { expect, it } from "vitest";
import { choiceFields } from "@arroxy/contract/choices";
import { siteSaid } from "../src/knownSites.ts";
import { SAID } from "../src/recentDownloads.ts";
import { rules } from "./rules.ts";

it.each([
  { host: "youtube", said: "youtube" },
  { host: "moewalls.com", said: "moewalls.com" },
  // Only the main domain: a subdomain can hold a person's name.
  { host: "ann.moewalls.com", said: "moewalls.com" },
  // A server of someone's own, whatever it runs or is called.
  { host: "media.ann-smith.org", said: undefined },
  { host: "moewalls.com.ann-smith.org", said: undefined },
  { host: "ann.duckdns.org", said: undefined },
  { host: "192.168.1.5", said: undefined },
  { host: "nas.local", said: undefined },
  { host: "moewalls.com:8096", said: undefined },
])("a report names the site $host as $said", ({ host, said }) => {
  expect(siteSaid(host, rules.ruled(host))).toBe(said);
});

it("each choice's value is told in a report or kept back on purpose, a new one until someone decides", () => {
  const keptBack = Object.keys(choiceFields).filter((k) => SAID[k] === undefined);
  expect(keptBack.filter((k) => !/^(?:names|filter)\./.test(k)).sort()).toEqual(
    ["fileName", "files", "folder", "liveEnd", "quality.formats", "subtitles.tracks"].sort(),
  );
});

it("a report tells languages only as languages, never a word typed in their place", () => {
  const said = SAID["subtitles.languages"]!;
  expect(said("auto")).toBe(true);
  expect(said(["en", "pt-BR"])).toBe(true);
  expect(said(["en", "annsvideo"])).toBe(false);
});
