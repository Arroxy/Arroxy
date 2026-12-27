// A core with a newer Arroxy offered: its `app-update.yml` names the
// fixture site's feed (@arroxy/fixture-site, `updateFeed`), which the core
// reads as it starts, through the site, and it takes its install for a
// package (`--install`, `@arroxy/os/installKind`).  How that install takes
// the update is the core's to say.

import * as fs from "node:fs";
import * as path from "node:path";
import { Effect, Option, Stream } from "effect";
import { UPDATE_VERSION, updateFeed } from "@arroxy/fixture-site/site";
import type { Obj, Scenario } from "../build.ts";

// The core's first look at `feed` as it starts, ended when its queue record
// shows `seen`, which the error names when it never does.
const looking = (
  about: string,
  install: string,
  feed: string,
  seen: { readonly what: string; readonly field: string; readonly is: (q: Obj) => boolean },
): Scenario => ({
  about,
  shows: { settings: "Updates and tools" },
  daemon: (folder) => {
    // Hand-written, modeled on the one electron-builder writes for a generic feed.
    const file = path.join(folder, "app-update.yml");
    fs.writeFileSync(file, `provider: generic\nurl: ${feed}\n`);
    return ["--app-update", file, "--install", install];
  },
  looksOut: {},
  build: (ctx) =>
    Effect.gen(function* () {
      // The core looks at the feed as it starts, through the route the
      // scenario's first start set; a look that never shows fails the
      // build with the queue as last seen, well inside a test's limit.
      let last: Obj | undefined;
      const offered = yield* ctx.watch({ of: { _tag: "queue" } }).pipe(
        Stream.filter((e) => e["_tag"] === "record"),
        Stream.map((e) => e["record"] as Obj),
        Stream.tap((q) => Effect.sync(() => void (last = q))),
        Stream.filter(seen.is),
        Stream.runHead,
        Effect.timeoutOption("20 seconds"),
      );
      if (Option.isNone(offered) || Option.isNone(offered.value))
        return yield* Effect.fail(
          new Error(
            `the core never ${seen.what}; the queue last read ${JSON.stringify(
              last?.[seen.field] ?? null,
            )}`,
          ),
        );
      return { refs: [] };
    }),
});

const offering = (about: string, install: string): Scenario =>
  looking(
    `a core with nothing added that offers Arroxy ${UPDATE_VERSION}, ${about}`,
    install,
    updateFeed,
    {
      what: `offered Arroxy ${UPDATE_VERSION}`,
      field: "update",
      is: (q) => (q["update"] as Obj | undefined)?.["version"] === UPDATE_VERSION,
    },
  );

/**
 * The package that updates from the app on this OS: the installer, or a
 * moved Mac bundle, which a dev core's, unsigned, updates by hand.
 */
export const updateOffer = offering(
  "from the app where the install takes updates from it",
  process.platform === "darwin" ? "mac_app" : "installer",
);
/** A Mac bundle still on its disk image: move it into Applications first. */
export const updateMove = offering(
  "that a Mac app still on its disk image takes once moved into Applications",
  "mac_not_moved",
);
/**
 * Windows' portable version, on any OS: the switch to the installed one, or
 * the new file, which lands in this computer's own Downloads folder.
 */
export const updatePortable = offering(
  "which Windows' portable version never installs over itself",
  "portable",
);
/** Scoop's install: the command that updates it. */
export const updateCommand = offering("that Scoop's install takes by Scoop's command", "scoop");
/**
 * An install whose update feed doesn't answer, as on a network that blocks
 * it: the fixture site has no feed at that folder.
 */
export const updateUnanswered = looking(
  "a core with nothing added whose update feed doesn't answer",
  process.platform === "darwin" ? "mac_app" : "installer",
  new URL("../no-update/", updateFeed).href,
  {
    what: "said that no update feed answered",
    field: "updateCheck",
    is: (q) => q["updateCheck"] === "unanswered",
  },
);
