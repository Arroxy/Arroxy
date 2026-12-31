// Host's update check (update.ts): which release the install's feed lists,
// and how this install takes it.

import { createHash } from "node:crypto";
import { dataFolderFiles } from "../src/files.ts";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "@effect/vitest";
import { Clock, Deferred, type Duration, Effect, Exit, Logger, Queue, Random, Ref } from "effect";
import { TestClock } from "effect/testing";
import { makeAgents } from "../src/http.ts";
import { makeRoutes } from "../src/routes.ts";
import { LOOPBACK, servedRoute } from "./served-route.ts";
import type { Install } from "@arroxy/os/installKind";
import type { Route } from "../src/settings.ts";
import {
  developerIdSigned,
  feedOf,
  isNewerVersion,
  makeUpdateCheck,
  type UpdateCheck,
  type UpdateState,
} from "../src/update.ts";

const folders: Array<string> = [];
afterEach(() => {
  for (const d of folders.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// The release file electron-updater reads for each platform, by the names
// its providers use (electron-builder's docs, "Auto Update", latest.yml).
// The app-update.yml texts are hand-written, modeled on what electron-builder
// writes for each provider.
it("reads the feed of a generic or GitHub app-update.yml, by the updater's file names", () => {
  const generic = "provider: generic\nurl: https://dl.example/arroxy\nupdaterCacheDirName: x\n";
  const at = (file: string) => ({ folder: "https://dl.example/arroxy/", file });
  expect(feedOf(generic, "win32", "x64")).toEqual(at("latest.yml"));
  expect(feedOf(generic, "darwin", "arm64")).toEqual(at("latest-mac.yml"));
  expect(feedOf(generic, "linux", "x64")).toEqual(at("latest-linux.yml"));
  expect(feedOf(generic, "linux", "arm64")).toEqual(at("latest-linux-arm64.yml"));
  expect(feedOf(`${generic}channel: beta\n`, "win32", "x64")).toEqual(at("beta.yml"));
  expect(feedOf("provider: github\nowner: o\nrepo: 'r'\n", "darwin", "x64")).toEqual({
    folder: "https://github.com/o/r/releases/latest/download/",
    file: "latest-mac.yml",
  });
  // One Host can't read is no feed, never a wrong one.
  expect(feedOf("provider: s3\nbucket: b\n", "linux", "x64")).toBeUndefined();
});

// SemVer 2.0.0, §11's own ordering, and a release above its pre-releases.
it("orders versions as SemVer does", () => {
  const order = [
    "0.0.0-next",
    "1.0.0-alpha",
    "1.0.0-alpha.1",
    "1.0.0-alpha.beta",
    "1.0.0-beta",
    "1.0.0-beta.2",
    "1.0.0-beta.11",
    "1.0.0-rc.1",
    "1.0.0",
    "1.0.1",
    "1.10.0",
    "2.0.0",
  ];
  for (let i = 1; i < order.length; i++) {
    expect([order[i], isNewerVersion(order[i]!, order[i - 1]!)]).toEqual([order[i], true]);
    expect([order[i], isNewerVersion(order[i - 1]!, order[i]!)]).toEqual([order[i], false]);
  }
  expect(isNewerVersion("1.0.0", "1.0.0")).toBe(false);
  expect(isNewerVersion("v1.0.1", "1.0.0")).toBe(true);
  expect(isNewerVersion("garbage", "1.0.0")).toBe(false);
});

// The download page an install with no updater of its own shows.
const byLink = {
  code: "steps",
  params: { link: "https://github.com/Arroxy/arroxy/releases" },
};

// A feed served on loopback, which answers 404 to its first `missing`
// requests, and a check of it from an install built at `version`, on
// `platform`, as `install` (by default the package that updates from the
// app there).  The files are hand-written, modeled on what electron-builder
// writes: `app-update.yml` for a generic provider, and `latest*.yml`.
const checking = (o: {
  // The version the feed lists, as it stands when asked.
  readonly listed: string | (() => string);
  readonly version: string;
  readonly platform: NodeJS.Platform;
  readonly install?: Install;
  readonly signed?: boolean;
  // Whether the user may replace the AppImage's file: its folder is theirs.
  readonly replaceable?: boolean;
  readonly noFile?: boolean;
  readonly missing?: number;
  // How many first looks get no answer at all, as a route that hangs.
  readonly hang?: number;
  // GitHub's list of releases, beside the feed: a 404 unless given, and no
  // answer at all while it is `hangs`.
  readonly releases?: () => string | undefined;
  // Every answer is a 200 page that is no feed, as a network's own.
  readonly page?: boolean;
}) =>
  Effect.gen(function* () {
    let missing = o.missing ?? 0;
    let hang = o.hang ?? 0;
    const asked = yield* Deferred.make<void>();
    // Each ask for the list of releases that gets no answer.
    const hung = yield* Queue.unbounded<void>();
    // How often each path was asked for.
    const asks: Record<string, number> = {};
    const server = http.createServer((req, res) => {
      Deferred.doneUnsafe(asked, Exit.void);
      asks[req.url ?? ""] = (asks[req.url ?? ""] ?? 0) + 1;
      if (hang > 0) {
        hang--;
        return;
      }
      if (o.page === true) return void res.end("<html><body>Sign in to this network</body></html>");
      if (missing > 0) {
        missing--;
        res.writeHead(404).end();
      } else if (
        ["/feed/latest.yml", "/feed/latest-linux.yml", "/feed/latest-mac.yml"].includes(
          req.url ?? "",
        )
      )
        res.end(
          releaseYml(
            typeof o.listed === "string" ? o.listed : o.listed(),
            ["Arroxy-win-x64-Setup.exe", "Arroxy-linux-x64.AppImage", "Arroxy-mac-x64.zip"].map(
              (name) => ({ name, bytes: Buffer.from(name) }),
            ),
          ),
        );
      else if (req.url === "/feed/releases.atom") {
        const list = o.releases?.();
        if (list === undefined) res.writeHead(404).end();
        else if (list === "hangs") Queue.offerUnsafe(hung, undefined);
        else res.end(list);
      } else res.writeHead(404).end();
    });
    yield* Effect.acquireRelease(
      Effect.promise(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r))),
      () =>
        Effect.sync(() => {
          server.closeAllConnections();
          server.close();
        }),
    );
    const port = (server.address() as AddressInfo).port;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-update-"));
    folders.push(dir);
    const file = path.join(dir, "app-update.yml");
    if (o.noFile !== true)
      fs.writeFileSync(file, `provider: generic\nurl: http://127.0.0.1:${port}/feed\n`);
    const changed = yield* Deferred.make<void>();
    // Each change the check tells of, in order.
    const changes = yield* Queue.unbounded<void>();
    // While set, the route's probe after a look that got no answer waits
    // until a route change cuts the look short, as a dead proxy's does.
    let probesWait = false;
    const probing = yield* Queue.unbounded<void>();
    const route = servedRoute(
      makeRoutes(() => Effect.void),
      LOOPBACK,
      Effect.succeed({ _tag: "direct" }),
    );
    const agents = makeAgents(route.to);
    yield* Effect.addFinalizer(() => agents.close);
    const check = yield* makeUpdateCheck({
      file,
      install:
        o.install ??
        (o.platform === "darwin"
          ? { kind: "mac_app", homebrew: false }
          : o.platform === "win32"
            ? { kind: "installer", winget: false }
            : { kind: "appimage", file: "/a/Arroxy.AppImage" }),
      version: o.version,
      platform: o.platform,
      arch: "x64",
      signed: () => Effect.succeed(o.signed ?? false),
      replaceable: () => o.replaceable ?? true,
      folder: path.join(dir, "update"),
    });
    yield* Effect.forkScoped(
      check.watch({
        route: {
          ...route,
          downAfter: (urls, at) =>
            probesWait
              ? Effect.andThen(Queue.offer(probing, undefined), Effect.never)
              : route.downAfter(urls, at),
        },
        agents,
        files: dataFolderFiles,
        onChange: Effect.andThen(
          Deferred.succeed(changed, undefined),
          Queue.offer(changes, undefined),
        ),
      }),
    );
    const outcome = Effect.sync(() => ({ current: check.current(), answer: check.answer() }));
    return {
      check,
      asked: Deferred.await(asked),
      asks,
      hung: Queue.take(hung),
      changed: Deferred.await(changed),
      // The next change told; `missing`, the feed's next answers that are 404s.
      next: Queue.take(changes),
      miss: (n: number) => Effect.sync(() => void (missing = n)),
      // Holds the route's probes open, or lets them answer again; `probing`
      // resolves once a held one waits.
      holdProbes: (on: boolean) => Effect.sync(() => void (probesWait = on)),
      probing: Queue.take(probing),
      outcome,
    };
  });
const checked = (o: Parameters<typeof checking>[0]) =>
  Effect.gen(function* () {
    const c = yield* checking(o);
    if (o.noFile !== true) yield* c.changed;
    return yield* c.outcome;
  });

// Goes on to the start of the hourly look after one that just ended, and says
// how many minutes that took.  Each step ends before a request the look sends
// would be given up on the test's clock, which real answers don't move: the
// shortest wait is the 10 seconds for the release's page.
const untilLooking = (check: UpdateCheck) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("53 minutes");
    let steps = 0;
    for (; (yield* check.lookNow(true)) === "started"; steps++)
      yield* TestClock.adjust("5 seconds");
    return 53 + steps / 12;
  });

