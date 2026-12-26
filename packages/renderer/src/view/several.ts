// Several links before Look up: the window's own draft of typed text and
// opened files, the links found in it, and those links grouped by the site
// that claims each, as the core's light plan says. The links no known site
// claims are one group that starts unticked, since most such pages hold
// nothing to download, and so does a link the person has; every other link
// starts ticked, and the person turns a group or a single link from there. Pure, so a test drives it without a
// screen.
import { linksFoundIn } from "@arroxy/client/links";
import type { Plan } from "@/store";

type InputPlan = NonNullable<Plan["inputs"]>[number];

/**
 * A file of links the person opened or dropped, by its name and the links found in it.
 * `unread`: it couldn't be read the last time, so its links are an earlier read's, or none.
 */
export type SeveralFile = {
  readonly name: string;
  readonly links: ReadonlyArray<string>;
  readonly unread?: true;
};

/** The composer's draft, the window's own until Look up. */
export type SeveralDraft = {
  readonly text: string;
  readonly files: ReadonlyArray<SeveralFile>;
  /** The ticks the person turned, by link; any other link starts as its group does. */
  readonly turned: Readonly<Record<string, boolean>>;
};

export const emptyDraft: SeveralDraft = { text: "", files: [], turned: {} };

/**
 * Each file's links, as `linksFoundIn` reads a text file, a CSV, a page or a bookmarks export;
 * none for one that can't be read, such as a dropped folder, which costs the others nothing.
 */
export const readFiles = (files: ReadonlyArray<File>): Promise<ReadonlyArray<SeveralFile>> =>
  Promise.all(
    files.map((f) =>
      f.text().then(
        (text): SeveralFile => ({ name: f.name, links: linksFoundIn(text) }),
        (): SeveralFile => ({ name: f.name, links: [], unread: true }),
      ),
    ),
  );

/**
 * The draft with these files opened; a file opened again under its name takes its place, one that
 * can't be read keeping the links found in it before.
 */
export const withFiles = (d: SeveralDraft, read: ReadonlyArray<SeveralFile>): SeveralDraft => {
  const names = new Set(read.map((f) => f.name));
  const before = new Map(d.files.map((f) => [f.name, f.links]));
  return {
    ...d,
    files: [
      ...d.files.filter((f) => !names.has(f.name)),
      ...read.map((f) =>
        f.unread && !f.links.length ? { ...f, links: before.get(f.name) ?? [] } : f,
      ),
    ],
  };
};

/** What the draft holds: every link once, typed first, then each file's in order. */
export type Found = {
  readonly links: ReadonlyArray<string>;
  /** Of them, how many the box's text holds. */
  readonly typed: number;
  /** The box's lines that hold something but no link. */
  readonly noLink: number;
};

export const foundIn = (d: SeveralDraft): Found => {
  const typed = linksFoundIn(d.text);
  const links = [...new Set([...typed, ...d.files.flatMap((f) => f.links)])];
  const noLink = d.text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "" && linksFoundIn(line).length === 0).length;
  return { links, typed: typed.length, noLink };
};

/** The key of the group of links no known site claims, which no site key is. */
export const otherSites = " other";

/** Found links by the site that claims them, or all those no known site claims together. */
export type SiteGroup = {
  /** The site's key, or `otherSites`. */
  readonly key: string;
  readonly links: ReadonlyArray<string>;
  /** For the other sites' group, how many sites (hosts) its links are on; else 1. */
  readonly sites: number;
  /** How many of its links are ticked. */
  readonly ticked: number;
  /** The links its own tick turns on (`reachOf`). */
  readonly reach: ReadonlyArray<string>;
  /** Whether every one of those is ticked. */
  readonly all: boolean;
};

// A link no known site claims, which the light plan gives the generic site
// of its host, or one that names no site at all.
export const isOther = (ip: InputPlan) => ip.site === undefined || ip.unclaimed === true;

const hostOf = (link: string, ip: InputPlan) => {
  if (ip.site !== undefined) return ip.site;
  try {
    return new URL(link).host;
  } catch {
    return link;
  }
};

/**
 * Whether the link leads to one item the person has or has in Downloads, whose look-up the core
 * then starts unticked. Not one that also names a list, which is looked up as the list, nor one
 * that goes on with a stopped download.
 */
