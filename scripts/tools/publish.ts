// Puts a tools list on its hosts, signed: a list `build.ts --unsigned` made
// and tests ran on (`publish`), or the one served now with a version taken
// back or restored (`revise`); and takes a tool's files down (`takeDown`).
// `update.ts sign` runs it, in the one job of `.github/workflows/tools.yml`
// that has the keys.  It fetches, builds, unpacks and runs nothing of
// anyone else's, and needs no installed package, so no other code runs beside
// the keys.
//
// One runs at a time (the workflow's job sees to it), and each works from the
// list served when its turn comes: a build made on an older one is dropped, so
// no two lists share a sequence and a version taken back meanwhile stays back.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  decodeList,
  encodeList,
  everyVersion,
  fileOf,
  type Gated,
  isWithdrawal,
  type Manifest,
} from "../../packages/manifest/src/manifest.ts";
import { sign, verify } from "../../packages/manifest/src/sign.ts";
import {
  githubRelease,
  type Held,
  type Host,
  httpRun,
  LIST,
  PROBE,
  published,
  SIG,
  store,
} from "./hosts.ts";
import { compareVersions, newestOf } from "./versions.ts";

const DAY_MS = 86_400_000;
/** How long a list is good for: a core refuses to take one past it. */
export const LIFE_MS = 30 * DAY_MS;

