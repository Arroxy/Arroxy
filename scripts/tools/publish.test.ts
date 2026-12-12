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

// What a write is: a build, the list or its signature, or a delete.
const groupOf = (write: string) =>
  write.startsWith("delete") ? "delete" : write.includes("manifest.json") ? "list" : "build";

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
const builds = (h: Fake) => [...h.files.keys()].filter((n) => n.endsWith(".tar.br")).sort();
const uploads = (h: Fake) => h.writes.filter((w) => w.startsWith("put yt-dlp")).sort();

const versionsOn = (h: Fake) => {
  const decoded = decodeList(h.files.get("manifest.json") ?? new Uint8Array());
  return decoded._tag === "ok" ? decoded.list.tools["yt-dlp"]?.versions.map((v) => v.version) : [];
};

it("a first publish puts the builds on each host, then the list and its signature, naming the hosts in the order given", async () => {
  const [a, b] = both();
  const list = await run([a, b], "1", { first: true });
  expect(list.hosts).toEqual([STORE, GH]);
  for (const h of [a, b]) {
    expect(h.writes).toEqual([
      "put yt-dlp-1-linux-x64.tar.br",
      "put manifest.json",
      "put manifest.json.sig",
    ]);
    expect(versionsOn(h)).toEqual(["1"]);
    expect(h.files.has(PROBE)).toBe(false);
  }
});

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

it("refuses to start from no list unless told to, and writes nothing", async () => {
  const [a] = both();
  await expect(run([a], "1")).rejects.toThrow(/--first/);
  expect(a.writes).toEqual([]);
});

it("keeps the version served before the new one, from a host that serves it intact", async () => {
  const [a, b] = both();
  await run([a, b], "1", { first: true });
  forget(a, b);
  await run([a, b], "2");
  // Each host held 1 intact, known by the SHA-256 its listing gives.
  for (const h of [a, b]) {
    expect(versionsOn(h)).toEqual(["2", "1"]);
    expect(uploads(h)).toEqual(["put yt-dlp-2-linux-x64.tar.br"]);
  }
  // The first host's copy of 2 breaks, at its own length.
  a.files.set("yt-dlp-2-linux-x64.tar.br", Buffer.alloc(archive("2").length, "?"));
  forget(a, b);

  await run([a, b], "3");

  for (const h of [a, b]) {
    expect(versionsOn(h)).toEqual(["3", "2"]);
    expect(h.files.get("yt-dlp-2-linux-x64.tar.br")).toEqual(archive("2"));
  }
  expect(uploads(a)).toEqual(["put yt-dlp-2-linux-x64.tar.br", "put yt-dlp-3-linux-x64.tar.br"]);
  expect(uploads(b)).toEqual(["put yt-dlp-3-linux-x64.tar.br"]);
});

it("takes off each build only the served list named once every host has the new list, and leaves files no list named", async () => {
  const all: Array<string> = [];
  const [a, b] = both(all);
  await run([a, b], "1", { first: true });
  await run([a, b], "2");
  a.files.set("README.txt", Buffer.from("someone else's"));
  all.length = 0;

  await run([a, b], "3");

  for (const h of [a, b])
    expect(builds(h)).toEqual(["yt-dlp-2-linux-x64.tar.br", "yt-dlp-3-linux-x64.tar.br"]);
  expect(a.files.has("README.txt")).toBe(true);
  const rank = ["build", "list", "delete"];
  const kinds = all.map((w) => groupOf(w.split(" ").slice(1).join(" ")));
  expect(kinds).toEqual([...kinds].sort((x, y) => rank.indexOf(x) - rank.indexOf(y)));
  expect(all.filter((w) => groupOf(w.split(" ").slice(1).join(" ")) === "delete")).toEqual([
    `${STORE} delete yt-dlp-1-linux-x64.tar.br`,
    `${GH} delete yt-dlp-1-linux-x64.tar.br`,
  ]);
});

const sourcesOn = (h: Fake) => [...h.files.keys()].filter((n) => n.endsWith("-source.tar")).sort();

it("puts each version's source file on every host before the list, keeps the older version's, and takes it off with its builds", async () => {
  const all: Array<string> = [];
  const [a, b] = both(all);
  const withSources = (v: string) => buildAt(v, undefined, undefined, undefined, true);
  await run([a, b], withSources("1"), { first: true });
  for (const h of [a, b]) {
    expect(sourcesOn(h)).toEqual(["yt-dlp-1-source.tar"]);
    expect(h.writes.indexOf("put yt-dlp-1-source.tar")).toBeLessThan(
      h.writes.indexOf("put manifest.json"),
    );
  }
  await run([a, b], withSources("2"));
  for (const h of [a, b])
    expect(sourcesOn(h)).toEqual(["yt-dlp-1-source.tar", "yt-dlp-2-source.tar"]);
  all.length = 0;

  await run([a, b], withSources("3"));

  for (const h of [a, b])
    expect(sourcesOn(h)).toEqual(["yt-dlp-2-source.tar", "yt-dlp-3-source.tar"]);
  expect(all.filter((w) => w.includes("delete"))).toEqual([
    `${STORE} delete yt-dlp-1-linux-x64.tar.br`,
    `${STORE} delete yt-dlp-1-source.tar`,
    `${GH} delete yt-dlp-1-linux-x64.tar.br`,
    `${GH} delete yt-dlp-1-source.tar`,
  ]);
});

