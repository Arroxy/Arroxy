// The route of Host's own requests in a test, by the address each asks.

import { Effect } from "effect";
import { currentRoute, type Routes } from "../src/routes.ts";
import type { Route } from "../src/settings.ts";

/**
 * `route` for the addresses under `served`, those the test's own servers
 * answer for; any other goes to a proxy that is down, so a request, or a
 * hold on its route, that names the wrong address fails the test.
 */
export const servedRoute = (
  routes: Routes,
  served: ReadonlyArray<string>,
  route: Effect.Effect<Route>,
) =>
  currentRoute(routes, (url) =>
    served.some((s) => url.startsWith(s))
      ? route
      : Effect.succeed({ _tag: "proxy", url: "", computer: true }),
  );
/** Where a test's own servers listen, by either name of this computer. */
export const LOOPBACK = ["http://127.0.0.1:", "https://127.0.0.1:", "http://localhost:"];
