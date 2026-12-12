import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { decodeList, encodeList, type Manifest } from "../../packages/manifest/src/manifest.ts";
import { generateKeys, sign } from "../../packages/manifest/src/sign.ts";
import { consentAddingOnly, withPrevious } from "./previous.ts";

const keys = generateKeys();
const archive = Buffer.from("yt-dlp 1's archive");
const hash = crypto.createHash("sha256").update(archive).digest("hex");
const sourceTar = Buffer.from("yt-dlp 1's source");
const sourceHash = crypto.createHash("sha256").update(sourceTar).digest("hex");

const version = (v: string, sha256: string) => ({
  version: v,
  platforms: {
    "linux-x64": {
      url: `https://old.example.test/yt-dlp-${v}-linux-x64.tar.br`,
      sha256,
      size: archive.length,
      files: { "yt-dlp": "yt-dlp_linux" },
    },
  },
});

const withSource = (v: ReturnType<typeof version>, sha256 = sourceHash) => ({
  ...v,
  source: {
    url: `https://old.example.test/yt-dlp-${v.version}-source.tar`,
    sha256,
    size: sourceTar.length,
  },
});

// An earlier build as the hosts serve it, its list signed by `key`.
// With `sources`, its version lists its source file and the tool its
// licence, as lists do since they carry them.
const previous = (
  opts: {
    readonly key?: string;
    readonly sha256?: string;
    readonly sources?: boolean;
    readonly sourceSha256?: string;
    readonly consent?: ReadonlyArray<string>;
  } = {},
) => {
  const dir = tempFolder("previous");
  const list: Manifest = {
    format: 1,
    sequence: 1,
    expires: "2099-01-01T00:00:00Z",
    hosts: [],
    consentRegions: opts.consent ?? [],
    tools: {
      "yt-dlp":
        opts.sources === true
          ? {
              versions: [withSource(version("1", opts.sha256 ?? hash), opts.sourceSha256)],
              licence: "GPL-3.0-or-later",
            }
          : { versions: [version("1", opts.sha256 ?? hash)] },
    },
    refused: [],
    orders: {},
  };
  const bytes = encodeList(list);
  fs.writeFileSync(path.join(dir, "manifest.json"), bytes);
  fs.writeFileSync(path.join(dir, "manifest.json.sig"), sign(bytes, opts.key ?? keys.privateKey));
  fs.writeFileSync(path.join(dir, "yt-dlp-1-linux-x64.tar.br"), archive);
  if (opts.sources === true) fs.writeFileSync(path.join(dir, "yt-dlp-1-source.tar"), sourceTar);
  return dir;
};

const built: Manifest["tools"] = { "yt-dlp": { versions: [version("2", "b".repeat(64))] } };
const carry = (dir: string, out: string) =>
  withPrevious({ dir, publicKey: keys.publicKey, built, out, baseUrl: "https://new.example.test" });

// The list a new build signs, as cores and the next publish read it back.
const readBack = (tools: Manifest["tools"]) => {
  const decoded = decodeList(
    encodeList({
      format: 1,
      sequence: 2,
      expires: "2099-01-01T00:00:00Z",
      hosts: [],
      consentRegions: [],
      tools,
      refused: [],
      orders: {},
    }),
  );
  return decoded._tag === "ok" ? decoded.list.tools : undefined;
};
const at = (url: string) => url.replace("https://old.example.test", "https://new.example.test");

it.each([
  { format: "today's, without sources or licences", sources: false },
  { format: "with each version's source and each tool's licence", sources: true },
])(
  "a list in $format reads back whole after its older version is carried, its files copied in",
  ({ sources }) => {
    const out = tempFolder("out");
    const two = version("2", "b".repeat(64));
    const newBuilt: Manifest["tools"] = {
      "yt-dlp": sources
        ? { versions: [withSource(two, "d".repeat(64))], licence: "GPL-3.0-or-later" }
        : { versions: [two] },
    };
    const tools = withPrevious({
      dir: previous({ sources }),
      publicKey: keys.publicKey,
      built: newBuilt,
      out,
      baseUrl: "https://new.example.test",
    });
    const one = version("1", hash);
    const carriedOne = {
      ...one,
      platforms: {
        "linux-x64": { ...one.platforms["linux-x64"], url: at(one.platforms["linux-x64"].url) },
      },
    };
    expect(readBack(tools)).toEqual({
      "yt-dlp": sources
        ? {
            versions: [
              withSource(two, "d".repeat(64)),
              {
                ...carriedOne,
                source: { ...withSource(one).source, url: at(withSource(one).source.url) },
              },
            ],
            licence: "GPL-3.0-or-later",
          }
        : { versions: [two, carriedOne] },
    });
    expect(fs.readdirSync(out).sort()).toEqual(
      sources
        ? ["yt-dlp-1-linux-x64.tar.br", "yt-dlp-1-source.tar"]
        : ["yt-dlp-1-linux-x64.tar.br"],
    );
    expect(fs.readFileSync(path.join(out, "yt-dlp-1-linux-x64.tar.br"))).toEqual(archive);
    if (sources) expect(fs.readFileSync(path.join(out, "yt-dlp-1-source.tar"))).toEqual(sourceTar);
  },
);

