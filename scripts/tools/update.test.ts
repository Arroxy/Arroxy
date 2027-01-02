// What an update of the published list decides, and what its workflow keeps
// from the job that signs.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { encodeList, forCore, type Manifest } from "../../packages/manifest/src/manifest.ts";
import { packEntries } from "../../packages/manifest/src/tar.ts";
import { goesWithout } from "../../packages/dev/src/tools.ts";
import { withdrawn } from "./publish.ts";
import {
  flaggedIn,
  isHeld,
  isNew,
  placed,
  proposed,
  readBy,
  renewal,
  target,
  testedReleases,
  told,
  untested,
  unpackWindows,
  withSettings,
  without,
} from "./update.ts";

const root = path.resolve(import.meta.dirname, "../..");
const NOW = Date.parse("2026-12-22T12:00:00Z");
const at = (version: string) => ({
  version,
  platforms: {
    "linux-x64": {
      url: `https://a.test/yt-dlp-${version}.tar.br`,
      sha256: "a".repeat(64),
      size: 1,
      files: { "yt-dlp": "yt-dlp_linux" },
    },
  },
});
const list = (versions: ReadonlyArray<string>, more: Partial<Manifest> = {}): Manifest => ({
  format: 1,
  sequence: 1,
  expires: "2027-01-20T00:00:00Z",
  hosts: ["https://a.test"],
  consentRegions: [],
  extensionStores: [],
  tools: { "yt-dlp": { versions: versions.map(at) } },
  refused: [],
  orders: {},
  ...more,
});
const [OLD, NEXT] = ["2026.11.23", "2026.12.12"];

describe("what a look decides", () => {
  it.each([
    { case: "upstream's newest", list: list([OLD]), upstream: NEXT, pinned: OLD, is: NEXT },
    {
      case: "the served one, past an old pin",
      list: list([NEXT]),
      upstream: OLD,
      pinned: OLD,
      is: NEXT,
    },
    {
      case: "a nightly pinned for a fix",
      list: list([OLD]),
      upstream: OLD,
      pinned: `${OLD}.232501`,
      is: `${OLD}.232501`,
    },
    {
      case: "the one before a withdrawn one",
      list: list([OLD], { withdrawn: [`yt-dlp@${NEXT}`] }),
      upstream: NEXT,
      pinned: NEXT,
      is: OLD,
    },
    {
      case: "the one after a withdrawn one",
      list: list([OLD], { withdrawn: [`yt-dlp@${NEXT}`] }),
      upstream: "2027.01.02",
      pinned: NEXT,
      is: "2027.01.02",
    },
  ])("takes $case", (c) => expect(target(c.list, "yt-dlp", c.upstream, c.pinned)).toBe(c.is));

  it("builds a yt-dlp newer than every listed one, gated ones too, and nothing else", () => {
    expect(isNew(list([OLD]), "yt-dlp", NEXT)).toBe(true);
    expect(isNew(list([OLD]), "yt-dlp", OLD)).toBe(false);
    const gated = [{ ...at(NEXT), if: { core: "1.0.1" } }];
    const listed = list([], { tools: { "yt-dlp": { versions: [at(OLD)], gated } } });
    expect(isNew(listed, "yt-dlp", NEXT)).toBe(false);
  });

  it("takes a changed build of a listed yt-dlp for newer than it, and for older than upstream's next", () => {
    const changed = `${NEXT}-2`;
    expect(target(list([NEXT]), "yt-dlp", NEXT, changed)).toBe(changed);
    expect(isNew(list([NEXT]), "yt-dlp", changed)).toBe(true);
    expect(target(list([changed]), "yt-dlp", "2027.01.02", changed)).toBe("2027.01.02");
    expect(isNew(list([changed]), "yt-dlp", NEXT)).toBe(false);
  });

  // Listed by its nightlies' dates until it was by its stables' numbers.
  it("takes gallery-dl's stable for newer than the nightly listed before it", () => {
    const l = list([], { tools: { "gallery-dl": { versions: [at("2026.10.31")] } } });
    expect(target(l, "gallery-dl", "1.32.23", "2026.10.31")).toBe("1.32.23");
    expect(isNew(l, "gallery-dl", "1.32.23")).toBe(true);
  });

  it("signs the list again when under fifteen days are left or a host serves another one", () => {
    expect(renewal(list([OLD]), [], NOW)).toBeUndefined();
    expect(renewal(list([OLD], { expires: "2027-01-06T11:59:59Z" }), [], NOW)).toMatch(/expires/);
    expect(renewal(list([OLD]), ["https://b.test"], NOW)).toMatch(/b\.test serves another list/);
  });

  it("holds for a release gate until the time given, and refuses a hold that could be forgotten", () => {
    expect(isHeld(undefined, NOW)).toBe(false);
    expect(isHeld("2026-12-22T18:00:00Z", NOW)).toBe(true);
    expect(isHeld("2026-12-22T11:00:00Z", NOW)).toBe(false);
    expect(() => isHeld("2026-12-25T00:00:00Z", NOW)).toThrow("over two days away");
    expect(() => isHeld("yes", NOW)).toThrow("isn't a time");
  });

  it("tests with the first release, which reads no gated version, and the newest three", () => {
    expect(testedReleases(["1.0.0"])).toEqual(["1.0.0"]);
    expect(testedReleases(["1.10.0", "1.0.0", "1.2.0", "1.0.1", "1.9.0"])).toEqual([
      "1.0.0",
      "1.2.0",
      "1.9.0",
      "1.10.0",
    ]);
  });
});

