import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import {
  decodeList,
  encodeList,
  forCore,
  type Manifest,
  modelFileName,
} from "../../packages/manifest/src/manifest.ts";
import { generateKeys, sign } from "../../packages/manifest/src/sign.ts";
import { type Held, type Host, LIST, PROBE, SIG } from "./hosts.ts";
import {
  onHosts,
  blocked,
  publish,
  restored,
  revise,
  takeDown,
  toolHosts,
  withdrawn,
} from "./publish.ts";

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

type Tools = Record<string, ReadonlyArray<string>>;
const name = (tool: string, version: string) => `${tool}-${version}-linux-x64.tar.br`;
const at = (tool: string, version: string) => ({
  version,
  platforms: {
    "linux-x64": {
      url: `${GH}/${name(tool, version)}`,
      sha256: hex("sha256", archive(version, tool)),
      size: archive(version, tool).length,
      files: { [tool]: `${tool}_linux` },
    },
  },
});
const NOW = Date.parse("2026-12-22T12:00:00Z");
const listed = (sequence: number, tools: Tools): Manifest => ({
  format: 1,
  sequence,
  expires: "2027-01-20T00:00:00Z",
  hosts: [GH, STORE],
  consentRegions: [],
  extensionStores: [],
  tools: Object.fromEntries(
    Object.entries(tools).map(([tool, versions]) => [
      tool,
      { versions: versions.map((v) => at(tool, v)) },
    ]),
  ),
  refused: [],
  orders: {},
});
// A folder as `build.ts --unsigned` and the tests leave it: `list`, and the
// builds of `made`, `<tool>@<version>`.
const folderOf = (list: Manifest, made: ReadonlyArray<string>) => {
  const folder = tempFolder("built");
  const bytes = encodeList(list);
  fs.writeFileSync(path.join(folder, LIST), bytes);
  for (const m of made) {
    const [tool, version] = m.split("@") as [string, string];
    fs.writeFileSync(path.join(folder, name(tool, version)), archive(version, tool));
  }
  return { folder, sha256: hex("sha256", bytes) };
};
const signing = (hosts: ReadonlyArray<Fake>) => ({
  hosts: hosts.map((h) => h.host),
  privateKey: keys.privateKey,
  publicKey: keys.publicKey,
  nowMs: NOW,
});
// An update of yt-dlp, as the hourly look asks for one.
const update = (version: string, again = false) =>
  ({ _tag: "tool", builds: { "yt-dlp": version }, again }) as const;
const put = (
  hosts: ReadonlyArray<Fake>,
  list: Manifest,
  made: ReadonlyArray<string>,
  o: Partial<Parameters<typeof publish>[0]> = {},
) =>
  publish({
    ...signing(hosts),
    ...folderOf(list, made),
    base: list.sequence - 1,
    change: update(list.tools["yt-dlp"]!.versions[0]!.version),
    ...o,
  });
const forget = (...hs: ReadonlyArray<Fake>) => {
  for (const h of hs) h.writes.length = 0;
};
const on = (h: Fake): Manifest => {
  const decoded = decodeList(h.files.get(LIST) ?? new Uint8Array());
  if (decoded._tag === "bad") throw new Error(decoded.why);
  return decoded.list;
};
const versionsOn = (h: Fake, core = "1.0.0") =>
  forCore(on(h), core).tools["yt-dlp"]?.versions.map((v) => v.version);
// Both hosts serving list 1: yt-dlp 2026.11.23 and FFmpeg 9.
const served = async () => {
  const hosts = [fakeHost(GH), fakeHost(STORE)] as const;
  const bytes = encodeList(listed(1, { "yt-dlp": ["2026.11.23"], ffmpeg: ["9"] }));
  for (const { files } of hosts) {
    files.set(name("yt-dlp", "2026.11.23"), archive("2026.11.23"));
    files.set(name("ffmpeg", "9"), archive("9", "ffmpeg"));
    files.set(LIST, bytes);
    files.set(SIG, sign(bytes, keys.privateKey));
  }
  return hosts;
};
const NEXT = "2026.12.12";
const next = () => listed(2, { "yt-dlp": [NEXT, "2026.11.23"], ffmpeg: ["9"] });

