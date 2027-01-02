// A core whose gallery-dl is set up and a newer one is listed: in
// `tool-update-held` the queue is paused, so Host may not download the
// update unasked and the row says so; in `tool-updating` the update
// downloads, stalled halfway, so the row shows its progress.  In
// `tool-setup-held` no version is set up yet: the queue was paused halfway
// through the first setup, which stopped, keeping what it fetched.
//
// The tool is made here, never a real one: random bytes packed as
// the tools script packs a build, which the core checks by size, sha256 and
// the files the list names, and never runs.  The build ships a list naming
// version 1; the fixture site's tools folder serves both versions and a
// newer list naming version 2, signed with a key made for the scenario,
// which the daemon trusts as its build's own.  The core fetches that list
// as it starts, so the site holds it until version 1 is ready.
//
// `paste-tool-setup` and `paste-tool-retry` are a new install's first
// paste: a link of the fixture site no fixture downloader reads, so yt-dlp's
// catch-all looks it up, while yt-dlp, the one tool listed, is still being
// set up, its download stalled halfway, or set up again after its source
// answered without serving it.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Clock, Effect, Option, Stream } from "effect";
import { mediaLink, toolsLink } from "@arroxy/fixture-site/site";
import { type Build, encodeList, thisPlatform } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { packTarBr } from "@arroxy/manifest/tar";
import { type Context, holdOf, type Obj, type Scenario, until } from "../build.ts";
import { toolsSiteFolder } from "../site.ts";

const LIST = "/tools/manifest.json";
const archiveOf = (tool: string, version: string) => `${tool}-${version}.tar.br`;
// A version's program, and where its download stalls: the first byte at
// which its archive is 50% downloaded.  The core shows a download's
// progress as it reaches each whole percent, so the chunk that ends at the
// stall shows exactly it, however the bytes before it were split; a stall
// past a percent's first byte would leave the row at whichever chunk last
// reached that percent.  A number, not worked out from the archive, since
// the stall is set before anything is packed; `pack` checks it.
const BIG = 256 * 1024;
const HALF = "131843";

// A build of `tool` `version` whose program is `bytes` random bytes,
// packed into `folder`.
const pack = async (
  folder: string,
  tool: string,
  version: string,
  bytes: number,
): Promise<Build> => {
  const src = fs.mkdtempSync(path.join(folder, "pack-"));
  fs.writeFileSync(path.join(src, tool), crypto.randomBytes(bytes));
  const archive = path.join(toolsSiteFolder(folder), archiveOf(tool, version));
  await packTarBr(src, archive, "quick");
  fs.rmSync(src, { recursive: true });
  const packed = fs.readFileSync(archive);
  const percent = (n: number) => Math.floor((100 * n) / packed.length);
  if (percent(Number(HALF)) !== 50 || percent(Number(HALF) - 1) !== 49)
    throw new Error(
      `a ${packed.length}-byte archive is 50% downloaded at byte ${Math.ceil(packed.length / 2)}, not ${HALF}: set HALF to it`,
    );
  return {
    url: toolsLink(archiveOf(tool, version)),
    sha256: crypto.createHash("sha256").update(packed).digest("hex"),
    size: packed.length,
    files: { [tool]: tool },
  };
};

interface Version {
  readonly version: string;
  readonly platforms: { readonly [platform: string]: Build };
}

// Writes the list the build ships and the site's newer one, each naming
// the versions of `tool` that `versions` packs into the scenario's folder
// for this computer, with its signature; answers the daemon's flags.
const listing =
  (
    tool: string,
    versions: (
      folder: string,
      platform: string,
    ) => Promise<{
      readonly shipped: ReadonlyArray<Version>;
      readonly served: ReadonlyArray<Version>;
    }>,
  ) =>
  async (folder: string): Promise<ReadonlyArray<string>> => {
    const platform = thisPlatform();
    if (platform === undefined)
      throw new Error(`no tools list names ${process.platform}-${process.arch}`);
    const site = toolsSiteFolder(folder);
    const shipped = path.join(folder, "tools-source");
    fs.mkdirSync(site, { recursive: true });
    fs.mkdirSync(shipped, { recursive: true });
    const keys = generateKeys();
    const lists = await versions(folder, platform);
    const write = (dir: string, sequence: number, versions: ReadonlyArray<Version>) => {
      const list = encodeList({
        format: 1,
        sequence,
        expires: "2999-01-01T00:00:00Z",
        hosts: [toolsLink("").slice(0, -1)],
        consentRegions: [],
        extensionStores: [],
        tools: { [tool]: { versions } },
        refused: [],
        orders: {},
      });
      fs.writeFileSync(path.join(dir, "manifest.json"), list);
      fs.writeFileSync(path.join(dir, "manifest.json.sig"), sign(list, keys.privateKey));
    };
    write(shipped, 1, lists.shipped);
    write(site, 2, lists.served);
    fs.writeFileSync(path.join(shipped, "manifest.pub"), keys.publicKey);
    return ["--tools", shipped];
  };

