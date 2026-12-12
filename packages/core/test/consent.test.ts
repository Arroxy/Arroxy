// Whether usage reports ask first: the places that ask, the two
// that only tell, the rest that go out silently, and what an unknown place is.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { makeConsent, verdictOf, type Verdict } from "../src/consent.ts";

it("asks in the European Economic Area and its territories, and where the OS names no place", () => {
  const rows: ReadonlyArray<[ReadonlyArray<string>, Verdict]> = [
    [["DE"], "ask"],
    [["FR"], "ask"],
    [["NO"], "ask"],
    [["IS"], "ask"],
    [["LI"], "ask"],
    // Territories an OS names as places of their own.
    [["RE"], "ask"],
    [["IC"], "ask"],
    [["AX"], "ask"],
    // A C or POSIX locale in a UTC zone, as in most containers, says nothing.
    [[], "ask"],
    // The United Kingdom and Switzerland are told, and go out at once.
    [["GB"], "notice"],
    [["CH"], "notice"],
    // Anywhere else goes out silently.
    [["US"], "on"],
    [["UA"], "on"],
    [["CN"], "on"],
    [["IN"], "on"],
    [["TR"], "on"],
    [["JE"], "on"],
    [["MC"], "on"],
    // Any signal that names a place that asks makes it ask: a computer in
    // Berlin that says it is in Britain still asks, one in London that says
    // it is in Germany too.
    [["GB", "DE"], "ask"],
    [["DE", "US"], "ask"],
    [["GB", "US"], "notice"],
  ];
  for (const [regions, verdict] of rows)
    expect(verdictOf(regions), regions.join(",")).toBe(verdict);
});

it("asks in every member of the European Economic Area and in the territories that count with it", () => {
  // The EU's 27 member states, the EEA's other three, and the territories an
  // OS names as places of their own (French overseas, Åland, Ceuta and
  // Melilla, the Canary Islands).
  const places = (
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE " +
    "IS LI NO AX GF GP MQ RE YT MF IC EA"
  ).split(" ");
  expect(places).toHaveLength(39);
  for (const place of places) expect(verdictOf([place]), place).toBe("ask");
});

it("asks in a place the tools list adds, and never in fewer than the core is built with", () => {
  expect(verdictOf(["BR"], ["BR"])).toBe("ask");
  expect(verdictOf(["BR"], [])).toBe("on");
  // A list may name a place that notices or goes silent; it only adds.
  expect(verdictOf(["GB"], ["GB"])).toBe("ask");
  expect(verdictOf(["DE"], ["BR"])).toBe("ask");
  expect(verdictOf(["DE"], [])).toBe("ask");
});

it.effect("asks until the OS is read, then follows the list in force when it is asked", () =>
  Effect.gen(function* () {
    let listed: ReadonlyArray<string> = [];
    let reads = 0;
    const consent = makeConsent({
      region: async () => {
        reads++;
        return { locale: "pt-BR", regions: ["BR"], timeZone: "America/Sao_Paulo" };
      },
      listed: () => listed,
    });
    // Before the read the place is unknown: nothing goes out, and no notice shows.
    expect(consent.permit(undefined)).toBeUndefined();
    expect(consent.notice(undefined)).toBeUndefined();
    yield* consent.load;
    expect(consent.permit(undefined)).toBe("default");
    expect(consent.notice(undefined)).toBeUndefined();
    // A newer list adds the place: the next ask says so, without another read.
    listed = ["BR"];
    expect(consent.permit(undefined)).toBeUndefined();
    expect(consent.notice(undefined)).toBe("ask");
    yield* Effect.promise(consent.region);
    expect(reads).toBe(1);
  }),
);

it.effect(
  "lets the user's answer stand over the place's default, and a place that tells shows its notice",
  () =>
    Effect.gen(function* () {
      const at = (regions: ReadonlyArray<string>) =>
        makeConsent({
          region: async () => ({ locale: undefined, regions, timeZone: undefined }),
          listed: () => [],
        });
      const asking = at(["DE"]);
      const telling = at(["GB"]);
      const silent = at(["US"]);
      for (const c of [asking, telling, silent]) yield* c.load;
      // An answer is the user's, wherever they are, and takes the notice away.
      for (const c of [asking, telling, silent]) {
        expect(c.permit(true)).toBe("answer");
        expect(c.permit(false)).toBeUndefined();
        expect(c.notice(true)).toBeUndefined();
        expect(c.notice(false)).toBeUndefined();
      }
      // None: the place decides.
      expect([asking, telling, silent].map((c) => c.permit(undefined))).toEqual([
        undefined,
        "default",
        "default",
      ]);
      expect([asking, telling, silent].map((c) => c.notice(undefined))).toEqual([
        "ask",
        "notice",
        undefined,
      ]);
    }),
);
