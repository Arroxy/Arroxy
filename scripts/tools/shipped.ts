// The tools list a package carries: every package holds a folder of
// `manifest.json`, its signature `manifest.json.sig` and the public key
// `manifest.pub`, which a user's core trusts (`--tools`; the core's
// `readBuiltIn`).  A release's folder holds the newest list the tools hosts
// serve, checked against the key `shipped.json` commits; any other build's
// holds a list signed at build time with a key thrown away, which names no
// host and no tool, only the refused sites, so every package's core starts
// the same way and only a release's sets up tools.
//
// `shipped.json` is `{ "url": <a tools host, as lists name them>,
// "publicKey": <PEM> }`: the trust root, committed so each release's own
// history holds it.  tools.yml publishes with its private half.  After a
// publish that moves the hosts, `url` must name one of the new ones.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  buildsFor,
  decodeList,
  encodeList,
  forCore,
  isHost,
  type Manifest,
  type Platform,
  platforms,
} from "../../packages/manifest/src/manifest.ts";
import { generateKeys, sign, verify } from "../../packages/manifest/src/sign.ts";
import { type Host, LIST, published, servedHost, SIG } from "./hosts.ts";
import { ordersOf } from "./orders.ts";
import { mainSettings } from "./settings.ts";
import { refusedPatterns, unrefused } from "./refused.ts";
import { compareVersions } from "./versions.ts";

export const SHIPPED = path.join(import.meta.dirname, "shipped.json");

/** The folder's three files, by the names the core reads. */
export { LIST, SIG };
export const KEY = "manifest.pub";

export interface Shipped {
  readonly url: string;
  readonly publicKey: string;
}

/** `shipped.json`; throws, naming the file, when it is missing or wrong. */
export const readShipped = (file = SHIPPED): Shipped => {
  if (!fs.existsSync(file))
    throw new Error(`${file} is missing: a release carries the tools list its public key checks`);
  const v = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Shipped>;
  const ed25519 = (pem: string) => {
    try {
      return crypto.createPublicKey(pem).asymmetricKeyType === "ed25519";
    } catch {
      return false;
    }
  };
  if (
    typeof v.url !== "string" ||
    !isHost(v.url) ||
    typeof v.publicKey !== "string" ||
    !ed25519(v.publicKey)
  )
    throw new Error(
      `${file} must be { "url": <a tools host, no trailing slash>, "publicKey": <an Ed25519 public key's PEM> }`,
    );
  return { url: v.url, publicKey: v.publicKey };
};

/** A list as a package carries it. */
export interface Carried {
  readonly list: Manifest;
  readonly bytes: Uint8Array;
  readonly sig: Uint8Array;
}

/**
 * The newest list that checks against `shipped.publicKey`, from `shipped.url`
 * and every host its list names.  Throws when no host serves one, or when
 * any host doesn't answer, where a core would pass it over: a release
 * waits until every host answers rather than carry a list one of them
 * may have a newer one than.
 */
export const fetchCarried = async (
  shipped: Shipped,
  host: (url: string) => Pick<Host, "url" | "get"> = servedHost,
  log: (line: string) => void = (line) => console.error(line),
): Promise<Carried> => {
  const first = await published([host(shipped.url)], shipped.publicKey, log);
  if (first === undefined) throw new Error(`${shipped.url} serves no tools list`);
  const urls = [...new Set([shipped.url, ...first.list.hosts])];
  const newest = (await published(urls.map(host), shipped.publicKey, log)) ?? first;
  return newest;
};

/** A week: how long a built release may wait for its gate and Publish. */
const MARGIN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * What keeps `list` from being carried by a release built at `nowMs`, one
 * sentence each: it expires within a week, it lets through one of the
 * DRM list's example links, as a list published before `refused.json`
 * changed does, its `orders` aren't `orders.json`'s, as a list published
 * before the order changed doesn't carry it, its `extensionStores` aren't
 * `extension-stores.json`'s, or it gives Arroxy `release`,
 * when one is named, a tool other than the pinned one its tests ran on or a
 * later one: a release starts, offline too, on the tools it was tested with.
 * It may lack a tool whose pinned version was taken back and left the list.
 * None means it may be carried.
 */
export const carriedProblems = (
  list: Manifest,
  nowMs: number,
  release?: string,
  through: (list: Manifest) => ReadonlyArray<string> = unrefused,
): ReadonlyArray<string> => {
  const problems = [];
  if (Date.parse(list.expires) - nowMs < MARGIN_MS)
    problems.push(
      `the tools list ${list.sequence} expires ${list.expires}, within a week: run the tools workflow`,
    );
  const links = through(list);
  if (links.length > 0)
    problems.push(
      `the tools list ${list.sequence} lets through ${links.length} of yt-dlp's DRM example links, such as ${links[0]}: run the tools workflow, which carries refused.json`,
    );
  if (JSON.stringify(list.orders) !== JSON.stringify(ordersOf()))
    problems.push(
      `the tools list ${list.sequence} carries another downloader order than orders.json: run the tools workflow, which carries orders.json`,
    );
  if (list.extensionStores.join() !== mainSettings().extensionStores.join())
    problems.push(
      `the tools list ${list.sequence} names other stores that have the browser extension than extension-stores.json: run the tools workflow, which carries extension-stores.json`,
    );
  const pins = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "pins.json"), "utf8")) as {
    readonly [tool: string]: {
      readonly version: string;
      readonly platforms?: { readonly [P in Platform]?: unknown };
    };
  };
  if (release !== undefined) {
    const forRelease = forCore(list, release);
    for (const [tool, { version, platforms: pinned }] of Object.entries(pins)) {
      if (list.tools[tool] === undefined && list.withdrawn?.includes(`${tool}@${version}`) === true)
        continue;
      // A script of Arroxy's own names no platform: one build serves them all.
      for (const platform of pinned === undefined
        ? platforms
        : platforms.filter((p) => pinned[p])) {
        const listed = buildsFor(forRelease, tool, platform)[0]?.version;
        if (listed !== version && !(compareVersions(listed ?? "", version) > 0))
          problems.push(
            `the tools list ${list.sequence} gives Arroxy ${release} ${tool} ${listed ?? "at no version"} on ${platform}, and pins.json pins ${version}: run the tools workflow`,
          );
      }
    }
  }
  return problems;
};

/**
 * Writes into `out` the folder a package carries: `carried` with
 * `publicKey`, after checking the signature, or, with neither, a list
 * signed by a key made here and thrown away.
 */
export const writeTools = (
  out: string,
  carried?: { readonly bytes: Uint8Array; readonly sig: Uint8Array; readonly publicKey: string },
) => {
  fs.mkdirSync(out, { recursive: true });
  const files =
    carried === undefined
      ? (() => {
          const keys = generateKeys();
          const list: Manifest = {
            format: 1,
            sequence: 0,
            expires: "2100-01-01T00:00:00Z",
            hosts: [],
            consentRegions: [],
            extensionStores: [],
            tools: {},
            refused: refusedPatterns(),
            orders: ordersOf(),
          };
          const bytes = encodeList(list);
          return { bytes, sig: sign(bytes, keys.privateKey), publicKey: keys.publicKey };
        })()
      : carried;
  if (!verify(files.bytes, files.sig, files.publicKey) || decodeList(files.bytes)._tag === "bad")
    throw new Error("the tools list doesn't check against the key it would ship with");
  fs.writeFileSync(path.join(out, LIST), files.bytes);
  fs.writeFileSync(path.join(out, SIG), files.sig);
  fs.writeFileSync(path.join(out, KEY), files.publicKey);
};
