// The names of the core's sites, tools and own engines for people, which a
// client words a `site`, `tool`, `engine` or `browser` param with, and the
// names of languages, which it words a `language` or `languages` param
// with, in the client's own language: its own
// catalog first, where a translation may name Arroxy's own sites
// (`code.site.<key>`), a tool and say what it does (`code.tool.<key>.name`,
// `.about`) and a browser by its id (`code.browser.<id>`), and a brand
// needs no entry; then the English the core serves, then the key, so
// an older client names a newer core's sites.  The core serves them on its
// schema record, which `namesQuery` asks for alone; the sites Explore's
// Home offers, which only Explore needs, `popularQuery` asks for on its
// own.  Browser-safe.

import { type Area, areaParts, type OffParts, partsOff } from "@arroxy/contract/areas";
import { BUILT_IN_PREFIX } from "@arroxy/contract/base";
import { Effect } from "effect";
import { formatBytes } from "./bytes.ts";
import type { Translate } from "./text.ts";

const systems: Readonly<Record<string, string>> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
};

/** What people call the operating system a record names by Node's word for it; one unknown here keeps that word. */
export const systemName = (os: string): string => systems[os] ?? os;

/** The names one core serves. */
export type Names = {
  readonly sites: ReadonlyMap<string, string>;
  /** The page that visits each site with a rule of its own that people visit. */
  readonly homes: ReadonlyMap<string, string>;
  readonly tools: ReadonlyMap<string, { readonly name: string; readonly about: string }>;
  /** The engines that are no tool and no site, the work Arroxy does itself. */
  readonly engines: ReadonlyMap<string, string>;
  /** The usual places by name, each with its folder on the core's computer as the core writes it. */
  readonly places: ReadonlyMap<string, string>;
  /** The core user's home folder as the core's computer writes it; none from a core that serves none. */
  readonly home?: string;
  /**
   * The folders the core reaches at another path than their own, longest
   * path first, as `pickedIn` reads them.  They change while the core runs,
   * so the queue's record serves them, never the schema, and a client that
   * wants them fills this in.
   */
  readonly picked?: ReadonlyArray<Picked>;
  /**
   * The areas the core turns off (`@arroxy/contract/areas`), whose screens a
   * client leaves out; unknown, so every one left out, until a core answers.
   */
  readonly off?: ReadonlySet<string>;
  /**
   * What each profile is named by, by key (`profileNames`), which
   * `Namer.profile` words when it is shown.  The schema serves none, so a
   * client that wants them `find`s the profiles and fills this in.
   */
  readonly profiles: ReadonlyMap<string, ProfileNaming>;
};

/** What the areas a core turns off own, so a client offers none of it; every area's until a core answers. */
export const offParts = ({ off }: Pick<Names, "off">): OffParts =>
  partsOff((Object.keys(areaParts) as ReadonlyArray<Area>).filter((a) => off?.has(a) !== false));

/** A folder the core reaches at `at`, whose own path on the computer is `own` (the contract's `PickedFolder`). */
export type Picked = { readonly at: string; readonly own: string };

/** What a client knows before the core answers, or from a core too old to serve names: keys. */
export const noNames: Names = {
  sites: new Map(),
  homes: new Map(),
  tools: new Map(),
  engines: new Map(),
  places: new Map(),
  profiles: new Map(),
};

/** The `find` that asks a core for its names alone (about 1 KB, not the whole schema). */
export const namesQuery = {
  of: { _tag: "schema" },
  fields: ["sites", "tools", "engines", "places", "home", "off"],
} as const;

/**
 * The `find` that asks a core for the messages of the enums a client lists
 * on their own (`listedEnums`), read only when a value of one has no words
 * in the client's catalog, so a core that adds a value no client knows is
 * the only one it costs.
 */
export const enumsQuery = { of: { _tag: "schema" }, fields: ["enums"] } as const;

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null;
const strings = (v: unknown, ...keys: ReadonlyArray<string>): v is Obj =>
  isObj(v) && keys.every((k) => typeof v[k] === "string");

