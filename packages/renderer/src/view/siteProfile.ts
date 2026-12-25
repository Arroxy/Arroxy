// The add bar's profile, as the core planned the paste's links: which profile
// each link gets and why (the download's own pick, or the line of the list
// that gives it), and which lines a picked one can be kept for.  The core
// decides every link's profile (ARCHITECTURE.md, Adds and subscriptions,
// "Which profile a link gets"); this only groups what it says for the bar.
import type { Plan, Task } from "@/store";
import { kindLines, onlyLines } from "@arroxy/contract/values";

type Planned = Plan["planned"][number];
export type ProfileFrom = NonNullable<Planned["profileFrom"]>;
/** What a link gets with no pick for it, and the line that gives it. */
type LinkLine = NonNullable<Planned["line"]>;

/** A line as a link into the list names it: a site's by the site's key. */
export type LineId =
  | `site:${string}`
  | (typeof kindLines)[number]
  | (typeof onlyLines)[number]
  | "yours";
/** The line `from` names, a link's reason as the core gives it; none for a pick, nor for a reason this window doesn't know. */
export const lineIdOf = (from: string, site: string): LineId | undefined =>
  from === "site"
    ? `site:${site}`
    : ([...kindLines, "yours", ...onlyLines] as const).find((id) => id === from);

/** The paste's links that get one profile for one reason, by the site whose line they may have. */
export type PasteSite = {
  readonly key: string;
  readonly profile: string;
  readonly from: ProfileFrom;
  /** How many of the paste's links these are. */
  readonly links: number;
};

/**
 * What the bar's profile line shows. `one`: every link gets `profile`, `from`
 * said where it is one reason for all. `perSite`: the links' lines give them
 * different profiles, each in `sites`. `gets`: with a pick, what every link
 * would get without it, where that is the same for all. `keeps`: with a pick,
 * the lines it can be kept for, those that change what these links get: their
 * site's, then the one they came by where that isn't a site's. Links of
 * several sites have none: one press would set each one's.
 */
export type ProfileLine =
  | {
      readonly kind: "one";
      readonly profile: string | undefined;
      readonly from: ProfileFrom | undefined;
      readonly sites: ReadonlyArray<PasteSite>;
      readonly gets: string | undefined;
      readonly keeps: ReadonlyArray<LineId>;
    }
  | {
      readonly kind: "perSite";
      readonly sites: ReadonlyArray<PasteSite>;
    };

/** Whether a paste's download has a profile picked for it alone, not by a line or for its whole paste. */
export const profilePicked = (t: Task) =>
  t.spec.profile !== undefined && t.profileFrom === "download";

/** The host a link names, as a person reads it: no `www.`. */
export const hostOf = (link: string | undefined) => {
  try {
    return link === undefined ? undefined : new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

/**
 * The bar's profile line from `plans`, the plan of the paste's links, or of
 * the bar's draft alone before any link, and `rows`, the paste's downloads:
 * one looked up says what its link holds, which its bare link's plan can't.
 */
export function profileLine(
  plans: ReadonlyArray<Planned>,
  rows: ReadonlyArray<Task> = [],
): ProfileLine {
  const urlOf = (input: unknown) => (input as { readonly url?: string }).url;
  const byUrl = new Map(rows.map((r) => [urlOf(r.input), r]));
  const linked = plans.flatMap((p) => {
    if (p.input === undefined || p.profile === null || p.profileFrom === undefined) return [];
    const url = urlOf(p.input.input);
    const t = url === undefined ? undefined : byUrl.get(url);
    const line: LinkLine | undefined = t?.line ?? p.line;
    return [
      {
        profile: t === undefined ? p.profile.key : t.readsProfile,
        from: t?.profileFrom ?? p.profileFrom,
        line,
        site: line?.site ?? p.input.site,
      },
    ];
  });
  if (linked.length === 0) {
    const first = plans[0];
    return {
      kind: "one",
      profile: first?.profile?.key,
      from: first?.profileFrom ?? "yours",
      sites: [],
      gets: undefined,
      keeps: [],
    };
  }
  const sites = new Map<string, PasteSite>();
  for (const { site, profile, from } of linked)
    if (site !== undefined) {
      const of = JSON.stringify([site, profile, from]);
      sites.set(of, { key: site, profile, from, links: (sites.get(of)?.links ?? 0) + 1 });
    }
  if (new Set(linked.map((p) => p.profile)).size > 1)
    return { kind: "perSite", sites: [...sites.values()] };
  /** What `of` reads the same for every link. */
  const same = <V>(of: (p: (typeof linked)[number]) => V): V | undefined => {
    const all = new Set(linked.map(of));
    return all.size === 1 ? [...all][0] : undefined;
  };
  // A pick, though another link's own line gives the same: it can be taken back.
  const from = linked.some((p) => p.from === "download") ? "download" : same((p) => p.from);
  const site = same((p) => p.site);
  const came = same((p) => p.line?.from);
  const by = came === undefined || came === "site" ? undefined : lineIdOf(came, "");
  return {
    kind: "one",
    profile: linked[0]!.profile,
    from,
    sites: [...sites.values()],
    gets: from === "download" ? same((p) => p.line?.profile) : undefined,
    keeps:
      from !== "download" || site === undefined
        ? []
        : [`site:${site}`, ...(by === undefined ? [] : [by])],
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