it("publishes a tested build: its new files, then the list, on every host, and takes off what no list names any more", async () => {
  const hosts = await served();
  expect(await put(hosts, next(), [`yt-dlp@${NEXT}`])).toMatchObject({
    _tag: "published",
  });
  for (const h of hosts) {
    expect(h.writes).toEqual([
      `put ${name("yt-dlp", NEXT)}`,
      "put manifest.json",
      "put manifest.json.sig",
    ]);
    expect(versionsOn(h)).toEqual([NEXT, "2026.11.23"]);
    forget(h);
  }
  await put(hosts, listed(3, { "yt-dlp": ["2027.01.02", NEXT], ffmpeg: ["9"] }), [
    "yt-dlp@2027.01.02",
  ]);
  for (const h of hosts) expect(h.writes.at(-1)).toBe(`delete ${name("yt-dlp", "2026.11.23")}`);
});

it("drops a build made on a list that another replaced meanwhile, so a version taken back during a publish stays back", async () => {
  const hosts = await served();
  await put(hosts, next(), [`yt-dlp@${NEXT}`]);
  const later = listed(3, { "yt-dlp": ["2027.01.02", NEXT], ffmpeg: ["9"] });
  await revise({ ...signing(hosts), change: (l) => withdrawn(l, [`yt-dlp@${NEXT}`]) });
  forget(...hosts);
  const by = Math.floor(NOW / 1000);
  expect(await put(hosts, later, ["yt-dlp@2027.01.02"])).toEqual({ _tag: "overtaken", by });
  for (const h of hosts) expect([h.writes, versionsOn(h)]).toEqual([[], ["2026.11.23"]]);
});

it("puts a listed version's new files in the old ones' place when asked by hand, and refuses an hourly run that", async () => {
  const hosts = await served();
  const file = name("yt-dlp", "2026.11.23").replace("linux-x64", "linux-x64-again");
  const list = listed(2, { "yt-dlp": ["2026.11.23"], ffmpeg: ["9"] });
  const was = at("yt-dlp", "2026.11.23");
  const platforms = { "linux-x64": { ...was.platforms["linux-x64"], url: `${GH}/${file}` } };
  const again = {
    ...list,
    tools: { ...list.tools, "yt-dlp": { versions: [{ ...was, platforms }] } },
  };
  const o = folderOf(again, []);
  fs.writeFileSync(path.join(o.folder, file), archive("2026.11.23"));
  await expect(put(hosts, again, [], o)).rejects.toThrow("isn't newer than 2026.11.23");
  expect(hosts.flatMap((h) => h.writes)).toEqual([]);
  await put(hosts, again, [], { ...o, change: update("2026.11.23", true) });
  for (const h of hosts) {
    expect(versionsOn(h)).toEqual(["2026.11.23"]);
    expect([h.files.has(file), h.files.has(name("yt-dlp", "2026.11.23"))]).toEqual([true, false]);
  }
});

it("publishes the FFmpeg main pins when asked by hand, though its versions tell no order, without an older one no host has files of, and with another tool only when both are named", async () => {
  const [WAS, IS] = ["9.1-7-gb19b76de55-signed-jf8.1.3-2", "9.1-12-g0123456789-signed-jf8.1.4"];
  const hosts = await served();
  const change = (version: string) =>
    ({ _tag: "tool", builds: { ffmpeg: version }, again: true }) as const;
  const first = listed(2, { "yt-dlp": ["2026.11.23"], ffmpeg: [WAS, "9"] });
  await put(hosts, first, [`ffmpeg@${WAS}`], { change: change(WAS) });
  const second = listed(3, { "yt-dlp": ["2026.11.23"], ffmpeg: [IS] });
  await put(hosts, second, [`ffmpeg@${IS}`], { change: change(IS) });
  for (const h of hosts) expect(on(h).tools["ffmpeg"]).toEqual(second.tools["ffmpeg"]);
  // Two at once, only when both are named.
  const both = listed(4, { "yt-dlp": [NEXT], ffmpeg: [WAS] });
  const made = [`yt-dlp@${NEXT}`, `ffmpeg@${WAS}`];
  await expect(put(hosts, both, made, { change: change(WAS) })).rejects.toThrow("more than ffmpeg");
  const builds = { ffmpeg: WAS, "yt-dlp": NEXT };
  await put(hosts, both, made, { change: { _tag: "tool", builds, again: true } });
  for (const h of hosts) expect(on(h).tools).toEqual(both.tools);
});