// What a release brings is its page's own text, which the maintainer may still
// change after the release, and which a network may keep from the core.
it.effect(
  "an offered release brings what its page says is new, read once a day, or three times while it has no words for it and again when a client asks, and is offered all the same when that page isn't there",
  () =>
    Effect.gen(function* () {
      const page = (version: string, news: string) =>
        `<feed><entry><link rel="alternate" href="https://github.com/o/r/releases/tag/v${version}"/><content type="html">&lt;h2&gt;What's new&lt;/h2&gt;&lt;p&gt;${news}&lt;/p&gt;</content></entry></feed>`;
      let releases = page("1.2.0", "First words");
      const install = { listed: "1.2.0", version: "1.1.0", platform: "win32" } as const;
      const c = yield* checking({ ...install, releases: () => releases });
      const brought = Effect.map(c.outcome, (o) => [o.current?.version, o.current?.notes]);
      const says = (text: string) => ["1.2.0", [{ kind: "paragraph", text }]];
      yield* c.next;
      expect(yield* brought).toEqual(says("First words"));
      releases = page("1.2.0", "Better words");
      const day = 24 * 60 * 60 * 1_000_000;
      const first = c.check.lookedAt()!;
      while (c.check.lookedAt()! - first < day) {
        expect(yield* brought).toEqual(says("First words"));
        expect(c.asks["/feed/releases.atom"]).toBe(1);
        yield* untilLooking(c.check);
        yield* c.next;
      }
      expect(yield* brought).toEqual(says("Better words"));
      expect(c.asks["/feed/releases.atom"]).toBe(2);
      for (const other of [undefined, page("1.1.0", "An older release's words")]) {
        let served = other;
        const w = yield* checking({ ...install, releases: () => served });
        yield* w.next;
        for (let look = 0; look < 4; look++) {
          yield* untilLooking(w.check);
          yield* w.next;
        }
        const { current } = yield* w.outcome;
        expect([current?.version, current?.notes]).toEqual(["1.2.0", undefined]);
        expect(w.asks["/feed/releases.atom"]).toBe(3);
        served = page("1.2.0", "Late words");
        yield* w.check.readNotes;
        expect((yield* w.outcome).current?.notes).toEqual(says("Late words")[1]);
      }
    }),
);

// Bug: a core up since before a release said "Up to date" for the rest of the day.
it.effect(
  "looks for a newer Arroxy about every hour, never evenly, and at once when a person asks, once for however many ask within ten minutes, or a minute when no feed answered",
  () =>
    Effect.gen(function* () {
      const c = yield* checking({ listed: "1.1.0", version: "1.1.0", platform: "win32" });
      const looks = () => c.asks["/feed/latest.yml"];
      const ask = Effect.forEach(Array.from({ length: 10 }), () => c.check.lookNow());
      yield* c.next;
      const first = c.check.lookedAt()!;
      expect(c.check.checked()).toBe("current");
      expect(new Set(yield* ask)).toEqual(new Set(["recent"]));
      yield* TestClock.adjust("10 minutes");
      expect(looks()).toBe(1);
      expect((yield* ask)[0]).toBe("started");
      yield* c.next;
      expect(looks()).toBe(2);
      expect(c.check.lookedAt()! - first).toBeGreaterThanOrEqual(600_000_000);
      yield* TestClock.adjust("9 minutes");
      expect(new Set(yield* ask)).toEqual(new Set(["recent"]));
      // After a look no feed answered, a minute is enough.
      yield* TestClock.adjust("1 minute");
      yield* c.miss(1);
      yield* ask;
      yield* c.next;
      expect(c.check.checked()).toBe("unanswered");
      expect((yield* ask)[0]).toBe("recent");
      yield* TestClock.adjust("1 minute");
      expect((yield* ask)[0]).toBe("started");
      yield* c.next;
      expect(c.check.checked()).toBe("current");
      expect(looks()).toBe(4);
      // By itself: the minutes from one look's end to the next one's start.
      const waits: Array<number> = [];
      for (let look = 0; look < 5; look++) {
        waits.push(yield* untilLooking(c.check));
        yield* c.next;
      }
      expect(Math.min(...waits)).toBeGreaterThanOrEqual(54);
      expect(Math.max(...waits)).toBeLessThanOrEqual(66 + 1 / 12);
      expect(new Set(waits).size).toBeGreaterThan(1);
    }).pipe(Random.withSeed("looks")),
);

// An offer told before its look had ended was one whose Install the end of
// the look then stopped, with nothing said.
it.effect(
  "while a new release's page doesn't answer, the offer before it stands whole, and after seconds the new one is offered without notes",
  () =>
    Effect.gen(function* () {
      const page = `<entry><link href="/releases/tag/v1.2.0"/><content type="html">&lt;h2&gt;What's new&lt;/h2&gt;&lt;p&gt;Words&lt;/p&gt;</content></entry>`;
      let [listed, releases] = ["1.2.0", page];
      const c = yield* checking({
        listed: () => listed,
        version: "1.1.0",
        platform: "win32",
        releases: () => releases,
      });
      const offered = Effect.map(c.outcome, (o) => [o.current?.version, o.current?.notes]);
      yield* c.next;
      const before = yield* offered;
      expect(before).toEqual(["1.2.0", [{ kind: "paragraph", text: "Words" }]]);
      [listed, releases] = ["1.3.0", "hangs"];
      yield* untilLooking(c.check);
      yield* c.hung;
      expect(yield* offered).toEqual(before);
      yield* TestClock.adjust("10 seconds");
      yield* c.next;
      expect(yield* offered).toEqual(["1.3.0", undefined]);
    }),
);