/**
 * The names in `namesQuery`'s answer, or in a whole schema record, as the
 * CLI holds it; whatever else it holds, or an entry it can't read, is left
 * out, so that site or tool reads as its key.
 */
export const names = (answer: unknown): Names => {
  const page =
    isObj(answer) && Array.isArray(answer["projected"]) ? answer["projected"][0] : undefined;
  const from = isObj(page) ? page["fields"] : answer;
  const list = (k: string) =>
    isObj(from) && Array.isArray(from[k]) ? (from[k] as ReadonlyArray<unknown>) : [];
  return {
    sites: new Map(
      list("sites").flatMap((s) => (strings(s, "site", "name") ? [[s["site"], s["name"]]] : [])),
    ) as Names["sites"],
    homes: new Map(
      list("sites").flatMap((s) => (strings(s, "site", "home") ? [[s["site"], s["home"]]] : [])),
    ) as Names["homes"],
    tools: new Map(
      list("tools").flatMap((s) =>
        strings(s, "tool", "name", "about")
          ? [[s["tool"], { name: s["name"], about: s["about"] }]]
          : [],
      ),
    ) as Names["tools"],
    engines: new Map(
      list("engines").flatMap((s) =>
        strings(s, "engine", "name") ? [[s["engine"], s["name"]]] : [],
      ),
    ) as Names["engines"],
    places: new Map(
      list("places").flatMap((s) => (strings(s, "place", "path") ? [[s["place"], s["path"]]] : [])),
    ) as Names["places"],
    ...(isObj(from) && typeof from["home"] === "string" ? { home: from["home"] } : {}),
    off: new Set(list("off").filter((a): a is string => typeof a === "string")),
    profiles: new Map(),
  };
};

/** The `get` that asks a core for its picked folders alone, for a client that doesn't follow the queue; a core too old to serve them refuses it. */
export const pickedQuery = { ref: { _tag: "queue" }, fields: ["picked"] } as const;

/** The folders in `pickedQuery`'s answer or in a queue record, for `Names.picked`; undefined for none. */
export const pickedIn = (answer: unknown): ReadonlyArray<Picked> | undefined => {
  const from = isObj(answer) && isObj(answer["fields"]) ? answer["fields"] : answer;
  const list = isObj(from) && Array.isArray(from["picked"]) ? from["picked"] : [];
  const picked = (list as ReadonlyArray<unknown>).flatMap((p) =>
    strings(p, "at", "own") ? [{ at: p["at"], own: p["own"] } as Picked] : [],
  );
  return picked.length === 0 ? undefined : picked.sort((a, b) => b.at.length - a.at.length);
};

/** What a profile is named by: the name its user gave it, the built-in it is, and the core's English name. */
export type ProfileNaming = {
  readonly given?: string;
  readonly builtIn?: string;
  readonly message: string;
};

const namingOf = (r: Obj): ProfileNaming | undefined => {
  if (typeof r["message"] !== "string") return undefined;
  const spec = r["spec"];
  const given = isObj(spec) && typeof spec["name"] === "string" ? spec["name"] : "";
  return {
    message: r["message"],
    ...(given === "" ? {} : { given }),
    ...(typeof r["builtIn"] === "string" ? { builtIn: r["builtIn"] } : {}),
  };
};

// The one rule every client names a profile by: the name its user gave
// it, else the catalog's words for the built-in Arroxy ships, else the
// core's English name, which is also a newer core's built-in's.  Never
// the key.
const named = (p: ProfileNaming, t: Translate): string =>
  p.given ??
  (p.builtIn === undefined
    ? p.message
    : t(`code.value.BuiltInCode.${p.builtIn}`, { defaultValue: p.message }));

/** A profile record's name as every client words it (`Namer.profile` for one by its key). */
export const profileName = (r: Obj, t: Translate): string => {
  const p = namingOf(r);
  return p === undefined ? String(r["message"]) : named(p, t);
};