it("publishes main's settings with every tool as it was, and refuses a tool's change beside them", async () => {
  const hosts = await served();
  const change = { _tag: "settings" } as const;
  await expect(put(hosts, next(), [`yt-dlp@${NEXT}`], { change })).rejects.toThrow("settings");
  const l = {
    ...listed(2, { "yt-dlp": ["2026.11.23"], ffmpeg: ["9"] }),
    orders: { "a.test": 1 },
    extensionStores: ["edge"] as const,
  };
  await put(hosts, l, [], { change });
  for (const h of hosts)
    expect([on(h).orders, on(h).extensionStores, versionsOn(h)]).toEqual([
      l.orders,
      ["edge"],
      ["2026.11.23"],
    ]);
});

it("publishes models with their files, refuses another change beside them, and refuses a tool's update that drops them", async () => {
  const hosts = await served();
  const bytes = Buffer.from("a language");
  const file = { sha256: hex("sha256", bytes), size: bytes.length };
  const pack = modelFileName("en.gz", file.sha256);
  const tools = { "yt-dlp": ["2026.11.23"], ffmpeg: ["9"] };
  const models = {
    tinyasr: {
      does: "speech",
      name: "tinyasr",
      by: "Someone",
      licence: "Apache-2.0",
      marks: { en: { mark: "good" } },
      needs: { hear: { en: { pack } } },
      files: { [pack]: file },
    },
  } as const;
  const change = { _tag: "models" } as const;
  const built = (l: Manifest) => {
    const made = folderOf(l, []);
    fs.writeFileSync(path.join(made.folder, pack), bytes);
    return { ...made, change };
  };
  const beside = { ...next(), models };
  await expect(put(hosts, beside, [], built(beside))).rejects.toThrow("more than its models");
  const l = { ...listed(2, tools), models };
  await put(hosts, l, [], built(l));
  for (const h of hosts) {
    expect(on(h).models).toEqual(models);
    expect(h.files.get(pack)).toEqual(new Uint8Array(bytes));
  }
  const without = listed(3, { ...tools, "yt-dlp": [NEXT, "2026.11.23"] });
  await expect(put(hosts, without, [`yt-dlp@${NEXT}`])).rejects.toThrow("more than yt-dlp");
});

it("takes a version back with no build, for every core, keeps it out of the lists after, and lets it in again once restored", async () => {
  const hosts = await served();
  const gated = next();
  const tool = {
    versions: [at("yt-dlp", "2026.11.23")],
    gated: [{ ...at("yt-dlp", NEXT), if: { core: "1.0.1" } }],
  };
  await put(hosts, { ...gated, tools: { ...gated.tools, "yt-dlp": tool } }, [`yt-dlp@${NEXT}`], {
    change: update(NEXT),
  });
  expect([versionsOn(hosts[0]), versionsOn(hosts[0], "1.0.1")]).toEqual([
    ["2026.11.23"],
    [NEXT, "2026.11.23"],
  ]);
  const what = [`yt-dlp@${NEXT}`];
  const back = await revise({ ...signing(hosts), change: (l) => withdrawn(l, what) });
  for (const h of hosts) {
    expect(versionsOn(h, "1.0.1")).toEqual(["2026.11.23"]);
    expect(h.files.has(name("yt-dlp", NEXT))).toBe(false);
  }
  const again = { ...next(), sequence: back.sequence + 1 };
  await expect(put(hosts, again, what, { base: back.sequence })).rejects.toThrow(
    "withdraws other versions",
  );
  await expect(
    put(hosts, { ...again, withdrawn: what }, what, { base: back.sequence }),
  ).rejects.toThrow("which was withdrawn");
  // In the same second, so only the served sequence tells the lists apart.
  const free = await revise({ ...signing(hosts), change: (l) => restored(l, what) });
  expect(free.sequence).toBe(back.sequence + 1);
  await put(hosts, { ...next(), sequence: free.sequence + 1 }, what, { base: free.sequence });
  expect(versionsOn(hosts[1])).toEqual([NEXT, "2026.11.23"]);
});