describe("who is given a new version", () => {
  const seen = (l: Manifest | undefined, core: string) =>
    l === undefined ? undefined : forCore(l, core).tools["yt-dlp"]?.versions.map((v) => v.version);
  const said = (o: Record<string, boolean>) => new Map(Object.entries(o));
  // What the workflow does with the list `made` that a build on `before` gives.
  const place = (before: Manifest, made: Manifest, v: Map<string, boolean>, tool = "yt-dlp") =>
    placed(before, proposed(before, made, tool), v);
  const built = list([NEXT, OLD]);

  it("gives it to everyone when every release's tests pass", () => {
    const l = place(list([OLD]), built, said({ "1.0.0": true, "1.0.1": true }));
    expect(seen(l, "1.0.0")).toEqual([NEXT, OLD]);
  });

  it("gives it only to the releases it works with when an older one's tests fail", () => {
    const l = place(list([OLD]), built, said({ "1.0.0": false, "1.0.1": true, "1.1.0": true }));
    expect(seen(l, "1.0.0")).toEqual([OLD]);
    expect(seen(l, "1.0.1")).toEqual([NEXT, OLD]);
    // One that passes before a later one that fails isn't trusted with it either.
    const gap = place(list([OLD]), built, said({ "1.0.0": true, "1.0.1": false, "1.1.0": true }));
    expect([seen(gap, "1.0.0"), seen(gap, "1.0.1"), seen(gap, "1.1.0")]).toEqual([
      [OLD],
      [OLD],
      [NEXT, OLD],
    ]);
  });

  it("gives it to no one when the newest release's tests fail, as 1.0.0's did alone", () => {
    expect(place(list([OLD]), built, said({ "1.0.0": false }))).toBeUndefined();
    expect(place(list([OLD]), built, said({ "1.0.0": true, "1.0.1": false }))).toBeUndefined();
  });

  it("gives nothing when Defender's scan gave no verdict", () => {
    expect([flaggedIn("clean"), flaggedIn("flagged")]).toEqual([false, true]);
    expect(() => flaggedIn("")).toThrow("couldn't be asked");
  });
  it("keeps the gated version before a new one to fall back to, in its place", () => {
    const first = place(list([OLD]), built, said({ "1.0.0": false, "1.0.1": true }))!;
    const third = "2027.01.02";
    const second = place(first, list([third, OLD]), said({ "1.0.0": false, "1.0.1": true }))!;
    expect(seen(second, "1.0.1")).toEqual([third, NEXT, OLD]);
    // One for everyone comes before it, and a withdrawal brings it back.
    const fourth = "2027.02.03";
    const every = said({ "1.0.0": true, "1.0.1": true });
    const all = place(second, list([fourth, OLD]), every)!;
    expect([seen(all, "1.0.0"), seen(all, "1.0.1")]).toEqual([
      [fourth, OLD],
      [fourth, third, OLD],
    ]);
    const back = withdrawn(all, [`yt-dlp@${fourth}`]);
    expect([seen(back, "1.0.0"), seen(back, "1.0.1")]).toEqual([[OLD], [third, OLD]]);
    // Older than what everyone falls back to, it goes.
    const later = place(all, list(["2027.03.04", fourth]), every)!;
    expect(seen(later, "1.0.1")).toEqual(["2027.03.04", fourth]);
  });

  it("gives a new gallery-dl, too, only to the releases it works with, and leaves yt-dlp as it is", () => {
    const tools = (version: string, ytdlp: string) => ({
      "yt-dlp": { versions: [at(ytdlp)] },
      "gallery-dl": { versions: [at(version)] },
    });
    const before = list([], { tools: tools("1.32.23", OLD) });
    const made = list([], { tools: tools("1.32.24", NEXT) });
    const l = place(before, made, said({ "1.0.0": false, "1.0.1": true }), "gallery-dl")!;
    const lead = (core: string) =>
      Object.values(forCore(l, core).tools).map((t) => t.versions[0]?.version);
    expect([lead("1.0.0"), lead("1.0.1")]).toEqual([
      [OLD, "1.32.23"],
      [OLD, "1.32.24"],
    ]);
  });

  it("takes nothing but yt-dlp from main when only yt-dlp is updated, whatever else changed there", () => {
    const changed = list([NEXT, OLD], { refused: ["example\\.org"], orders: { "a.test": 1 } });
    const tools = { ...changed.tools, "gallery-dl": { versions: [at("2")] } };
    const l = place(list([OLD]), { ...changed, sequence: 2, tools }, said({ "1.0.0": true }));
    expect(l).toEqual(list([NEXT, OLD], { sequence: 2 }));
  });

  it("gives a new FFmpeg, too, only to the releases it works with, and one built again under its version to all or no one", () => {
    // No order can be told from these.
    const [WAS, IS] = ["9.1-7-gb19b76de55-signed-jf8.1.3-2", "9.1-12-g0123456789-signed-jf8.1.4"];
    const before = list([], { tools: { ffmpeg: { versions: [at(WAS)] } } });
    const made = (version: string, size = 1) => {
      const { platforms, ...v } = at(version);
      const sized = { "linux-x64": { ...platforms["linux-x64"], size } };
      return list([], { tools: { ffmpeg: { versions: [{ ...v, platforms: sized }] } } });
    };
    const lead = (l: Manifest | undefined, core: string) =>
      l && forCore(l, core).tools["ffmpeg"]?.versions[0]?.version;
    const fails = said({ "1.0.0": false, "1.0.1": true });
    const l = place(before, made(IS), fails, "ffmpeg");
    expect([lead(l, "1.0.0"), lead(l, "1.0.1")]).toEqual([WAS, IS]);
    expect(place(before, made(WAS, 2), fails, "ffmpeg")).toBeUndefined();
    const again = place(before, made(WAS, 2), said({ "1.0.0": true }), "ffmpeg");
    expect(again?.tools["ffmpeg"]).toEqual(made(WAS, 2).tools["ffmpeg"]);
  });

  it("gives a tool no release had before only to the releases it works with, its next version too, and to no one when the newest fails", () => {
    const tools = (version: string) => ({
      ...list([OLD]).tools,
      "aria2-next": { versions: [at(version)], licence: "GPL-2.0-or-later" },
    });
    const fails = said({ "1.0.0": false, "1.3.3": false, "1.4.0": true });
    const gets = (l: Manifest, core: string) =>
      forCore(l, core).tools["aria2-next"]?.versions.map((v) => v.version);
    const first = place(list([OLD]), list([], { tools: tools("3.1.5") }), fails, "aria2-next")!;
    expect([gets(first, "1.3.3"), gets(first, "1.4.0")]).toEqual([undefined, ["3.1.5"]]);
    expect(first.tools["aria2-next"]?.licence).toBe("GPL-2.0-or-later");
    expect(seen(first, "1.3.3")).toEqual([OLD]);
    const next = place(first, list([], { tools: tools("3.1.6") }), fails, "aria2-next")!;
    expect([gets(next, "1.3.3"), gets(next, "1.4.0")]).toEqual([undefined, ["3.1.6", "3.1.5"]]);
    const none = said({ "1.3.3": true, "1.4.0": false });
    expect(
      place(list([OLD]), list([], { tools: tools("3.1.5") }), none, "aria2-next"),
    ).toBeUndefined();
  });

  it("lists a tool whose files are gone from the hosts with what was built for it alone, as a lifted takedown needs", () => {
    const gated = [{ ...at(NEXT), if: { core: "1.0.1" } }];
    const before = list([], { tools: { "yt-dlp": { versions: [at(OLD)], gated } } });
    const NEWER = "2027.01.02";
    const versions = (gone: ReadonlyArray<string>, made: string) => {
      const l = proposed(without(before, "yt-dlp", gone), list([made]), "yt-dlp");
      return [seen(l, "1.0.0"), seen(l, "1.0.1")];
    };
    expect(versions([OLD, NEXT], NEWER)).toEqual([[NEWER], [NEWER]]);
    expect(versions([NEXT], OLD)).toEqual([[OLD], [OLD]]);
    // One only newer releases have stays theirs.
    const later = gated.concat({ ...at(OLD), if: { core: "1.0.1" } });
    const theirs = list([], { tools: { "yt-dlp": { versions: [], gated: later } } });
    const l = proposed(without(theirs, "yt-dlp", [OLD]), list([NEXT]), "yt-dlp");
    expect([seen(l, "1.0.0"), seen(l, "1.0.1")]).toEqual([undefined, [NEXT]]);
  });

  it("tells a release's tests to go without a tool it isn't given, and no other", () => {
    const pins = { "yt-dlp": { version: OLD }, "aria2-next": { version: "3.1.5" } };
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "told-"));
    const without = (l: Manifest) => {
      fs.writeFileSync(path.join(folder, "manifest.json"), encodeList(l));
      return [goesWithout("aria2-next", folder), goesWithout("yt-dlp", folder)];
    };
    const gated = [{ ...at("3.1.5"), if: { core: "1.4.1" } }];
    const held = { ...list([OLD]).tools, "aria2-next": { versions: [], gated } };
    const given = (l: Manifest, core: string) => without(told(forCore(l, core), pins));
    expect(given(list([], { tools: held }), "1.4.0")).toEqual([true, false]);
    expect(given(list([], { tools: held }), "1.4.1")).toEqual([false, false]);
    // Taken back, or let in again and not published yet.
    expect(given(list([OLD]), "1.4.1")).toEqual([true, false]);
    // Given, but with no build for the computer, whatever was taken back before.
    const listed = list([], { tools: held, withdrawn: ["aria2-next@3.1.4"] });
    const { "aria2-next": _, ...others } = held;
    expect(without({ ...told(forCore(listed, "1.4.1"), pins), tools: others })).toEqual([
      false,
      false,
    ]);
    // A dev cache that lacks it by mistake tells nothing.
    expect(without(list([OLD]))).toEqual([false, false]);
    fs.rmSync(folder, { recursive: true });
  });

  it("gives a changed build of a gated version to those it is for, and no more, whatever its tests say", () => {
    const gated = [{ ...at(NEXT), if: { core: "1.0.1" } }];
    const before = list([], { tools: { "yt-dlp": { versions: [at(OLD)], gated } } });
    const build = (n: number) =>
      list([], { tools: { "yt-dlp": { versions: [at(`${NEXT}-${n}`), at(OLD)] } } });
    const changed = place(before, build(2), said({ "1.0.0": true, "1.0.1": true }));
    expect([seen(changed, "1.0.0"), seen(changed, "1.0.1")]).toEqual([
      [OLD],
      [`${NEXT}-2`, NEXT, OLD],
    ]);
    // One that then fails with a release between is for those after it, which
    // takes nothing from the others, and one that fails with 1.0.0 alone, which
    // didn't get it, is for no more than before.
    const some = place(before, build(2), said({ "1.0.0": true, "1.1.0": false, "1.2.0": true }))!;
    const next = place(some, build(3), said({ "1.0.0": true, "1.1.0": true, "1.2.0": true }));
    expect([seen(next, "1.0.1"), seen(next, "1.2.0")?.[0]]).toEqual([[NEXT, OLD], `${NEXT}-3`]);
    // No verdict counts for a build no release tested was given.
    const made = proposed(before, build(2), "yt-dlp");
    const builds = { "yt-dlp": `${NEXT}-2` };
    expect(untested(made, ["1.0.0"], builds)).toEqual([`yt-dlp ${NEXT}-2`]);
    expect(untested(made, ["1.0.0", "1.0.1"], builds)).toEqual([]);
    const none = place(some, build(3), said({ "1.0.0": false, "1.1.0": true, "1.2.0": true }));
    expect(seen(none, "1.1.0")).toEqual([NEXT, OLD]);
  });

  it("takes main's settings with every tool as it was, and refuses them when a place to ask in is missing", () => {
    const main = {
      refused: ["example\\.org"],
      orders: { "a.test": 1 },
      consentRegions: ["BR", "JP"],
      extensionStores: ["edge"] as const,
    };
    const before = list([OLD], { consentRegions: ["BR"], extensionStores: ["firefox", "edge"] });
    expect(withSettings(before, main)).toEqual({ ...before, ...main });
    expect(() => withSettings(before, { ...main, consentRegions: ["JP"] })).toThrow("asks in BR");
  });
});