/**
 * What the profile records a `find` of profiles returns are named by, by
 * key, for `Names.profiles`; a record it can't read is left out.  Worded
 * when shown, so a built-in reads in the language the client speaks then.
 */
export const profileNames = (answer: unknown): ReadonlyMap<string, ProfileNaming> => {
  const list = isObj(answer) && Array.isArray(answer["records"]) ? answer["records"] : [];
  const out = new Map<string, ProfileNaming>();
  for (const r of list as ReadonlyArray<unknown>) {
    const key = isObj(r) && isObj(r["ref"]) ? r["ref"]["key"] : undefined;
    const p = isObj(r) ? namingOf(r) : undefined;
    if (typeof key === "string" && p !== undefined) out.set(key, p);
  }
  return out;
};

/**
 * `profileNames` of every profile a core has, through `find`, page by page:
 * a core serves a page at a time, so one page leaves the rest unnamed.
 */
export const everyProfileName = <E, R>(
  find: (
    query: typeof profilesQuery & { readonly page?: { readonly after: string } },
  ) => Effect.Effect<unknown, E, R>,
): Effect.Effect<ReadonlyMap<string, ProfileNaming>, E, R> =>
  Effect.gen(function* () {
    const out = new Map<string, ProfileNaming>();
    for (let after: string | undefined; ;) {
      const page = yield* find(
        after === undefined ? profilesQuery : { ...profilesQuery, page: { after } },
      );
      for (const [k, p] of profileNames(page)) out.set(k, p);
      after = isObj(page) && typeof page["next"] === "string" ? page["next"] : undefined;
      if (after === undefined) return out;
    }
  });

/** The `find` that asks a core for every profile, removed ones too, whose names `profileNames` reads. */
export const profilesQuery = {
  of: { _tag: "profile", where: { state: ["active", "removed"] } },
} as const;

/** A site Explore's Home offers: its key, its name for people and the page that visits it. */
export type HomeSite = { readonly site: string; readonly name: string; readonly home: string };

/** The `find` that asks a core for the sites Explore's Home offers, in a call of its own. */
export const popularQuery = { of: { _tag: "schema" }, fields: ["popular"] } as const;

/**
 * The sites in `popularQuery`'s answer, in the core's order; none from an
 * answer without them, and an entry it can't read is left out.
 */
export const popular = (answer: unknown): ReadonlyArray<HomeSite> => {
  const page =
    isObj(answer) && Array.isArray(answer["projected"]) ? answer["projected"][0] : undefined;
  const fields = isObj(page) ? page["fields"] : undefined;
  const list = isObj(fields) && Array.isArray(fields["popular"]) ? fields["popular"] : [];
  return list.flatMap((p: unknown) =>
    strings(p, "site", "name", "home")
      ? [{ site: p["site"], name: p["name"], home: p["home"] }]
      : [],
  ) as ReadonlyArray<HomeSite>;
};

/** The `find` that asks a core which choices act on what each kind makes. */
export const usesQuery = { of: { _tag: "schema" }, fields: ["uses"] } as const;

/**
 * The choices that can act on what each kind makes, from `usesQuery`'s
 * answer: a kind's choice set, absent for a kind the core lists none for,
 * which shows every choice.
 */
export const kindUses = (answer: unknown): ReadonlyMap<string, ReadonlySet<string>> => {
  const page =
    isObj(answer) && Array.isArray(answer["projected"]) ? answer["projected"][0] : undefined;
  const fields = isObj(page) ? page["fields"] : undefined;
  const list = isObj(fields) && Array.isArray(fields["uses"]) ? fields["uses"] : [];
  return new Map(
    list.flatMap((u: unknown) =>
      isObj(u) && typeof u["kind"] === "string" && Array.isArray(u["choices"])
        ? [[u["kind"], new Set(u["choices"].filter((c): c is string => typeof c === "string"))]]
        : [],
    ),
  ) as ReadonlyMap<string, ReadonlySet<string>>;
};