it("publishes a tool only newer releases have, and takes its only version back, which leaves them without it", async () => {
  const hosts = await served();
  const [tool, version] = ["aria2-next", "3.1.5"];
  const gated = [{ ...at(tool, version), if: { core: "1.4.0" } }];
  const was = on(hosts[0]);
  const list = { ...was, sequence: 2, tools: { ...was.tools, [tool]: { versions: [], gated } } };
  const change = { _tag: "tool", builds: { [tool]: version }, again: true } as const;
  await put(hosts, list, [`${tool}@${version}`], { change });
  const names = (core: string) => Object.keys(forCore(on(hosts[1]), core).tools).sort();
  expect([names("1.3.3"), names("1.4.0")]).toEqual([
    ["ffmpeg", "yt-dlp"],
    [tool, "ffmpeg", "yt-dlp"],
  ]);
  const what = [`${tool}@${version}`];
  await revise({ ...signing(hosts), change: (l) => withdrawn(l, what) });
  expect(names("1.4.0")).toEqual(["ffmpeg", "yt-dlp"]);
  for (const h of hosts) {
    expect(on(h).withdrawn).toEqual(what);
    expect(h.files.has(name(tool, version))).toBe(false);
  }
  // Its takedown goes on, with what a host that was down then still serves.
  hosts[1].files.set(name(tool, version), archive(version, tool));
  await takeDown(signing(hosts), [tool, "ffmpeg"]);
  for (const h of hosts)
    expect([h.files.has(name(tool, version)), h.files.has(name("ffmpeg", "9"))]).toEqual([
      false,
      false,
    ]);
});

it("takes a version back on the host that answers when the other is down, says so, and the next list reaches both", async () => {
  const hosts = await served();
  await put(hosts, next(), [`yt-dlp@${NEXT}`]);
  hosts[0].state.readOnly = true;
  const change = (l: Manifest) => withdrawn(l, [`yt-dlp@${NEXT}`]);
  await expect(revise({ ...signing(hosts), urgent: true, change })).rejects.toThrow(
    `published on ${STORE} alone: ${GH} won't take a write`,
  );
  const apart = [[NEXT, "2026.11.23"], ["2026.11.23"]];
  expect(hosts.map((h) => versionsOn(h))).toEqual(apart);
  // With only the host that missed it taking a write, nothing brings the version back.
  hosts[0].state.readOnly = false;
  hosts[1].state.readOnly = true;
  const renew = () => revise({ ...signing(hosts), change: (l) => l });
  await expect(renew()).rejects.toThrow(`${STORE} won't take a write`);
  expect(hosts.map((h) => versionsOn(h))).toEqual(apart);
  const block = (l: Manifest) => blocked(l, ["yt-dlp@2027.01.02"]);
  await expect(revise({ ...signing(hosts), urgent: true, change: block })).rejects.toThrow("alone");
  expect(on(hosts[0]).withdrawn).toEqual([`yt-dlp@${NEXT}`, "yt-dlp@2027.01.02"]);
  hosts[1].state.readOnly = false;
  await renew();
  expect(hosts.map((h) => versionsOn(h))).toEqual([["2026.11.23"], ["2026.11.23"]]);
});

it("keeps a version no list names yet out of the lists to come", async () => {
  const hosts = await served();
  const what = [`yt-dlp@${NEXT}`];
  const list = await revise({ ...signing(hosts), change: (l) => blocked(l, what) });
  const after = { ...next(), sequence: list.sequence + 1, withdrawn: what };
  await expect(put(hosts, after, what, { base: list.sequence })).rejects.toThrow(
    "which was withdrawn",
  );
  expect(versionsOn(hosts[0])).toEqual(["2026.11.23"]);
});

