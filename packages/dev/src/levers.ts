// The levers of a scenario's running fixture site, as `pnpm dev site` and
// journeys pull them: the site's own table (@arroxy/fixture-site/control),
// except that `sign-in` also hands the core the session cookie, as Explore
// does when a person signs in there, for the site of the host `--host`
// names, the fixture site's own when absent.  Sign-ins come only from the
// fixture site, never the dev cookie store.

import * as path from "node:path";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { levers, Refused } from "@arroxy/fixture-site/control";
import { HOST, siteKeyOf } from "@arroxy/fixture-site/site";
import { runningSite } from "./site.ts";

const SIGN_IN_DOC =
  "signs in to an account at the site and hands the core its cookie, as Explore does";

/** Each lever, as `pnpm dev site` lists it: its name, its arguments and what it does. */
export const leverHelp = (): ReadonlyArray<{
  readonly name: string;
  readonly usage: string;
  readonly doc: string;
}> =>
  Object.entries(levers).map(([name, l]) => ({
    name,
    usage: l.usage,
    doc: name === "sign-in" ? SIGN_IN_DOC : l.doc,
  }));

/** How pulling a lever went. */
export type Pulled =
  // `signedIn`: the account `sign-in` signed in, whose cookie the core has.
  | { readonly _tag: "pulled"; readonly result: unknown; readonly signedIn?: string }
  | { readonly _tag: "no_site" }
  // An unknown lever, or arguments it doesn't take, in the site's words.
  | { readonly _tag: "refused"; readonly why: string }
  // `sign-in` signed in at the site, but the core refused the cookie.
  | { readonly _tag: "core_refused"; readonly why: string };

/**
 * Pulls `lever` of the fixture site running beside the scenario data folder
 * `data` (`<scenario folder>/data`): `no_site` for any other folder, and for
 * a site that has ended.
 */
export const pullLever = async (
  data: string,
  lever: string,
  args: ReadonlyArray<string>,
): Promise<Pulled> => {
  const site = path.basename(data) === "data" ? await runningSite(path.dirname(data)) : undefined;
  if (site === undefined) return { _tag: "no_site" };
  let result: unknown;
  try {
    result = await site.pull(lever, ...args);
  } catch (e) {
    if (e instanceof Refused) return { _tag: "refused", why: e.message };
    // fetch's own failure: the site ended since its record was read.
    if (e instanceof TypeError) return { _tag: "no_site" };
    throw e;
  }
  if (lever !== "sign-in") return { _tag: "pulled", result };
  // The site refused any other host, and any account but one, already.
  const at = args.indexOf("--host");
  const key = siteKeyOf(at === -1 ? HOST : args[at + 1]!)!;
  const account = args.filter((_, i) => at === -1 || (i !== at && i !== at + 1))[0]!;
  const pushed = await Effect.runPromise(
    Effect.result(
      Effect.scoped(
        Effect.flatMap(connect(data, "cli"), (s) =>
          s.call("edit", {
            batch: [
              {
                ref: { _tag: "signin", site: key },
                patch: { push: { source: "explore", cookies: [result] } },
              },
            ],
          }),
        ),
      ),
    ),
  );
  if (pushed._tag === "Failure") {
    const f = pushed.failure as { readonly refusal?: unknown; readonly message?: string };
    return {
      _tag: "core_refused",
      why: f.refusal === undefined ? String(f.message) : JSON.stringify(f.refusal),
    };
  }
  // A batch answers each write apart: the push itself may be refused.
  const answer = pushed.success as {
    readonly results: ReadonlyArray<{ readonly outcome: string }>;
  };
  const report = answer.results[0];
  return report?.outcome === "refused"
    ? { _tag: "core_refused", why: JSON.stringify(report) }
    : { _tag: "pulled", result, signedIn: account.trim() };
};
