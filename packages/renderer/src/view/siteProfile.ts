// The add bar's profile, as the core planned the paste's links: which
// profile each link gets and where it came from (the download's own pick,
// its site's, or yours), and what the Remember box beside the picker says.
// The core decides every link's profile (ARCHITECTURE.md, Adds and
// subscriptions, "Which profile a link gets"); this only groups what its
// plan says for the bar.
import type { Plan, SignIn, Site } from "@/store";

type Planned = Plan["planned"][number];
export type ProfileFrom = NonNullable<Planned["profileFrom"]>;

/**
 * One site of the paste, in the order its links first name it: its key,
 * the host a person knows it by, the profile it remembers, and the profile
 * its links get, with where that came from.
 */
export type PasteSite = {
  readonly key: string;
  readonly host: string;
  readonly remembered?: string;
  readonly profile: string;
  readonly from: ProfileFrom;
};

/**
 * What the bar's profile line shows. `one`: every link gets `profile`,
 * from `from`. `perSite`: the links' sites give them different profiles,
 * or only some of them remember theirs, so the picker says Per site and
 * each site's is in `sites`. `box`: the Remember box, `on` when every
 * link's profile is its site's, `off` when none is. There is one only while
 * every link is of one site: with several, a tick would set each one's
 * profile at once, which nobody pasting links means to.
 */
export type ProfileLine =
  | {
      readonly kind: "one";
      readonly profile: string | undefined;
      readonly from: ProfileFrom;
      readonly sites: ReadonlyArray<PasteSite>;
      readonly box: "on" | "off" | undefined;
    }
  | {
      readonly kind: "perSite";
      readonly sites: ReadonlyArray<PasteSite>;
    };

/** The host a link names, as a person reads it: no `www.`. */
export const hostOf = (link: string | undefined) => {
  try {
    return link === undefined ? undefined : new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

/**
 * The bar's profile line from `plans`, the plan of the paste's links, or
 * of the bar's draft alone before any link, `remembered`, the sites
 * that remember a profile, and `known`, the sign-in records, which list
 * every site the core knows with its hosts: a site is named by its own
 * first host (youtube.com for a youtu.be link), the link's only when the
 * core has listed neither.
 */
export function profileLine(
  plans: ReadonlyArray<Planned>,
  remembered: ReadonlyArray<Site>,
  known: ReadonlyArray<SignIn>,
): ProfileLine {
  const linked = plans.filter(
    (p) => p.input !== undefined && p.profile !== null && p.profileFrom !== undefined,
  );
  if (linked.length === 0) {
    const first = plans[0];
    return {
      kind: "one",
      profile: first?.profile?.key,
      from: first?.profileFrom ?? "yours",
      sites: [],
      box: undefined,
    };
  }
  const sites = new Map<string, PasteSite>();
  for (const p of linked) {
    const key = p.input?.site;
    if (key === undefined || sites.has(key)) continue;
    const kept = remembered.find((r) => r.ref.site === key);
    sites.set(key, {
      key,
      host:
        kept?.hosts[0] ??
        known.find((r) => r.ref.site === key)?.hosts[0] ??
        hostOf(p.input?.cleaned) ??
        key,
      ...(kept?.spec.profile === undefined ? {} : { remembered: kept.spec.profile }),
      profile: p.profile!.key,
      from: p.profileFrom!,
    });
  }
  const bySite = linked.filter((p) => p.profileFrom === "site").length;
  const profiles = new Set(linked.map((p) => p.profile!.key));
  const froms = new Set(linked.map((p) => p.profileFrom!));
  if (profiles.size > 1 || (bySite > 0 && bySite < linked.length))
    return { kind: "perSite", sites: [...sites.values()] };
  const oneSite = sites.size === 1 && linked.every((p) => p.input?.site !== undefined);
  return {
    kind: "one",
    profile: [...profiles][0],
    from: froms.size === 1 ? [...froms][0]! : "download",
    sites: [...sites.values()],
    box: oneSite ? (bySite > 0 ? "on" : "off") : undefined,
  };
}

/**
 * The profile the bar's actions name (Download's hint, Back to ‹profile›,
 * Update ‹profile›): the one every planned link gets, else the first
 * link's; none before the core planned.
 */
export const shownProfileOf = (plans: ReadonlyArray<Planned> | undefined) =>
  plans?.find((p) => p.input !== undefined && p.profile !== null)?.profile?.key ??
  plans?.[0]?.profile?.key;