it("refuses to take back the only version every Arroxy has of a tool or one the list doesn't name, to block one it does, and to restore one that isn't withdrawn", async () => {
  const hosts = await served();
  for (const change of [
    (l: Manifest) => withdrawn(l, ["yt-dlp@2026.11.23"]),
    (l: Manifest) => withdrawn(l, [`yt-dlp@${NEXT}`]),
    (l: Manifest) => blocked(l, ["yt-dl@1"]),
    (l: Manifest) => blocked(l, ["yt-dlp@2026.11.23"]),
    (l: Manifest) => restored(l, [`yt-dlp@${NEXT}`]),
  ])
    await expect(revise({ ...signing(hosts), change })).rejects.toThrow(
      /no other version|the list names|isn't a listed|isn't withdrawn/,
    );
  for (const h of hosts) expect(h.writes).toEqual([]);
});

it.each<{
  case: string;
  list?: (l: Manifest) => Manifest;
  o?: Partial<Parameters<typeof publish>[0]>;
  made?: ReadonlyArray<string>;
  error: RegExp;
}>([
  {
    case: "isn't the one tests ran on",
    o: { sha256: "0".repeat(64) },
    error: /isn't the one that was tested/,
  },
  { case: "isn't newer", list: (l) => ({ ...l, sequence: 1 }), error: /sequence isn't above/ },
  { case: "names other hosts", list: (l) => ({ ...l, hosts: [GH] }), error: /names other hosts/ },
  {
    case: "is good for longer than a list may be",
    list: (l) => ({ ...l, expires: "2027-02-20T00:00:00Z" }),
    error: /later than a list may/,
  },
  { case: "names a build no one holds", made: [], error: /no host serves yt-dlp-2026\.12\.12/ },
  {
    case: "is an update of yt-dlp that also changes a refused site",
    list: (l) => ({ ...l, refused: ["example\\.org"] }),
    error: /changes more than yt-dlp/,
  },
  {
    case: "is an update of yt-dlp that also changes FFmpeg",
    list: (l) => ({ ...l, tools: { ...l.tools, ffmpeg: { versions: [at("ffmpeg", "10")] } } }),
    error: /changes more than yt-dlp/,
  },
  {
    case: "is an update of yt-dlp to an older one",
    list: () => listed(2, { "yt-dlp": ["2026.10.26", "2026.11.23"], ffmpeg: ["9"] }),
    made: ["yt-dlp@2026.10.26"],
    o: { change: update("2026.10.26") },
    error: /isn't newer than/,
  },
  {
    case: "is an update of yt-dlp to another version than the one asked for",
    list: () => listed(2, { "yt-dlp": ["2027.01.02", "2026.11.23"], ffmpeg: ["9"] }),
    made: ["yt-dlp@2027.01.02"],
    error: /adds yt-dlp 2027\.01\.02, not 2026\.12\.12/,
  },
  {
    case: "is an update of yt-dlp with another older version",
    list: () => listed(2, { "yt-dlp": [NEXT, "2026.10.26"], ffmpeg: ["9"] }),
    error: /older versions/,
  },
  {
    case: "names a tool taken down other than as the served list did",
    list: (l) => ({ ...l, tools: { ...l.tools, ffmpeg: { versions: [at("ffmpeg", "10")] } } }),
    o: { takenDown: ["ffmpeg"] },
    error: /as the served list did/,
  },
  {
    case: "comes with a build of a tool taken down",
    o: { takenDown: ["ffmpeg"] },
    made: [`yt-dlp@${NEXT}`, "ffmpeg@9"],
    error: /is built, but ffmpeg is taken down/,
  },
  {
    case: "puts a gated version after one it doesn't name, which every core it is for would go back to",
    list: (l) => {
      const gated = [{ ...at("yt-dlp", "2026.12.01"), if: { core: "1.0.1" }, after: "2026.12.06" }];
      return { ...l, tools: { ...l.tools, "yt-dlp": { ...l.tools["yt-dlp"]!, gated } } };
    },
    error: /after 2026\.12\.06, which it doesn't name/,
  },
])(
  "refuses a new list that $case, and writes nothing",
  async ({ list = (l) => l, o, made, error }) => {
    const hosts = await served();
    await expect(
      put(hosts, list(next()), made ?? [`yt-dlp@${NEXT}`], { change: update(NEXT), base: 1, ...o }),
    ).rejects.toThrow(error);
    for (const h of hosts) expect(h.writes).toEqual([]);
  },
);

it("refuses a key other than the one cores ship, and a host that won't take a write, with its answer, before writing anything", async () => {
  const hosts = await served();
  await expect(
    put(hosts, next(), [`yt-dlp@${NEXT}`], { privateKey: generateKeys().privateKey }),
  ).rejects.toThrow("isn't the one whose public half cores ship");
  hosts[1].state.readOnly = true;
  await expect(put(hosts, next(), [`yt-dlp@${NEXT}`])).rejects.toThrow(
    `${STORE} won't take a write: ${STORE}: HTTP 403 Resource not accessible`,
  );
  expect(hosts.flatMap((h) => h.writes)).toEqual([]);
});

it("gives a host that lost a file the other host's copy, and stops at one whose public folder isn't its own", async () => {
  const hosts = await served();
  hosts[1].files.delete(name("ffmpeg", "9"));
  await put(hosts, next(), [`yt-dlp@${NEXT}`]);
  expect(hosts[1].files.get(name("ffmpeg", "9"))).toEqual(new Uint8Array(archive("9", "ffmpeg")));
  hosts[1].state.elsewhere = true;
  await expect(
    put(hosts, listed(3, { "yt-dlp": ["2027.01.02", NEXT], ffmpeg: ["9"] }), ["yt-dlp@2027.01.02"]),
  ).rejects.toThrow("doesn't serve what was written to its host");
  expect(versionsOn(hosts[0])).toEqual([NEXT, "2026.11.23"]);
});

it("moves the list to other hosts only when told to, with every file it names and nothing else changed, and never while a tool is taken down", async () => {
  const hosts = await served();
  const moved = fakeHost("https://new.example.test");
  const to = [moved, hosts[1]];
  const list = onHosts(
    listed(2, { "yt-dlp": ["2026.11.23"], ffmpeg: ["9"] }),
    to.map((h) => h.host.url),
  );
  const every = ["yt-dlp@2026.11.23", "ffmpeg@9"];
  const change = { _tag: "move" } as const;
  for (const { files } of hosts) for (const n of [LIST, SIG]) moved.files.set(n, files.get(n)!);
  await expect(put(to, list, every)).rejects.toThrow("the served list names");
  await expect(put(to, list, every, { change, takenDown: ["ffmpeg"] })).rejects.toThrow(
    "go in two publishes",
  );
  await expect(put(to, { ...list, refused: ["example\\.org"] }, every, { change })).rejects.toThrow(
    "more than its hosts",
  );
  expect(to.flatMap((h) => h.writes)).toEqual([]);
  await put(to, list, every, { change });
  expect(versionsOn(moved)).toEqual(["2026.11.23"]);
  expect(moved.files.has(name("ffmpeg", "9"))).toBe(true);
});

it("takes a tool's files off every host, keeps it listed for installed copies, and lets the other tools go on updating", async () => {
  const hosts = await served();
  await takeDown(signing(hosts), ["ffmpeg"]);
  for (const h of hosts) expect(h.writes).toEqual([`delete ${name("ffmpeg", "9")}`]);
  await put(hosts, next(), [`yt-dlp@${NEXT}`], { takenDown: ["ffmpeg"] });
  for (const h of hosts) {
    expect(on(h).tools["ffmpeg"]).toEqual(next().tools["ffmpeg"]);
    expect(h.files.has(name("ffmpeg", "9"))).toBe(false);
  }
  await expect(takeDown(signing(hosts), ["gallery-dl"])).rejects.toThrow("no served list names it");
});

it("takes a version back while another tool's files are off every host, as after its takedown is lifted", async () => {
  const hosts = await served();
  await put(hosts, next(), [`yt-dlp@${NEXT}`]);
  await takeDown(signing(hosts), ["ffmpeg"]);
  const o = { ...signing(hosts), change: (l: Manifest) => withdrawn(l, [`yt-dlp@${NEXT}`]) };
  await expect(revise(o)).rejects.toThrow("no host serves");
  await revise({ ...o, urgent: true, lost: true });
  for (const h of hosts) {
    expect(versionsOn(h)).toEqual(["2026.11.23"]);
    expect(on(h).tools["ffmpeg"]).toEqual(next().tools["ffmpeg"]);
  }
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
