// The manifest: which versions of each tool Arroxy runs, where each
// platform's build is, and the sites Arroxy refuses
// (packages/core/src/tools.ts, "Host's tools: one signed manifest";
// ARCHITECTURE.md, Engines, "The core refuses the sites its manifest
// names").  This module owns its
// schema; Host, the tests and the publish script read and write it only
// through here.
//
// Decoding is lenient, so an older core reads a manifest made for a newer
// one: an unknown tool, platform or field is skipped, and so is a build
// that lacks what a download needs, a name that isn't one folder name, a
// refused pattern `refuses` can't read, a consent region that isn't a
// two-letter code, or a version's source or a tool's licence that doesn't
// read, never failing the manifest.  Only the
// envelope (format, sequence, expiry) is required.

export type Platform = "darwin-arm64" | "darwin-x64" | "win32-x64" | "linux-x64" | "linux-arm64";
export const platforms: ReadonlyArray<Platform> = [
  "darwin-arm64",
  "darwin-x64",
  "win32-x64",
  "linux-x64",
  "linux-arm64",
];

// One platform's build of one version: a `.tar.br` holding exactly the
// files the tool runs.
export interface Build {
  readonly url: string;
  readonly sha256: string; // lowercase hex, of the archive
  readonly size: number; // bytes, of the archive
  // Each file the tool runs, by name, as a path relative to the unpacked folder.
  readonly files: { readonly [name: string]: string };
  // Added to every process run with the tool; "${dir}" stands for the
  // folder it is unpacked in, as for a library path only its processes see.
  readonly env?: { readonly [k: string]: string };
}
// The exact Corresponding Source of a version's builds, for a tool whose
// licence asks for it: one uncompressed tar of the source of each build,
// with a SOURCES.txt saying what each part is and where it came from.
// Served beside the builds; cores never fetch it.
export interface Source {
  readonly url: string;
  readonly sha256: string; // lowercase hex, of the tar
  readonly size: number; // bytes
}
export interface Version {
  readonly version: string;
  readonly platforms: { readonly [P in Platform]?: Build };
  readonly source?: Source;
}
// A version for the cores that meet every condition in `if`; a core never
// takes one with a condition it doesn't know, so a later list can add a
// condition with no harm to the cores before it.  `core`, an `x.y.z`: that
// Arroxy or a newer one, for a version that breaks something in an older
// release.  A pre-release comes before its release, so `1.0.1-rc.1` doesn't
// meet `1.0.1`, and a core run from source, `0.0.0-next`, meets none.
//
// It comes before all of `versions`, or right below the one `after` names, once
// a newer version is there for every core: it stays to fall back to, and leads
// again when the one it follows is no longer listed, as when it is withdrawn;
// so a list that drops that one for its age drops this too.  An installed version is known by
// its name alone, so a changed build of one, gated or not, takes a new name.
export interface Gated extends Version {
  readonly if: { readonly [condition: string]: string };
  readonly after?: string;
}
// A list names an upstream release only after the gate suite passes on
// it, and names each tool's newest two versions, the older carried from
// the last list (`build.ts --previous`), so a version pulled from the list
// stops and the one before it runs, and a computer that can't set the
// newest up keeps the older one it has.
export interface Tool {
  readonly versions: ReadonlyArray<Version>; // newest first
  // Versions not every core may run, newest first; a core sees one only
  // through `forCore`.  Arroxy 1.0.0 reads `versions` alone, and a tool only
  // later ones can run lists none there.
  readonly gated?: ReadonlyArray<Gated>;
  // The builds' licence, as an SPDX expression, for people reading the list.
  readonly licence?: string;
}
// A model that writes down speech or translates on the person's computer
// (packages/core/src/models.ts), whatever the platform.  Its key in `models` is
// its id, by which a core knows the engine that runs it: a core without that
// engine never shows the model, and files its engine couldn't read come under
// another id.
export interface ListedModel {
  readonly does: "speech" | "translation";
  readonly name: string;
  readonly by: string; // who made it
  readonly licence: string; // the files', as an SPDX expression
  readonly measured?: string; // whose measurement the marks go by, and when
  // How well it knows each language, by BCP 47 tag; a translator, how well it
  // translates into it.  `wrong`: words in 100, where that was measured.
  // One it doesn't know isn't named.
  readonly marks: {
    readonly [language: string]: { readonly mark: "good" | "weak"; readonly wrong?: number };
  };
  // Which files a language takes, by name, in the engine's own terms
  // (packages/engine/src/modelFiles.ts), kept unread.
  readonly needs: ModelNeeds;
  // Every file `needs` may name.  A name holds the first eight digits of the
  // file's SHA-256, so it is never given to other bytes, and files of an older
  // list and a newer one lie side by side.  Each host serves it under that name.
  readonly files: { readonly [name: string]: ModelFile };
}
export interface ModelFile {
  readonly sha256: string; // lowercase hex
  readonly size: number; // bytes
}
export interface ModelNeeds {
  readonly [use: string]: { readonly [language: string]: { readonly [part: string]: string } };
}
/** The stores a list may say have Arroxy's browser extension, and no other. */
export const extensionStores = ["firefox", "chrome", "edge"] as const;
export type ExtensionStore = (typeof extensionStores)[number];
export interface Manifest {
  readonly format: 1;
  readonly sequence: number; // a newer list has a higher one
  readonly expires: string; // RFC 3339
  // Where the next list and every build are served, each an
  // http(s) folder of files, tried in turn (`listSources`, `buildSources`):
  // hosts are untrusted, since every file is checked against a signed list.
  // A host holds `manifest.json`, its `manifest.json.sig`, and each build
  // the list names under its url's file name.
  readonly hosts: ReadonlyArray<string>;
  readonly tools: { readonly [tool: string]: Tool };
  // Arroxy 1.4 and older skip it.
  readonly models?: { readonly [id: string]: ListedModel };
  // The sites Arroxy refuses, as patterns `refuses` reads.  No reason is
  // kept: the list is public, and a refusal says only that Arroxy doesn't
  // download from the site, so a site refused for a new reason needs no
  // new code or release
  // (docs/adr/0014-remote-site-refusals.md).
  readonly refused: ReadonlyArray<string>;
  // Which downloaders have a turn at a site's links, in order, by site, what
  // the link names and who it goes out as (`scripts/tools/orders.json`;
  // ARCHITECTURE.md, Engines, "The resolver inside Sites").  Kept as the
  // list gave it, an object or empty: the core reads it entry by entry and
  // skips what it doesn't know (`readOrders`), so a newer list's site, shape
  // or downloader never fails the list.
  readonly orders: { readonly [site: string]: unknown };
  // The places, ISO 3166-1 alpha-2 codes, where the core asks before it
  // sends a usage report, beyond the ones it is built with.  A list only
  // ever adds a place to the one before it (`droppedPlaces`), so a newer list
  // can only make a core ask where it didn't, never send where it asked.
  readonly consentRegions: ReadonlyArray<string>;
  // The stores that have Arroxy's browser extension now, of `extensionStores`
  // alone: a list that names none, as every one before the field, means none.
  // A later list may leave one out again.  Nothing else of the extension ever
  // goes in a list (ARCHITECTURE.md, Subprocesses and files).
  readonly extensionStores: ReadonlyArray<ExtensionStore>;
  // Versions taken back, as `<tool>@<version>`: no later list names one until
  // it is restored (`scripts/tools/publish.ts`).  Kept here, signed, so what
  // publishes the next list needs no other record of them; cores ignore it.
  readonly withdrawn?: ReadonlyArray<string>;
}