const sha256 = (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest("hex");

interface Listed {
  readonly sha256: string;
  readonly size: number;
  readonly tool: string;
}
/** Each file a list names, its builds and source files, by its file name on a host. */
export const filesOf = (list: Manifest): ReadonlyMap<string, Listed> =>
  new Map(
    Object.entries(list.tools).flatMap(([tool, t]) =>
      everyVersion(t).flatMap((v) =>
        [...Object.values(v.platforms), ...(v.source === undefined ? [] : [v.source])].map(
          (f) => [fileOf(f.url), { sha256: f.sha256, size: f.size, tool }] as const,
        ),
      ),
    ),
  );

interface Signing {
  readonly hosts: ReadonlyArray<Host>; // in the order a list names them
  readonly privateKey: string;
  readonly publicKey: string; // the one cores ship
  readonly log?: (line: string) => void;
}

// The hosts that take a write, and the newest list any host serves.  Refused
// before anything is written: a key that isn't the one cores check with, and a
// host that doesn't answer or won't take a write, said with its answer; with
// `some`, only when no host takes one.  The list is read from those that refuse
// a write too: made on an older one, the next would undo what theirs withdrew.
const ready = async (o: Signing, some = false) => {
  if (o.hosts.length === 0) throw new Error("no hosts");
  const der = (key: string | crypto.KeyObject) =>
    crypto.createPublicKey(key).export({ type: "spki", format: "der" });
  if (!der(o.privateKey).equals(der(o.publicKey)))
    throw new Error("the signing key isn't the one whose public half cores ship");
  const log = o.log ?? (() => {});
  const hosts: Array<Host> = [];
  const refusals: Array<string> = [];
  for (const host of o.hosts)
    try {
      await host.put(PROBE, new Uint8Array(1));
      await host.remove(PROBE);
      hosts.push(host);
    } catch (e) {
      refusals.push(`${host.url} won't take a write: ${e instanceof Error ? e.message : e}`);
    }
  if (refusals.length > 0 && (!some || hosts.length === 0)) throw new Error(refusals.join("; "));
  const readable = o.hosts.map((host) => ({
    url: host.url,
    get: (name: string) =>
      hosts.includes(host) ? host.get(name) : host.get(name).catch(() => undefined),
  }));
  return { hosts, refusals, served: await published(readable, o.publicKey, log) };
};

// Writes the list `bytes`, decoded as `list`, over `before`, across all hosts:
// each file it names that a host lacks, from `made` or another host; a check
// that each host's public folder serves what it holds, so a list never names a
// folder that isn't its host; the list, then its signature; last, each file
// only `before` named goes, so a core never fetches a list whose builds aren't
// there yet.  Files no list named stay, and `takenDown`'s aren't looked for.
const write = async (
  o: Signing,
  bytes: Uint8Array<ArrayBuffer>,
  list: Manifest,
  before: Manifest,
  made: ReadonlyMap<string, string> = new Map(),
  takenDown: ReadonlyArray<string> = [],
) => {
  const log = o.log ?? (() => {});
  const files = [...filesOf(list)].filter(([, f]) => !takenDown.includes(f.tool));
  const held = new Map<Host, ReadonlyMap<string, Held>>();
  for (const host of o.hosts) held.set(host, await host.files());
  const isHeld = (host: Host, name: string, f: Listed) => {
    const h = held.get(host)?.get(name);
    return h?.size === f.size && h.sha256 === f.sha256;
  };
  // Found before the first upload, so a file no one has stops it whole.
  const lacking = files.flatMap(([name, f]) => {
    const to = o.hosts.filter((host) => !isHeld(host, name, f));
    if (to.length === 0) return [];
    const from = made.get(name) ?? o.hosts.find((host) => isHeld(host, name, f));
    if (from === undefined)
      throw new Error(`no host serves ${name} intact, and the build doesn't hold it`);
    return [{ name, f, to, from }];
  });
  for (const { name, f, to, from } of lacking) {
    const file = typeof from === "string" ? fs.readFileSync(from) : await from.get(name);
    if (file === undefined || sha256(file) !== f.sha256)
      throw new Error(`${name} isn't the file the list names`);
    for (const host of to) {
      log(`${host.url}: uploading ${name}`);
      await host.put(name, new Uint8Array(file));
    }
  }
  const [proof] = [
    ...files.filter(([name]) => made.has(name)),
    ...files.toSorted(([, a], [, b]) => a.size - b.size),
  ];
  if (proof === undefined) throw new Error("the new list names no builds");
  for (const host of o.hosts) {
    const served = await host.served(proof[0]);
    if (served === undefined || sha256(served) !== proof[1].sha256)
      throw new Error(`${host.url} doesn't serve what was written to its host`);
  }
  const sig = sign(bytes, o.privateKey);
  if (!verify(bytes, sig, o.publicKey)) throw new Error("the new list doesn't check");
  for (const host of o.hosts) {
    await host.put(LIST, bytes);
    await host.put(SIG, new Uint8Array(sig));
  }
  const named = filesOf(list);
  for (const host of o.hosts)
    for (const name of filesOf(before).keys())
      if (!named.has(name)) {
        log(`${host.url}: deleting ${name}`);
        await host.remove(name);
      }
  log(`published list ${list.sequence}, good until ${list.expires}`);
};

/**
 * Throws unless `after` differs from `before` only as an update of `tool` that
 * no one looked at may: in its sequence, its expiry and `version` of `tool`,
 * newer than every one `before` lists, for every core or gated.  The
 * others it lists are `before`'s, for the same cores; only the place of a gated
 * one (`after`) may change.
 */
export const updatesOnly = (
  before: Manifest,
  after: Manifest,
  { tool, version }: { readonly tool: string; readonly version: string },
) => {
  const rest = (l: Manifest) => ({
    ...l,
    sequence: 0,
    expires: "",
    tools: { ...l.tools, [tool]: { ...l.tools[tool], versions: [], gated: [] } },
  });
  if (!isDeepStrictEqual(rest(before), rest(after)))
    throw new Error(`the new list changes more than ${tool}'s versions`);
  const [was, is] = [before.tools[tool], after.tools[tool]];
  const newest = was && newestOf(everyVersion(was).map((v) => v.version));
  if (was === undefined || is === undefined || newest === undefined || is.versions.length === 0)
    throw new Error(`the new list names no ${tool}`);
  const unplaced = (all: ReadonlyArray<Gated> = []) => all.map(({ after: _after, ...g }) => g);
  const notIn = (all: ReadonlyArray<unknown>) => (v: unknown) =>
    !all.some((w) => isDeepStrictEqual(w, v));
  const added = [
    ...is.versions.filter(notIn(was.versions)),
    ...unplaced(is.gated).filter(notIn(unplaced(was.gated))),
  ];
  if (added.length > 1) throw new Error(`the new list changes ${tool}'s older versions`);
  const [one] = added;
  if (one?.version !== version)
    throw new Error(`the new list adds ${tool} ${one?.version ?? "at no version"}, not ${version}`);
  if (!(compareVersions(version, newest) > 0))
    throw new Error(`the new list's ${tool} ${version} isn't newer than ${newest}`);
};

/**
 * Signs and publishes the list in `folder`, which `build.ts --unsigned` made on
 * the list of sequence `base`, beside each build no host holds yet, and answers
 * it; or answers `overtaken`, writing nothing, when another list was published
 * since: its builds were made and tested for one that is gone, and the next
 * look builds again if there is still a reason to.
 *
 * Refused before anything is written, besides what `ready` refuses: no list
 * served, or hosts other than the served list's unless `moveHosts`, which a
 * tool taken down rules out, since the old hosts' files would stay; a list
 * whose SHA-256 isn't `sha256`, the one tests ran on; one that isn't newer,
 * expires later than a list may, names other hosts or a version withdrawn,
 * forgets a withdrawal, puts a gated version after one it doesn't name, which
 * would lead every core back to it, or names a taken-down tool other than as
 * the served one does; with `only`, one whose change isn't that version alone (`updatesOnly`); and a file
 * that isn't the one the list names.  Then it writes, as `write` says.
 */
export const publish = async (
  o: Signing & {
    readonly folder: string;
    readonly sha256: string;
    readonly base: number;
    readonly only?: { readonly tool: string; readonly version: string };
    readonly moveHosts?: boolean;
    readonly takenDown?: ReadonlyArray<string>;
    readonly nowMs?: number;
  },
): Promise<
  | { readonly _tag: "published"; readonly list: Manifest }
  | { readonly _tag: "overtaken"; readonly by: number }
> => {
  const takenDown = o.takenDown ?? [];
  const before = (await ready(o)).served?.list;
  if (before === undefined) throw new Error("no host serves a list");
  if (before.sequence !== o.base) return { _tag: "overtaken", by: before.sequence };
  const urls = o.hosts.map((h) => h.url).join();
  if (before.hosts.join() !== urls && o.moveHosts !== true)
    throw new Error(`the served list names ${before.hosts.join(", ")}, not ${urls}`);
  if (takenDown.length > 0 && o.moveHosts === true)
    throw new Error("a takedown and a move to other hosts go in two publishes");

  const bytes = new Uint8Array(fs.readFileSync(path.join(o.folder, LIST)));
  if (sha256(bytes) !== o.sha256) throw new Error("the new list isn't the one that was tested");
  const decoded = decodeList(bytes);
  if (decoded._tag === "bad") throw new Error(`the new list is ${decoded.why}`);
  const { list } = decoded;
  if (list.hosts.join() !== urls) throw new Error("the new list names other hosts");
  if (list.sequence <= before.sequence)
    throw new Error(`the new list's sequence isn't above ${before.sequence}`);
  if (Date.parse(list.expires) > (o.nowMs ?? Date.now()) + LIFE_MS)
    throw new Error(`the new list expires ${list.expires}, later than a list may`);
  if (!isDeepStrictEqual(list.withdrawn ?? [], before.withdrawn ?? []))
    throw new Error("the new list withdraws other versions than the served one");
  for (const [tool, t] of Object.entries(list.tools))
    for (const { version } of everyVersion(t))
      if (list.withdrawn?.includes(`${tool}@${version}`) === true)
        throw new Error(`the new list names ${tool} ${version}, which was withdrawn`);
  for (const [tool, t] of Object.entries(list.tools))
    for (const { version, after } of t.gated ?? [])
      if (after !== undefined && !t.versions.some((v) => v.version === after))
        throw new Error(
          `the new list puts ${tool} ${version} after ${after}, which it doesn't name`,
        );
  for (const tool of takenDown)
    if (!isDeepStrictEqual(list.tools[tool], before.tools[tool]))
      throw new Error(`the new list doesn't name ${tool}, taken down, as the served list did`);
  if (o.only !== undefined) updatesOnly(before, list, o.only);

  const made = new Map<string, string>();
  for (const [name, f] of filesOf(list)) {
    const file = path.join(o.folder, name);
    if (!fs.existsSync(file)) continue;
    if (takenDown.includes(f.tool))
      throw new Error(`${name} is built, but ${f.tool} is taken down`);
    if (sha256(fs.readFileSync(file)) !== f.sha256)
      throw new Error(`${name} isn't the build the new list names`);
    made.set(name, file);
  }
  await write(o, bytes, list, before, made, takenDown);
  return { _tag: "published", list };
};

/**
 * `list` without the versions `what` names (`<tool>@<version>`), which no later
 * list names until `restored`: each tool goes on at its next version listed.
 * Throws on a tool's only version, which leaves nothing to run, and on one the
 * list doesn't name, so a mistyped version doesn't pass for the one meant.
 */
export const withdrawn = (list: Manifest, what: ReadonlyArray<string>): Manifest => {
  const named = Object.entries(list.tools).flatMap(([tool, t]) =>
    everyVersion(t).map((v) => `${tool}@${v.version}`),
  );
  const missing = what.filter((w) => !named.includes(w));
  if (missing.length > 0)
    throw new Error(`the list names no ${missing.join(", ")}, but ${named.join(", ")}`);
  const tools = Object.fromEntries(
    Object.entries(list.tools).map(([tool, t]) => {
      const stays = (v: { readonly version: string }) => !what.includes(`${tool}@${v.version}`);
      const { gated = [], ...rest } = t;
      const versions = t.versions.filter(stays);
      if (versions.length === 0)
        throw new Error(`${tool} has no other version listed that every Arroxy may go back to`);
      // One that came after a version taken back leads now.
      const left = gated
        .filter(stays)
        .map(({ after, ...g }) =>
          versions.some((v) => v.version === after) && after !== undefined ? { ...g, after } : g,
        );
      return [tool, { ...rest, versions, ...(left.length === 0 ? {} : { gated: left }) }];
    }),
  );
  return keptOut({ ...list, tools }, what);
};

const keptOut = (list: Manifest, what: ReadonlyArray<string>): Manifest => ({
  ...list,
  withdrawn: [...new Set([...(list.withdrawn ?? []), ...what])],
});

/**
 * `list` with the versions `what` names kept out of every list to come until
 * `restored`, for one upstream has out and no list names yet.  Throws on one
 * the list names, which is `withdrawn`'s.
 */
export const blocked = (list: Manifest, what: ReadonlyArray<string>): Manifest => {
  for (const w of what) {
    const [tool = "", version] = w.split("@");
    if (!isWithdrawal(w) || list.tools[tool] === undefined)
      throw new Error(`${w} isn't a listed tool's <tool>@<version>`);
    if (everyVersion(list.tools[tool]).some((v) => v.version === version))
      throw new Error(`the list names ${w}: withdraw it`);
  }
  return keptOut(list, what);
};

/** `list` with `what` allowed again: the next update may name them. */
export const restored = (list: Manifest, what: ReadonlyArray<string>): Manifest => {
  for (const w of what)
    if (list.withdrawn?.includes(w) !== true) throw new Error(`${w} isn't withdrawn`);
  const { withdrawn: was, ...rest } = list;
  const left = (was ?? []).filter((w) => !what.includes(w));
  return left.length === 0 ? rest : { ...rest, withdrawn: left };
};

/**
 * Publishes the list served now as `change` makes it, with no build: its
 * sequence the next one, good for a full term again.  `takenDown` names the
 * tools whose files are off the hosts.  An `urgent` change, a withdrawal, is
 * written to every host that takes a write, since cores take the newest list any
 * host serves, then throws naming those that didn't: they serve the list before
 * until the next one.  Any other needs every host.
 */
export const revise = async (
  o: Signing & {
    readonly change: (list: Manifest) => Manifest;
    readonly urgent?: boolean;
    readonly takenDown?: ReadonlyArray<string>;
    readonly nowMs?: number;
  },
): Promise<Manifest> => {
  const { hosts, refusals, served } = await ready(o, o.urgent);
  if (served === undefined) throw new Error("no host serves a list");
  const before = served.list;
  const nowMs = o.nowMs ?? Date.now();
  const list: Manifest = {
    ...o.change(before),
    sequence: Math.max(Math.floor(nowMs / 1000), before.sequence + 1),
    expires: new Date(nowMs + LIFE_MS).toISOString(),
  };
  const bytes = new Uint8Array(encodeList(list));
  await write({ ...o, hosts }, bytes, list, before, new Map(), o.takenDown);
  if (refusals.length > 0)
    throw new Error(`published on ${hosts.map((h) => h.url).join()} alone: ${refusals.join("; ")}`);
  return list;
};

/**
 * Deletes from every host the files of each tool `tools` names, which the
 * served list must name and goes on naming, so installed copies keep running.
 */
export const takeDown = async (o: Signing, tools: ReadonlyArray<string>) => {
  const before = (await ready(o)).served?.list;
  for (const tool of tools)
    if (before?.tools[tool] === undefined)
      throw new Error(`${tool} is taken down, but no served list names it`);
  if (before === undefined) return;
  for (const host of o.hosts) {
    const held = await host.files();
    for (const [name, f] of filesOf(before))
      if (tools.includes(f.tool) && held.has(name)) {
        o.log?.(`${host.url}: deleting ${name}, taken down`);
        await host.remove(name);
      }
  }
};

/**
 * The tools' hosts, in the order a published list names them: the tools
 * repo's GitHub release first, then the store on Arroxy's own server.  A
 * core takes a build from the first host that serves it, so GitHub carries
 * the downloads and the server is their fallback; it still reads the list
 * itself from every host, so one host can't hide a newer list.  The first
 * host is also each build's own `url` in the list.
 */
export const toolHosts = (o: {
  readonly storeUrl: string;
  readonly storeToken: string;
  readonly githubRepo: string; // owner/name
  readonly githubTag: string;
  readonly githubToken: string;
}): ReadonlyArray<Host> => [
  githubRelease({ repo: o.githubRepo, tag: o.githubTag, token: o.githubToken }),
  store({
    url: o.storeUrl.replace(/\/$/, ""),
    run: httpRun({ url: o.storeUrl, token: o.storeToken }),
  }),
];
