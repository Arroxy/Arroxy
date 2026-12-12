// Sites with no rule of Arroxy's own, for real, as the ladder serves them
// (ARCHITECTURE.md, Engines, "The resolver inside Sites"): a link gallery-dl
// reads by its own patterns goes to it, and one it doesn't goes on to yt-dlp,
// the rung used showing in the probe's attempt.  Anonymous: none of these
// sites has an account, and each case asks its site once, for one small
// file, so a run stays gentle.  A site that changed or refuses this exit is a
// finding for the maintainer; pick another page as a comment below says, never
// a workaround.
//
// - Wikimedia Commons' `File:Example.jpg`: gallery-dl's `wikimedia`
//   extractor, one picture; the page exists since 2004.  (xkcd, which the
//   pinned gallery-dl 2026.10.31 doesn't read, was measured and left out.)
// - A TED talk: yt-dlp's own extractor, which gallery-dl has none for, so
//   the link falls through after gallery-dl's "Unsupported URL".

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { realSite } from "./realSite.ts";

type Obj = { readonly [k: string]: any };
const attemptOf = (record: Obj, kind: string) =>
  (record["steps"] as ReadonlyArray<Obj>).find((s) => s["kind"] === kind)?.["attempt"] as Obj;
const why = (record: Obj) => JSON.stringify(record["state"]);

describe("sites no rule names", () => {
  // The media of both come from hosts the dev sandbox's network doesn't
  // allow, so each case stops at the probe, which is where the ladder shows.
  it.live(
    "a Wikimedia Commons picture is read by gallery-dl, which yt-dlp is never asked about",
    () =>
      Effect.gen(function* () {
        const site = yield* realSite();
        const record = yield* site.probed("https://commons.wikimedia.org/wiki/File:Example.jpg");
        expect(attemptOf(record, "probe"), why(record)).toMatchObject({
          engine: "gallery-dl",
          n: 1,
        });
        // One picture to fetch, not a list of nothing.
        expect(
          (record["steps"] as ReadonlyArray<Obj>).some((s) => s["kind"] === "fetch"),
          why(record),
        ).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.live("a TED talk, which gallery-dl can't read, goes on to yt-dlp", () =>
    Effect.gen(function* () {
      const site = yield* realSite();
      const record = yield* site.probed(
        "https://www.ted.com/talks/ken_robinson_says_schools_kill_creativity",
        { kind: "audio" },
      );
      expect(attemptOf(record, "probe"), why(record)).toMatchObject({ engine: "yt-dlp", n: 2 });
    }).pipe(Effect.scoped),
  );
});