/** One core's names, bound to a translator, as a client words them. */
export type Namer = {
  /** A site's name: the generic site's key, its host, reads as itself. */
  readonly site: (key: string) => string;
  /**
   * The page that visits a site: the core's for a site with a rule, the
   * root of a generic site's host, which its key is (`nas.` for a host of
   * one label); none for a site no person visits, as SponsorBlock's API, a
   * key with no dot that no rule has, as BitTorrent's.
   */
  readonly home: (key: string) => string | undefined;
  /**
   * A profile's name by its key, as `profileName` words its record from
   * what `Names.profiles` holds; a key it holds nothing for, from a core
   * that served no profiles or a profile gone for good, reads as a
   * built-in's catalog name, else as the key itself.
   */
  readonly profile: (key: string) => string;
  /** A tool's name; a key it has none for, as itself. */
  readonly tool: (key: string) => string;
  /** An engine: a tool's, Arroxy's own work by the core's name for it, else a site's, such as SponsorBlock's, by its site's name. */
  readonly engine: (key: string) => string;
  /** A browser's name by its id, as its maker writes it; an id it has none for, as itself. */
  readonly browser: (id: string) => string;
  /** Where a sign-in comes from, as a fix says it: Explore, a browser with its profile, a cookies file, the extension. */
  readonly source: (source: unknown) => string | undefined;
  /** What a tool does for the user, when the core or the catalog says. */
  readonly about: (key: string) => string | undefined;
  /** A usual place's folder on the core's computer, as the core serves it; none from a core that serves none. */
  readonly placeFolder: (place: string) => string | undefined;
  /**
   * A path as the person's own computer has it: one in a folder the core
   * reaches at another path (`Names.picked`), under that folder's own path;
   * any other as it is.  What someone copies and a hint that tells the whole
   * path give this; what is opened or sent to the core stays the path the
   * core gave.
   */
  readonly ownPath: (path: string) => string;
  /**
   * A path as a person writes it: its `ownPath`, under the core user's home
   * folder as `~/…`.  Every path a window shows goes through it, a coded
   * message's too (`text`); a command to run gives a path as the core does,
   * and the command line prints each whole, as its names carry no home
   * (`wordingOf`).
   */
  readonly homeShort: (path: string) => string;
  /**
   * A usual place's name, as the computer calls it: the videos place is
   * Movies where its served folder is named so, as on a Mac. Every client
   * words a place this way.
   */
  readonly place: (place: string) => string;
  /** The usual places the core serves a folder for, in its order: what a place picker lists. */
  readonly places: ReadonlyArray<string>;
  /**
   * A language by its BCP 47 tag, such as `en`, as English; one the
   * runtime has no name for (`knownLanguage`) in words that show its tag:
   * Language "mfe"; a tag that isn't well-formed, as itself (`languageWords`).
   */
  readonly language: (tag: string) => string;
  /** Words as one list, such as "English and French". */
  readonly list: (words: ReadonlyArray<string>) => string;
  /** Words as alternatives, such as "a number or text". */
  readonly either: (words: ReadonlyArray<string>) => string;
  /** A size in bytes as every client shows one, such as "5.1 MB" (`formatBytes`). */
  readonly bytes: (n: number) => string;
  /** A subtitle track by its language and who made it: "German by people", "English made automatically". */
  readonly track: (track: { readonly language?: string; readonly automatic?: boolean }) => string;
};

