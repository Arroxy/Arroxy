import { gallerydl } from "@arroxy/engine-gallerydl/gallerydl";
import { ytdlp } from "@arroxy/engine-ytdlp/ytdlp";
import { expect, it } from "vitest";
import { readOrders } from "../src/orders.ts";
import shippedOrders from "../../../scripts/tools/orders.json" with { type: "json" };
import { rules } from "./rules.ts";

// An order a newer tools list may send an older core, read entry by entry
// and never failing: what this core can't use is left out, and a list it
// can use nothing of is no order, so the link goes down the claims ladder.
it.each([
  ["a list of downloaders it has", ["gallery-dl", "yt-dlp"], ["gallery-dl", "yt-dlp"]],
  ["a downloader it doesn't have, dropped", ["new-dl", "yt-dlp"], ["yt-dlp"]],
  ["a downloader named twice, once", ["yt-dlp", "yt-dlp"], ["yt-dlp"]],
  ["a list left empty", [], undefined],
  ["a list of none it has", ["new-dl"], undefined],
  ["a list that isn't one", "yt-dlp", undefined],
  ["ids that aren't strings, dropped", [1, null, "yt-dlp"], ["yt-dlp"]],
])("an order reads %s", (_, list, expected) => {
  const orderFor = readOrders({ x: { item: { anonymous: list } } }, ["gallery-dl", "yt-dlp"]);
  expect(orderFor("x", "item", "anonymous")).toEqual(expected);
});

it("an order no entry gives, for a site, a shape or an identity, is none", () => {
  const orderFor = readOrders(
    { x: { item: { anonymous: ["yt-dlp"], signed_in_by_key: ["gallery-dl"] } } },
    ["gallery-dl", "yt-dlp"],
  );
  expect(orderFor("x", "item", "signed_in")).toBeUndefined();
  expect(orderFor("x", "list", "anonymous")).toBeUndefined();
  expect(orderFor("reddit", "item", "anonymous")).toBeUndefined();
  for (const raw of [undefined, null, [], "orders", { x: [] }, { x: { item: [] } }])
    expect(readOrders(raw, ["yt-dlp"])("x", "item", "anonymous")).toBeUndefined();
});

// The shipped order is kept by hand: a site key, a shape, an identity or a
// downloader id mistyped would be skipped as an unknown one is, and its site
// would lose its order without a word.
it("the shipped order names only sites with a rule, their shapes, identities they take and downloaders this build has", () => {
  const ids = [gallerydl.id, ytdlp.id];
  const raw = shippedOrders as {
    readonly [site: string]: {
      readonly [shape: string]: {
        readonly [k: string]: unknown;
        readonly measured: unknown;
      };
    };
  };
  const named = new Set(rules.names.map((n) => n.site));
  for (const [site, shapes] of Object.entries(raw)) {
    expect(named.has(site), site).toBe(true);
    for (const [shape, row] of Object.entries(shapes)) {
      expect(["item", "list", "video"], `${site}.${shape}`).toContain(shape);
      const { measured, why, anonymous, signed_in, ...rest } = row;
      expect(rest, `${site}.${shape}`).toEqual({});
      expect(typeof why === "string" || why === undefined, `${site}.${shape}.why`).toBe(true);
      expect(
        measured === null ||
          (typeof measured === "object" &&
            typeof (measured as { date?: unknown }).date === "string" &&
            typeof (measured as { tools?: unknown }).tools === "object"),
        `${site}.${shape}.measured`,
      ).toBe(true);
      expect(signed_in !== undefined, `${site}.${shape}.signed_in`).toBe(rules.takesSignIn(site));
      for (const list of [anonymous, signed_in].filter((l) => l !== undefined)) {
        expect(Array.isArray(list) && list.length > 0, `${site}.${shape}`).toBe(true);
        for (const id of list as ReadonlyArray<unknown>)
          expect(ids, `${site}.${shape}`).toContain(id);
      }
    }
  }
});

// A signed-in order that drops the downloader the anonymous one leads with
// leaves a site to what is left: TikTok's items once went signed in to
// gallery-dl alone, which a datacenter address got four tries and a backoff
// from, where yt-dlp reads them.  A site where the lead is refused signed in
// is a decision made by changing this test with its measurement.
it("each shipped signed-in order keeps the downloader the anonymous one leads with", () => {
  const raw = shippedOrders as {
    readonly [site: string]: {
      readonly [shape: string]: {
        readonly anonymous?: ReadonlyArray<string>;
        readonly signed_in?: ReadonlyArray<string>;
      };
    };
  };
  const dropped = Object.entries(raw).flatMap(([site, shapes]) =>
    Object.entries(shapes).flatMap(([shape, row]) => {
      const lead = row.anonymous?.[0];
      return lead !== undefined && row.signed_in !== undefined && !row.signed_in.includes(lead)
        ? [`${site}.${shape} drops ${lead}`]
        : [];
    }),
  );
  expect(dropped).toEqual([]);
});