it("builds on the newest list any host serves", async () => {
  const [a, b] = both();
  await run([a, b], "1", { first: true });
  const first = ["manifest.json", "manifest.json.sig"].map((n) => [n, a.files.get(n)] as const);
  await run([a, b], "2");
  // As if cut short: the first host still serves list 1, the second list 2.
  for (const [n, x] of first) if (x !== undefined) a.files.set(n, x);

  await run([a, b], "3");

  expect(versionsOn(a)).toEqual(["3", "2"]);
});

it("passes over a host whose list doesn't check, as cores do, so a publish cut short runs again", async () => {
  const [a, b] = both();
  await run([a, b], "1", { first: true });
  // Cut short on the second host: a new list up, its signature not.
  b.files.set("manifest.json", Buffer.from('{"format":1}\n'));
  await run([a, b], "2");
  expect(versionsOn(b)).toEqual(["2", "1"]);
});

it.each([
  { case: "with no signature", spoil: (h: Fake) => h.files.delete("manifest.json.sig") },
  {
    case: "signed by another key",
    spoil: (h: Fake) =>
      h.files.set(
        "manifest.json.sig",
        sign(h.files.get("manifest.json") ?? new Uint8Array(), generateKeys().privateKey),
      ),
  },
])("refuses when the only list served is one $case, and writes nothing", async ({ spoil }) => {
  const [a] = both();
  await run([a], "1", { first: true });
  spoil(a);
  forget(a);
  await expect(run([a], "2", { first: true })).rejects.toThrow(/key cores ship/);
  expect(a.writes).toEqual([]);
});

it("refuses a signing key that isn't the one cores ship, and writes nothing", async () => {
  const [a] = both();
  const other = generateKeys().privateKey;
  await expect(
    run(
      [a],
      buildAt("1", (l) => l, other),
      { first: true, privateKey: other },
    ),
  ).rejects.toThrow(/isn't the one/);
  expect(a.writes).toEqual([]);
});

it.each([
  { case: "a host doesn't answer", fail: (h: Fake) => (h.state.down = true) },
  { case: "a host's listing fails", fail: (h: Fake) => (h.state.listingDown = true) },
])("writes nothing when $case", async ({ fail }) => {
  const [a, b] = both();
  await run([a, b], "1", { first: true });
  forget(a, b);
  fail(b);
  await expect(run([a, b], "2")).rejects.toThrow(/no answer|no listing/);
  expect(a.writes).toEqual([]);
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

it("puts up no list when a host's public folder doesn't serve what was written to it", async () => {
  const [a, b] = both();
  b.state.elsewhere = true;
  await expect(run([a, b], "1", { first: true })).rejects.toThrow(/doesn't serve/);
  expect([...a.writes, ...b.writes].map(groupOf)).not.toContain("list");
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

it("refuses a new list its signature doesn't check, and writes nothing", async () => {
  const [a] = both();
  await run([a], "1", { first: true });
  forget(a);
  const unsigned: Build = async (b) => {
    await buildAt("2")(b);
    fs.writeFileSync(path.join(b.out, "manifest.json.sig"), "bm9wZQ==\n");
  };
  await expect(run([a], unsigned)).rejects.toThrow(/doesn't check/);
  expect(a.writes).toEqual([]);
});

// A tool validly taken down leaves the hosts and stays listed, so the
// copies computers have keep running.
const two = ["yt-dlp", "ffmpeg"];
const listed = (h: Fake) => {
  const decoded = decodeList(h.files.get("manifest.json") ?? new Uint8Array());
  return decoded._tag === "ok" ? decoded.list.tools["yt-dlp"] : undefined;
};
// Both hosts serving list 2: yt-dlp and FFmpeg at 2, then 1, each version
// with its source file when `sources` says so.
const servingTwo = async (sources = false) => {
  const hosts = both();
  await run(hosts, buildAt("1", undefined, undefined, two, sources), { first: true });
  await run(hosts, buildAt("2", undefined, undefined, two, sources));
  forget(...hosts);
  return hosts;
};

it("a taken-down tool's files leave every host while the list keeps naming it as served, and the next publish leaves it so", async () => {
  const [a, b] = await servingTwo(true);
  const served = listed(a);
  forget(a, b);

  for (const v of ["3", "4"])
    await run([a, b], buildAt(v, undefined, undefined, two, true), { takenDown: ["yt-dlp"] });

  for (const h of [a, b]) {
    expect(listed(h)).toEqual(served);
    expect(builds(h)).toEqual(["ffmpeg-3-linux-x64.tar.br", "ffmpeg-4-linux-x64.tar.br"]);
    expect(sourcesOn(h)).toEqual(["ffmpeg-3-source.tar", "ffmpeg-4-source.tar"]);
    expect(uploads(h)).toEqual([]);
  }
});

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

it("a takedown's files stay off the hosts when the publish then fails", async () => {
  const [a, b] = await servingTwo();
  const failing: Build = async () => {
    throw new Error("the build failed");
  };
  await expect(run([a, b], failing, { takenDown: ["yt-dlp"] })).rejects.toThrow("the build failed");
  for (const h of [a, b]) expect(builds(h).filter((n) => n.startsWith("yt-dlp"))).toEqual([]);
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