it("stops a list that a release's own reader can't read, takes as no newer, or finds a tool gone from", async () => {
  const before = encodeList(list([OLD]));
  const read = (after: Manifest) => readBy(root, before, encodeList(after));
  await read(list([NEXT, OLD], { sequence: 2 }));
  await expect(read(list([NEXT, OLD]))).rejects.toThrow("takes the list as same");
  await expect(read(list([NEXT], { sequence: 2, tools: {} }))).rejects.toThrow(
    "finds no yt-dlp for linux-x64",
  );
  await expect(readBy(root, before, Buffer.from("{}"))).rejects.toThrow("can't read the list");
});

it("hands Defender the Windows files of every new build, whichever tool's and whoever it is for, and refuses one the list doesn't name", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "unpack-"));
  const build = async (tool: string, version: string) => {
    const name = `${tool}-${version}-win32-x64.tar.br`;
    await packEntries(
      [{ path: `${tool}.exe`, kind: "file", executable: true, from: Buffer.from(version) }],
      path.join(folder, name),
    );
    const bytes = fs.readFileSync(path.join(folder, name));
    return {
      version,
      platforms: {
        "win32-x64": {
          url: `https://a.test/${name}`,
          sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
          size: bytes.length,
          files: { [tool]: `${tool}.exe` },
        },
      },
    };
  };
  const served = await build("yt-dlp", OLD);
  const [newest, ffmpeg] = [await build("yt-dlp", NEXT), await build("ffmpeg", "8.1")];
  fs.rmSync(path.join(folder, `yt-dlp-${OLD}-win32-x64.tar.br`));
  const next = list([], {
    tools: {
      "yt-dlp": { versions: [served], gated: [{ ...newest, if: { core: "1.1.0" } }] },
      ffmpeg: { versions: [ffmpeg] },
    },
  });
  const out = path.join(folder, "out");
  expect(await unpackWindows(next, folder, out)).toBe(2);
  expect(fs.readdirSync(out, { recursive: true }).map(String).sort()).toEqual([
    "ffmpeg-8.1",
    path.join("ffmpeg-8.1", "ffmpeg.exe"),
    `yt-dlp-${NEXT}`,
    path.join(`yt-dlp-${NEXT}`, "yt-dlp.exe"),
  ]);
  fs.writeFileSync(path.join(folder, "ffmpeg-8.1-win32-x64.tar.br"), "another");
  await expect(unpackWindows(next, folder, path.join(folder, "again"))).rejects.toThrow(
    "isn't the file the list names",
  );
  fs.rmSync(folder, { recursive: true });
});