// How each package takes an update, by what its users can do: the
// app's updater replaces an installer's, an AppImage and a signed Mac
// bundle once moved out of its disk image; Scoop and Flatpak own
// theirs, by the commands old Arroxy showed; anything else downloads anew.
it.effect(
  "offers a newer release the feed lists, from the app where the updater can replace the install, else the steps its package takes",
  () =>
    Effect.gen(function* () {
      const fromApp = { code: "from_app" };
      const offered = (how: object, more: object = {}) => ({
        current: { version: "1.2.0", how, ...more },
        answer: how,
      });
      const command = (c: string) => ({ code: "steps", params: { command: c } });
      const rows: ReadonlyArray<
        [string, Omit<Parameters<typeof checking>[0], "listed" | "version">, object, object?]
      > = [
        ["Windows' installer", { platform: "win32" }, fromApp],
        // Old Arroxy's WinGet installs updated themselves like direct ones.
        [
          "Windows' installer WinGet ran",
          { platform: "win32", install: { kind: "installer", winget: true } },
          fromApp,
        ],
        ["an AppImage", { platform: "linux" }, fromApp],
        // The new AppImage is put in the old one's folder, so in a folder the
        // user can't write Install would fail.
        [
          "an AppImage in a folder the user can't write",
          { platform: "linux", replaceable: false },
          byLink,
        ],
        ["a signed Mac app", { platform: "darwin", signed: true }, fromApp],
        // Squirrel.Mac can't replace a bundle on a read-only volume; moved,
        // a signed one updates from the app, and an unsigned one still can't.
        [
          "a signed Mac app still on its disk image",
          { platform: "darwin", signed: true, install: { kind: "mac_not_moved" } },
          { code: "steps", params: { ...byLink.params, move: true } },
        ],
        [
          "an unsigned Mac app still on its disk image",
          { platform: "darwin", install: { kind: "mac_not_moved" } },
          byLink,
        ],
        // A Mac build without a Developer ID signature can't replace itself.
        ["an unsigned Mac app", { platform: "darwin" }, byLink],
        [
          "Scoop's",
          {
            platform: "win32",
            install: { kind: "scoop", file: "C:\\scoop\\apps\\arroxy\\current\\Arroxy.exe" },
          },
          // Scoop won't replace a program that runs; Flatpak will.
          { code: "steps", params: { command: "scoop update arroxy", quit: true } },
        ],
        [
          "the Flatpak",
          { platform: "linux", install: { kind: "flatpak" } },
          command("flatpak update io.github.antonio_orionus.Arroxy"),
        ],
        [
          "a portable",
          { platform: "win32", install: { kind: "portable", file: "D:\\Arroxy.exe" } },
          byLink,
          // By the installer, and here by no new file, which this feed doesn't list.
          { portable: ["install"] },
        ],
        [
          "a tar.gz",
          { platform: "linux", install: { kind: "tarball", file: "/opt/Arroxy/arroxy-app" } },
          byLink,
        ],
        ["a Snap", { platform: "linux", install: { kind: "snap" } }, byLink],
        ["no package", { platform: "linux", install: { kind: "none" } }, byLink],
      ];
      for (const [name, o, how, more] of rows)
        expect([name, yield* checked({ listed: "1.2.0", version: "1.1.0", ...o })]).toEqual([
          name,
          offered(how, more),
        ]);
    }).pipe(Effect.scoped),
);

// A network that blocks every feed must never read as up to date: only a
// feed's answer says no newer release is out.
it.effect(
  "says what its latest look found while it offers nothing newer: up to date once a feed answers with nothing newer for this computer, no answer when no feed answered, and nothing with no feed or while it offers one",
  () =>
    Effect.gen(function* () {
      const found = (o: Parameters<typeof checking>[0]) =>
        Effect.gen(function* () {
          const c = yield* checking(o);
          if (o.noFile !== true) yield* c.changed;
          return c.check.checked();
        }).pipe(Effect.scoped);
      expect(yield* found({ listed: "1.1.0", version: "1.1.0", platform: "linux" })).toBe(
        "current",
      );
      // An older release than this build's, as a pre-release's feed lists.
      expect(yield* found({ listed: "1.0.0", version: "1.1.0", platform: "linux" })).toBe(
        "current",
      );
      expect(
        yield* found({ listed: "1.1.0", version: "1.1.0", platform: "linux", missing: 1_000 }),
      ).toBe("unanswered");
      expect(
        yield* found({ listed: "1.1.0", version: "1.1.0", platform: "linux", page: true }),
      ).toBe("unanswered");
      // A feed that answers with nothing Arroxy offers this computer, as a
      // build's own, answered: nothing newer is out for it.
      expect(yield* found({ listed: "1.2.0+build.7", version: "1.1.0", platform: "linux" })).toBe(
        "current",
      );
      expect(yield* found({ listed: "1.2.0", version: "1.1.0", platform: "linux" })).toBe(
        undefined,
      );
      expect(
        yield* found({ listed: "1.1.0", version: "1.1.0", platform: "linux", noFile: true }),
      ).toBe(undefined);
    }),
);

it.effect(
  "a later look that gets no answer, or an answer again, tells every client, the handshake's update answer included, even when the feed lists the same as before",
  () =>
    Effect.gen(function* () {
      const c = yield* checking({ listed: "1.1.0", version: "1.1.0", platform: "linux" });
      yield* c.next;
      expect([c.check.checked(), c.check.answer()]).toEqual(["current", { code: "up_to_date" }]);
      yield* c.miss(1);
      yield* c.check.routeChanged;
      yield* c.next;
      expect([c.check.checked(), c.check.answer().code]).toEqual(["unanswered", "from_app"]);
      yield* c.check.routeChanged;
      yield* c.next;
      expect([c.check.checked(), c.check.answer()]).toEqual(["current", { code: "up_to_date" }]);
    }).pipe(Effect.scoped),
);

// A route change cuts short a look that waits on the route's probe, as a
// dead proxy's: the look's answer must neither show early nor be lost.
it.effect(
  "a look a route change cuts short while it waits on the route's probe changes nothing a client sees, and the next look tells what it found",
  () =>
    Effect.gen(function* () {
      const c = yield* checking({ listed: "1.1.0", version: "1.1.0", platform: "linux" });
      yield* c.next;
      yield* c.miss(2);
      yield* c.holdProbes(true);
      yield* c.check.routeChanged;
      yield* c.probing;
      expect([c.check.checked(), c.check.answer()]).toEqual(["current", { code: "up_to_date" }]);
      yield* c.holdProbes(false);
      yield* c.check.routeChanged;
      yield* c.next;
      expect([c.check.checked(), c.check.answer().code]).toEqual(["unanswered", "from_app"]);
    }).pipe(Effect.scoped),
);

// ---- Install's download (see docs/adr/0011-every-request-on-the-users-route.md).

// A release's `latest*.yml` as electron-builder writes it, hand-written:
// the `files:` list, then the top-level fields older updaters read.
const releaseYml = (
  version: string,
  files: ReadonlyArray<{ name: string; bytes: Buffer }>,
  // Our build's own list (packages/shell/package/feed.ts).
  portable?: { name: string; bytes: Buffer },
) =>
  [
    `version: ${version}`,
    "files:",
    ...files.flatMap((f) => [
      `  - url: ${f.name}`,
      `    sha512: ${sha512(f.bytes)}`,
      `    size: ${f.bytes.length}`,
    ]),
    `path: ${files[0]!.name}`,
    `sha512: ${sha512(files[0]!.bytes)}`,
    "releaseDate: '2026-11-13T00:00:00.000Z'",
    ...(portable === undefined
      ? []
      : [
          "portable:",
          `  - url: ${portable.name}`,
          `    sha512: ${sha512(portable.bytes)}`,
          `    size: ${portable.bytes.length}`,
        ]),
    "",
  ].join("\n");