// The languages Arroxy's own models know that a browser's trimmed ICU can't
// name, in each language Arroxy speaks and in their own: CLDR's names, as a
// whole ICU, such as Node's, holds them.  A model that brings such a language
// brings its line here.
const unnamedByBrowsers: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ba: {
    ar: "الباشكيرية",
    ba: "башҡорт",
    de: "Baschkirisch",
    en: "Bashkir",
    es: "baskir",
    fr: "bachkir",
    it: "baschiro",
    ja: "バシキール語",
    ko: "바슈키르어",
    nl: "Basjkiers",
    pl: "baszkirski",
    "pt-BR": "bashkir",
    ru: "башкирский",
    tr: "Başkırtça",
    uk: "башкирська",
    "zh-Hans": "巴什基尔语",
    "zh-Hant": "巴什喀爾文",
  },
};

/**
 * A language's name in `lang`'s words, by its BCP 47 tag, as the runtime's
 * `Intl` holds it, or, of those Arroxy's models know, as Arroxy does;
 * undefined for a tag neither has a name for, as the desktop app's trimmed
 * ICU has none for `aa` or `mfe`, and for one that isn't well-formed.
 */
export const knownLanguage = (lang: string): ((tag: string) => string | undefined) => {
  const names = new Intl.DisplayNames([lang], { type: "language", fallback: "none" });
  return (tag) => {
    try {
      const own = unnamedByBrowsers[tag.toLowerCase()];
      return names.of(tag) ?? own?.[lang] ?? own?.["en"];
    } catch {
      return undefined;
    }
  };
};

const wellFormed = (tag: string): boolean => {
  try {
    Intl.getCanonicalLocales(tag);
    return true;
  } catch {
    return false;
  }
};

/**
 * How every client words a language, by its BCP 47 tag, in `lang` through
 * `t`: its name (`knownLanguage`); one the runtime has no name for in words
 * that show its tag, Language "mfe"; a tag that isn't well-formed, which
 * names no language, as itself.
 */
export const languageWords = (t: Translate, lang: string): ((tag: string) => string) => {
  const known = knownLanguage(lang);
  return (tag) =>
    known(tag) ??
    (wellFormed(tag)
      ? t("code.language.unnamed", { code: tag, defaultValue: `Language \u201c${tag}\u201d` })
      : tag);
};

/**
 * A site as a message names it: `Namer.site`, but a generic site of one word
 * by its host alone, without the dot its key ends in, which a list of sites
 * keeps, since what it shows may be typed back.
 */
export const siteInMessage = (name: Namer, key: string): string =>
  name.site(key).replace(/\.$/, "");

// What follows `folder` in `path`, from its separator on; undefined for a
// path that isn't the folder or in it, as `/FAT2` isn't in `/FAT`.
const restIn = (folder: string, path: string): string | undefined => {
  if (!path.startsWith(folder)) return undefined;
  const rest = path.slice(folder.length);
  return rest === "" || /^[\\/]/.test(rest) ? rest : undefined;
};

/** `Namer.ownPath` for `Names.picked`. */
export const ownPathIn =
  (picked: Names["picked"] = []): Namer["ownPath"] =>
  (path) => {
    for (const { at, own } of picked) {
      const rest = restIn(at, path);
      if (rest !== undefined) return own + rest;
    }
    return path;
  };

/** `Namer.homeShort` for what `Names` has of the core's folders; every path as it is while no core has said any. */
export const homeShortIn = ({ home: served, picked }: Pick<Names, "home" | "picked">) => {
  const home = served?.replace(/[\\/]+$/, "");
  const ownPath = ownPathIn(picked);
  return (path: string): string => {
    const own = ownPath(path);
    const rest = home ? restIn(home, own) : undefined;
    return rest === undefined ? own : `~${rest}`;
  };
};

// The parts of an answer that go back to the core, or into a command, as
// they came: an action's call and an answer's next one, what a set of
// records is found by, a trouble, whose folder is its key, and what an add
// was given.  `picked` itself says both paths.
const asServed: ReadonlySet<string> = new Set([
  "call",
  "next",
  "arguments",
  "where",
  "trouble",
  "input",
  "inputs",
  "command",
  "picked",
]);
const escaped = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/**
 * A core's answer as a client that passes answers on reads it, such as an
 * agent's or a terminal's: every path in a folder of `picked`, alone or in a
 * sentence, as `Namer.ownPath` gives it, but for what goes back to the core
 * (`asServed`).  The shape stays, and so does a part with nothing to change.
 */
