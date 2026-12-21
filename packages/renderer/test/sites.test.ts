import { describe, expect, it } from "vitest";
import { matching, sitesOf } from "../src/view/sites.ts";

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
