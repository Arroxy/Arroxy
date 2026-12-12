// Host's update check (update.ts): which release the install's feed lists,
// and how this install takes it.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "@effect/vitest";
import { Clock, Deferred, Effect, Exit, Queue, Ref } from "effect";
import { TestClock } from "effect/testing";
import { makeAgents } from "../src/http.ts";
import { currentRoute, makeRoutes } from "../src/routes.ts";
import type { Install } from "@arroxy/os/installKind";
import type { Route } from "../src/settings.ts";
import {
  developerIdSigned,
  feedOf,
  installUpdateFile,
  isNewerVersion,
  makeUpdateCheck,
  releaseFile,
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

// Electron's resources folder, where the packager puts the file.
it("looks for the install's file in the resources beside the app's binary", () => {
  expect(installUpdateFile("/Applications/Arroxy.app/Contents/MacOS/Arroxy", "darwin")).toBe(
    "/Applications/Arroxy.app/Contents/Resources/app-update.yml",
  );
  expect(installUpdateFile("/opt/Arroxy/arroxy", "linux")).toBe(
    "/opt/Arroxy/resources/app-update.yml",
  );
  expect(installUpdateFile("C:\\Program Files\\Arroxy\\Arroxy.exe", "win32")).toBe(
    "C:\\Program Files\\Arroxy\\resources\\app-update.yml",
  );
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
  readonly listed: string;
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
}) =>
  Effect.gen(function* () {
    let missing = o.missing ?? 0;
    let hang = o.hang ?? 0;
    const asked = yield* Deferred.make<void>();
    const server = http.createServer((req, res) => {
      Deferred.doneUnsafe(asked, Exit.void);
      if (hang > 0) {
        hang--;
        return;
      }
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
            o.listed,
            ["Arroxy-win-x64-Setup.exe", "Arroxy-linux-x64.AppImage", "Arroxy-mac-x64.zip"].map(
              (name) => ({ name, bytes: Buffer.from(name) }),
            ),
          ),
        );
      else res.writeHead(404).end();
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
    const agents = makeAgents();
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
        route: currentRoute(
          makeRoutes(() => Effect.void),
          Effect.succeed({ _tag: "direct" }),
        ),
        agents,
        onChange: Deferred.succeed(changed, undefined),
      }),
    );
    const outcome = Effect.sync(() => ({ current: check.current(), answer: check.answer() }));
    return { check, asked: Deferred.await(asked), changed: Deferred.await(changed), outcome };
  });
const checked = (o: Parameters<typeof checking>[0]) =>
  Effect.gen(function* () {
    const c = yield* checking(o);
    if (o.noFile !== true) yield* c.changed;
    return yield* c.outcome;
  });

// How each package takes an update, by what its users can do: the
// app's updater replaces an installer's, an AppImage and a signed Mac
// bundle once moved out of its disk image; Scoop and Flatpak own
// theirs, by the commands old Arroxy showed; anything else downloads anew.
it.effect(
  "offers a newer release the feed lists, from the app where the updater can replace the install, else the steps its package takes",
  () =>
    Effect.gen(function* () {
      const fromApp = { code: "from_app" };
      const offered = (how: object) => ({ current: { version: "1.2.0", how }, answer: how });
      const command = (c: string) => ({ code: "steps", params: { command: c } });
      const rows: ReadonlyArray<
        [string, Omit<Parameters<typeof checking>[0], "listed" | "version">, object]
      > = [
        ["Windows' installer", { platform: "win32" }, fromApp],
        // Old Arroxy's WinGet installs updated themselves like direct ones.
        [
          "Windows' installer WinGet ran",
          { platform: "win32", install: { kind: "installer", winget: true } },
          fromApp,
        ],
        ["an AppImage", { platform: "linux" }, fromApp],
        // The updater deletes the AppImage and moves the new one into its
        // folder, so in a folder the user can't write Restart would fail.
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
        ],
        [
          "a tar.gz",
          { platform: "linux", install: { kind: "tarball", file: "/opt/Arroxy/arroxy-app" } },
          byLink,
        ],
        ["a Snap", { platform: "linux", install: { kind: "snap" } }, byLink],
        ["no package", { platform: "linux", install: { kind: "none" } }, byLink],
      ];
      for (const [name, o, how] of rows)
        expect([name, yield* checked({ listed: "1.2.0", version: "1.1.0", ...o })]).toEqual([
          name,
          offered(how),
        ]);
    }).pipe(Effect.scoped),
);

