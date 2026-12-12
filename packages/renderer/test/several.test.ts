// Several links before Look up: the links a draft holds, grouped by the
// site the core's light plan says claims each, and which of them Look up
// sends. The links no known site claims start unticked.
import { describe, expect, it } from "vitest";
import type { Plan } from "../src/store.ts";
import {
  emptyDraft,
  foundIn,
  groupsOf,
  otherSites,
  type SitePlans,
  tickedLinks,
  turn,
  unsorted,
  wantsSeveral,
} from "../src/view/several.ts";

type InputPlan = NonNullable<Plan["inputs"]>[number];

// As the core's light plan answers: a known site's link, or one only the
// generic site of its host takes (`unclaimed`, its site the host).
const known = (url: string, site: string): InputPlan =>
  ({ input: { _tag: "link", url }, site, taken: true, actions: [] }) as unknown as InputPlan;
const other = (url: string): InputPlan =>
  ({
    input: { _tag: "link", url },
    site: new URL(url).host,
    taken: true,
    unclaimed: true,
    actions: [],
  }) as unknown as InputPlan;
const plansOf = (...ps: ReadonlyArray<InputPlan>): SitePlans =>
  new Map(ps.map((p) => [(p.input as { url: string }).url, p]));

const yt = (n: number) => `https://www.youtube.com/watch?v=v${n}`;
const bc = (n: number) => `https://artist.bandcamp.com/track/t${n}`;

describe("Several links", () => {
  it("finds each link once, typed ones first, then each file's, and counts the box's lines that hold something but no link", () => {
    const found = foundIn({
      ...emptyDraft,
      text: `Notes from Tuesday:\n${yt(1)}\n${yt(2)} (the long one)\n\n${bc(1)}`,
      files: [{ name: "bookmarks.html", links: [yt(2), bc(2), "https://example.org/page/17"] }],
    });
    expect(found).toEqual({
      links: [yt(1), yt(2), bc(1), bc(2), "https://example.org/page/17"],
      typed: 3,
      noLink: 1,
    });
  });

  it("groups the links by site, most links first, with the links no known site claims last in one group that counts their sites and starts unticked", () => {
    const links = [
      bc(1),
      yt(1),
      "https://a.example/x",
      yt(2),
      "https://b.example/y",
      "https://a.example/z",
    ];
    const plans = plansOf(
      known(bc(1), "bandcamp"),
      known(yt(1), "youtube"),
      other("https://a.example/x"),
      known(yt(2), "youtube"),
      other("https://b.example/y"),
      other("https://a.example/z"),
    );
    expect(groupsOf(emptyDraft, links, plans)).toEqual([
      { key: "youtube", links: [yt(1), yt(2)], sites: 1, ticked: 2 },
      { key: "bandcamp", links: [bc(1)], sites: 1, ticked: 1 },
      {
        key: otherSites,
        links: ["https://a.example/x", "https://b.example/y", "https://a.example/z"],
        sites: 2,
        ticked: 0,
      },
    ]);
    expect(tickedLinks(emptyDraft, links, plans)).toEqual([bc(1), yt(1), yt(2)]);
  });

  it("keeps what the person turned, a group's ticks or one link's, and Look up sends the ticked links in the order found, never one the light plan hasn't answered for", () => {
    const links = [yt(1), "https://a.example/x", yt(2), bc(1)];
    const plans = plansOf(
      known(yt(1), "youtube"),
      other("https://a.example/x"),
      known(yt(2), "youtube"),
    );
    const d = turn(turn(emptyDraft, ["https://a.example/x"], true), [yt(2)], false);
    expect(tickedLinks(d, links, plans)).toEqual([yt(1), "https://a.example/x"]);
    expect(groupsOf(d, links, plans).map((g) => [g.key, g.ticked])).toEqual([
      ["youtube", 1],
      [otherSites, 1],
    ]);
    expect(unsorted(links, plans)).toBe(1);
  });

  it("sends a paste to Several links only when it holds several links and some of them no known site claims", () => {
    expect(wantsSeveral([known(yt(1), "youtube"), other("https://a.example/x")])).toBe(true);
    expect(wantsSeveral([known(yt(1), "youtube"), known(yt(2), "youtube")])).toBe(false);
    expect(wantsSeveral([other("https://a.example/x")])).toBe(false);
  });
});
