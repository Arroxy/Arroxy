import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import {
  decodeList,
  encodeList,
  type Manifest,
  platforms,
  refuses,
} from "../../packages/manifest/src/manifest.ts";
import { generateKeys, sign, verify } from "../../packages/manifest/src/sign.ts";
import {
  carriedProblems,
  fetchCarried,
  KEY,
  LIST,
  readShipped,
  SIG,
  writeTools,
} from "./shipped.ts";
import { ordersOf } from "./orders.ts";
import { refusedPatterns, unrefused } from "./refused.ts";

const keys = generateKeys();
const list = (
  sequence: number,
  hosts: ReadonlyArray<string>,
  expires = "2099-01-01T00:00:00Z",
): Manifest => ({
  format: 1,
  sequence,
  expires,
  hosts,
  consentRegions: [],
  extensionStores: [],
  tools: {},
  refused: refusedPatterns(),
  orders: ordersOf(),
});
const served = (l: Manifest, privateKey = keys.privateKey) => {
  const bytes = encodeList(l);
  return new Map([
    [LIST, bytes],
    [SIG, sign(bytes, privateKey)],
  ]);
};
const hostsOf = (all: Record<string, Map<string, Uint8Array>>) => (url: string) => ({
  url,
  get: async (name: string) => all[url]?.get(name),
});

it("carries the newest list the shipped key checks, from the shipped host and every host its list names, and refuses when the shipped host serves none", async () => {
  const a = "https://a.test/tools";
  const b = "https://b.test/tools";
  const c = "https://c.test/tools";
  const host = hostsOf({
    [a]: served(list(2, [a, b, c])),
    [b]: served(list(3, [a, b])),
    // A newer list signed by another key, as a host that was taken over serves.
    [c]: served(list(9, [c]), generateKeys().privateKey),
  });
  const carried = await fetchCarried({ url: a, publicKey: keys.publicKey }, host, () => {});
  expect(carried.list.sequence).toBe(3);
  expect(verify(carried.bytes, carried.sig, keys.publicKey)).toBe(true);
  await expect(
    fetchCarried({ url: "https://none.test/tools", publicKey: keys.publicKey }, host, () => {}),
  ).rejects.toThrow("serves no tools list");
});

it("keeps a release from carrying a list that expires within a week or lets one of yt-dlp's DRM example links through or carries another downloader order than orders.json or other stores than extension-stores.json", () => {
  const now = Date.parse("2026-11-18T00:00:00Z");
  expect(carriedProblems(list(1, [], "2026-12-18T00:00:00Z"), now)).toEqual([]);
  const soon = carriedProblems(list(1, [], "2026-11-21T00:00:00Z"), now);
  expect(soon).toHaveLength(1);
  expect(soon[0]).toMatch(/expires 2026-11-21.*within a week/);
  // A list published before refused.json copied yt-dlp's DRM list.
  const stale = carriedProblems({ ...list(1, [], "2026-12-18T00:00:00Z"), refused: [] }, now);
  expect(stale).toHaveLength(1);
  expect(stale[0]).toMatch(/lets through \d+ of yt-dlp's DRM example links, such as https?:\/\//);
  // A list published before the order changed carries the old one, or none.
  for (const orders of [{}, { x: { item: { anonymous: ["gallery-dl"] } } }]) {
    const old = carriedProblems({ ...list(1, [], "2026-12-18T00:00:00Z"), orders }, now);
    expect(old).toHaveLength(1);
    expect(old[0]).toMatch(/another downloader order than orders\.json/);
  }
  const taken = { ...list(1, [], "2026-12-18T00:00:00Z"), extensionStores: ["edge"] as const };
  expect(carriedProblems(taken, now)).toEqual([
    expect.stringMatching(/than extension-stores\.json/),
  ]);
});

it("keeps a release from carrying a list that gives it, on any platform, another tool than the pinned one or a later yt-dlp, one gated for that release counted, but for one that left the list as it was taken back", () => {
  const now = Date.parse("2026-11-18T00:00:00Z");
  const pins = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "pins.json"), "utf8"),
  ) as Record<string, { version: string; platforms?: Record<string, unknown> }>;
  const at = (version: string, on: ReadonlyArray<string> = platforms) => ({
    version,
    platforms: Object.fromEntries(
      on.map((p) => [
        p,
        { url: "https://a.test/x", sha256: "a".repeat(64), size: 1, files: { x: "x" } },
      ]),
    ),
  });
  const tools: Manifest["tools"] = Object.fromEntries(
    Object.entries(pins).map(([tool, pin]) => [
      tool,
      { versions: [at(pin.version, pin.platforms && Object.keys(pin.platforms))] },
    ]),
  );
  const problems = (changed: Manifest["tools"], release?: string, more?: Partial<Manifest>) =>
    carriedProblems(
      { ...list(1, [], "2026-12-18T00:00:00Z"), tools: { ...tools, ...changed }, ...more },
      now,
      release,
    );
  const every = platforms.length;
  const pinned = pins["yt-dlp"]!.version;
  expect(problems({}, "1.0.1")).toEqual([]);
  expect(problems({ "yt-dlp": { versions: [at("2999.01.01")] } }, "1.0.1")).toEqual([]);
  expect(problems({ ffmpeg: { versions: [at("1")] } }, "1.0.1")).toHaveLength(every);
  const old = at("2000.01.01");
  const most = platforms.filter((p) => p !== "linux-arm64");
  expect(problems({ "yt-dlp": { versions: [at(pinned, most), old] } }, "1.0.1")).toEqual([
    expect.stringMatching(
      /gives Arroxy 1\.0\.1 yt-dlp 2000\.01\.01 on linux-arm64, and pins\.json/,
    ),
  ]);
  const gated = {
    "yt-dlp": { versions: [old], gated: [{ ...at(pinned), if: { core: "1.0.1" } }] },
  };
  expect(problems(gated, "1.0.1")).toEqual([]);
  expect(problems(gated, "1.0.0")).toHaveLength(every);
  const { "aria2-next": _, ...others } = tools;
  const withdrawn = [`aria2-next@${pins["aria2-next"]!.version}`];
  expect(problems({}, "1.4.1", { tools: others, withdrawn })).toEqual([]);
  expect(problems({}, "1.4.1", { tools: others })).toHaveLength(every);
  // A build that is no release's carries whatever list is live.
  expect(problems({ "yt-dlp": { versions: [old] } })).toEqual([]);
});