export const ownPathsIn = (picked: Names["picked"]): (<T>(answer: T) => T) => {
  if (picked === undefined) return (answer) => answer;
  const ownPath = ownPathIn(picked);
  const owns = new Map(picked.map((p) => [p.at, p.own]));
  // In a sentence, a folder's path ends where no name goes on: before a
  // space, a separator or a mark, a full stop only at a word's end.
  const said = new RegExp(
    `(?:${picked.map((p) => escaped(p.at)).join("|")})(?![\\p{L}\\p{M}\\p{N}_-]|\\.\\S)`,
    "gu",
  );
  const shown = (v: unknown, key: string): unknown => {
    if (typeof v === "string")
      return key !== "message" && /^([\\/]|[A-Za-z]:[\\/])/.test(v)
        ? ownPath(v)
        : v.replace(said, (at) => owns.get(at)!);
    if (Array.isArray(v)) {
      const all = v.map((x) => shown(x, key));
      return all.every((x, i) => x === v[i]) ? v : all;
    }
    if (!isObj(v)) return v;
    const all = Object.entries(v).map(([k, x]) => {
      // A field asked for by a dotted path is named by its last part.
      const name = k.slice(k.lastIndexOf(".") + 1);
      return [k, asServed.has(name) ? x : shown(x, name)] as const;
    });
    return all.every(([k, x]) => x === v[k]) ? v : Object.fromEntries(all);
  };
  return (answer) => shown(answer, "") as typeof answer;
};

/** `n`'s names through `t`, whose words are in `lang`, the language sizes, lists and languages read in. */
export const namer = (t: Translate, n: Names, lang = t.lang ?? "en"): Namer => {
  const site = (key: string) => t(`code.site.${key}`, { defaultValue: n.sites.get(key) ?? key });
  // A brand needs no entry, but a name in words, such as the JavaScript
  // runtime's, a translation gives.
  const tool = (key: string) =>
    t(`code.tool.${key}.name`, { defaultValue: n.tools.get(key)?.name ?? key });
  const profile = (key: string) => {
    const p = n.profiles.get(key);
    if (p !== undefined) return named(p, t);
    return key.startsWith(BUILT_IN_PREFIX)
      ? t(`code.value.BuiltInCode.${key.slice(BUILT_IN_PREFIX.length)}`, { defaultValue: key })
      : key;
  };
  const browserOf = (id: string) => t(`code.browser.${id}`, { defaultValue: id });
  const languageOf = languageWords(t, lang);
  const lists = new Intl.ListFormat(lang, { type: "conjunction" });
  const alternatives = new Intl.ListFormat(lang, { type: "disjunction" });
  return {
    language: languageOf,
    list: (words) => lists.format(words),
    either: (words) => alternatives.format(words),
    bytes: (n) => formatBytes(lang, n),
    track: ({ language, automatic }) => {
      const named =
        language === undefined
          ? t("code.subtitle_track.unknown", { defaultValue: "a language the site doesn't name" })
          : languageOf(language);
      return automatic === true
        ? t("code.subtitle_track.automatic", {
            language: named,
            defaultValue: `${named} made automatically`,
          })
        : t("code.subtitle_track.people", { language: named, defaultValue: `${named} by people` });
    },
    site,
    profile,
    home: (key) =>
      n.homes.get(key) ??
      (n.sites.has(key) || !key.includes(".") ? undefined : `https://${key.replace(/\.$/, "")}/`),
    tool,
    browser: (id) => t(`code.browser.${id}`, { defaultValue: id }),
    source: (src) => {
      if (!isObj(src) || typeof src["_tag"] !== "string") return undefined;
      const kind = src["_tag"];
      if (kind !== "browser") return t(`code.source.${kind}`, { defaultValue: kind });
      if (typeof src["browser"] !== "string")
        return t("code.source.browser_none", { defaultValue: "the browser you pick in Settings" });
      const browser = browserOf(src["browser"]);
      return typeof src["profile"] === "string"
        ? t("code.source.browser_profile", {
            browser,
            profile: src["profile"],
            defaultValue: `${browser} (${src["profile"]})`,
          })
        : t("code.source.browser", { browser, defaultValue: browser });
    },
    engine: (key) => (tool(key) !== key ? tool(key) : (n.engines.get(key) ?? site(key))),
    placeFolder: (place) => n.places.get(place),
    ownPath: ownPathIn(n.picked),
    homeShort: homeShortIn(n),
    place: (place) =>
      t(
        place === "videos" && /(^|[\\/])Movies$/.test(n.places.get(place) ?? "")
          ? "code.place.movies"
          : `code.place.${place}`,
        { defaultValue: place },
      ),
    places: [...n.places.keys()],
    about: (key) => {
      const served = n.tools.get(key)?.about;
      const own = t(`code.tool.${key}.about`, { defaultValue: "" });
      return own !== "" ? own : served;
    },
  };
};