export const DIR = "${dir}";

export const thisPlatform = (): Platform | undefined => {
  const p = `${process.platform}-${process.arch}`;
  return platforms.find((x) => x === p);
};

const isObject = (v: unknown): v is { readonly [k: string]: unknown } =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// A path inside the unpacked folder: relative, with no `..` step.
export const isInsidePath = (p: string): boolean =>
  p !== "" &&
  !p.startsWith("/") &&
  !p.startsWith("\\") &&
  !/^[A-Za-z]:/.test(p) &&
  !p.split(/[/\\]/).some((s) => s === ".." || s === "");

// A tool's or version's name, which names a folder of its own.
export const isFolderName = (s: string): boolean =>
  /^[A-Za-z0-9._-]+$/.test(s) && s !== "." && s !== "..";

const strings = (v: unknown, ok: (s: string) => boolean) => {
  if (!isObject(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, s] of Object.entries(v)) {
    if (typeof s !== "string" || !ok(s)) return undefined;
    out[k] = s;
  }
  return out;
};

// A file's hash and size.
const checked = (v: unknown): ModelFile | undefined => {
  if (!isObject(v)) return undefined;
  const { sha256, size } = v;
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return undefined;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) return undefined;
  return { sha256, size };
};
// A file the list names: where it is, its hash and its size.
const file = (v: unknown): Source | undefined => {
  const is = checked(v);
  if (is === undefined || !isObject(v)) return undefined;
  const { url } = v;
  return typeof url === "string" && /^https?:\/\//.test(url) ? { url, ...is } : undefined;
};