const sha512 = (b: Buffer) => createHash("sha512").update(b).digest("base64");

// A Linux install at 1.1.0 whose feed host can't be reached directly: only
// the proxy the route names serves it, as an HTTP proxy is asked for
// absolute URLs.  The install names `FALLBACK`, our host's feed, which
// lists `fallback`: a version (1.2.0 unless given), or it answers 404
// (`down`) or lists a version with no files (`no file`).  With `primary`,
// the published feeds are `PRIMARY`, GitHub's, then `FALLBACK`, and the
// primary lists that version, `down` or `no file`; with `unpublished` too,
// the install's feed isn't among them.  `cut` ends the file's first answer
// halfway; `answers` says how each of its first ones goes: it sends an eighth more
// of the file and stays open until `cutNow`, ends with none, or is the rest of
// another file; `wrong` serves bytes the feed's hash doesn't match; `broken`
// answers every ask for the file with a server error.  `name` is the
// release file's name, the AppImage's own unless given.  `relist` has a feed,
// the install's unless named, list another version of the file.  Each
// version's file has bytes of its own (1.2.0's are `RELEASE`, 1.3.1's are
// half as long, the others as long), stating its length as hosts do, and each feed
// serves the file of the version it lists now beside its feed file, as our
// host's and GitHub's latest-release folder do; GitHub also serves every
// version it listed under its tag's folder (`TAGGED`).
const RELEASE = Buffer.alloc(256 * 1024, 7);
const bytesOf = (version: string) =>
  version === "1.2.0"
    ? RELEASE
    : Buffer.alloc(version === "1.3.1" ? RELEASE.length / 2 : RELEASE.length, version.length + 10);
const fileAsksOf = (asked: ReadonlyArray<{ url: string }>, name: string) =>
  asked.filter((a) => a.url.endsWith(`/${name}`)).length;
const PRIMARY = "http://arroxy-github.invalid/Arroxy/arroxy/releases/latest/download/";
const TAGGED = "http://arroxy-github.invalid/Arroxy/arroxy/releases/download/";
const FALLBACK = "http://arroxy-feed.invalid/feed/";
const SETUP = { name: "Arroxy-win-x64-Setup.exe", bytes: Buffer.alloc(64 * 1024, 3) };
const downloading = (o: {
  readonly primary?: string;
  readonly fallback?: string;
  readonly unpublished?: boolean;
  readonly cut?: boolean;
  readonly answers?: ReadonlyArray<"more" | "none" | "wrong">;
  readonly wrong?: boolean;
  readonly broken?: boolean;
  readonly name?: string;
  readonly route?: "dead";
  // The release's first answer never comes, until the test ends.
  readonly hang?: boolean;
  // The check's folder watches are the test's, which the OS never fires.
  readonly fakeWatch?: boolean;
  // The wait before a failed download's next try: none unless given.
  readonly retry?: Duration.Input;
  // How long, on Host's clock, each look at GitHub's feed takes once
  // `slowLooks` is called.
  readonly slowLook?: Duration.Input;
  // Windows' portable install, whose feed lists the installer (`SETUP`) and
  // `name`, its new file.
  readonly portable?: boolean;
}) =>
  Effect.gen(function* () {
    const asked: Array<{ url: string; range?: string | undefined }> = [];
    const name = o.name ?? "Arroxy-linux-x64.AppImage";
    let cut = o.cut === true;
    const answers = [...(o.answers ?? [])];
    let cutOpen = () => {};
    let askedFrom = 0;
    let hang = o.hang === true;
    // What each feed lists.
    const lists = new Map([
      [PRIMARY, o.primary],
      [FALLBACK, o.fallback ?? "1.2.0"],
    ]);
    // Each URL asked for, as it comes.
    const asks = yield* Queue.unbounded<string>();
    let fileAsked!: () => void;
    const fileRequested = new Promise<void>((r) => (fileAsked = r));
    // The hung answer's connection, closed by the core's end of it.
    let hungClosed!: () => void;
    const hungAbandoned = new Promise<void>((r) => (hungClosed = r));
    // The versions GitHub listed, whose tag folders it serves.
    const tags = new Set<string>(o.primary === undefined ? [] : [o.primary]);
    const proxy = http.createServer((req, res) => {
      asked.push({ url: req.url ?? "", range: req.headers.range });
      Queue.offerUnsafe(asks, req.url ?? "");
      const tag = req.url?.startsWith(TAGGED)
        ? /^v([^/]+)\/(.+)$/.exec(req.url.slice(TAGGED.length))
        : null;
      const base = [PRIMARY, FALLBACK].find((b) => req.url?.startsWith(b));
      const listed = tag !== null ? tag[1] : base === undefined ? undefined : lists.get(base);
      if (listed === undefined || listed === "down") return res.writeHead(404).end();
      const file = { name, bytes: bytesOf(listed) };
      if (tag === null && o.portable === true && req.url === `${base}latest.yml`)
        return res.end(releaseYml(listed, [SETUP], file));
      if (tag === null && o.portable === true && req.url === `${base}${SETUP.name}`)
        return res.end(SETUP.bytes);
      if (tag === null && req.url === `${base}latest-linux.yml`)
        return res.end(
          listed === "no file"
            ? "version: 1.3.0\nfiles:\nreleaseDate: '2026-11-13T00:00:00.000Z'\n"
            : releaseYml(listed, [file]),
        );
      if (tag !== null ? !tags.has(listed) || tag[2] !== name : req.url !== `${base}${name}`)
        return res.writeHead(404).end();
      fileAsked();
      if (hang) {
        hang = false;
        res.on("close", () => hungClosed());
        return;
      }
      if (o.broken === true) return res.writeHead(500).end();
      const body = o.wrong === true ? Buffer.alloc(RELEASE.length, 9) : bytesOf(listed);
      const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
      res.writeHead(from > 0 ? 206 : 200, {
        "content-length": body.length - from,
        ...(from > 0 ? { "content-range": `bytes ${from}-${body.length - 1}/${body.length}` } : {}),
      });
      askedFrom = from;
      const how = answers.shift();
      if (how === "more") {
        cutOpen = () => res.destroy();
        res.write(body.subarray(from, from + body.length / 8));
      } else if (how === "none") {
        res.flushHeaders();
        res.socket?.end();
      } else if (how === "wrong") res.end(Buffer.alloc(body.length - from, 9));
      else if (cut) {
        cut = false;
        res.write(body.subarray(0, body.length / 2), () => res.socket?.destroy());
      } else res.end(body.subarray(from));
    });
    yield* Effect.acquireRelease(
      Effect.promise(() => new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r))),
      () =>
        Effect.sync(() => {
          proxy.closeAllConnections();
          proxy.close();
        }),
    );
    const live = {
      _tag: "proxy",
      url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    } as const;
    // A port nothing listens on: a proxy that is down.
    const dead = yield* Effect.promise(
      () =>
        new Promise<number>((r) => {
          const s = http.createServer().listen(0, "127.0.0.1", () => {
            const p = (s.address() as AddressInfo).port;
            s.close(() => r(p));
          });
        }),
    );
    const route = yield* Ref.make<Route>(
      o.route === "dead" ? { _tag: "proxy", url: `http://127.0.0.1:${dead}` } : live,
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-update-"));
    folders.push(dir);
    const file = path.join(dir, "app-update.yml");
    fs.writeFileSync(file, `provider: generic\nurl: ${FALLBACK.slice(0, -1)}\n`);
    const folder = path.join(dir, "update");
    const changes = yield* Queue.unbounded<void>();
    // Each time the core asks whether the route is down, as it does once a
    // look at every feed failed.
    const downAsked = yield* Queue.unbounded<void>();
    // Each URL the core asked for, with the time on Host's clock.
    const askedAt: Array<{ readonly url: string; readonly at: number }> = [];
    // Each fake watch: its folder, its callback, and whether that folder
    // was still there when the watch closed.
    const watches: Array<{
      readonly dir: string;
      readonly fire: () => void;
      readonly closed: Promise<boolean>;
    }> = [];
    const fakeWatchDir = (dir: string, changed: (name: string | null) => void) => {
      let open = true;
      let closed!: (there: boolean) => void;
      watches.push({
        dir,
        fire: () => open && changed(null),
        closed: new Promise<boolean>((r) => (closed = r)),
      });
      return {
        close: () => {
          open = false;
          closed(fs.existsSync(dir));
        },
      };
    };
    let slow = false;
    // Each look at GitHub's feed, from the first slow one.
    const slowAsks = yield* Queue.unbounded<void>();
    const make = Effect.gen(function* () {
      const check = yield* makeUpdateCheck({
        file,
        install:
          o.portable === true
            ? { kind: "portable", file: "D:\\Arroxy.exe" }
            : { kind: "appimage", file: "/a/Arroxy.AppImage" },
        replaceable: () => true,
        version: "1.1.0",
        platform: o.portable === true ? "win32" : "linux",
        downloads: Effect.succeed(path.join(dir, "Downloads")),
        arch: "x64",
        folder,
        retry: o.retry ?? "0 millis",
        ...(o.primary === undefined
          ? {}
          : { feeds: o.unpublished === true ? [PRIMARY] : [PRIMARY, FALLBACK] }),
        ...(o.fakeWatch === true ? { watchDir: fakeWatchDir } : {}),
      });
      const current = servedRoute(
        makeRoutes(() => Effect.void),
        [PRIMARY, TAGGED, FALLBACK],
        Ref.get(route),
      );
      const agents = makeAgents(current.to);
      yield* Effect.addFinalizer(() => agents.close);
      yield* Effect.forkScoped(
        check.watch({
          route: {
            ...current,
            downAfter: (urls, at) =>
              Effect.tap(current.downAfter(urls, at), Queue.offer(downAsked, undefined)),
          },
          agents: {
            ...agents,
            request: (url, headers) =>
              Effect.flatMap(Clock.currentTimeMillis, (at) => {
                askedAt.push({ url, at });
                const asked = agents.request(url, headers);
                return slow && o.slowLook !== undefined && url === feedFile(PRIMARY)
                  ? Effect.andThen(
                      Queue.offer(slowAsks, undefined),
                      Effect.delay(asked, o.slowLook),
                    )
                  : asked;
              }),
          },
          files: dataFolderFiles,
          onChange: Queue.offer(changes, undefined),
        }),
      );
      return check;
    });
    // Waits on the check's changes until `ok` holds of its state.
    const until = (check: UpdateCheck, ok: (s: UpdateState) => boolean) =>
      Effect.gen(function* () {
        while (!ok(check.state())) yield* Queue.take(changes);
        return check.state();
      });
    const offered = (check: UpdateCheck) => until(check, () => check.current() !== undefined);
    // Waits until `url` is asked for.
    const askedFor = (url: string) =>
      Effect.gen(function* () {
        while ((yield* Queue.take(asks)) !== url);
      });
    return {
      askedFor,
      downAsked: Queue.take(downAsked),
      askedAt,
      make,
      until,
      offered,
      changes,
      watches,
      asked,
      folder,
      downloads: path.join(dir, "Downloads"),
      name,
      route,
      live,
      fileRequested: Effect.promise(() => fileRequested),
      hungAbandoned: Effect.promise(() => hungAbandoned),
      relist: (version: string, feed = FALLBACK) =>
        Effect.sync(() => {
          lists.set(feed, version);
          if (feed === PRIMARY) tags.add(version);
        }),
      fileAsks: () => fileAsksOf(asked, name),
      cutNow: Effect.sync(() => cutOpen()),
      // The byte the file was last asked for from.
      askedFrom: () => askedFrom,
      slowLooks: Effect.sync(() => (slow = true)),
      slowAsks,
    };
  });