export const isHad = (ip: InputPlan) =>
  (ip.names === "item" || ip.names === "unsaid") &&
  (ip.verdict?._tag === "had" || ip.verdict?._tag === "in_downloads");

/** What one tick over several rows turns on: those the person doesn't have, or all where they have every one. */
export const reachOf = <A>(rows: ReadonlyArray<A>, had: (row: A) => boolean) => {
  const fresh = rows.filter((r) => !had(r));
  return fresh.length ? fresh : rows;
};

/**
 * Whether a found link is ticked: as the person turned it, else ticked unless no known site claims
 * it or the person has it. One they have and tick downloads again.
 */
export const tickedOf = (d: SeveralDraft, link: string, ip: InputPlan) =>
  d.turned[link] ?? !(isOther(ip) || isHad(ip));

/** The light plan's answer for each link it has planned, by the link as sent. */
export type SitePlans = ReadonlyMap<string, InputPlan>;

/**
 * The found links grouped by site: each known site's group, most links
 * first, then the other sites' group last. A link the light plan hasn't
 * answered for yet is in no group (`unsorted`).
 */
export const groupsOf = (
  d: SeveralDraft,
  links: ReadonlyArray<string>,
  plans: SitePlans,
): ReadonlyArray<SiteGroup> => {
  const by = new Map<string, { links: Array<string>; hosts: Set<string>; ticked: number }>();
  for (const link of links) {
    const ip = plans.get(link);
    if (ip === undefined) continue;
    const key = isOther(ip) ? otherSites : ip.site!;
    const g = by.get(key) ?? { links: [], hosts: new Set(), ticked: 0 };
    g.links.push(link);
    g.hosts.add(hostOf(link, ip));
    if (tickedOf(d, link, ip)) g.ticked++;
    by.set(key, g);
  }
  return [...by]
    .map(([key, g]) => {
      const reach = reachOf(g.links, (l) => isHad(plans.get(l)!));
      return {
        key,
        links: g.links,
        sites: key === otherSites ? g.hosts.size : 1,
        ticked: g.ticked,
        reach,
        all: reach.every((l) => tickedOf(d, l, plans.get(l)!)),
      };
    })
    .sort((a, b) =>
      a.key === otherSites
        ? 1
        : b.key === otherSites
          ? -1
          : b.links.length - a.links.length || a.key.localeCompare(b.key),
    );
};

/** How many of the found links the light plan hasn't answered for yet. */
export const unsorted = (links: ReadonlyArray<string>, plans: SitePlans) =>
  links.filter((l) => !plans.has(l)).length;

/** The links Look up sends: the ticked ones, in the order found. */
export const tickedLinks = (
  d: SeveralDraft,
  links: ReadonlyArray<string>,
  plans: SitePlans,
): ReadonlyArray<string> =>
  links.filter((link) => {
    const ip = plans.get(link);
    return ip !== undefined && tickedOf(d, link, ip);
  });

/** The draft with every one of `links` turned to `on`. */
export const turn = (d: SeveralDraft, links: ReadonlyArray<string>, on: boolean): SeveralDraft => ({
  ...d,
  turned: { ...d.turned, ...Object.fromEntries(links.map((l) => [l, on])) },
});

/**
 * Whether a pasted text goes to Several links rather than straight to its
 * look-up: it holds several links and some of them no known site claims, so
 * the person sees them unticked before anything is looked up. One link
 * pasted is looked up whatever its site, and so is one the person `ticked`
 * there.
 */
export const wantsSeveral = (inputs: ReadonlyArray<InputPlan>, ticked: ReadonlySet<string>) =>
  inputs.length > 1 &&
  inputs.some(
    (ip) => ip.unclaimed === true && !(ip.input._tag === "link" && ticked.has(ip.input.url)),
  );

/**
 * Of the tasks a look-up of `inputs` made, those of the links the person has yet `ticked` in
 * Several links: the core starts them unticked, so their tick is sent after them. `skipped`: the
 * places of the inputs it made no task of; the rest have theirs in order.
 */
export const tickedAgain = (
  inputs: ReadonlyArray<InputPlan>,
  ticked: ReadonlySet<string>,
  skipped: ReadonlySet<number>,
  tasks: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  inputs
    .filter((_, i) => !skipped.has(i))
    .flatMap((ip, n) =>
      isHad(ip) && ip.input._tag === "link" && ticked.has(ip.input.url) && tasks[n] !== undefined
        ? [tasks[n]]
        : [],
    );
