// Several links before Look up: the window's own draft of typed text and
// opened files, the links found in it, those links grouped by the site
// that claims each, as the core's light plan says, and the lines with no link,
// each a name to search for. The links no known site
// claims are one group that starts unticked, since most such pages hold
// nothing to download, and so does a link the person has; every other link
// starts ticked, and the person turns a group or a single link from there. Pure, so a test drives it without a
// screen.
import { linksFoundIn } from "@arroxy/client/links";
import { NAMES_AT_ONCE, namesIn, type PastedName } from "@arroxy/client/pasted-names";
import { type SongList, songsIn, stemOf, unzipped } from "@arroxy/client/song-list";
import { textOf } from "@arroxy/client/text-file";
import { hostOf as hostOfLink } from "@arroxy/contract/order";
import { SEARCH_WORDS_MAX } from "@arroxy/contract/values";
import type { Plan } from "@/store";

type InputPlan = NonNullable<Plan["inputs"]>[number];

/**
 * A file of links the person opened or dropped, by its name and the links found in it.
 * `unread`: it couldn't be read the last time, so its links are an earlier read's, or none.
 */
export type SeveralFile = {
  readonly name: string;
  readonly links: ReadonlyArray<string>;
  /** The names in a song list, or in a plain text file with no link in it. */
  readonly names?: ReadonlyArray<PastedName>;
  /** The names are a song list's, not lines taken for names. */
  readonly listed?: true;
  /** The file it was in, where it is one of that file's lists or tables, and its own name there. */
  readonly from?: string;
  readonly list?: string;
  /** What a file with neither would need to give names (`SongFile`). */
  readonly lacks?: "columns" | "unpacking" | "saving";
  readonly unread?: true;
};

/** The composer's draft, the window's own until Look up. */
export type SeveralDraft = {
  readonly text: string;
  readonly files: ReadonlyArray<SeveralFile>;
  /** The ticks the person turned, by link or a name's words; any other starts as its group does. */
  readonly turned: Readonly<Record<string, boolean>>;
};

export const emptyDraft: SeveralDraft = { text: "", files: [], turned: {} };

// A song list's own links, to its songs at Spotify, are nothing to download,
// and their pictures there never are.
const ofSpotify = (link: string) => /^(?:.+\.)?spotify\.com$/.test(hostOfLink(link) ?? "");
const pictureOfSpotify = (link: string) =>
  /^(?:.+\.)?(?:scdn\.co|spotifycdn\.com)$/.test(hostOfLink(link) ?? "");
// The files a list of songs may be: a page or a stream's list of parts is none.
const mayList = (f: File) =>
  f.type === "text/plain" || /\.(?:txt|csv|tsv|json|zip|xlsx?|xlsm|ods|numbers)$/i.test(f.name);

// What one file, never a ZIP, holds: `list`, the name of a list in it that has one.
type Held = Omit<SeveralFile, "name" | "from">;
const heldIn = (file: string, bytes: Uint8Array, lists: boolean): ReadonlyArray<Held> => {
  const found = linksFoundIn(textOf(bytes)).filter((l) => !pictureOfSpotify(l));
  const linked = [{ links: found }];
  if (!lists) return linked;
  const links = found.filter((l) => !ofSpotify(l));
  const read = songsIn(file, bytes);
  if (!("lists" in read)) {
    // Links read the same in any old letters, but not in a file of no letters.
    const kept = read.lacks === "columns" ? found : bytes.includes(0) ? [] : links;
    return read.lacks === undefined || kept.length > 0
      ? linked
      : [{ links: [], lacks: read.lacks }];
  }
  if (read.by === "lines")
    return found.length > 0 ? linked : [{ links: [], names: read.lists[0]!.songs }];
  // Titles beside a link each, as a table of videos has: the links are what it lists.
  const songs = read.lists.reduce((n, l) => n + l.songs.length, 0);
  if (links.length >= songs / 2) return linked;
  return read.lists.map(({ name, songs: names }: SongList, i) => ({
    ...(name === undefined ? {} : { list: name }),
    links: i === 0 ? links : [],
    names,
    listed: true,
  }));
};
const readOne = (f: File, bytes: Uint8Array, names: boolean): ReadonlyArray<SeveralFile> => {
  const lists = names && mayList(f);
  const inside = lists ? unzipped(f.name, bytes) : undefined;
  const held: ReadonlyArray<Held> =
    inside === undefined
      ? heldIn(f.name, bytes, lists)
      : inside.flatMap((i) =>
          heldIn(i.file, i.bytes, true)
            .filter((h) => h.links.length > 0 || h.names !== undefined || h.lacks !== undefined)
            .map((h) => ({ list: h.names === undefined ? i.file : stemOf(i.file), ...h })),
        );
  if (inside !== undefined && held.every((h) => h.lacks !== undefined))
    return [{ name: f.name, links: [], lacks: "unpacking" }];
  // Two playlists may have one name, and each is a file of its own here.
  const taken = new Set<string>();
  return held.map(({ list, ...h }) => {
    if (list === undefined) return { name: f.name, ...h };
    let own = list;
    for (let n = 2; taken.has(own); n++) own = `${list} ${n}`;
    taken.add(own);
    return { name: `${own} (${f.name})`, from: f.name, list: own, ...h };
  });
};