it.effect(
  "Install downloads the offered release through the route, going on from where a cut left it, and is ready with the checked copy",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ cut: true });
      const check = yield* d.make;
      yield* d.offered(check);
      expect(yield* check.install("1.2.0")).toBe("started");
      expect(yield* check.install("1.2.0")).toBe("already");
      const ready = yield* d.until(check, (s) => s.phase === "ready");
      const file = path.join(d.folder, "1.2.0", d.name);
      // The cut drops the connection once half the file is sent; bytes the
      // core received but hadn't yet written are lost with it (seen on
      // Windows), so the resume starts wherever the kept part ends: after
      // the start, and no later than the half that was sent.
      const range = d.asked.at(-1)?.range;
      const from = Number(/^bytes=(\d+)-$/.exec(range ?? "")?.[1]);
      expect({
        ready,
        same: fs.readFileSync(file).equals(RELEASE),
        resumed: (from > 0 && from <= RELEASE.length / 2) || range,
      }).toEqual({
        ready: { phase: "ready", file, size: RELEASE.length, sha512: sha512(RELEASE) },
        same: true,
        resumed: true,
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "a download whose route is down holds with the route's hold and goes on once the route is fixed",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ route: "dead" });
      const check = yield* d.make;
      // The feed itself can't be read on a dead route: fix it for the look.
      yield* Ref.set(d.route, d.live);
      yield* check.routeChanged;
      yield* d.offered(check);
      yield* Ref.set(d.route, { _tag: "proxy", url: "http://127.0.0.1:1" });
      yield* check.install("1.2.0");
      const held = yield* d.until(check, (s) => s.phase === "downloading" && s.hold !== undefined);
      expect(held.phase === "downloading" && held.hold?.code).toBe("route_down");
      yield* Ref.set(d.route, d.live);
      yield* check.routeChanged;
      expect((yield* d.until(check, (s) => s.phase === "ready")).phase).toBe("ready");
    }).pipe(Effect.scoped),
);

