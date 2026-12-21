import { expect, it } from "vitest";
import { decodeFilters, encodeFilters } from "../src/filters.ts";
import { recognize, searchAddress } from "../src/reader.ts";

const BASE = "https://www.youtube.com";

it("an address with no page says why, with no request", () => {
  expect(recognize(`${BASE}/shorts/jNQXAC9IVRw`)).toEqual({ viewable: false, reason: "short" });
  expect(recognize("https://music.youtube.com/watch?v=jNQXAC9IVRw")).toEqual({
    viewable: false,
    reason: "music",
  });
  for (const address of [
    `${BASE}/feed/history`,
    `${BASE}/watch`,
    `${BASE}/results`,
    `${BASE}/playlist?list=WL`,
    `${BASE}/playlist?list=RDjNQXAC9IVRw`,
    `${BASE}/@x/community`,
    `${BASE}/@x/constructor`,
    `${BASE}/@x/__proto__`,
    `${BASE}/channel/notachannelid`,
    "https://example.com/watch?v=jNQXAC9IVRw",
    "not an address",
  ])
    expect(recognize(address), address).toMatchObject({ viewable: false, reason: "no_page" });
});

it("a search address gives its words and filters, and keeps an `sp` it can't name", () => {
  expect(
    recognize(searchAddress("rust async", { type: "video", order: "popularity" })),
  ).toMatchObject({
    viewable: true,
    kind: "search",
    search: { words: "rust async", filters: { type: "video", order: "popularity" } },
  });
  const odd = recognize(`${BASE}/results?search_query=x&sp=EgIQBQ%3D%3D`);
  expect(odd).toMatchObject({ viewable: true, search: { words: "x", filters: {} } });
  expect(odd.viewable && odd.canonical).toContain("sp=EgIQBQ%3D%3D");
});

it("every filter survives a round trip through sp", () => {
  const all = {
    type: "playlist",
    uploaded: "month",
    duration: "3_to_20",
    features: ["live", "4k", "hd", "subtitles", "creative_commons", "hdr"],
    order: "popularity",
  } as const;
  expect(decodeFilters(encodeFilters(all)!)).toEqual({
    ...all,
    features: ["hd", "subtitles", "creative_commons", "live", "4k", "hdr"],
  });
  expect(encodeFilters({})).toBeUndefined();
});
