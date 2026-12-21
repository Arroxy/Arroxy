// Publishes a new tools list to its hosts: fetches the list the
// hosts serve now, checked with the signing key's public half, with its
// builds; builds the new list on it with `build.ts --previous`, so each
// tool keeps the version the hosts served before the new one
// (`newestTwo`); then puts the new list's builds and the list on each host
// and takes off the builds only the old list named.  A version's source
// file (the Corresponding Source of its builds) goes with its builds, and
// everything said of a build here holds for it.  Runs where `build.ts`
// may run (its header says where), in CI by `.github/workflows/tools.yml`,
// whose `tools` environment gives the keys.
//
//   node scripts/tools/publish.ts --store-url <url>
//     --github-repo <owner/name> --github-tag <tag> [--public-key <pem file>]
//     [--pull <tool>@<version>,…] [--first] [--move-hosts] [--mirror <url>]
//
// Keys, never on the command line: ARROXY_TOOLS_KEY (the list's signing
// key, PEM), STORE_TOKEN (the store's upload token), GITHUB_TOKEN.
// `toolHosts` names the hosts and their order.  `--pull` is `build.ts`'s,
// for a build back to a version the hosts no longer list.  `--first` lets a publish start from no list, which
// is otherwise refused, so a host that lost its files can't make a list
// that drops every tool's older version.  `--move-hosts` lets the new
// list name other hosts than the served one (moving hosts is a list
// update); without it a typo in a host can't end cores' list updates.
// The signing key must match the key cores ship: `shipped.json`'s, or
// `--public-key`'s for a list no release carries, such as a dev one.
//
// A tool taken down is named in `taken-down.json` (`{"tools": [...]}`)
// and published: its files leave every host, and the list keeps naming it
// as the served list did, so installed copies keep running, while nothing
// rebuilds and uploads it again.  Lifting a takedown is taking it out of the
// file: the next publish builds it anew, and `--pull` leaves out the older
// version no host serves.

import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { decodeList, fileOf, type Manifest } from "../../packages/manifest/src/manifest.ts";
import { verify } from "../../packages/manifest/src/sign.ts";
import {
  githubRelease,
  type Held,
  type Host,
  holds,
  LIST,
  PROBE,
  published,
  SIG,
  httpRun,
  store,
} from "./hosts.ts";
import { readShipped } from "./shipped.ts";