// A build back to 0 that pulls 1, which the last list named alone.
it("carries no version the build pulls, copying nothing", () => {
  const out = tempFolder("out");
  const tools = withPrevious({
    dir: previous(),
    publicKey: keys.publicKey,
    built: { "yt-dlp": { versions: [version("0", "b".repeat(64))] } },
    pulled: ["yt-dlp@1"],
    out,
    baseUrl: "https://new.example.test",
  });
  expect(tools["yt-dlp"]?.versions.map((v) => v.version)).toEqual(["0"]);
  expect(fs.readdirSync(out)).toEqual([]);
});

it("refuses a last build whose list another key signed", () => {
  const out = tempFolder("out");
  expect(() => carry(previous({ key: generateKeys().privateKey }), out)).toThrow(
    "isn't signed by the build's key",
  );
  expect(fs.readdirSync(out)).toEqual([]);
});

// A list only ever adds a place where the core asks before it reports.
it("lets a new list keep or add the places the last one asks in, and refuses one that drops a place", () => {
  const dir = previous({ consent: ["BR", "JP"] });
  expect(consentAddingOnly(dir, keys.publicKey, ["BR", "JP"])).toEqual(["BR", "JP"]);
  expect(consentAddingOnly(dir, keys.publicKey, ["BR", "JP", "KR"])).toEqual(["BR", "JP", "KR"]);
  expect(() => consentAddingOnly(dir, keys.publicKey, ["BR"])).toThrow(
    "asks in JP, which the new list leaves out",
  );
  // A last list from before the field asked nowhere beyond the core's own.
  expect(consentAddingOnly(previous(), keys.publicKey, [])).toEqual([]);
  expect(() => consentAddingOnly(dir, generateKeys().publicKey, ["BR", "JP"])).toThrow(
    "isn't signed by the build's key",
  );
});

it.each([
  { file: "an archive", opts: { sha256: "c".repeat(64) } },
  { file: "a source file", opts: { sources: true, sourceSha256: "c".repeat(64) } },
])("refuses $file that isn't the one its list names, copying nothing", ({ opts }) => {
  const out = tempFolder("out");
  expect(() => carry(previous(opts), out)).toThrow("isn't the file its list names");
  expect(fs.readdirSync(out)).toEqual([]);
});

// A taken-down tool's files are off the hosts, and it stays listed.
it("carries a taken-down tool exactly as its last list named it, copying nothing", () => {
  const out = tempFolder("out");
  const dir = previous();
  fs.rmSync(path.join(dir, "yt-dlp-1-linux-x64.tar.br"));
  const tools = withPrevious({
    dir,
    publicKey: keys.publicKey,
    built: {},
    takenDown: ["yt-dlp"],
    out,
    baseUrl: "https://new.example.test",
  });
  expect(tools).toEqual({ "yt-dlp": { versions: [version("1", hash)] } });
  expect(fs.readdirSync(out)).toEqual([]);
});

it.each([
  { case: "its last list doesn't name", tool: "gallery-dl", error: "doesn't name gallery-dl" },
  { case: "that is also built", tool: "yt-dlp", error: "taken down, yet built" },
])("refuses a taken-down tool $case", ({ tool, error }) => {
  expect(() =>
    withPrevious({
      dir: previous(),
      publicKey: keys.publicKey,
      built,
      takenDown: [tool],
      out: tempFolder("out"),
      baseUrl: "https://new.example.test",
    }),
  ).toThrow(error);
});

// Lifting a takedown: the tool is built again, and its older version is on
// no host.
it.each(["yt-dlp-1-linux-x64.tar.br", "yt-dlp-1-source.tar"])(
  "refuses to carry %s when it doesn't have it, naming the --pull that leaves it out",
  (name) => {
    const dir = previous({ sources: true });
    fs.rmSync(path.join(dir, name));
    expect(() => carry(dir, tempFolder("out"))).toThrow("--pull yt-dlp@1 leaves it out");
  },
);