it("writes a folder the core trusts: a carried list as fetched, any other a list naming no host or tool that refuses the DRM list", () => {
  const read = (folder: string) => {
    const bytes = fs.readFileSync(path.join(folder, LIST));
    const sig = fs.readFileSync(path.join(folder, SIG));
    const key = fs.readFileSync(path.join(folder, KEY), "utf8");
    // As the core's readBuiltIn reads the folder: the list checks against the key beside it.
    expect(verify(bytes, sig, key)).toBe(true);
    const d = decodeList(bytes);
    if (d._tag !== "ok") throw new Error(d.why);
    return d.list;
  };
  const out = tempFolder("shipped");
  const files = served(list(5, ["https://a.test/tools"]));
  writeTools(path.join(out, "release"), {
    bytes: files.get(LIST)!,
    sig: files.get(SIG)!,
    publicKey: keys.publicKey,
  });
  expect(read(path.join(out, "release")).sequence).toBe(5);

  writeTools(path.join(out, "dev"));
  const own = read(path.join(out, "dev"));
  expect([own.hosts, own.tools]).toEqual([[], {}]);
  expect(unrefused(own)).toEqual([]);
  expect(refuses(own.refused)("https://www.youtube.com/watch?v=aaaaaaaaaaa")).toBe(false);

  expect(() =>
    writeTools(path.join(out, "wrong"), {
      bytes: files.get(LIST)!,
      sig: files.get(SIG)!,
      publicKey: generateKeys().publicKey,
    }),
  ).toThrow("doesn't check");
});

it("names shipped.json when a release build has no key to check the list with or a malformed one, and reads the one committed", () => {
  const folder = tempFolder("shipped-json");
  const file = path.join(folder, "shipped.json");
  expect(() => readShipped(file)).toThrow(`${file} is missing`);
  for (const wrong of [
    { url: "https://a.test/tools" },
    { url: "https://a.test/tools/", publicKey: keys.publicKey },
    { url: "https://a.test/tools", publicKey: "not a key" },
  ]) {
    fs.writeFileSync(file, JSON.stringify(wrong));
    expect(() => readShipped(file)).toThrow("must be");
  }
  fs.writeFileSync(
    file,
    JSON.stringify({ url: "https://a.test/tools", publicKey: keys.publicKey }),
  );
  expect(readShipped(file)).toEqual({ url: "https://a.test/tools", publicKey: keys.publicKey });
  expect(() => readShipped()).not.toThrow();
});