/**
 * A coded thing's `site`, `tool`, `engine`, `browser`, `source`, `language`
 * and `languages` params, and those of `profileParams` the contract types
 * as a profile's key, as `name` words them; the others left out.
 */
export const namedParams = (
  name: Namer,
  params: unknown,
  profileParams: ReadonlyArray<string> = [],
): { readonly [param: string]: string } => {
  const ps = isObj(params) ? params : {};
  const out: { [param: string]: string } = {};
  if (typeof ps["language"] === "string") out["language"] = name.language(ps["language"]);
  const langs = ps["languages"];
  if (Array.isArray(langs) && langs.every((l) => typeof l === "string"))
    out["languages"] = name.list(langs.map(name.language));
  // Subtitle tracks, each by its language and who made it.
  const tracks = ps["tracks"];
  if (Array.isArray(tracks) && tracks.every(isObj))
    out["tracks"] = name.list(
      tracks.map((tr) =>
        name.track({
          ...(typeof tr["language"] === "string" ? { language: tr["language"] } : {}),
          automatic: tr["automatic"] === true,
        }),
      ),
    );
  if (typeof ps["site"] === "string") out["site"] = siteInMessage(name, ps["site"]);
  if (typeof ps["tool"] === "string") out["tool"] = name.tool(ps["tool"]);
  if (typeof ps["engine"] === "string") out["engine"] = name.engine(ps["engine"]);
  if (typeof ps["browser"] === "string") out["browser"] = name.browser(ps["browser"]);
  for (const p of profileParams) {
    const key = ps[p];
    if (typeof key === "string") out[p] = name.profile(key);
  }
  const source = name.source(ps["source"]);
  if (source !== undefined) out["source"] = source;
  return out;
};

/**
 * The core's English for each value of the enums in `enumsQuery`'s answer,
 * by enum and value; what it can't read is left out.
 */
export const enumMessages = (answer: unknown): ReadonlyMap<string, ReadonlyMap<string, string>> => {
  const page =
    isObj(answer) && Array.isArray(answer["projected"]) ? answer["projected"][0] : undefined;
  const from = isObj(page) ? page["fields"] : undefined;
  const list = isObj(from) && Array.isArray(from["enums"]) ? from["enums"] : [];
  const out = new Map<string, ReadonlyMap<string, string>>();
  for (const e of list as ReadonlyArray<unknown>) {
    if (!strings(e, "enum") || !Array.isArray(e["values"])) continue;
    const values = new Map<string, string>();
    for (const v of e["values"] as ReadonlyArray<unknown>)
      if (strings(v, "value", "message")) values.set(String(v["value"]), String(v["message"]));
    out.set(String(e["enum"]), values);
  }
  return out;
};