it.effect("offers nothing when the feed lists no newer release, or the install has no file", () =>
  Effect.gen(function* () {
    const upToDate = { current: undefined, answer: { code: "up_to_date" } };
    expect(yield* checked({ listed: "1.1.0", version: "1.1.0", platform: "linux" })).toEqual(
      upToDate,
    );
    // Never a downgrade.
    expect(yield* checked({ listed: "1.0.0", version: "1.1.0", platform: "linux" })).toEqual(
      upToDate,
    );
    // A server, a checkout or a package another manager owns: by hand,
    // even on a disk image, since moved it would have nothing to update from.
    expect(
      yield* checked({ listed: "9.0.0", version: "1.1.0", platform: "linux", noFile: true }),
    ).toEqual({ current: undefined, answer: byLink });
    expect(
      yield* checked({
        listed: "9.0.0",
        version: "1.1.0",
        platform: "darwin",
        signed: true,
        install: { kind: "mac_not_moved" },
        noFile: true,
      }),
    ).toEqual({ current: undefined, answer: byLink });
  }).pipe(Effect.scoped),
);

// A failed look waits an hour, unless the user fixes the route meanwhile,
// as a proxy they correct.  Bug: a look still waiting on the old route ran
// to its own timeout before the new route was tried.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["once a look failed", { missing: 1 }],
  ["while a look on the old route still waits", { hang: 1 }],
] as const)("looks at the feed again at once when the route changes, %s", ([, how]) =>
  Effect.gen(function* () {
    const c = yield* checking({ listed: "1.2.0", version: "1.1.0", platform: "linux", ...how });
    yield* c.asked;
    yield* c.check.routeChanged;
    yield* c.changed;
    expect((yield* c.outcome).current).toEqual({ version: "1.2.0", how: { code: "from_app" } });
  }).pipe(Effect.scoped),
);

// ---- Install's download (see docs/adr/0011-every-request-on-the-users-route.md).

// A release's `latest*.yml` as electron-builder writes it, hand-written:
// the `files:` list, then the top-level fields older updaters read.
const releaseYml = (version: string, files: ReadonlyArray<{ name: string; bytes: Buffer }>) =>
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
    "",
  ].join("\n");
const sha512 = (b: Buffer) => createHash("sha512").update(b).digest("base64");

it("picks the file the app's updater installs on each OS, by arch on macOS", () => {
  const b = Buffer.from("x");
  const mac = releaseYml("1.2.0", [
    { name: "Arroxy-mac-arm64.zip", bytes: b },
    { name: "Arroxy-mac-arm64.dmg", bytes: b },
    { name: "Arroxy-mac-x64.zip", bytes: b },
    { name: "Arroxy-mac-x64.dmg", bytes: b },
  ]);
  expect({
    arm64: releaseFile(mac, "darwin", "arm64")?.name,
    x64: releaseFile(mac, "darwin", "x64")?.name,
    linux: releaseFile(
      releaseYml("1.2.0", [{ name: "Arroxy-linux-x64.AppImage", bytes: b }]),
      "linux",
      "x64",
    )?.name,
    windows: releaseFile(
      releaseYml("1.2.0", [{ name: "Arroxy-win-x64-Setup.exe", bytes: b }]),
      "win32",
      "x64",
    )?.name,
    // A feed whose entries say no size or hash offers nothing to fetch.
    unchecked: releaseFile("version: 1.2.0\nfiles:\n  - url: a.AppImage\n", "linux", "x64"),
  }).toEqual({
    arm64: "Arroxy-mac-arm64.zip",
    x64: "Arroxy-mac-x64.zip",
    linux: "Arroxy-linux-x64.AppImage",
    windows: "Arroxy-win-x64-Setup.exe",
    unchecked: undefined,
  });
});