const sha256 = (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest("hex");
const same = (a: Uint8Array | undefined, b: Uint8Array) =>
  a !== undefined && Buffer.from(a).equals(Buffer.from(b));

// Each file a list names, its builds and source files, by its file name on
// a host, with its tool.
const filesOf = (list: Manifest) =>
  new Map(
    Object.entries(list.tools).flatMap(([tool, t]) =>
      t.versions.flatMap((v) =>
        [...Object.values(v.platforms), ...(v.source === undefined ? [] : [v.source])].map(
          (f) => [fileOf(f.url), { sha256: f.sha256, tool }] as const,
        ),
      ),
    ),
  );

/**
 * Publishes the list `build` makes to `hosts`, named in the list in this
 * order, and returns it.  `build` writes into `out` a list signed with
 * `privateKey`, which names `hosts`, and the builds it names, listed at
 * `baseUrl`; `previous`, when the hosts served a list, is a folder holding
 * that list, its signature and each of its builds some host served intact
 * but a taken-down tool's (`build.ts --previous`), and `takenDown` the tools it carries from that
 * list as listed, building none (`--taken-down`).
 *
 * Refused before anything is written: a `privateKey` that isn't the half of
 * `publicKey`, the key cores ship; no list served unless `first`; hosts
 * other than the served list's unless `moveHosts`; a takedown with
 * `moveHosts`, which would leave the old hosts' files; a host that doesn't
 * answer; a taken-down tool the served list doesn't name; a host that
 * won't take a write, with its answer (`PROBE`, put and removed again), so a
 * token that can't write fails the publish in seconds, not after the build.
 * Then each taken-down tool's builds leave every host, whatever comes after.
 * Refused before anything else is written: a new list that doesn't check,
 * isn't newer, names other hosts or no build, names a taken-down tool other than
 * as the served list did, names a build `out` lacks, or one of a
 * taken-down tool that `out` has.  Then, across all hosts: the builds; a
 * check that each host's public folder serves what was
 * written, so a list never names a folder that isn't its host; the list and
 * its signature; last, each build only the served list named, so a core
 * never fetches a list whose builds aren't there yet.  Files no list named
 * stay.
 */
export const publish = async (o: {
  readonly hosts: ReadonlyArray<Host>;
  readonly privateKey: string;
  readonly publicKey: string;
  readonly first?: boolean;
  readonly moveHosts?: boolean;
  readonly takenDown?: ReadonlyArray<string>;
  readonly work: string; // an empty folder
  readonly build: (b: {
    readonly previous: string | undefined;
    readonly out: string;
    readonly baseUrl: string;
    readonly hosts: ReadonlyArray<string>;
    readonly takenDown: ReadonlyArray<string>;
  }) => Promise<void>;
  readonly log?: (line: string) => void;
}): Promise<Manifest> => {
  const log = o.log ?? (() => {});
  const [firstHost] = o.hosts;
  if (firstHost === undefined) throw new Error("no hosts");
  const signs = crypto.createPublicKey(o.privateKey).export({ type: "spki", format: "der" });
  if (!signs.equals(crypto.createPublicKey(o.publicKey).export({ type: "spki", format: "der" })))
    throw new Error("the signing key isn't the one whose public half cores ship");
  const urls = o.hosts.map((h) => h.url);

  const before = await published(o.hosts, o.publicKey, log);
  if (before === undefined && o.first !== true)
    throw new Error("no host serves a list; --first publishes one from nothing");
  if (before !== undefined && before.list.hosts.join() !== urls.join() && o.moveHosts !== true)
    throw new Error(
      `the served list names ${before.list.hosts.join(", ")}; --move-hosts publishes to others`,
    );
  const takenDown = o.takenDown ?? [];
  if (takenDown.length > 0 && o.moveHosts === true)
    throw new Error("a takedown and a move to other hosts go in two publishes");
  for (const tool of takenDown)
    if (before?.list.tools[tool] === undefined)
      throw new Error(`${tool} is taken down, but no served list names it`);
  for (const host of o.hosts)
    try {
      await host.put(PROBE, new Uint8Array(1));
      await host.remove(PROBE);
    } catch (e) {
      throw new Error(`${host.url} won't take a write: ${e instanceof Error ? e.message : e}`, {
        cause: e,
      });
    }
  const held = new Map<Host, ReadonlyMap<string, Held>>();
  for (const host of o.hosts) held.set(host, await host.files());
  const down = (before === undefined ? [] : [...filesOf(before.list)]).filter(([, b]) =>
    takenDown.includes(b.tool),
  );
  for (const host of o.hosts)
    for (const [name] of down)
      if (held.get(host)?.has(name) === true) {
        log(`${host.url}: deleting ${name}, taken down`);
        await host.remove(name);
      }
  let previous: string | undefined;
  if (before !== undefined) {
    previous = path.join(o.work, "previous");
    fs.mkdirSync(previous);
    fs.writeFileSync(path.join(previous, LIST), before.bytes);
    fs.writeFileSync(path.join(previous, SIG), before.sig);
    for (const [name, b] of filesOf(before.list)) {
      if (takenDown.includes(b.tool)) continue;
      let found = false;
      for (const host of o.hosts) {
        const bytes = await host.get(name);
        if (bytes === undefined || sha256(bytes) !== b.sha256) continue;
        fs.writeFileSync(path.join(previous, name), bytes);
        found = true;
        break;
      }
      if (!found)
        log(
          `no host serves ${name} intact: a list carrying its version can't be built; --pull leaves it out, or taken-down.json if its tool is taken down`,
        );
    }
  }

  const out = path.join(o.work, "out");
  fs.mkdirSync(out);
  await o.build({ previous, out, baseUrl: firstHost.url, hosts: urls, takenDown });

  const bytes = fs.readFileSync(path.join(out, LIST));
  const sig = fs.readFileSync(path.join(out, SIG));
  const decoded = decodeList(bytes);
  if (!verify(bytes, sig, o.publicKey) || decoded._tag === "bad")
    throw new Error("the new list doesn't check");
  const list = decoded.list;
  if (list.hosts.join() !== urls.join()) throw new Error("the new list names other hosts");
  if (before !== undefined && list.sequence <= before.list.sequence)
    throw new Error(`the new list's sequence isn't above ${before.list.sequence}`);
  for (const tool of takenDown)
    if (!isDeepStrictEqual(list.tools[tool], before?.list.tools[tool]))
      throw new Error(`the new list doesn't name ${tool}, taken down, as the served list did`);
  const files = filesOf(list);
  const made: Array<string> = [];
  for (const [name, b] of files) {
    const file = path.join(out, name);
    const isDown = takenDown.includes(b.tool);
    if (fs.existsSync(file) === isDown)
      throw new Error(
        isDown ? `${name} is built, but ${b.tool} is taken down` : `${name} isn't in the build`,
      );
    if (isDown) continue;
    if (sha256(fs.readFileSync(file)) !== b.sha256)
      throw new Error(`${name} isn't the build the new list names`);
    made.push(name);
  }
  const [proof] = made;
  if (proof === undefined) throw new Error("the new list names no builds");

  for (const host of o.hosts)
    for (const name of made) {
      const file = fs.readFileSync(path.join(out, name));
      if (holds(held.get(host)?.get(name), file)) continue;
      log(`${host.url}: uploading ${name}`);
      await host.put(name, file);
    }
  for (const host of o.hosts)
    if (!same(await host.served(proof), fs.readFileSync(path.join(out, proof))))
      throw new Error(`${host.url} doesn't serve what was written to its host`);
  for (const host of o.hosts) {
    await host.put(LIST, bytes);
    await host.put(SIG, sig);
  }
  for (const host of o.hosts)
    for (const name of filesOf(before?.list ?? list).keys())
      if (!files.has(name)) {
        log(`${host.url}: deleting ${name}`);
        await host.remove(name);
      }
  log(`published list ${list.sequence}`);
  return list;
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

if (import.meta.main) {
  const { values: args } = parseArgs({
    options: {
      "store-url": { type: "string" },
      "github-repo": { type: "string" },
      "github-tag": { type: "string" },
      pull: { type: "string" },
      first: { type: "boolean", default: false },
      "move-hosts": { type: "boolean", default: false },
      "public-key": { type: "string" },
      mirror: { type: "string" },
    },
  });
  const env = (name: string) => {
    const v = process.env[name];
    if (v === undefined || v === "") {
      console.error(`publish.ts needs ${name} set`);
      process.exit(2);
    }
    return v;
  };
  const need = (name: keyof typeof args) => {
    const v = args[name];
    if (typeof v !== "string") {
      console.error(`publish.ts needs --${name}; its header says how to run it`);
      process.exit(2);
    }
    return v;
  };
  const hosts = toolHosts({
    storeUrl: need("store-url"),
    storeToken: env("STORE_TOKEN"),
    githubRepo: need("github-repo"),
    githubTag: need("github-tag"),
    githubToken: env("GITHUB_TOKEN"),
  });
  // What build.ts runs with (it runs on Linux), so a variable the runner or
  // a later step adds stays out: the shell's basics, locale for the
  // unpackers' file names, temp and pnpm's folders, the proxy and CA
  // settings Node's fetch and pnpm read, and of the secrets the signing key
  // alone.
  const BUILD_ENV =
    /^(PATH|HOME|USER|LANG|LC_\w+|TMPDIR|XDG_\w+|PNPM_HOME|https?_proxy|HTTPS?_PROXY|no_proxy|NO_PROXY|NODE_USE_ENV_PROXY|NODE_USE_SYSTEM_CA|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|CI|ARROXY_TOOLS_KEY)$/;
  const work = fs.mkdtempSync(path.join(process.env["RUNNER_TEMP"] ?? "/tmp", "tools-publish-"));
  try {
    await publish({
      hosts,
      privateKey: env("ARROXY_TOOLS_KEY"),
      publicKey:
        args["public-key"] === undefined
          ? readShipped().publicKey
          : fs.readFileSync(args["public-key"], "utf8"),
      first: args.first,
      moveHosts: args["move-hosts"],
      takenDown: (() => {
        // Read strictly: a file that doesn't parse as the tools' names
        // would otherwise turn every takedown off.
        const tools = (
          JSON.parse(
            fs.readFileSync(path.join(import.meta.dirname, "taken-down.json"), "utf8"),
          ) as {
            readonly tools?: unknown;
          }
        ).tools;
        if (!Array.isArray(tools) || !tools.every((t) => typeof t === "string")) {
          console.error('taken-down.json must be {"tools": [<tool>, …]}');
          process.exit(2);
        }
        return tools as ReadonlyArray<string>;
      })(),
      work,
      log: (line) => console.error(line),
      // Run without blocking: the build takes about an hour, and while this
      // process waits its connections to the hosts sit in fetch's pool, which
      // retires idle ones on a timer only a running event loop fires; a
      // blocked loop hands them out after the build, long after the network
      // forgot them.
      build: (b) =>
        new Promise<void>((resolve, reject) => {
          const build = spawn(
            process.execPath,
            [
              path.join(import.meta.dirname, "build.ts"),
              "--out",
              b.out,
              "--base-url",
              b.baseUrl,
              "--hosts",
              b.hosts.join(","),
              ...(b.previous === undefined ? [] : ["--previous", b.previous]),
              ...(b.takenDown.length === 0 ? [] : ["--taken-down", b.takenDown.join(",")]),
              ...(args.pull === undefined ? [] : ["--pull", args.pull]),
              ...(args.mirror === undefined ? [] : ["--mirror", args.mirror]),
            ],
            {
              stdio: "inherit",
              env: {
                ...Object.fromEntries(
                  Object.entries(process.env).filter(([k]) => BUILD_ENV.test(k)),
                ),
                // A thread for each archive build.ts packs at once, one per
                // core, and a few for its file reads; libuv starts 4.
                UV_THREADPOOL_SIZE: String(os.availableParallelism() + 4),
              },
            },
          );
          build.on("error", reject);
          build.on("exit", (code, signal) =>
            code === 0
              ? resolve()
              : reject(new Error(`build.ts failed: ${signal ?? `exit ${code}`}`)),
          );
        }),
    });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