/**
 * What each file holds: its links, as `linksFoundIn` reads a text file, a CSV, a page or a
 * bookmarks export; or its songs by name (song-list.ts), each of its lists, and each table in a
 * ZIP, as a file of its own; none for one that can't be read, such as a dropped folder, which
 * costs the others nothing.  `names`: whether the core searches for names; else only links count.
 */
export const readFiles = async (
  files: ReadonlyArray<File>,
  names: boolean,
): Promise<ReadonlyArray<SeveralFile>> =>
  (
    await Promise.all(
      files.map((f) =>
        f.arrayBuffer().then(
          (b) => readOne(f, new Uint8Array(b), names),
          (): ReadonlyArray<SeveralFile> => [{ name: f.name, links: [], unread: true }],
        ),
      ),
    )
  ).flat();

/**
 * The draft with these files opened; a file opened again takes the place of all it held before,
 * and one that can't be read again keeps it.
 */
export const withFiles = (d: SeveralDraft, read: ReadonlyArray<SeveralFile>): SeveralDraft => {
  const sourceOf = (f: SeveralFile) => f.from ?? f.name;
  const had = new Set(d.files.map(sourceOf));
  const unread = new Set(read.filter((f) => f.unread && had.has(f.name)).map((f) => f.name));
  const again = new Set(read.map(sourceOf).filter((s) => !unread.has(s)));
  return {
    ...d,
    files: [
      ...d.files
        .filter((f) => !again.has(sourceOf(f)))
        .map((f) => (unread.has(sourceOf(f)) ? { ...f, unread: true as const } : f)),
      ...read.filter((f) => !unread.has(f.name)),
    ],
  };
};

/** What the draft holds: every link once, typed first, then each file's in order. */
export type Found = {
  readonly links: ReadonlyArray<string>;
  /** Of them, how many the box's text holds. */
  readonly typed: number;
  /** The lines with no link, each a name to search for, once: the box's, then each file's. */
  readonly names: ReadonlyArray<PastedName>;
  /** The words of those a song list gives, which are songs whatever they read like. */
  readonly listed: ReadonlySet<string>;
  /** How many more such lines are longer than a search takes. */
  readonly tooLong: number;
};

/** What `d` holds; `searches`: whether the core searches for names, without which a line with no link is none. */
export const foundIn = (d: SeveralDraft, searches: boolean): Found => {
  const typed = linksFoundIn(d.text);
  const links = [...new Set([...typed, ...d.files.flatMap((f) => f.links)])];
  const byWords = new Map(
    (searches ? [...namesIn(d.text), ...d.files.flatMap((f) => f.names ?? [])] : []).map((n) => [
      n.words,
      n,
    ]),
  );
  const names = [...byWords.values()].filter((n) => [...n.words].length <= SEARCH_WORDS_MAX);
  const listed = new Set(
    d.files.flatMap((f) => (f.listed ? (f.names ?? []).map((n) => n.words) : [])),
  );
  return { links, typed: typed.length, names, listed, tooLong: byWords.size - names.length };
};

/** Past this many words, a line is a sentence more often than a name. */
const NAME_WORDS = 12;
/**
 * Whether a name is ticked: as the person turned it, else a song list's, and a line where the
 * draft holds no link at all, since the lines around links are mostly a note's or an email's, and
 * none that reads as a sentence.
 */
export const nameTicked = (d: SeveralDraft, found: Found, n: PastedName) =>
  d.turned[n.words] ??
  (found.listed.has(n.words) ||
    (found.links.length === 0 && n.words.split(" ").length <= NAME_WORDS));

/** The names Look up sends, the first ticked ones, and those past what one look-up takes. */
export const tickedNames = (d: SeveralDraft, found: Found) => {
  const ticked = found.names.filter((n) => nameTicked(d, found, n));
  return { names: ticked.slice(0, NAMES_AT_ONCE), rest: ticked.slice(NAMES_AT_ONCE) };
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

/** A link of a music service nobody can download from, which is told of but never asked for. */
export const isProtected = (ip: InputPlan) => ip.ignored?.code === "copy_protected";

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
  !isProtected(ip) && (d.turned[link] ?? !(isOther(ip) || isHad(ip)));

/** The light plan's answer for each link it has planned, by the link as sent. */
export type SitePlans = ReadonlyMap<string, InputPlan>;

/**
 * The found links grouped by site: each known site's group, most links
 * first, then the other sites' group last. A link the light plan hasn't
 * answered for yet is in no group (`unsorted`), nor is one of a music service (`isProtected`).
 */
export const groupsOf = (
  d: SeveralDraft,
  links: ReadonlyArray<string>,
  plans: SitePlans,
): ReadonlyArray<SiteGroup> => {
  const by = new Map<string, { links: Array<string>; hosts: Set<string>; ticked: number }>();
  for (const link of links) {
    const ip = plans.get(link);
    if (ip === undefined || isProtected(ip)) continue;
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