it.effect(
  "Install downloads nothing for a version no longer offered, and a dry run answers as Install would and downloads nothing",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({});
      const check = yield* d.make;
      yield* d.offered(check);
      const dryRun = {
        stale: yield* check.install("1.1.5", true),
        offered: yield* check.install("1.2.0", true),
        state: check.state(),
      };
      expect({ dryRun, stale: yield* check.install("1.1.5"), state: check.state() }).toEqual({
        dryRun: { stale: "stale", offered: "started", state: { phase: "offered" } },
        stale: "stale",
        state: { phase: "offered" },
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "at start, only the offered version's download is kept, a finished copy is ready until it goes from disk, and Cancel, as early as in the moment Install starts, keeps a download's bytes and lets Install start it again",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ hang: true });
      fs.mkdirSync(path.join(d.folder, "1.0.0"), { recursive: true });
      fs.mkdirSync(path.join(d.folder, "1.2.0"), { recursive: true });
      const copy = path.join(d.folder, "1.2.0", d.name);
      fs.writeFileSync(copy, RELEASE);
      const check = yield* d.make;
      const ready = yield* d.until(check, (s) => s.phase === "ready");
      expect({ ready: ready.phase, left: fs.readdirSync(d.folder) }).toEqual({
        ready: "ready",
        left: ["1.2.0"],
      });
      fs.rmSync(copy);
      expect(yield* d.until(check, (s) => s.phase === "offered")).toEqual({
        phase: "offered",
        failed: { why: "not_saved", at: expect.any(Number) },
      });
      // Cancel while the release is being fetched keeps its bytes, where
      // the next Install goes on.
      fs.writeFileSync(`${copy}.partial`, RELEASE.subarray(0, 1000));
      const again = yield* d.make;
      yield* d.offered(again);
      // Bug: one cancelled before its first step kept Install from starting another.
      yield* again.install("1.2.0");
      yield* again.cancel;
      yield* again.install("1.2.0");
      yield* d.fileRequested;
      yield* again.cancel;
      const cancelled = { state: again.state(), partial: fs.statSync(`${copy}.partial`).size };
      yield* again.install("1.2.0");
      yield* d.until(again, (s) => s.phase === "ready");
      expect({ cancelled, resumed: d.asked.at(-1)?.range }).toEqual({
        cancelled: { state: { phase: "offered" }, partial: 1000 },
        resumed: "bytes=1000-",
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "Install tries again a release's host that says nothing for 30 s, and gives up only once three tries in a row bring no more of the file, counted afresh once a copy failed its check",
  () =>
    Effect.gen(function* () {
      const ended = (s: UpdateState) => s.phase === "ready" || s.phase === "offered";
      const silent = yield* downloading({ hang: true });
      const check = yield* silent.make;
      yield* silent.offered(check);
      yield* check.install("1.2.0");
      yield* silent.fileRequested;
      yield* TestClock.adjust("30 seconds");
      yield* silent.hungAbandoned;
      expect((yield* silent.until(check, ended)).phase).toBe("ready");
      // Installs a release whose file's answers go as `answers` says, and how it ended.
      const install = (answers: ReadonlyArray<"more" | "none" | "wrong">) =>
        Effect.gen(function* () {
          const d = yield* downloading({ answers });
          const poor = yield* d.make;
          yield* d.offered(poor);
          yield* poor.install("1.2.0");
          for (const [i, a] of answers.entries())
            if (a === "more") {
              // Cut once some of its bytes are kept, which progress tells by the percent.
              yield* d.until(
                poor,
                (s) =>
                  d.fileAsks() === i + 1 &&
                  s.phase === "downloading" &&
                  s.done >= d.askedFrom() + RELEASE.length / 16,
              );
              yield* d.cutNow;
            }
          return { ...(yield* d.until(poor, ended)), asks: d.fileAsks() };
        });
      expect(yield* install(["more", "more", "more", "more", "more"])).toMatchObject({
        phase: "ready",
        asks: 6,
      });
      // After the bad copy, three tries that bring more, yet less than was held before it.
      expect(
        yield* install([
          "more",
          "none",
          "none",
          "more",
          "more",
          "more",
          "wrong",
          "more",
          "more",
          "more",
        ]),
      ).toMatchObject({ phase: "ready", asks: 11 });
      expect(yield* install(["none", "none", "wrong", "none", "none"])).toMatchObject({
        phase: "ready",
        asks: 6,
      });
      expect(yield* install(["more", "none", "none", "none"])).toMatchObject({
        phase: "offered",
        failed: { why: "fetch_failed" },
        asks: 4,
      });
      expect(yield* install(["wrong", "more", "wrong", "more", "wrong"])).toMatchObject({
        phase: "offered",
        failed: { why: "corrupt" },
        asks: 5,
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "Install ends saying why it didn't download: the network once its tries are spent, a release whose bytes don't match its hash, the disk when the copy can't be kept",
  () =>
    Effect.gen(function* () {
      const failedOf = (d: Effect.Success<ReturnType<typeof downloading>>, check: UpdateCheck) =>
        d.until(
          check,
          (s) => s.phase === "ready" || (s.phase === "offered" && s.failed !== undefined),
        );
      const net = yield* downloading({ broken: true });
      const netCheck = yield* net.make;
      yield* net.offered(netCheck);
      yield* netCheck.install("1.2.0");
      const network = yield* failedOf(net, netCheck);
      const wrong = yield* downloading({ wrong: true });
      const wrongCheck = yield* wrong.make;
      yield* wrong.offered(wrongCheck);
      yield* wrongCheck.install("1.2.0");
      const corrupt = yield* failedOf(wrong, wrongCheck);
      // Where the copies are kept is a file, not a folder.
      const disk = yield* downloading({});
      fs.mkdirSync(path.dirname(disk.folder), { recursive: true });
      fs.writeFileSync(disk.folder, "");
      const diskCheck = yield* disk.make;
      yield* disk.offered(diskCheck);
      yield* diskCheck.install("1.2.0");
      const notSaved = yield* failedOf(disk, diskCheck);
      // A full disk: Linux's device that has no room for any write; elsewhere
      // a folder in the copy's place, which no try can open.
      const full = yield* downloading({});
      const partial = path.join(full.folder, "1.2.0", "Arroxy-linux-x64.AppImage.partial");
      const linux = process.platform === "linux";
      fs.mkdirSync(linux ? path.dirname(partial) : partial, { recursive: true });
      if (linux) fs.symlinkSync("/dev/full", partial);
      const fullCheck = yield* full.make;
      yield* full.offered(fullCheck);
      yield* fullCheck.install("1.2.0");
      const notWritten = yield* failedOf(full, fullCheck);
      expect({
        network,
        triedAgain: net.fileAsks() > 1,
        corrupt,
        corruptKept: fs.readdirSync(path.join(wrong.folder, "1.2.0")),
        notSaved,
        notWritten,
        triedOnceOnFull: !linux || full.fileAsks() === 1,
      }).toEqual({
        network: { phase: "offered", failed: { why: "fetch_failed", at: expect.any(Number) } },
        triedAgain: true,
        corrupt: { phase: "offered", failed: { why: "corrupt", at: expect.any(Number) } },
        corruptKept: [],
        notSaved: { phase: "offered", failed: { why: "not_saved", at: expect.any(Number) } },
        notWritten: { phase: "offered", failed: { why: "not_saved", at: expect.any(Number) } },
        triedOnceOnFull: true,
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "a newer version on the feed while a copy is ready is offered, and the copy goes, its folder's watch closed first, so the removal sends no change",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ fakeWatch: true });
      const check = yield* d.make;
      yield* d.offered(check);
      yield* check.install("1.2.0");
      yield* d.until(check, (s) => s.phase === "ready");
      yield* Queue.clear(d.changes);
      yield* d.relist("1.3.0");
      yield* check.routeChanged;
      const state = yield* d.until(check, () => check.current()?.version === "1.3.0");
      const kept = fs.readdirSync(d.folder);
      // The removal of the old copy's folder, as the OS reports it.
      const watches = d.watches.map((w) => w.dir);
      for (const w of d.watches) w.fire();
      const closedWhileThere = yield* Effect.promise(() =>
        Promise.all(d.watches.map((w) => w.closed)),
      );
      expect({
        state,
        kept,
        watches,
        closedWhileThere,
        changesAfter: yield* Queue.size(d.changes),
      }).toEqual({
        state: { phase: "offered" },
        kept: [],
        watches: [path.join(d.folder, "1.2.0")],
        closedWhileThere: [true],
        changesAfter: 0,
      });
    }).pipe(Effect.scoped),
);

// Bug: a release pulled after a newer one stopped the update's download left
// it "downloading" with nothing running, or ready with its copy gone.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects in it.effect.each
it.effect.each([
  { stood: "downloading", hang: true },
  { stood: "ready", hang: false },
])(
  "an update that was $stood when a newer release came, which was then pulled, is offered again, and Install downloads it",
  ({ stood, hang }) =>
    Effect.gen(function* () {
      const d = yield* downloading({ hang });
      const check = yield* d.make;
      const lists = (version: string) =>
        Effect.gen(function* () {
          yield* Queue.clear(d.changes);
          yield* d.relist(version);
          yield* check.routeChanged;
          yield* d.until(check, () => check.current()?.version === version);
        });
      yield* d.offered(check);
      yield* check.install("1.2.0");
      yield* d.fileRequested;
      yield* d.until(check, (s) => s.phase === stood);
      yield* lists("1.3.0");
      yield* lists("1.2.0");
      expect(check.state()).toEqual({ phase: "offered" });
      expect(yield* check.install("1.2.0")).toBe("started");
      yield* d.until(check, (s) => s.phase === "ready");
    }).pipe(Effect.scoped),
);

// ---- The published feeds (ARCHITECTURE.md, Updates): GitHub's first, our
// host's when GitHub can't serve the release, and never a fallback that
// downgrades the offer or makes it flap.

const feedFile = (feed: string) => `${feed}latest-linux.yml`;

it.effect(
  "a look no feed answered on a route that is up is made again about an hour later, not at a proxy's recheck",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ primary: "down", fallback: "down" });
      yield* d.make;
      yield* d.downAsked;
      // Ten minutes at a time, a turn apart, until the next look failed too.
      yield* Effect.raceFirst(
        d.downAsked,
        Effect.forever(
          Effect.andThen(
            Effect.promise(() => new Promise<void>((r) => setImmediate(r))),
            TestClock.adjust("10 minutes"),
          ),
        ),
      );
      const [first, next] = d.askedAt.filter((a) => a.url === feedFile(PRIMARY));
      expect(next!.at - first!.at).toBeGreaterThanOrEqual(54 * 60 * 1000);
    }).pipe(Effect.scoped),
);

// The primary offered a release whose copy is ready, then can't be
// reached, and the fallback still lists an older one.
it.effect(
  "a feed other than the one the offer came from never lowers the offer, nor drops the copy downloaded for it",
  () =>
    Effect.gen(function* () {
      // The look logs the feed that answered as it ends.
      const looks = yield* Queue.unbounded<string>();
      const d = yield* downloading({ primary: "1.2.0", fallback: "1.1.5" });
      const check = yield* d.make.pipe(
        Effect.provide(
          Logger.layer([
            Logger.make((o) => Queue.offerUnsafe(looks, [o.message].flat().join(" "))),
          ]),
        ),
      );
      yield* d.offered(check);
      yield* check.install("1.2.0");
      const ready = yield* d.until(check, (s) => s.phase === "ready");
      yield* d.relist("down", PRIMARY);
      // The next look, which the fallback answers, and then the look
      // after it, so the fallback's has ended.
      yield* untilLooking(check);
      yield* d.askedFor(feedFile(FALLBACK));
      while (!(yield* Queue.take(looks)).startsWith(`Update feed ${feedFile(FALLBACK)}`));
      yield* Effect.promise(() => new Promise<void>((r) => setImmediate(r)));
      yield* untilLooking(check);
      yield* d.askedFor(feedFile(PRIMARY));
      expect({
        current: check.current()?.version,
        state: check.state(),
        kept: ready.phase === "ready" && fs.existsSync(ready.file),
      }).toEqual({ current: "1.2.0", state: ready, kept: true });
    }).pipe(Effect.scoped),
);

// Bug: GitHub's latest-release folder serves whichever release is newest
// when asked, so a release published between the look and Install handed
// Install its bytes, which failed the look's hash three times: damaged.
it.effect(
  "Install takes a GitHub release from its tag's folder, so one published since the look leaves it whole",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ primary: "1.2.0", fallback: "1.2.0" });
      const check = yield* d.make;
      yield* d.offered(check);
      yield* d.relist("1.3.0", PRIMARY);
      yield* check.install("1.2.0");
      const ready = yield* d.until(check, (s) => s.phase === "ready" || s.phase === "offered");
      expect(ready.phase === "ready" && fs.readFileSync(ready.file).equals(RELEASE)).toBe(true);
    }).pipe(Effect.scoped),
);