// A Linux install at 1.1.0 whose feed host can't be reached directly: only
// the proxy the route names serves it, as an HTTP proxy is asked for
// absolute URLs.  The install names `FALLBACK`, our host's feed, which
// lists `fallback`: a version (1.2.0 unless given), or it answers 404
// (`down`) or lists a version with no files (`no file`).  With `primary`,
// the published feeds are `PRIMARY`, GitHub's, then `FALLBACK`, and the
// primary lists that version, `down` or `no file`; with `unpublished` too,
// the install's feed isn't among them.  `cut` ends the file's first answer
// halfway; `wrong` serves bytes the feed's hash doesn't match; `broken`
// answers every ask for the file with a server error.  `name` is the
// release file's name, the AppImage's own unless given.  `relist` has a feed,
// the install's unless named, list another version of the same file.
const RELEASE = Buffer.alloc(256 * 1024, 7);
const fileAsksOf = (asked: ReadonlyArray<{ url: string }>, name: string) =>
  asked.filter((a) => a.url.endsWith(`/${name}`)).length;
const PRIMARY = "http://arroxy-github.invalid/releases/";
const FALLBACK = "http://arroxy-feed.invalid/feed/";
const downloading = (o: {
  readonly primary?: string;
  readonly fallback?: string;
  readonly unpublished?: boolean;
  readonly cut?: boolean;
  readonly wrong?: boolean;
  readonly broken?: boolean;
  readonly name?: string;
  readonly route?: "dead";
  // The release's first answer never comes, until the test ends.
  readonly hang?: boolean;
  // The check's folder watches are the test's, which the OS never fires.
  readonly fakeWatch?: boolean;
}) =>
  Effect.gen(function* () {
    const asked: Array<{ url: string; range?: string | undefined }> = [];
    const name = o.name ?? "Arroxy-linux-x64.AppImage";
    let cut = o.cut === true;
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
    const proxy = http.createServer((req, res) => {
      asked.push({ url: req.url ?? "", range: req.headers.range });
      Queue.offerUnsafe(asks, req.url ?? "");
      const base = [PRIMARY, FALLBACK].find((b) => req.url?.startsWith(b));
      const listed = base === undefined ? undefined : lists.get(base);
      if (listed === undefined || listed === "down") return res.writeHead(404).end();
      if (req.url === `${base}latest-linux.yml`)
        return res.end(
          listed === "no file"
            ? "version: 1.3.0\nfiles:\nreleaseDate: '2026-11-13T00:00:00.000Z'\n"
            : releaseYml(listed, [{ name, bytes: RELEASE }]),
        );
      if (req.url !== `${base}${name}`) return res.writeHead(404).end();
      fileAsked();
      if (hang) {
        hang = false;
        res.on("close", () => hungClosed());
        return;
      }
      if (o.broken === true) return res.writeHead(500).end();
      const body = o.wrong === true ? Buffer.alloc(RELEASE.length, 9) : RELEASE;
      const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
      res.writeHead(
        from > 0 ? 206 : 200,
        from > 0 ? { "content-range": `bytes ${from}-${body.length - 1}/${body.length}` } : {},
      );
      if (cut) {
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
    const agents = makeAgents();
    yield* Effect.addFinalizer(() => agents.close);
    const make = Effect.gen(function* () {
      const check = yield* makeUpdateCheck({
        file,
        install: { kind: "appimage", file: "/a/Arroxy.AppImage" },
        replaceable: () => true,
        version: "1.1.0",
        platform: "linux",
        arch: "x64",
        folder,
        retry: "0 millis",
        ...(o.primary === undefined
          ? {}
          : { feeds: o.unpublished === true ? [PRIMARY] : [PRIMARY, FALLBACK] }),
        ...(o.fakeWatch === true ? { watchDir: fakeWatchDir } : {}),
      });
      const current = currentRoute(
        makeRoutes(() => Effect.void),
        Ref.get(route),
      );
      yield* Effect.forkScoped(
        check.watch({
          route: {
            ...current,
            downAfter: (at) => Effect.tap(current.downAfter(at), Queue.offer(downAsked, undefined)),
          },
          agents: {
            ...agents,
            request: (r, url, headers) =>
              Effect.flatMap(Clock.currentTimeMillis, (at) => {
                askedAt.push({ url, at });
                return agents.request(r, url, headers);
              }),
          },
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
      name,
      route,
      live,
      fileRequested: Effect.promise(() => fileRequested),
      hungAbandoned: Effect.promise(() => hungAbandoned),
      relist: (version: string, feed = FALLBACK) =>
        Effect.sync(() => void lists.set(feed, version)),
      fileAsks: () => fileAsksOf(asked, name),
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
  "at start, a kept copy whose bytes aren't the release's isn't ready: Install is offered with no failure and downloads the release anew",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({});
      fs.mkdirSync(path.join(d.folder, "1.2.0"), { recursive: true });
      const copy = path.join(d.folder, "1.2.0", d.name);
      fs.writeFileSync(copy, Buffer.alloc(RELEASE.length, 8));
      const check = yield* d.make;
      yield* d.offered(check);
      const atStart = check.state();
      yield* check.install("1.2.0");
      const again = yield* d.until(check, (s) => s.phase === "ready");
      expect({
        atStart,
        again: again.phase,
        copy: fs.readFileSync(copy).equals(RELEASE),
        fetched: d.fileAsks(),
      }).toEqual({ atStart: { phase: "offered" }, again: "ready", copy: true, fetched: 1 });
    }).pipe(Effect.scoped),
);

it.effect(
  "at start, only the offered version's download is kept, a finished copy is ready until it goes from disk, and Cancel keeps a download's bytes",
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
      expect({
        network,
        triedAgain: net.fileAsks() > 1,
        corrupt,
        corruptKept: fs.readdirSync(path.join(wrong.folder, "1.2.0")),
        notSaved,
      }).toEqual({
        network: { phase: "offered", failed: { why: "fetch_failed", at: expect.any(Number) } },
        triedAgain: true,
        corrupt: { phase: "offered", failed: { why: "corrupt", at: expect.any(Number) } },
        corruptKept: [],
        notSaved: { phase: "offered", failed: { why: "not_saved", at: expect.any(Number) } },
      });
    }).pipe(Effect.scoped),
);

it.effect("a newer version on the feed stops the download under way and drops its bytes", () =>
  Effect.gen(function* () {
    const d = yield* downloading({ hang: true });
    const check = yield* d.make;
    yield* d.offered(check);
    yield* check.install("1.2.0");
    yield* d.fileRequested;
    yield* d.relist("1.3.0");
    yield* check.routeChanged;
    yield* d.until(check, () => check.current()?.version === "1.3.0");
    yield* d.hungAbandoned;
    expect(fs.readdirSync(d.folder)).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect(
  "a ready copy that goes from disk, or changes there even keeping its size and times, sends the update back to Install, saying it wasn't kept, and Install downloads it again",
  () =>
    Effect.gen(function* () {
      const lost = (change: (copy: string) => void) =>
        Effect.gen(function* () {
          const d = yield* downloading({});
          const check = yield* d.make;
          yield* d.offered(check);
          yield* check.install("1.2.0");
          const ready = yield* d.until(check, (s) => s.phase === "ready");
          if (ready.phase !== "ready") return ready;
          change(ready.file);
          const back = yield* d.until(check, (s) => s.phase === "offered");
          yield* check.install("1.2.0");
          const again = yield* d.until(check, (s) => s.phase === "ready");
          return {
            back,
            again: again.phase,
            copy: fs.readFileSync(ready.file).equals(RELEASE),
            fetched: d.fileAsks(),
          };
        });
      const after = {
        back: { phase: "offered", failed: { why: "not_saved", at: expect.any(Number) } },
        again: "ready",
        copy: true,
        fetched: 2,
      };
      expect({
        removed: yield* lost((copy) => fs.rmSync(copy)),
        changed: yield* lost((copy) => fs.appendFileSync(copy, "x")),
        // Rewritten in place, keeping its size, times and inode.
        rewritten: yield* lost((copy) => {
          const was = fs.statSync(copy);
          const fd = fs.openSync(copy, "r+");
          fs.writeSync(fd, Buffer.from([8]), 0, 1, 0);
          fs.closeSync(fd);
          // In seconds, as a Date would round the time to another millisecond.
          fs.utimesSync(copy, was.atimeMs / 1000, was.mtimeMs / 1000);
          expect(Math.trunc(fs.statSync(copy).mtimeMs)).toBe(Math.trunc(was.mtimeMs));
        }),
      }).toEqual({ removed: after, changed: after, rewritten: after });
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

// ---- The published feeds (ARCHITECTURE.md, Updates): GitHub's first, our
// host's when GitHub can't serve the release, and never a fallback that
// downgrades the offer or makes it flap.

const feedFile = (feed: string) => `${feed}latest-linux.yml`;

it.effect(
  "reads the fallback feed only when the primary can't be reached or lists no file for this OS, never when it lists the same or an older version",
  () =>
    Effect.gen(function* () {
      const look = (primary: string, fallback: string) =>
        Effect.gen(function* () {
          const d = yield* downloading({ primary, fallback });
          const check = yield* d.make;
          yield* Queue.take(d.changes);
          return {
            current: check.current()?.version,
            answer: check.answer().code,
            fallbackAsked: d.asked.some((a) => a.url.startsWith(FALLBACK)),
          };
        }).pipe(Effect.scoped);
      const rows: ReadonlyArray<[string, string, string, object]> = [
        [
          "the primary lists an older version",
          "1.0.0",
          "1.2.0",
          { current: undefined, answer: "up_to_date", fallbackAsked: false },
        ],
        [
          "the primary lists this version",
          "1.1.0",
          "1.2.0",
          { current: undefined, answer: "up_to_date", fallbackAsked: false },
        ],
        [
          "the primary lists a version with no file for this OS",
          "no file",
          "1.2.0",
          { current: "1.2.0", answer: "from_app", fallbackAsked: true },
        ],
        // As a release GitHub took down.
        [
          "the primary answers 404",
          "down",
          "1.2.0",
          { current: "1.2.0", answer: "from_app", fallbackAsked: true },
        ],
      ];
      for (const [name, primary, fallback, outcome] of rows)
        expect([name, yield* look(primary, fallback)]).toEqual([name, outcome]);
    }),
);

it.effect(
  "when no feed can be reached, offers nothing and looks again an hour later, from the primary",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ primary: "down", fallback: "down" });
      const check = yield* d.make;
      yield* d.downAsked;
      const failed = {
        current: check.current(),
        answer: check.answer(),
        asked: d.asked.map((a) => a.url),
      };
      // A turn, so the core has gone to wait for its next look.
      yield* Effect.promise(() => new Promise<void>((r) => setImmediate(r)));
      yield* TestClock.adjust("1 hour");
      // The first look's asks, then the next look's first.
      yield* d.askedFor(feedFile(PRIMARY));
      yield* d.askedFor(feedFile(FALLBACK));
      yield* d.askedFor(feedFile(PRIMARY));
      const looks = d.askedAt.filter((a) => a.url === feedFile(PRIMARY)).map((a) => a.at);
      expect({ failed, next: d.askedAt[2]?.url, after: looks[1]! - looks[0]! }).toEqual({
        failed: {
          current: undefined,
          answer: { code: "from_app" },
          asked: [feedFile(PRIMARY), feedFile(FALLBACK)],
        },
        next: feedFile(PRIMARY),
        after: 60 * 60 * 1000,
      });
    }).pipe(Effect.scoped),
);

// A CI, dev or test build names a feed no release publishes to.
it.effect("an install whose feed isn't a published one reads its own alone", () =>
  Effect.gen(function* () {
    const d = yield* downloading({ primary: "1.2.0", fallback: "down", unpublished: true });
    const check = yield* d.make;
    yield* d.downAsked;
    expect({ current: check.current(), asked: d.asked.map((a) => a.url) }).toEqual({
      current: undefined,
      asked: [feedFile(FALLBACK)],
    });
  }).pipe(Effect.scoped),
);

// A feed's version names the folder Install keeps its copy in, and its
// file's name the copy, so a feed host could have Install write its bytes
// anywhere the user can.  The rows are names a feed would use to leave the
// folder on some OS, since the feed is the same for every OS: `\` is
// Windows' separator and `C:` names a drive's own folder there.  A bare
// `..` is no row, since the file must end in `.AppImage`.
it.effect(
  "offers no release whose version isn't SemVer without build metadata or whose file name isn't one path part",
  () =>
    Effect.gen(function* () {
      const rows: ReadonlyArray<[string, string, string | undefined, string | undefined]> = [
        ["build metadata", "1.2.0+build", undefined, undefined],
        ["build metadata naming a path", "99.0.0+x/../../../../outside", undefined, undefined],
        ["`..` in the version", "1.2.0-..", undefined, undefined],
        ["a name with /", "1.2.0", "sub/Arroxy-linux-x64.AppImage", undefined],
        ["a name with \\", "1.2.0", "sub\\Arroxy-linux-x64.AppImage", undefined],
        ["a name with ..", "1.2.0", "../../Arroxy-linux-x64.AppImage", undefined],
        ["an absolute name", "1.2.0", "/tmp/Arroxy-linux-x64.AppImage", undefined],
        ["a drive's name", "1.2.0", "C:Arroxy-linux-x64.AppImage", undefined],
        ["a good feed", "1.2.0", undefined, "1.2.0"],
      ];
      for (const [row, version, name, offered] of rows) {
        const d = yield* downloading({
          fallback: version,
          ...(name === undefined ? {} : { name }),
        });
        const check = yield* d.make;
        // A look that offers, or one that found no feed to take.
        yield* Effect.raceFirst(d.offered(check), d.downAsked);
        expect([row, check.current()?.version]).toEqual([row, offered]);
      }
    }).pipe(Effect.scoped),
);

// The primary offered a release whose copy is ready, then can't be
// reached, and the fallback still lists an older one.
it.effect(
  "a feed other than the one the offer came from never lowers the offer, nor drops the copy downloaded for it",
  () =>
    Effect.gen(function* () {
      const d = yield* downloading({ primary: "1.2.0", fallback: "1.1.5" });
      const check = yield* d.make;
      yield* d.offered(check);
      yield* check.install("1.2.0");
      const ready = yield* d.until(check, (s) => s.phase === "ready");
      yield* d.relist("down", PRIMARY);
      // A day at a time, a turn apart, until the look after the fallback's
      // has begun, so the fallback's has ended.
      yield* Effect.raceFirst(
        Effect.andThen(d.askedFor(feedFile(FALLBACK)), d.askedFor(feedFile(PRIMARY))),
        Effect.forever(
          Effect.andThen(
            Effect.promise(() => new Promise<void>((r) => setImmediate(r))),
            TestClock.adjust("1 day"),
          ),
        ),
      );
      expect({
        current: check.current()?.version,
        state: check.state(),
        kept: ready.phase === "ready" && fs.existsSync(ready.file),
      }).toEqual({ current: "1.2.0", state: ready, kept: true });
    }).pipe(Effect.scoped),
);

// The install names our host's feed, yet the primary's release is GitHub's.
it.effect(
  "Install downloads the release from the feed that answered, through the route, and is ready with the checked copy",
  () =>
    Effect.gen(function* () {
      const fetched = (primary: string) =>
        Effect.gen(function* () {
          const d = yield* downloading({ primary, fallback: "1.2.0" });
          const check = yield* d.make;
          yield* d.offered(check);
          yield* check.install("1.2.0");
          const ready = yield* d.until(check, (s) => s.phase === "ready");
          return {
            ready: ready.phase === "ready" && fs.readFileSync(ready.file).equals(RELEASE),
            from: d.asked.filter((a) => a.url.endsWith(`/${d.name}`)).map((a) => a.url),
          };
        }).pipe(Effect.scoped);
      const name = "Arroxy-linux-x64.AppImage";
      expect({
        primary: yield* fetched("1.2.0"),
        fallback: yield* fetched("down"),
      }).toEqual({
        primary: { ready: true, from: [`${PRIMARY}${name}`] },
        fallback: { ready: true, from: [`${FALLBACK}${name}`] },
      });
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
