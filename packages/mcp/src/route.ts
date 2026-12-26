// How Arroxy connects, the setting `route`.  The core skips an agent's change
// of it as `route_unconfirmed` without the person's yes, `routeOk`, and that
// yes is the person's, never the agent's: the adapter drops one the agent
// wrote, always.  Where the host shows forms it asks them itself; elsewhere
// the skip names the command the person runs.

import type { Ask, Response } from "./wait.ts";
import { unwrap } from "./untrusted.ts";

type Obj = { readonly [k: string]: unknown };
interface Route {
  readonly _tag: string;
  readonly url?: string;
}

const isRoute = (item: Obj | undefined) => (item?.["ref"] as Obj | undefined)?.["key"] === "route";
// `payload` with each change of the route as `change` makes it.
const inRoutes = (payload: Obj, change: (item: Obj, patch: Obj) => Obj): Obj =>
  !Array.isArray(payload["batch"])
    ? payload
    : {
        ...payload,
        batch: (payload["batch"] as ReadonlyArray<Obj>).map((item) =>
          isRoute(item) && typeof item["patch"] === "object" && item["patch"] !== null
            ? change(item, item["patch"] as Obj)
            : item,
        ),
      };

/** `payload` without a yes to a change of the route the agent wrote itself. */
export const noOwnRouteYes = (payload: Obj): Obj =>
  inRoutes(payload, (item, patch) => ({
    ...item,
    patch: Object.fromEntries(Object.entries(patch).filter(([k]) => k !== "routeOk")),
  }));

/**
 * Whether `payload` changes the route beside another write.  A form for it
 * comes back as the whole call again, which would make the other write twice.
 */
export const routeAmongOthers = (payload: Obj): boolean => {
  const batch = payload["batch"];
  return Array.isArray(batch) && batch.length > 1 && batch.some(isRoute);
};

interface Skipped {
  readonly to?: Route;
  readonly revision?: unknown;
}

/**
 * The change of the route the core skipped: `to`, what it would be where the
 * core says it, and the setting's revision then; none for any other report.
 */
export const routeSkip = (report: Obj): Skipped | undefined => {
  for (const r of (report["results"] as ReadonlyArray<Obj> | undefined) ?? []) {
    const skip = ((r["skipped"] as ReadonlyArray<Obj> | undefined) ?? []).find(
      (s) => s["code"] === "route_unconfirmed",
    );
    if (skip !== undefined)
      return { ...(unwrap(skip["params"] ?? {}) as { to?: Route }), revision: r["revision"] };
  }
  return undefined;
};

const asked = (to: Route | undefined, account: boolean) =>
  to === undefined
    ? "Go back to how it connected before?"
    : to._tag === "proxy"
      ? `Send everything through the proxy ${to.url}${account ? ", signed in to it with the account the agent gave" : ""}? Whoever runs it sees which sites Arroxy goes to.`
      : to._tag === "direct"
        ? "Connect directly, through no proxy? Sites then see your own address."
        : "Connect the way this computer does? Where it has no proxy set, sites see your own address.";

/**
 * The form that puts the change `payload` makes to the person, and what comes
 * back with their answer: the very change they were shown, and the setting's
 * revision then.
 */
export const routeForm = (
  { to, revision }: Skipped,
  payload: Obj,
): readonly [form: Ask["form"], state: Obj] => {
  const patch = ((payload["batch"] as ReadonlyArray<Obj>)[0]!["patch"] ?? {}) as Obj;
  const account = String((patch["value"] as Partial<Route> | null | undefined)?.url).includes("@");
  return [
    {
      message: `An AI agent asks to change how Arroxy connects to every site. ${asked(to, account)}`,
      requestedSchema: {
        type: "object",
        properties: {
          route: {
            type: "string",
            title: "How Arroxy connects",
            oneOf: [
              { const: "change", title: "Change it" },
              { const: "keep", title: "Keep it as it is" },
            ],
          },
        },
        required: ["route"],
      },
    },
    { route: patch, revision },
  ];
};

/** Whether that form was the one asked. */
export const askedRoute = (state: unknown): boolean =>
  (state as { readonly route?: unknown } | undefined)?.route !== undefined;

/**
 * `payload` with the change the person was shown and their yes to it,
 * whatever the call holds by now, and skipped as `changed_since` where the
 * route has changed since they were asked; none when they kept the route or
 * closed the form, which sends nothing.
 */
export const answeredRoute = (payload: Obj, state: unknown, r: Response): Obj | undefined => {
  if (r.action !== "accept" || r.content?.["route"] !== "change") return undefined;
  const { route, revision } = state as { readonly route: Obj; readonly revision?: unknown };
  const change = {
    ref: { _tag: "setting", key: "route" },
    ...(revision === undefined ? {} : { revision }),
    patch: { ...route, routeOk: true },
  };
  return { ...payload, batch: [change] };
};