// Bug: our host's feed names its files without a version, so a release
// published since the look made Install end damaged, and the newer one was
// offered only at the next look.
for (const [length, newer] of [
  ["as long as the listed one", "1.3.0"],
  ["shorter than the listed one", "1.3.1"],
] as const)
  it.effect(
    `Install of a release our host replaced since the look, ${length}, offers the newer one, not a damaged download`,
    () =>
      Effect.gen(function* () {
        // A minute between tries, as a user's, on a clock the test holds.
        const d = yield* downloading({ retry: "1 minute" });
        const check = yield* d.make;
        yield* d.offered(check);
        yield* d.relist(newer);
        yield* check.install("1.2.0");
        yield* d.until(check, () => check.current()?.version === newer);
        // One try, then the look that found the newer one stopped it, before
        // its next try: it never ended damaged.
        expect({ state: check.state(), tries: d.fileAsks() }).toEqual({
          state: { phase: "offered" },
          tries: 1,
        });
      }).pipe(Effect.scoped),
  );

// The offer came from our host while GitHub couldn't be reached; by
// Install, our host's unversioned name serves a newer release, and GitHub
// lists the offer's.
it.effect(
  "a copy that fails its check is fetched again where the look after it lists the same version",
  () =>
    Effect.gen(function* () {
      // The look logs the feed that answered as it takes the listing.
      const looks = yield* Queue.unbounded<string>();
      const d = yield* downloading({ primary: "down", fallback: "1.2.0", retry: "1 minute" });
      const check = yield* d.make.pipe(
        Effect.provide(
          Logger.layer([
            Logger.make((o) => Queue.offerUnsafe(looks, [o.message].flat().join(" "))),
          ]),
        ),
      );
      yield* d.offered(check);
      yield* d.relist("1.2.0", PRIMARY);
      yield* d.relist("1.3.0");
      yield* check.install("1.2.0");
      const fromGitHub = `Update feed ${feedFile(PRIMARY)} answered 1.2.0`;
      while ((yield* Queue.take(looks)) !== fromGitHub);
      yield* TestClock.adjust("1 minute");
      const ready = yield* d.until(check, (s) => s.phase === "ready");
      expect({
        whole: ready.phase === "ready" && fs.readFileSync(ready.file).equals(RELEASE),
        from: d.asked.filter((a) => a.url.endsWith(`/${d.name}`)).map((a) => a.url),
      }).toEqual({
        whole: true,
        from: [`${FALLBACK}${d.name}`, `${TAGGED}v1.2.0/${d.name}`],
      });
    }).pipe(Effect.scoped),
);