// gallery-dl: the build ships version 1, and the site's list names versions 2 and 1.
const daemon = listing("gallery-dl", async (folder, platform) => {
  const one = {
    version: "1",
    platforms: { [platform]: await pack(folder, "gallery-dl", "1", BIG) },
  };
  const two = {
    version: "2",
    platforms: { [platform]: await pack(folder, "gallery-dl", "2", BIG) },
  };
  return { shipped: [one], served: [two, one] };
});

// A build's waits share one budget, well inside a test's 30 s limit with
// the daemon's start, so a build that hangs fails naming the step it waited
// for and the row it last saw, before the test's limit ends it unread.
const BUILD_WAIT_MS = 20_000;

// The queue's row of gallery-dl once `pred` holds of it, failing with the
// row last seen when it doesn't before the build's budget, which starts at
// its first wait, runs out.
const rows = (ctx: Context) => {
  let by: number | undefined;
  return (what: string, pred: (row: Obj) => boolean) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      by ??= now + BUILD_WAIT_MS;
      let last: Obj | undefined;
      const found = yield* ctx.watch({ of: { _tag: "queue" } }).pipe(
        Stream.filter((e) => e["_tag"] === "record"),
        Stream.map((e) =>
          (e["record"]["tools"] as ReadonlyArray<Obj>).find((r) => r["tool"] === "gallery-dl"),
        ),
        Stream.tap((r) => Effect.sync(() => void (last = r))),
        Stream.filter((r) => r !== undefined && pred(r)),
        Stream.runHead,
        Effect.timeoutOption(Math.max(0, by - now)),
      );
      if (Option.isNone(found) || Option.isNone(found.value))
        return yield* Effect.fail(
          new Error(`gallery-dl's row never showed ${what}; last seen ${JSON.stringify(last)}`),
        );
      return found.value.value as Obj;
    });
};

type Row = ReturnType<typeof rows>;

const ready = (row: Row) =>
  row("version 1 ready", (r) => r["version"] === "1" && r["state"] === "ready");

export const toolUpdateHeld: Scenario = {
  about:
    "a core with nothing added whose gallery-dl 1 is set up, with version 2 listed and its update held while the queue is paused",
  shows: { settings: "Updates and tools" },
  daemon,
  looksOut: { levers: [["stall", LIST, "1"]] },
  build: (ctx) =>
    Effect.gen(function* () {
      const row = rows(ctx);
      yield* ready(row);
      yield* ctx.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      yield* ctx.pull("unstall", LIST);
      yield* row(
        "version 2's update held",
        (r) => r["version"] === "1" && r["newest"] === "2" && r["state"] === "update_held",
      );
      return { refs: [] };
    }),
};

export const toolUpdating: Scenario = {
  about:
    "a core with nothing added whose gallery-dl 1 is set up and updating to version 2, its download stalled halfway",
  shows: { settings: "Updates and tools" },
  daemon,
  looksOut: {
    levers: [
      ["stall", LIST, "1"],
      ["stall", `/tools/${archiveOf("gallery-dl", "2")}`, HALF],
    ],
  },
  build: (ctx) =>
    Effect.gen(function* () {
      const row = rows(ctx);
      yield* ready(row);
      yield* ctx.pull("unstall", LIST);
      yield* row(
        "version 2 halfway downloaded",
        (r) =>
          r["version"] === "1" &&
          r["newest"] === "2" &&
          r["state"] === "updating" &&
          r["progress"]?.["done"] === Number(HALF),
      );
      return { refs: [], next: [{ site: ["unstall", `/tools/${archiveOf("gallery-dl", "2")}`] }] };
    }),
};