const build = (v: unknown): Build | undefined => {
  if (!isObject(v)) return undefined;
  const at = file(v);
  if (at === undefined) return undefined;
  const files = strings(v["files"], isInsidePath);
  if (files === undefined || Object.keys(files).length === 0) return undefined;
  const env = v["env"] === undefined ? {} : strings(v["env"], () => true);
  if (env === undefined) return undefined;
  return { ...at, files, ...(Object.keys(env).length > 0 ? { env } : {}) };
};

const version = (v: unknown): Version | undefined => {
  if (
    !isObject(v) ||
    typeof v["version"] !== "string" ||
    !isFolderName(v["version"]) ||
    !isObject(v["platforms"])
  )
    return undefined;
  const builds: { [P in Platform]?: Build } = {};
  for (const p of platforms) {
    const b = build(v["platforms"][p]);
    if (b !== undefined) builds[p] = b;
  }
  const source = file(v["source"]);
  return {
    version: v["version"],
    platforms: builds,
    ...(source === undefined ? {} : { source }),
  };
};

const gated = (v: unknown): Gated | undefined => {
  const of = version(v);
  if (of === undefined || !isObject(v)) return undefined;
  const conditions = strings(v["if"], () => true);
  // One with no condition belongs in `versions`: it isn't known who it is for.
  if (conditions === undefined || Object.keys(conditions).length === 0) return undefined;
  const { after } = v;
  if (after !== undefined && typeof after !== "string") return undefined;
  return { ...of, if: conditions, ...(after === undefined ? {} : { after }) };
};

const words = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
/** A model file's name on the hosts and on the disk: `name` with the hash it is known by before its first dot. */
export const modelFileName = (name: string, sha256: string): string =>
  name.replace(/^[^.]*/, (stem) => `${stem}.${sha256.slice(0, 8)}`);
