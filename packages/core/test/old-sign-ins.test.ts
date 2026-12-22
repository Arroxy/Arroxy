// What became of the sign-ins old Arroxy's Explore left, once the desktop
// app's copy is in (old-sign-ins.ts), on a store of invented cookies.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it } from "vitest";
import { oldStore } from "../../os/test/oldStore.ts";
import { oldSignIns } from "../src/old-sign-ins.ts";

let place: string;
beforeEach(() => {
  place = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-old-sign-ins-"));
});
afterEach(() => fs.rmSync(place, { recursive: true, force: true }));

it("sites that couldn't be told when the question was asked are named once the copy is in: one that signed the person out, and one the copy left alone as theirs", async () => {
  // Explore's jar, which the copy fills, as Sign-ins reads it.
  const jar: Array<string> = [];
  const siteOf = { ".youtube.com": "youtube", ".reddit.com": "reddit" } as const;
  const part = oldSignIns({
    signIns: () => ({
      fromOldExplore: (left) =>
        Effect.succeed({
          sites: left.flatMap((c) => {
            const site = siteOf[c.domain as keyof typeof siteOf];
            return site === undefined
              ? []
              : [
                  {
                    site,
                    state: jar.includes(site) ? ("kept_yours" as const) : ("brings" as const),
                  },
                ];
          }),
          others: left.some((c) => !(c.domain in siteOf)),
        }),
      exploreHolds: Effect.sync(() => jar),
      exploreKeeps: Effect.succeed([]),
      accountHosts: (site) => [`${site}.com`],
    }),
    turnedOff: () => Effect.succeed(false),
    stands: (site) => Effect.succeed(site !== "youtube"),
  });
  // As while old Arroxy holds its cookies on Windows: there, and unreadable.
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const cookie = { name: "session", value: "invented", expires };
  const file = oldStore(place, []);
  fs.writeFileSync(file, "not a database");
  const found = await Effect.runPromise(part.look(place));
  expect(found).toEqual({ sites: [] });

  fs.rmSync(file);
  oldStore(place, [
    { ...cookie, host: ".youtube.com" },
    { ...cookie, host: ".reddit.com" },
    { ...cookie, host: "forum.test" },
  ]);
  jar.push("youtube", "reddit");
  expect(await Effect.runPromise(part.copied(place, found!, []))).toEqual({
    sites: [
      { site: "youtube", state: "again" },
      { site: "reddit", state: "came" },
    ],
    others: true,
  });
  // Left alone by the copy, YouTube is the person's own, whenever they signed in.
  for (const known of [found!, { sites: [{ site: "youtube", state: "brings" as const }] }])
    expect(
      (await Effect.runPromise(part.copied(place, known, ["youtube.com"]))).sites,
    ).toContainEqual({ site: "youtube", state: "kept_yours" });
});

it("a site signed in to here already is nothing to ask about by itself", async () => {
  oldStore(place, [{ host: ".youtube.com", name: "session", value: "invented", expires: 1 }]);
  const look = (state: "kept_yours" | "ended") =>
    Effect.runPromise(
      oldSignIns({
        signIns: () => ({
          fromOldExplore: () =>
            Effect.succeed({ sites: [{ site: "youtube", state }], others: false }),
          exploreHolds: Effect.succeed([]),
          exploreKeeps: Effect.succeed([]),
          accountHosts: () => [],
        }),
        turnedOff: () => Effect.succeed(false),
        stands: () => Effect.succeed(true),
      }).look(place),
    );
  expect(await look("kept_yours")).toBeUndefined();
  expect(await look("ended")).toEqual({ sites: [{ site: "youtube", state: "ended" }] });
});
