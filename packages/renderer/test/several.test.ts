// Several links before Look up: the links a draft holds, grouped by the
// site the core's light plan says claims each, and which of them Look up
// sends. The links no known site claims start unticked, and so do those you have.
import { describe, expect, it } from "vitest";
import type { Plan } from "../src/store.ts";
import {
  emptyDraft,
  foundIn,
  groupsOf,
  otherSites,
  type SeveralDraft,
  type SitePlans,
  tickedAgain,
  tickedLinks,
  tickedNames,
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
  it("finds each link once, typed ones first, then each file's, and each line with no link as a name, which starts unticked beside links and ticked where there are none, but for a sentence", () => {
    const found = foundIn({
      ...emptyDraft,
      text: `Notes from Tuesday:\n${yt(1)}\n${yt(2)} (the long one)\n\n${bc(1)}`,
      files: [{ name: "bookmarks.html", links: [yt(2), bc(2), "https://example.org/page/17"] }],
    });
    expect(found).toEqual({
      links: [yt(1), yt(2), bc(1), bc(2), "https://example.org/page/17"],
      typed: 3,
      names: [{ words: "Notes from Tuesday:" }],
      tooLong: 0,
    });
    expect(tickedNames(emptyDraft, found).names).toEqual([]);
    const sentence = "I heard these at the harbour last week and would like to have them all";
    const list = { ...emptyDraft, text: `${sentence}\nPaper Moon\nGlass River` };
    const words = (d: SeveralDraft) => tickedNames(d, foundIn(d)).names.map((n) => n.words);
    expect(words(list)).toEqual(["Paper Moon", "Glass River"]);
    expect(words(turn(list, ["Paper Moon"], false))).toEqual(["Glass River"]);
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

  it("leaves the links you have or have in Downloads unticked, a site's own tick turning on only the rest; one you tick is sent, and its task is the one to tick again after the look-up, whatever links it skipped", () => {
    const had = (url: string, _tag: string): InputPlan =>
      ({ ...known(url, "youtube"), names: "item", verdict: { _tag } }) as unknown as InputPlan;
    const links = [yt(1), yt(2), yt(3), yt(4)];
    const inputs = [
      known(yt(1), "youtube"),
      had(yt(2), "had"),
      had(yt(3), "in_downloads"),
      // It goes on with a download that stopped.
      had(yt(4), "continues"),
    ];
    const plans = plansOf(...inputs);
    expect(tickedLinks(emptyDraft, links, plans)).toEqual([yt(1), yt(4)]);
    const [site] = groupsOf(emptyDraft, links, plans);
    expect(site).toMatchObject({ ticked: 2, reach: [yt(1), yt(4)], all: true });
    const sent = tickedLinks(turn(emptyDraft, [yt(3)], true), links, plans);
    expect(sent).toEqual([yt(1), yt(3), yt(4)]);
    // The look-up made no task of the first.
    const of = [inputs[0]!, inputs[2]!, inputs[3]!];
    expect(tickedAgain(of, new Set(sent), new Set([0]), ["t3", "t4"])).toEqual(["t3"]);
  });

  it("sends a paste to Several links only when it holds several links and some of them, not ticked there, no known site claims", () => {
    expect(wantsSeveral([known(yt(1), "youtube"), other("https://a.example/x")], new Set())).toBe(
      true,
    );
    expect(wantsSeveral([known(yt(1), "youtube"), known(yt(2), "youtube")], new Set())).toBe(false);
    expect(wantsSeveral([other("https://a.example/x")], new Set())).toBe(false);
    // One the person ticked in Several links is theirs to look up; one pasted beside it is not yet.
    const two = [known(yt(1), "youtube"), other("https://a.example/x")];
    expect(wantsSeveral(two, new Set(["https://a.example/x"]))).toBe(false);
    expect(
      wantsSeveral([...two, other("https://b.example/y")], new Set(["https://a.example/x"])),
    ).toBe(true);
  });
});