export const toolSetupHeld: Scenario = {
  about:
    "a core with nothing added whose gallery-dl was being set up when the queue was paused, so its setup waits for downloads to resume",
  shows: { settings: "Updates and tools" },
  daemon,
  looksOut: {
    levers: [
      ["stall", LIST, "1"],
      ["stall", `/tools/${archiveOf("gallery-dl", "1")}`, HALF],
    ],
  },
  build: (ctx) =>
    Effect.gen(function* () {
      const row = rows(ctx);
      yield* row(
        "version 1 halfway set up",
        (r) => r["state"] === "setting_up" && r["progress"]?.["done"] === Number(HALF),
      );
      yield* ctx.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      // A setup no step waits for stops at its next chunk.
      yield* ctx.pull("unstall", `/tools/${archiveOf("gallery-dl", "1")}`);
      yield* row(
        "its setup held",
        (r) => r["version"] === undefined && r["state"] === "setup_held",
      );
      return { refs: [] };
    }),
};

// yt-dlp, the one tool listed: version 1 in both lists, packed by `served`.
const ytdlp = (served: (folder: string, one: Version) => void) =>
  listing("yt-dlp", async (folder, platform) => {
    const one = { version: "1", platforms: { [platform]: await pack(folder, "yt-dlp", "1", BIG) } };
    served(folder, one);
    return { shipped: [one], served: [one] };
  });

// Pastes a link of the fixture site that no fixture downloader reads, as the
// bar sends it, and waits until its look-up, yt-dlp's, holds as `held` says,
// failing with the task last seen when it doesn't within the build's budget.
const pasteHeld = (ctx: Context, what: string, held: (hold: Obj) => boolean) =>
  Effect.gen(function* () {
    const inputs = [{ _tag: "link", url: mediaLink("clip.mp4") }];
    const plan = yield* ctx.call("plan", { of: { _tag: "links", inputs } });
    const look = (plan["actions"] as ReadonlyArray<Obj> | undefined)?.find(
      (a) => a["code"] === "look_up",
    );
    if (look === undefined)
      return yield* Effect.fail(new Error(`expected Look up, got ${JSON.stringify(plan)}`));
    const { _tag, ...payload } = look["call"];
    const task = (yield* ctx.call(_tag, payload))["tasks"][0]["ref"];
    const never = (why: string) => new Error(`the paste's look-up never held ${what}: ${why}`);
    const reached = yield* until(ctx, task, (r) => {
      const hold = holdOf(r);
      return hold !== undefined && held(hold);
    }).pipe(
      Effect.mapError((e) => never(e.message)),
      Effect.timeoutOption(BUILD_WAIT_MS),
    );
    if (Option.isNone(reached)) {
      const last = yield* ctx.call("get", { ref: task });
      return yield* Effect.fail(never(`last seen ${JSON.stringify(last["state"])}`));
    }
    return { refs: [task] };
  });

export const pasteToolSetup: Scenario = {
  about:
    "a new install's first paste, its look-up waiting while yt-dlp is set up, its download stalled halfway",
  daemon: ytdlp(() => {}),
  looksOut: { levers: [["stall", `/tools/${archiveOf("yt-dlp", "1")}`, HALF]] },
  window: true,
  build: (ctx) =>
    pasteHeld(
      ctx,
      "on yt-dlp's setup halfway",
      (h) => h["code"] === "tool_setup" && h["progress"]?.["done"] === Number(HALF),
    ),
};

export const pasteToolRetry: Scenario = {
  about:
    "a new install's first paste, its look-up waiting to set up yt-dlp again after the tools host answered without serving it",
  // The site lacks the archive the lists name, as a build withdrawn from its host.
  daemon: ytdlp((folder) =>
    fs.rmSync(path.join(toolsSiteFolder(folder), archiveOf("yt-dlp", "1"))),
  ),
  looksOut: {},
  window: true,
  build: (ctx) => pasteHeld(ctx, "on yt-dlp's retry", (h) => h["code"] === "tool_retry"),
};
