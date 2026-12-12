import { describe, expect, it } from "vitest";
import { matching, opened, sitesOf } from "../src/view/sites.ts";

const names: Record<string, string> = {
  youtube: "YouTube",
  bandcamp: "Bandcamp",
  vimeo: "Vimeo",
  "x-site": "Example",
};
const nameOf = (site: string) => names[site] ?? site;

describe("the sites Done browses", () => {
  const tally = {
    vimeo: { count: 4, latest: "2026-11-29T10:00:00Z" },
    youtube: { count: 120, latest: "2026-11-30T09:00:00Z" },
    bandcamp: { count: 4, latest: undefined },
  };

  it("lists the site with the most downloads first, equal counts in name order", () => {
    expect(sitesOf(tally, nameOf).map((r) => r.site)).toEqual(["youtube", "bandcamp", "vimeo"]);
  });

  it("finds a site by the name it is shown under or by its key, whatever the case, and all of them for no text", () => {
    const rows = sitesOf(tally, nameOf);
    expect(matching(rows, "  TUBE ", nameOf).map((r) => r.site)).toEqual(["youtube"]);
    expect(matching(rows, "cam", nameOf).map((r) => r.site)).toEqual(["bandcamp"]);
    expect(
      matching([...rows, { site: "x-site", count: 1, latest: undefined }], "X-S", nameOf).map(
        (r) => r.site,
      ),
    ).toEqual(["x-site"]);
    expect(matching(rows, "", nameOf)).toBe(rows);
    expect(matching(rows, "zzz", nameOf)).toEqual([]);
  });
});

describe("the sites last opened", () => {
  it("puts the one opened now first without repeating it, and keeps the latest five", () => {
    expect(opened(["b", "a"], "a")).toEqual(["a", "b"]);
    expect(opened(["e", "d", "c", "b", "a"], "f")).toEqual(["f", "e", "d", "c", "b"]);
  });
});
