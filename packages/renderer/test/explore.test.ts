// Explore's address bar: what a person types opens as a page when it is a
// link or a site's address, and is searched for otherwise, with the search
// engine they picked (old Arroxy's engines, which an upgrade keeps).
import { describe, expect, it } from "vitest";
import { addressOf, homeMenuOf } from "../src/view/explore.ts";

describe("Explore's address bar", () => {
  it.each([
    ["a link", "https://vimeo.com/812233", "duckduckgo", "https://vimeo.com/812233"],
    [
      "a site's address with a path",
      "patreon.com/login",
      "duckduckgo",
      "https://patreon.com/login",
    ],
    ["a site's address starting www.", "www.vimeo.com", "duckduckgo", "https://www.vimeo.com"],
    // As the add bar reads a link (`typedLink`).
    [
      "a site's address with its port",
      "site.test:8080/v",
      "duckduckgo",
      "https://site.test:8080/v",
    ],
    [
      "a site's address whose last character is a dot",
      "en.wikipedia.org/wiki/Apple_Inc.",
      "duckduckgo",
      "https://en.wikipedia.org/wiki/Apple_Inc.",
    ],
    [
      "a site's address in another script",
      "новини.укр/відео",
      "duckduckgo",
      "https://новини.укр/відео",
    ],
    [
      "words, with the engine picked",
      "night trains europe",
      "google",
      "https://www.google.com/search?q=night%20trains%20europe",
    ],
    [
      "a dotted word as words to search for",
      "node.js",
      "youtube",
      "https://www.youtube.com/results?search_query=node.js",
    ],
    [
      "words, with DuckDuckGo when the engine is one this window lacks",
      "brioche",
      "altavista",
      "https://duckduckgo.com/?q=brioche",
    ],
    [
      "a host of a known site, which a dotted word otherwise is not, whichever case it is typed in",
      "Youtu.BE",
      "duckduckgo",
      "https://Youtu.BE",
    ],
    [
      "a dotted word that only ends like a known site's host as words to search for",
      "notyoutube.com",
      "duckduckgo",
      "https://duckduckgo.com/?q=notyoutube.com",
    ],
  ])("opens %s", (_, typed, engine, url) => {
    // A stand-in for the hosts the core lists for the sites it knows.
    expect(addressOf(typed, engine, ["youtube.com", "m.youtube.com", "youtu.be"])).toBe(url);
  });
});

describe("Explore's Home menu", () => {
  // The core's popular list as it serves it before SoundCloud, Bandcamp,
  // Vimeo and TikTok have rules of their own.
  const popular = [
    ["youtube", "YouTube"],
    ["tiktok.com", "TikTok"],
    ["instagram", "Instagram"],
    ["x", "X"],
    ["reddit", "Reddit"],
    ["soundcloud.com", "SoundCloud"],
    ["bandcamp.com", "Bandcamp"],
    ["vimeo.com", "Vimeo"],
  ].map(([site, name]) => ({ site: site!, name: name!, home: `https://${site}/` }));
  // Names as the core gives them; `c.example` reads before `b.example`, so
  // a tie by name would order them the other way. The local site and
  // BitTorrent have no page to visit.
  const named: Record<string, string> = {
    youtube: "YouTube",
    x: "X",
    reddit: "Reddit",
    "b.example": "Zed",
    "c.example": "Abe",
  };
  const site = (key: string) => ({
    name: named[key] ?? key,
    home: key === "local" || key === "bittorrent" ? undefined : `https://${key}/`,
  });
  const shown = (m: ReturnType<typeof homeMenuOf>) => ({
    yours: m.yours.map((s) => `${s.name} ${s.count}`),
    popular: m.popular.map((s) => s.name),
  });

  it("lists the five visitable sites you finished most downloads from, a tie by key, and leaves them out of Popular, where a sixth stays without a count", () => {
    const counts = {
      local: 9,
      bittorrent: 8,
      youtube: 3,
      "c.example": 2,
      "b.example": 2,
      x: 2,
      "vimeo.com": 1,
      reddit: 1,
    };
    expect(shown(homeMenuOf(counts, popular, site))).toEqual({
      // Reddit before vimeo.com by key, so Vimeo, sixth, stays under Popular.
      yours: ["YouTube 3", "Zed 2", "Abe 2", "X 2", "Reddit 1"],
      popular: ["TikTok", "Instagram", "SoundCloud", "Bandcamp", "Vimeo"],
    });
  });
});