// Bug: each copy that failed its check woke the look again, which stopped
// a look still under way: a look slower than the wait between tries never
// ended, and the third try ended damaged.
it.effect(
  "a look under way when another copy fails its check goes on to its end, so a slow feed still finds the newer release",
  () =>
    Effect.gen(function* () {
      const logs = yield* Queue.unbounded<string>();
      // GitHub's feed takes 75 s to answer, longer than the minute between tries.
      const d = yield* downloading({ primary: "down", retry: "1 minute", slowLook: "75 seconds" });
      // The look's lines and the download's, which runs where Install was asked.
      const logged = Logger.layer([
        Logger.make((o) => Queue.offerUnsafe(logs, [o.message].flat().join(" "))),
      ]);
      const check = yield* d.make.pipe(Effect.provide(logged));
      yield* d.offered(check);
      yield* d.relist("1.3.0");
      yield* d.slowLooks;
      yield* check.install("1.2.0").pipe(Effect.provide(logged));
      const failed = Effect.gen(function* () {
        while (!(yield* Queue.take(logs)).startsWith("A copy of the update 1.2.0"));
      });
      // The first try fails at 0 s and starts a look, which ends at 75 s.
      yield* failed;
      yield* Queue.take(d.slowAsks);
      yield* TestClock.adjust("1 minute");
      yield* failed;
      yield* TestClock.adjust("15 seconds");
      yield* d.until(check, () => check.current()?.version === "1.3.0");
      expect({ state: check.state(), tries: d.fileAsks() }).toEqual({
        state: { phase: "offered" },
        tries: 2,
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "each look at the feeds logs the feed that answered and why each feed before it was passed over, or that none answered",
  () =>
    Effect.gen(function* () {
      const logs: Array<string> = [];
      const looked = (primary: string, fallback = "1.2.0") =>
        Effect.gen(function* () {
          logs.length = 0;
          const d = yield* downloading({ primary, fallback });
          const check = yield* d.make;
          yield* Effect.raceFirst(d.offered(check), d.downAsked);
          return logs.filter((l) => l.includes("feed"));
        }).pipe(
          Effect.scoped,
          Effect.provide(
            Logger.layer([Logger.make((o) => void logs.push([o.message].flat().join(" ")))]),
          ),
        );
      expect(yield* looked("1.2.0")).toEqual([`Update feed ${feedFile(PRIMARY)} answered 1.2.0`]);
      expect(yield* looked("down")).toEqual([
        `Update feed ${feedFile(FALLBACK)} answered 1.2.0; passed over ${feedFile(PRIMARY)}: HTTP 404`,
      ]);
      expect(yield* looked("down", "down")).toEqual([
        `No update feed answered; passed over ${feedFile(PRIMARY)}: HTTP 404; passed over ${feedFile(FALLBACK)}: HTTP 404`,
      ]);
      expect(yield* looked("no file")).toEqual([
        `Update feed ${feedFile(FALLBACK)} answered 1.2.0; passed over ${feedFile(PRIMARY)}: it lists no file for this computer`,
      ]);
    }),
);

// Copied by hand from what `/usr/bin/codesign -dv --verbose=2 <app>` printed
// on stderr (stdout empty) on macOS 27.2.1 on 2026-11-22, for Obsidian 1.12.7
// (Developer ID, notarized), Electron 45.2.2's own dist app (ad-hoc) and
// Safari: each trimmed of its later lines (and Safari's first three), and the
// ad-hoc one's path shortened.  The Authority lines are as printed.
const DEVELOPER_ID_OUTPUT = `Executable=/Applications/Obsidian.app/Contents/MacOS/Obsidian
Identifier=md.obsidian
Format=app bundle with Mach-O universal (x86_64 arm64)
CodeDirectory v=20500 size=631 flags=0x10000(runtime) hashes=9+7 location=embedded
Signature size=8976
Authority=Developer ID Application: Dynalist Inc. (6JSW4SJWN9)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=23 Mar 2026 at 17:22:17
Notarization Ticket=stapled
TeamIdentifier=6JSW4SJWN9
`;
const AD_HOC_OUTPUT = `Executable=/x/Electron.app/Contents/MacOS/Electron
Identifier=Electron
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=392 flags=0x20002(adhoc,linker-signed) hashes=9+0 location=embedded
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
`;
// Safari's, on the same machine: Apple's own signer, not a Developer ID.
const APPLE_OUTPUT = `Identifier=com.apple.Safari
Signature size=4202
Authority=macOS Software Signing
Authority=Apple Code Signing Certification Authority
Authority=Apple Root CA
TeamIdentifier=not set
`;

// A stand-in for /usr/bin/codesign, a Node script run by this process's own
// Node, which prints `text` on `stream` and writes its arguments to `argv`.
const fakeCodesign = (dir: string, stream: "stdout" | "stderr", text: string) => {
  const script = path.join(dir, "codesign.cjs");
  fs.writeFileSync(
    script,
    `require("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "argv.json"))}, JSON.stringify(process.argv.slice(2)));
process.${stream}.write(${JSON.stringify(text)});`,
  );
  return [process.execPath, script] as const;
};

it.each([
  ["a Developer ID signature", "stderr", DEVELOPER_ID_OUTPUT, true],
  ["an ad-hoc signature", "stderr", AD_HOC_OUTPUT, false],
  ["Apple's own signature", "stderr", APPLE_OUTPUT, false],
  // codesign prints its report on stderr only; a reading of stdout would
  // see nothing, so a report there is not the signer's.
  ["a Developer ID line on stdout", "stdout", DEVELOPER_ID_OUTPUT, false],
] as const)("a Mac bundle with %s reads as signed: %s", async (_name, stream, text, signed) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-codesign-"));
  folders.push(dir);
  const file = path.join(dir, "Arroxy.app", "Contents", "Resources", "app-update.yml");
  expect(await Effect.runPromise(developerIdSigned(file, fakeCodesign(dir, stream, text)))).toBe(
    signed,
  );
  // It asks about the .app itself, as the file's folder two levels up.
  expect(JSON.parse(fs.readFileSync(path.join(dir, "argv.json"), "utf8"))).toEqual([
    "-dv",
    "--verbose=2",
    path.join(dir, "Arroxy.app"),
  ]);
});

it.effect("reads a Mac bundle as unsigned when codesign can't run", () =>
  Effect.gen(function* () {
    expect(
      yield* developerIdSigned("/x/Arroxy.app/Contents/Resources/app-update.yml", [
        "/nonexistent/codesign",
      ]),
    ).toBe(false);
  }),
);

// The person's Downloads folder is theirs: what lies there stays, and the
// new file is told from the one they started by its version.
it.effect(
  "a portable's new file lands in the Downloads folder under its version's name, beside a file that has that name already, is found there after a restart, and is offered again once it is gone; the installer downloads the same way it does for an installed Arroxy",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({
        portable: true,
        name: "Arroxy-win-x64-Portable.exe",
        fakeWatch: true,
      });
      const theirs = path.join(d.downloads, "Arroxy-1.2.0-win-x64-Portable.exe");
      const ours = path.join(d.downloads, "Arroxy-1.2.0-win-x64-Portable (2).exe");
      fs.mkdirSync(d.downloads);
      fs.writeFileSync(theirs, "the person's own");
      const check = yield* d.make;
      yield* d.offered(check);
      expect(check.current()?.portable).toEqual(["install", "file"]);
      expect(yield* check.install("1.2.0", false, "file")).toBe("started");
      expect(yield* d.until(check, (s) => s.phase === "saved")).toEqual({
        phase: "saved",
        file: ours,
      });
      expect(fs.readFileSync(theirs, "utf8")).toBe("the person's own");
      expect(fs.readFileSync(ours).equals(RELEASE)).toBe(true);
      expect(fs.readdirSync(d.downloads).toSorted()).toEqual(
        [theirs, ours].map((f) => path.basename(f)).toSorted(),
      );

      const again = yield* d.make;
      yield* d.until(again, (s) => s.phase === "saved");
      fs.rmSync(ours);
      for (const w of d.watches) w.fire();
      expect(yield* d.until(again, (s) => s.phase !== "saved")).toEqual({ phase: "offered" });

      expect(yield* again.install("1.2.0")).toBe("started");
      // Told to the person who asks for the other way meanwhile, not swallowed.
      expect(yield* again.install("1.2.0", false, "file")).toBe("stale");
      expect(yield* d.until(again, (s) => s.phase === "ready")).toMatchObject({
        file: path.join(d.folder, "1.2.0", SETUP.name),
        size: SETUP.bytes.length,
      });
    }).pipe(Effect.scoped),
);
