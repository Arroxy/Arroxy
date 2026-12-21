import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { decodeList, encodeList, type Manifest } from "../../packages/manifest/src/manifest.ts";
import { generateKeys, sign } from "../../packages/manifest/src/sign.ts";
import { type Held, type Host, PROBE } from "./hosts.ts";
import { withPrevious } from "./previous.ts";
import { publish, toolHosts } from "./publish.ts";

const keys = generateKeys();
const hex = (algorithm: string, bytes: Uint8Array) =>
  crypto.createHash(algorithm).update(bytes).digest("hex");
const archive = (version: string, tool = "yt-dlp") => Buffer.from(`${tool} ${version}'s archive`);
const STORE = "https://tools.example.test";
const GH = "https://gh.example.test/download/tools";

// A host in memory that records each write, in `writes` and in `all`, the
// writes to every host in order.  Its listing gives each file's SHA-256, as
// the store's and GitHub's do.  `elsewhere` makes its public folder serve
// nothing it holds, as a mistyped address would; `readOnly` refuses every
// write, as a host does to a token that can't write.  The write probe
// (`PROBE`) isn't recorded: the tests below count the publish's own writes.
const fakeHost = (url: string, all: Array<string> = []) => {
  const files = new Map<string, Uint8Array>();
  const writes: Array<string> = [];
  const state = { down: false, listingDown: false, elsewhere: false, readOnly: false };
  const wrote = (w: string) => {
    if (state.readOnly) throw new Error(`${url}: HTTP 403 Resource not accessible`);
    if (w.endsWith(` ${PROBE}`)) return;
    writes.push(w);
    all.push(`${url} ${w}`);
  };
  const host: Host = {
    url,
    files: async () => {
      if (state.listingDown) throw new Error(`${url}: no listing`);
      return new Map(
        [...files].map(([n, b]): [string, Held] => [
          n,
          { size: b.length, sha256: hex("sha256", b) },
        ]),
      );
    },
    get: async (name) => {
      if (state.down) throw new Error(`${url}: no answer`);
      return files.get(name);
    },
    served: async (name) => (state.elsewhere ? undefined : files.get(name)),
    put: async (name, bytes) => {
      wrote(`put ${name}`);
      files.set(name, bytes);
    },
    remove: async (name) => {
      wrote(`delete ${name}`);
      files.delete(name);
    },
  };
  return { host, files, writes, state };
};
type Fake = ReturnType<typeof fakeHost>;
const both = (all?: Array<string>) => [fakeHost(STORE, all), fakeHost(GH, all)] as const;

type Build = Parameters<typeof publish>[0]["build"];
let sequence = 100;
// What `build.ts` does with its pins, `tools` at `version`, over
// `withPrevious`; `spoil` changes the list it would write, to break one of
// its checks.
// `sources` gives each version built its source file, as for a copyleft tool.
const buildAt =
  (
    version: string,
    spoil: (l: Manifest) => Manifest = (l) => l,
    key = keys.privateKey,
    tools: ReadonlyArray<string> = ["yt-dlp"],
    sources = false,
  ): Build =>
  async (b) => {
    const built: Manifest["tools"] = Object.fromEntries(
      tools
        .filter((tool) => !b.takenDown.includes(tool))
        .map((tool) => {
          const name = `${tool}-${version}-linux-x64.tar.br`;
          fs.writeFileSync(path.join(b.out, name), archive(version, tool));
          const source = Buffer.from(`${tool} ${version}'s source`);
          if (sources) fs.writeFileSync(path.join(b.out, `${tool}-${version}-source.tar`), source);
          return [
            tool,
            {
              versions: [
                {
                  version,
                  ...(sources
                    ? {
                        source: {
                          url: `${b.baseUrl}/${tool}-${version}-source.tar`,
                          sha256: hex("sha256", source),
                          size: source.length,
                        },
                      }
                    : {}),
                  platforms: {
                    "linux-x64": {
                      url: `${b.baseUrl}/${name}`,
                      sha256: hex("sha256", archive(version, tool)),
                      size: archive(version, tool).length,
                      files: { [tool]: `${tool}_linux` },
                    },
                  },
                },
              ],
            },
          ];
        }),
    );
    const list = spoil({
      format: 1,
      sequence: ++sequence,
      expires: "2099-01-01T00:00:00Z",
      hosts: b.hosts,
      consentRegions: [],
      tools:
        b.previous === undefined
          ? built
          : withPrevious({
              dir: b.previous,
              publicKey: keys.publicKey,
              built,
              takenDown: b.takenDown,
              out: b.out,
              baseUrl: b.baseUrl,
            }),
      refused: [],
      orders: {},
    });
    const bytes = encodeList(list);
    fs.writeFileSync(path.join(b.out, "manifest.json"), bytes);
    fs.writeFileSync(path.join(b.out, "manifest.json.sig"), sign(bytes, key));
  };

const run = (
  hosts: ReadonlyArray<Fake>,
  build: Build | string,
  o: {
    readonly first?: boolean;
    readonly moveHosts?: boolean;
    readonly privateKey?: string;
    readonly takenDown?: ReadonlyArray<string>;
  } = {},
) =>
  publish({
    hosts: hosts.map((h) => h.host),
    privateKey: o.privateKey ?? keys.privateKey,
    publicKey: keys.publicKey,
    first: o.first ?? false,
    moveHosts: o.moveHosts ?? false,
    takenDown: o.takenDown ?? [],
    work: tempFolder("publish"),
    build: typeof build === "string" ? buildAt(build) : build,
  });
