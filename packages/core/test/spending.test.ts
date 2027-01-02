import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Credential, SignInState, Source } from "../src/signins.ts";
import type { Heard } from "../src/extensionSignIns.ts";
import { type AddedFrom, makeSpending } from "../src/spending.ts";
import { openFresh } from "./fresh.ts";
import { rules } from "./rules.ts";

const HOME = "home-profile-0001";
/** Each signed in as an account of its own. */
const signedIn = (site: string, source: Source = "explore"): SignInState => ({
  _tag: "signed_in",
  credential: {
    site,
    source,
    cookies: [],
    hash: "h",
    account: `${site} by ${source}`,
    surely: `${site} by ${source}`,
    ...(source === "extension" ? { place: HOME } : {}),
  } satisfies Credential,
});
/** What a download asks by now: the sign-in, and why. */
type Asked = readonly [account: string, because: string];
/** What holds a download at `site` before it goes out signed in. */
const before = (
  site: string,
  from: Partial<AddedFrom>,
  state: SignInState = signedIn(site),
  heard: number | Heard = "fresh",
  asked?: Asked,
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-spending-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const { sql } = db;
    // The download is made up, so what it asks names no task here.
    yield* sql`PRAGMA foreign_keys = OFF`;
    if (asked !== undefined)
      yield* sql`INSERT INTO spending_asked (task, site, account, because)
        VALUES ('t', ${site}, ${asked[0]}, ${asked[1]})`;
    const h = yield* makeSpending({
      cameFrom: () =>
        Effect.succeed({ add: "add", client: "extension", place: HOME, yes: [], ...from }),
      keyOf: rules.keyOf,
      ruled: rules.ruled,
      freshen: () => Effect.succeed(heard),
      sql,
    }).holds("t", site, state, 0);
    return h === undefined ? "goes" : h.code === "sign_in" ? (h.params.because ?? "") : h.code;
  }).pipe(Effect.scoped);

it.effect(
  "a download the browser extension added spends a sign-in unasked only from an ordinary page of the site it is from",
  () =>
    Effect.gen(function* () {
      const yt = "youtube";
      const own = { page: "https://music.youtube.com/watch?v=abcdefghijk" };
      const cdn = "files.example.org";
      const shared = "ann.github.io";
      const rows: ReadonlyArray<readonly [string, Partial<AddedFrom>, string]> = [
        [yt, own, "goes"],
        [yt, { page: "https://blog.example/post" }, "elsewhere"],
        [yt, { page: "https://youtube.com.example/" }, "elsewhere"],
        [yt, { page: "not a link" }, "elsewhere"],
        [yt, {}, "elsewhere"],
        [yt, { ...own, privately: true }, "private"],
        [yt, { ...own, tookOver: true }, "took_over"],
        // Anyone on the way may have written a page sent in the clear.
        [yt, { page: "http://www.youtube.com/" }, "elsewhere"],
        // A domain speaks for its subdomains, and none of them for another.
        [cdn, { page: "https://www.example.org/" }, "goes"],
        [cdn, { page: "https://ann.example.org/" }, "elsewhere"],
        [shared, { page: "https://bob.github.io/" }, "elsewhere"],
        [shared, { page: "https://github.io/" }, "elsewhere"],
        [yt, { client: "renderer" }, "goes"],
      ];
      for (const [site, from, expected] of rows)
        for (const source of ["explore", "extension", "file", "browser"] as const)
          expect(
            yield* before(site, from, signedIn(site, source)),
            `${source} ${site} ${JSON.stringify(from)}`,
          ).toBe(expected);
      // The browser's own sign-in goes with what came from the very place it is of.
      for (const place of ["work-profile-0001", undefined])
        for (const [source, expected] of [
          ["explore", "goes"],
          ["extension", "container"],
        ] as const)
          expect(
            yield* before(yt, { ...own, place } as never, signedIn("youtube", source)),
            `${source} ${place}`,
          ).toBe(expected);
      // Nor where it can't be told whose it is.
      const shared_ = signedIn(yt, "extension") as { readonly credential: Credential };
      const { place: _, ...unsure } = shared_.credential;
      expect(yield* before(yt, own, { _tag: "signed_in", credential: unsure })).toBe("container");
      // A yes is to the very sign-in the person was shown.
      const yes = ["youtube by explore"];
      expect(yield* before(yt, { yes })).toBe("goes");
      expect(yield* before(yt, { yes }, signedIn(yt, "file"))).toBe("elsewhere");
      // The browser is asked for cookies only once nothing is left to ask the person.
      const ended = { _tag: "expired", source: "extension", account: "a" } as const;
      expect(yield* before(yt, {}, undefined, 10)).toBe("elsewhere");
      expect(yield* before(yt, {}, ended, 10)).toBe("goes");
      expect(yield* before(yt, own, undefined, 10)).toBe("browser_sign_in");
    }),
);

it.effect(
  "a browser that is there and doesn't say who is signed in has the download ask; word that comes late lets it go only as the sign-in it shows, and a closed browser holds nothing up",
  () =>
    Effect.gen(function* () {
      const yt = "youtube";
      const own = { page: "https://www.youtube.com/watch?v=abcdefghijk" };
      const its = "youtube by extension";
      const same: Asked = [its, "unheard"];
      const another: Asked = ["another", "unheard"];
      const rows: ReadonlyArray<
        readonly [string, Partial<AddedFrom>, number | Heard, Asked | undefined, string]
      > = [
        ["silent", own, "silent", undefined, "unheard"],
        ["closed", own, "gone", undefined, "goes"],
        ["a yes to that one", { ...own, yes: [its] }, "silent", same, "goes"],
        ["a yes to another", { ...own, yes: ["another"] }, "silent", another, "changed"],
        ["late, the same", own, "fresh", same, "goes"],
        ["late, another", own, "fresh", another, "changed"],
        ["another, again", own, "fresh", [its, "changed"], "changed"],
        ["sent again by the person", own, "pressed", another, "goes"],
        ["closed since", own, "gone", same, "unheard"],
        ["asked", own, 10, undefined, "browser_sign_in"],
        ["asked again", own, 10, same, "unheard"],
      ];
      for (const [what, from, heard, asked, expected] of rows)
        expect(yield* before(yt, from, signedIn(yt, "extension"), heard, asked), what).toBe(
          expected,
        );
      // Another source, which the person picked meanwhile, is no word of the browser's.
      expect(yield* before(yt, own, signedIn(yt, "explore"), "fresh", same)).toBe("goes");
    }),
);
