// The sign-ins of old Arroxy's Explore as a part of the import
// (old-data.ts, `OldDataParts`): which there are, from the names in the
// cookie database it left (`@arroxy/os/oldExplore`), what the desktop app's
// copy must leave alone, and what became of each once it is in.  What makes
// a sign-in is Sign-ins' to say, and whether one still stands is the
// site's.  Site names are for the person alone: none is logged here.

import { Effect } from "effect";
import { oldExploreNames } from "@arroxy/os/oldExplore";
import type { OldDataParts } from "./old-data.ts";
import type { SignIns } from "./signins.ts";

/**
 * The part, on Sign-ins, which is read only once a question or a copy asks.
 * `turnedOff`: whether the person had turned Explore off in old Arroxy's
 * folder.  `stands`: asks a site whether the sign-in in use still works, yes
 * where it can't tell.
 */
export const oldSignIns = (deps: {
  readonly signIns: () => Pick<
    SignIns,
    "fromOldExplore" | "exploreKeeps" | "exploreHolds" | "accountHosts"
  >;
  readonly turnedOff: (place: string) => Effect.Effect<boolean>;
  readonly stands: (site: string) => Effect.Effect<boolean>;
}): NonNullable<OldDataParts["signIns"]> => {
  // Undefined where it can't be told now, as while old Arroxy runs on Windows.
  const sitesIn = (place: string) => {
    const names = oldExploreNames(place);
    return names === undefined
      ? Effect.succeed(undefined)
      : deps
          .signIns()
          .fromOldExplore(
            names.map(({ expirationDate, ...c }) => ({ ...c, expires: expirationDate })),
          );
  };
  return {
    look: (place) =>
      Effect.gen(function* () {
        const now = yield* sitesIn(place);
        const unticked = (yield* deps.turnedOff(place)) ? { unticked: true as const } : {};
        if (now === undefined) return { sites: [], ...unticked };
        const { sites, others } = now;
        if (!others && sites.every((s) => s.state === "kept_yours")) return undefined;
        return { sites, ...(others ? { others: true as const } : {}), ...unticked };
      }),
    keep: Effect.suspend(() => deps.signIns().exploreKeeps),
    copied: (place, found, spared) =>
      Effect.gen(function* () {
        const { exploreHolds, accountHosts } = deps.signIns();
        const known = found.sites.length > 0 || found.others === true;
        const now = known ? found : yield* sitesIn(place);
        const held = yield* exploreHolds;
        const becameOf = (site: string): Effect.Effect<"kept_yours" | "came" | "again"> => {
          // Signed in to here before the copy, whatever it was at the question.
          if (accountHosts(site).every((h) => spared.includes(h)))
            return Effect.succeed("kept_yours");
          const stands = held.includes(site) ? deps.stands(site) : Effect.succeed(false);
          return Effect.map(stands, (yes) => (yes ? "came" : "again"));
        };
        const sites = yield* Effect.forEach(
          now?.sites ?? [],
          ({ site }) => Effect.map(becameOf(site), (state) => ({ site, state })),
          { concurrency: "unbounded" },
        );
        return { sites, ...(now?.others === true ? { others: true as const } : {}) };
      }),
  };
};