const forget = (...hs: ReadonlyArray<Fake>) => {
  for (const h of hs) h.writes.length = 0;
};

const versionsOn = (h: Fake) => {
  const decoded = decodeList(h.files.get("manifest.json") ?? new Uint8Array());
  return decoded._tag === "ok" ? decoded.list.tools["yt-dlp"]?.versions.map((v) => v.version) : [];
};

it("refuses a host that won't take a write before it builds, with the host's answer, and writes nothing", async () => {
  const [a, b] = both();
  await run([a, b], "1", { first: true });
  forget(a, b);
  b.state.readOnly = true;
  let built = false;
  await expect(
    run([a, b], async (x) => {
      built = true;
      await buildAt("2")(x);
    }),
  ).rejects.toThrow(`${GH} won't take a write: ${GH}: HTTP 403 Resource not accessible`);
  expect(built).toBe(false);
  expect([a.writes, b.writes]).toEqual([[], []]);
  expect(versionsOn(a)).toEqual(["1"]);
});

it("refuses hosts other than the served list's unless told to move, and writes nothing", async () => {
  const [a, b] = both();
  await run([a, b], "1", { first: true });
  const typo = fakeHost("https://tool.example.test");
  for (const [n, x] of a.files) typo.files.set(n, x);
  forget(a, b);
  await expect(run([typo, b], "2")).rejects.toThrow(/--move-hosts/);
  expect([...typo.writes, ...b.writes]).toEqual([]);
  await run([typo, b], "2", { moveHosts: true });
  expect(versionsOn(typo)).toEqual(["2", "1"]);
});

it.each([
  { case: "isn't newer", spoil: (l: Manifest) => ({ ...l, sequence: 1 }) },
  { case: "names other hosts", spoil: (l: Manifest) => ({ ...l, hosts: [GH] }) },
  {
    case: "names a build other than the one built",
    spoil: (l: Manifest) =>
      JSON.parse(
        JSON.stringify(l).replace(/"sha256":"[0-9a-f]{8}/, '"sha256":"00000000'),
      ) as Manifest,
  },
  {
    case: "names a build that isn't in the build, of a tool not taken down",
    spoil: (l: Manifest) =>
      JSON.parse(JSON.stringify(l).replace("yt-dlp-2-", "yt-dlp-9-")) as Manifest,
  },
])("refuses a new list that $case, and writes nothing", async ({ spoil }) => {
  const [a, b] = both();
  await run([a, b], "1", { first: true });
  forget(a, b);
  await expect(run([a, b], buildAt("2", spoil))).rejects.toThrow(
    /sequence|other hosts|isn't the build|isn't in the build/,
  );
  expect([...a.writes, ...b.writes]).toEqual([]);
});

// A tool validly taken down leaves the hosts and stays listed, so the
// copies computers have keep running.
const two = ["yt-dlp", "ffmpeg"];
// Both hosts serving list 2: yt-dlp and FFmpeg at 2, then 1, each version
// with its source file when `sources` says so.
const servingTwo = async (sources = false) => {
  const hosts = both();
  await run(hosts, buildAt("1", undefined, undefined, two, sources), { first: true });
  await run(hosts, buildAt("2", undefined, undefined, two, sources));
  forget(...hosts);
  return hosts;
};

it.each([
  {
    case: "names the taken-down tool other than as the served list did",
    spoil: (l: Manifest) => ({
      ...l,
      tools: { ...l.tools, "yt-dlp": { versions: l.tools["yt-dlp"]?.versions.slice(0, 1) ?? [] } },
    }),
    also: () => {},
    error: /as the served list did/,
  },
  {
    case: "has a build of the taken-down tool",
    spoil: (l: Manifest) => l,
    also: (out: string) =>
      fs.writeFileSync(path.join(out, "yt-dlp-2-linux-x64.tar.br"), archive("2")),
    error: /is built, but yt-dlp is taken down/,
  },
])(
  "refuses a takedown's new list that $case, uploading nothing",
  async ({ spoil, also, error }) => {
    const [a, b] = await servingTwo();
    const build: Build = async (o) => {
      await buildAt("3", spoil, undefined, two)(o);
      also(o.out);
    };
    await expect(run([a, b], build, { takenDown: ["yt-dlp"] })).rejects.toThrow(error);
    for (const h of [a, b]) expect(h.writes.filter((w) => w.startsWith("put"))).toEqual([]);
  },
);

it.each([
  { case: "of a tool no served list names", takenDown: ["gallery-dl"], moveHosts: false },
  { case: "with a move to other hosts", takenDown: ["yt-dlp"], moveHosts: true },
])("refuses a takedown $case, and writes nothing", async ({ takenDown, moveHosts }) => {
  const [a, b] = await servingTwo();
  await expect(
    run([a, b], buildAt("3", undefined, undefined, two), { takenDown, moveHosts }),
  ).rejects.toThrow(/no served list names it|two publishes/);
  expect([...a.writes, ...b.writes]).toEqual([]);
});

// The maintainer's choice: GitHub carries the everyday traffic, and Arroxy's
// own server is the fallback a core tries when GitHub fails.
it("a published list names the tools repo's GitHub release first and Arroxy's server second", () => {
  const hosts = toolHosts({
    storeUrl: "https://tools.example.test/",
    storeToken: "unused",
    githubRepo: "Owner/tools",
    githubTag: "tools",
    githubToken: "unused",
  });
  expect(hosts.map((h) => h.url)).toEqual([
    "https://github.com/Owner/tools/releases/download/tools",
    "https://tools.example.test",
  ]);
});