// GitHub ties an environment to a branch, not to a workflow or a job, so any
// job on main that names `tools` gets the keys.
it("lets only the signing job of tools.yml into the tools environment, and that job installs, unpacks and tests nothing", () => {
  const folder = path.join(root, ".github/workflows");
  const naming = fs
    .readdirSync(folder)
    .filter((f) =>
      /environment:\s*(name:\s*)?["']?tools\b/.test(fs.readFileSync(path.join(folder, f), "utf8")),
    );
  expect(naming).toEqual(["tools.yml"]);
  const jobs = fs
    .readFileSync(path.join(folder, "tools.yml"), "utf8")
    .split(/^jobs:\n/m)[1]!
    .split(/^(?= {2}[a-z]+:\n)/m);
  const holds = jobs.filter((j) => /environment:|secrets\./.test(j));
  expect(holds.map((j) => j.trim().split(":")[0])).toEqual(["sign"]);
  const uses = [...holds[0]!.matchAll(/uses: (.+)/g)].map(([, u]) => u);
  expect(new Set(uses)).toEqual(new Set(["./src/.github/actions/run-files"]));
  const runs = [...holds[0]!.matchAll(/run: (.+)/g)].map(([, r]) => r);
  expect(runs).toEqual([
    "*checkout",
    "bash src/scripts/ci-node.sh",
    "node src/scripts/tools/update.ts sign --folder built",
  ]);
});