// One lacking what it needs, or naming a file it doesn't list, isn't listed
// at all: half a model would fail only once a person had fetched it.
const listedModel = (v: unknown): ListedModel | undefined => {
  if (!isObject(v)) return undefined;
  const { does, name, by, licence, measured } = v;
  if (does !== "speech" && does !== "translation") return undefined;
  if (!words(name) || !words(by) || !isLicence(licence)) return undefined;
  if (!isObject(v["files"]) || !isObject(v["needs"]) || !isObject(v["marks"])) return undefined;
  const files: Record<string, ModelFile> = {};
  for (const [f, x] of Object.entries(v["files"])) {
    const is = checked(x);
    if (is === undefined || !isFolderName(f) || !f.includes(`.${is.sha256.slice(0, 8)}`))
      return undefined;
    files[f] = is;
  }
  const needs: Record<string, ModelNeeds[string]> = {};
  for (const [use, by] of Object.entries(v["needs"])) {
    if (!isObject(by)) return undefined;
    const of: Record<string, { readonly [part: string]: string }> = {};
    for (const [language, parts] of Object.entries(by)) {
      const named = strings(parts, (f) => Object.hasOwn(files, f));
      if (named === undefined) return undefined;
      of[language] = named;
    }
    needs[use] = of;
  }
  const marks: Record<string, ListedModel["marks"][string]> = {};
  for (const [language, m] of Object.entries(v["marks"])) {
    // A mark a newer list may know is a language this core can't speak of.
    if (!isObject(m) || (m["mark"] !== "good" && m["mark"] !== "weak")) continue;
    const wrong = m["wrong"];
    marks[language] = { mark: m["mark"], ...(typeof wrong === "number" ? { wrong } : {}) };
  }
  return { does, name, by, licence, ...(words(measured) ? { measured } : {}), marks, needs, files };
};

// An SPDX expression: identifiers, `+`, `AND`/`OR`/`WITH` and parentheses.
const isLicence = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9.+:() -]{1,200}$/.test(v) && v.trim() === v;

// A refused pattern as `refuses` reads it.
const anchored = (pattern: string) => new RegExp(`^https?://(?:www\\.)?(?:${pattern})`);
// A pattern `refuses` can read, never the empty one, which would refuse
// every link.
const readable = (pattern: string) => {
  if (pattern === "") return false;
  try {
    anchored(pattern);
    return true;
  } catch {
    return false;
  }
};

// Whether a link is at a site `refused` names: a pattern matches the whole
// link from its scheme, after an optional `www.`, as yt-dlp matches its own
// refused sites, whose patterns these are (`https?://(?:www\.)?(?:<pattern>)`),
// so a pattern may name a path, and a subdomain only where it names one.
// Each pattern is its own expression, so none changes how another reads.
export const refuses = (refused: ReadonlyArray<string>): ((link: string) => boolean) => {
  const res = refused.map(anchored);
  return (link) => res.some((re) => re.test(link));
};

export type Decoded =
  | { readonly _tag: "ok"; readonly list: Manifest }
  | { readonly _tag: "bad"; readonly why: string };

export const decodeList = (bytes: Uint8Array): Decoded => {
  let v: unknown;
  try {
    v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { _tag: "bad", why: "not JSON" };
  }
  if (!isObject(v) || v["format"] !== 1) return { _tag: "bad", why: "not format 1" };
  const { sequence, expires } = v;
  if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 0)
    return { _tag: "bad", why: "no sequence" };
  if (typeof expires !== "string" || Number.isNaN(Date.parse(expires)))
    return { _tag: "bad", why: "no expiry" };
  const tools: Record<string, Tool> = {};
  if (isObject(v["tools"]))
    for (const [name, t] of Object.entries(v["tools"])) {
      if (!isFolderName(name) || !isObject(t) || !Array.isArray(t["versions"])) continue;
      const versions = t["versions"].flatMap((x: unknown) => version(x) ?? []);
      const some = Array.isArray(t["gated"])
        ? t["gated"].flatMap((x: unknown) => gated(x) ?? [])
        : [];
      if (versions.length > 0 || some.length > 0)
        tools[name] = {
          versions,
          ...(some.length > 0 ? { gated: some } : {}),
          ...(isLicence(t["licence"]) ? { licence: t["licence"] } : {}),
        };
    }
  const models: Record<string, ListedModel> = {};
  if (isObject(v["models"]))
    for (const [id, m] of Object.entries(v["models"])) {
      const is = isFolderName(id) ? listedModel(m) : undefined;
      if (is !== undefined) models[id] = is;
    }
  const refused = Array.isArray(v["refused"])
    ? v["refused"].filter((p: unknown): p is string => typeof p === "string" && readable(p))
    : [];
  const orders = isObject(v["orders"]) ? v["orders"] : {};
  const hosts = Array.isArray(v["hosts"])
    ? v["hosts"].filter((h: unknown): h is string => typeof h === "string" && isHost(h))
    : [];
  const consentRegions = Array.isArray(v["consentRegions"])
    ? [...new Set(v["consentRegions"].filter(isRegion))]
    : [];
  const stores: unknown = v["extensionStores"];
  const isIn = extensionStores.filter((s) => Array.isArray(stores) && stores.includes(s));
  const withdrawn = Array.isArray(v["withdrawn"]) ? v["withdrawn"].filter(isWithdrawal) : [];
  return {
    _tag: "ok",
    list: {
      format: 1,
      sequence,
      expires,
      hosts,
      tools,
      ...(Object.keys(models).length === 0 ? {} : { models }),
      refused,
      orders,
      consentRegions,
      extensionStores: isIn,
      ...(withdrawn.length === 0 ? {} : { withdrawn }),
    },
  };
};

/** A version taken back as a list names it: `<tool>@<version>`. */
export const isWithdrawal = (w: unknown): w is string =>
  typeof w === "string" && w.split("@").length === 2 && w.split("@").every(isFolderName);

/** A consent region as a list names it: two capital letters. */
export const isRegion = (r: unknown): r is string => typeof r === "string" && /^[A-Z]{2}$/.test(r);

/** The places `previous` names that `next` leaves out: none, for a list that only adds. */
export const droppedPlaces = (
  previous: ReadonlyArray<string>,
  next: ReadonlyArray<string>,
): ReadonlyArray<string> => previous.filter((r) => !next.includes(r));

/** A host: an http(s) folder, named without a trailing slash, query or fragment. */
export const isHost = (h: string) => {
  try {
    const u = new URL(h);
    return /^https?:$/.test(u.protocol) && u.search === "" && u.hash === "" && !h.endsWith("/");
  } catch {
    return false;
  }
};

/** A build's file name on a host: its url's last part. */
export const fileOf = (url: string) => new URL(url).pathname.split("/").pop() ?? "";

/** Where the list after `list` is fetched from: its file on each of its hosts, in turn. */
export const listSources = (list: Manifest): ReadonlyArray<string> =>
  list.hosts.map((h) => `${h}/manifest.json`);

/**
 * Where `build` is fetched from, in turn: its own `url`, then its file on
 * each host of `list`.
 */
export const buildSources = (list: Manifest, build: Build): ReadonlyArray<string> => [
  ...new Set([build.url, ...list.hosts.map((h) => `${h}/${fileOf(build.url)}`)]),
];

/** Where a model's file is fetched from: under its name on each host of `list`, in turn. */
export const modelSources = (list: Manifest, name: string): ReadonlyArray<string> =>
  list.hosts.map((h) => `${h}/${name}`);

// Stable bytes for signing: what the publish script writes.
export const encodeList = (list: Manifest): Uint8Array =>
  new TextEncoder().encode(`${JSON.stringify(list, null, 2)}\n`);

export const isExpired = (list: Manifest, nowMs: number): boolean =>
  Date.parse(list.expires) <= nowMs;

// Whether `candidate` may replace `current`.  Only a higher sequence is
// newer, and a newer one past its expiry is refused, so a replayed old list
// never rolls tools back.  The list in use is never dropped for expiring.
export type Verdict = "newer" | "same" | "older" | "expired";
export const isNewer = (candidate: Manifest, current: Manifest, nowMs: number): Verdict =>
  candidate.sequence < current.sequence
    ? "older"
    : candidate.sequence === current.sequence
      ? "same"
      : isExpired(candidate, nowMs)
        ? "expired"
        : "newer";

/**
 * The tools a new list names: each tool `built` names, its new
 * version first, then the version `previous` listed after it, or, when
 * `previous` didn't list it, the newest `previous` listed, so a computer
 * that can't set the new one up keeps running the one it has.  A build
 * back to a version `previous` listed pulls every version listed above
 * it; one back to a version it didn't list needs the newer ones taken out
 * of `previous` first.  A tool `built` leaves out is dropped; each keeps
 * `built`'s licence.
 */
export const newestTwo = (
  built: Manifest["tools"],
  previous: Manifest["tools"],
): Manifest["tools"] =>
  Object.fromEntries(
    Object.entries(built).map(([tool, t]) => {
      const newest = t.versions[0];
      const listed = previous[tool]?.versions ?? [];
      const before = listed[listed.findIndex((v) => v.version === newest?.version) + 1];
      return [
        tool,
        {
          ...t,
          versions: newest === undefined ? [] : before === undefined ? [newest] : [newest, before],
        },
      ];
    }),
  );

/** Every version `tool` lists, whoever may run it, in no order. */
export const everyVersion = (tool: Tool): ReadonlyArray<Version> => [
  ...tool.versions,
  ...(tool.gated ?? []),
];

// Whether Arroxy `running` meets a `core` condition of `oldest` (`Gated`); a
// version either side that can't be read meets none.
const isCore = (running: string, oldest: string): boolean => {
  const parts = (v: string) => /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(v);
  const [r, o] = [parts(running), parts(oldest)];
  if (r === null || o === null || o[4] !== undefined) return false;
  for (const i of [1, 2, 3]) if (Number(r[i]) !== Number(o[i])) return Number(r[i]) > Number(o[i]);
  return r[4] === undefined;
};

/**
 * `list` as Arroxy `core` runs it: each tool's `versions` with the gated ones
 * it meets every condition of in their places (`Gated`), and no `gated`, so what
 * reads it knows of one kind of version.  A tool left with no version for this
 * core isn't named.
 */
export const forCore = (list: Manifest, core: string): Manifest => ({
  ...list,
  tools: Object.fromEntries(
    Object.entries(list.tools).flatMap(([name, { gated: all = [], ...tool }]) => {
      const mine = all.filter((g) =>
        Object.entries(g.if).every(([c, want]) => c === "core" && isCore(core, want)),
      );
      const isListed = (after: string | undefined) =>
        tool.versions.some((v) => v.version === after);
      const plain = ({ version, platforms, source }: Gated): Version => ({
        version,
        platforms,
        ...(source === undefined ? {} : { source }),
      });
      const versions = [
        ...mine.filter((g) => !isListed(g.after)).map(plain),
        ...tool.versions.flatMap((v) => [
          v,
          ...mine.filter((g) => g.after === v.version).map(plain),
        ]),
      ];
      return versions.length === 0 ? [] : [[name, { ...tool, versions }]];
    }),
  ),
});

// The versions of `tool` built for `platform`, newest first.
export const buildsFor = (
  list: Manifest,
  tool: string,
  platform: Platform,
): ReadonlyArray<{ readonly version: string; readonly build: Build }> =>
  (list.tools[tool]?.versions ?? []).flatMap((v) => {
    const b = v.platforms[platform];
    return b === undefined ? [] : [{ version: v.version, build: b }];
  });

/**
 * A listed version of `tool` as a person reads it on `platform`.  The list
 * names one FFmpeg for every computer, though Macs run another project's
 * build: "9.1-7-gb19b76de55-jf8.1.3-2" is FFmpeg 9.1 on Windows and Linux and
 * 8.1.3 on a Mac, whatever else stands between (scripts/tools/pins.json).
 * yt-dlp's and gallery-dl's lose the `-2` of a changed build of Arroxy's own.
 * Any other tool's version, and a name of another shape, reads as it is.
 */
export const readVersion = (tool: string, version: string, platform: Platform): string => {
  if (tool === "yt-dlp" || tool === "gallery-dl") return version.replace(/-\d+$/, "");
  if (tool !== "ffmpeg") return version;
  const mac = platform.startsWith("darwin-") ? /-jf(\d+(?:\.\d+)+)/.exec(version)?.[1] : undefined;
  return mac ?? /^\d+(?:\.\d+)+/.exec(version)?.[0] ?? version;
};
