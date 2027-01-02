import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import { Clock, Deferred, Effect, Exit, Fiber, Logger, Stream } from "effect";
import { TestClock } from "effect/testing";
import { type Erasing, makeErase } from "../src/erase.ts";
import { type Change, makeHub } from "../src/hub.ts";
import {
  type BrowserRead,
  type BrowserSetting,
  type Cookie,
  cookiesTxt,
  keyOf,
  makeSignIns,
  type Mode,
  pushedKey,
} from "../src/signins.ts";
import { makeFiles, Offline } from "../src/files.ts";
import { makeSpending } from "../src/spending.ts";
import { openFresh } from "./fresh.ts";
import type { BrowserProfile } from "@arroxy/engine-ytdlp/ytdlp";
import { rules } from "./rules.ts";

// Sign-ins over a temp data folder, on settings the test sets, with a
// browser whose read the test sets.  `make` starts another over the same
// database, as the next daemon would.
// `from`: puts into the data folder what it holds as the core opens it, and has
// what is deleted leave the disk, as the daemon does.  That needs a live clock:
// it holds the database for moments, which a write waits out.
const setupOn = Effect.fn(function* (from?: (dir: string) => Promise<unknown>) {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-signins-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  if (from !== undefined) yield* Effect.promise(() => from(dir));
  const db = yield* openFresh(dir);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const set: {
    mode?: Mode;
    use?: "needed" | "better" | "always";
    cookiesFile?: string;
    browser?: BrowserSetting;
    browserRevision?: number;
  } = {};
  // `reads`: how many times the browser was read.
  // `prompt`: the OS's key-store prompt, which a read waits on until it is answered.
  const browser: { read: BrowserRead; reads: number; prompt?: Effect.Effect<void> } = {
    read: { _tag: "read", text: cookiesTxt([]) },
    reads: 0,
  };
  // The browser profiles a look finds on this computer; `looks`, how many
  // looks ran, and `looked`, done as the next starts; while `hold` is set,
  // a look answers only once it is done, with what it found as it started.
  const profiles: {
    found: ReadonlyArray<BrowserProfile>;
    looks: number;
    looked: Deferred.Deferred<void>;
    hold?: Deferred.Deferred<void>;
  } = { found: [], looks: 0, looked: Deferred.makeUnsafe<void>() };
  const keys: Array<string> = [];
  // The sites with a profile of their own, as Settings keeps them.
  const profiled = new Set<string>();
  const quiet = new Set<string>();
  const waiting: Array<{ key: string; got: Deferred.Deferred<void> }> = [];
  // The folders Sign-ins watches; `osReports` says a file in one changed,
  // as the OS would, so no test waits on the OS noticing.
  const watched: Array<{ dir: string; changed: (name: string | null) => void; open: boolean }> = [];
  const osReports = (file: string) => {
    for (const w of watched)
      if (w.open && w.dir === path.dirname(file)) w.changed(path.basename(file));
  };
  // The next change `logging.next` names waits before it is logged:
  // `entered` once it is committed, until `go`.
  const logging: {
    next?: {
      readonly match: (c: Change) => boolean;
      readonly entered: Deferred.Deferred<void>;
      readonly go: Deferred.Deferred<void>;
    };
  } = {};
  const logs = yield* makeHub;
  const hub: typeof logs = {
    ...logs,
    publish: (c) =>
      Effect.gen(function* () {
        const g = logging.next;
        if (g !== undefined && g.match(c)) {
          delete logging.next;
          yield* Deferred.succeed(g.entered, undefined);
          yield* Deferred.await(g.go);
        }
        return yield* logs.publish(c);
      }),
  };
  const holdLog = (match: (c: Change) => boolean) =>
    Effect.gen(function* () {
      const g = { match, entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      logging.next = g;
      return g;
    });
  // A file in `quiet` is on a drive that doesn't answer.  A path in
  // `piped` answers a read with its text, as a FIFO a writer fills would,
  // with no read the OS may leave waiting.  One in `refused` may be looked
  // at but not read, which file permissions can't arrange for root.
  const piped = new Map<string, string>();
  const refused = new Set<string>();
  const files = makeFiles((p, call) =>
    quiet.has(p)
      ? Effect.fail(new Offline({ path: p }))
      : Effect.tryPromise({ try: () => call(() => {}), catch: (e) => e }),
  );
  // Ends once nothing is owed: the file that says what is goes with the last of it.
  const erased = Effect.callback<void>((resume) => {
    const look = () => {
      if (!fs.existsSync(path.join(dir, "erase-owed"))) resume(Effect.void);
    };
    const watcher = fs.watch(dir, look);
    look();
    return Effect.sync(() => watcher.close());
  });
  const erasing: Erasing = from === undefined ? (deletion) => deletion : yield* makeErase(dir);
  const make = makeSignIns({
    erasing,
    sql: db.sql,
    hub,
    settings: {
      mode: Effect.sync(() => set.mode ?? "auto"),
      use: Effect.sync(() => set.use ?? "needed"),
      cookiesFile: Effect.sync(() => set.cookiesFile),
      browser: Effect.sync(() => set.browser),
      browserRevision: Effect.sync(() => set.browserRevision ?? 0),
    },
    hostsOf: rules.hostsOf,
    keyOf: rules.keyOf,
    pageOf: rules.signInPageOf,
    otherAccountOf: rules.otherAccountOf,
    sessionOf: rules.sessionCookiesOf,
    takesSignIn: rules.takesSignIn,
    files: {
      ...files,
      read: (p, bytes) =>
        refused.has(p)
          ? Effect.fail(Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }))
          : piped.has(p)
            ? Effect.succeed(Buffer.from(piped.get(p)!))
            : files.read(p, bytes),
    },
    sites: rules.signInSites,
    profiled: Effect.sync(() => [...profiled]),
    onKey: (k) =>
      Effect.gen(function* () {
        keys.push(k);
        for (const w of waiting) if (w.key === k) yield* Deferred.succeed(w.got, undefined);
      }),
    onMode: () => Effect.void,
    readBrowser: () =>
      Effect.sync(() => {
        browser.reads++;
        return browser.read;
      }).pipe(Effect.tap(() => browser.prompt ?? Effect.void)),
    browsers: Effect.gen(function* () {
      const found = profiles.found;
      profiles.looks++;
      const looked = profiles.looked;
      profiles.looked = Deferred.makeUnsafe<void>();
      Deferred.doneUnsafe(looked, Exit.void);
      if (profiles.hold !== undefined) yield* Deferred.await(profiles.hold);
      return found;
    }),
    watchDir: (dir, changed) => {
      const w = { dir, changed, open: true };
      watched.push(w);
      return { close: () => void (w.open = false) };
    },
  });
  // Its first look at the browser profiles publishes the browser setting's
  // record as it ends, which no test's count of publishes may catch.
  const firstLook = yield* Effect.forkScoped(
    Effect.scoped(
      Effect.flatMap(hub.since(hub.current()), (events) =>
        Stream.runHead(
          events!.pipe(
            Stream.filter(
              (e) => "change" in e && e.change.type === "setting" && e.change.key === "browser",
            ),
          ),
        ),
      ),
    ),
  );
  const signIns = yield* make;
  yield* Fiber.join(firstLook);
  // Waits for the key to be emitted, never for time.
  const emitted = (key: string) =>
    Effect.gen(function* () {
      const got = yield* Deferred.make<void>();
      waiting.push({ key, got });
      if (keys.includes(key)) return;
      yield* Deferred.await(got);
    });
  // A skip as a report carries it.
  const skip = (p: ReadonlyArray<string | number>, code: string, params?: object) => ({
    code,
    path: p,
    ...(params === undefined ? {} : { params }),
  });
  // A push as the contract carries it, each cookie's expiry an RFC 3339 time.
  const push = (
    site: string,
    source: "explore",
    cookies: ReadonlyArray<Omit<Cookie, "expires"> & { readonly expires?: string }>,
    userAgent?: string,
  ) =>
    signIns.write(
      site,
      { push: { source, cookies, ...(userAgent === undefined ? {} : { userAgent }) } },
      undefined,
      false,
      skip,
      true,
    );
  // A push to a set of sign-ins: `{}` Explore's whole jar, `{ids}` a set.
  const pushSet = (
    where: { readonly ids?: ReadonlyArray<string> },
    source: "explore",
    cookies: ReadonlyArray<Omit<Cookie, "expires">>,
  ) => signIns.pushSet(where, { source, cookies }, false, skip);
  // The records published while `change` runs, as `type:key`.
  const publishes = <A, E, R>(change: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const from = hub.current();
      yield* change;
      const events = yield* Stream.runCollect(
        Stream.take((yield* hub.since(from))!, hub.current() - from),
      );
      return [...events].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag));
    }).pipe(Effect.scoped);
  // Waits for the next record change published after `after`.
  const published = (after: number) =>
    Effect.gen(function* () {
      const events = yield* hub.since(after);
      return yield* Stream.runHead(events!);
    }).pipe(Effect.scoped);
  return {
    dir,
    sql: db.sql,
    set,
    browser,
    profiles,
    profiled,
    keys,
    emitted,
    published,
    publishes,
    hub,
    holdLog,
    osReports,
    quiet,
    piped,
    refused,
    signIns,
    make,
    erased,
    push,
    pushSet,
  };
});
const setup = setupOn();

const yt = (name: string, value: string): Omit<Cookie, "expires"> => ({
  name,
  value,
  domain: ".youtube.com",
  path: "/",
});
const sourceOf = (s: {
  readonly _tag: string;
  readonly credential?: { readonly source: string };
}) => (s._tag === "signed_in" ? s.credential?.source : s._tag);

// Bug: one look that failed ended the looks until the next start, and what
// it couldn't store was never told.
it.effect(
  "a new sign-in the database couldn't store at one look, as on a full disk, is told at a look after it",
  () => {
    const refused = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const { dir, sql, set, signIns, hub, published } = yield* setup;
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([]));
      set.cookiesFile = file;
      yield* signIns.settingsChanged;
      yield* sql`CREATE TRIGGER full BEFORE INSERT ON signins_sites
        BEGIN SELECT RAISE(ABORT, 'disk full'); END`;
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      yield* TestClock.adjust("1 minute");
      yield* Deferred.await(refused);
      yield* sql`DROP TRIGGER full`;
      const from = hub.current();
      const told = yield* Effect.forkChild(published(from));
      yield* TestClock.adjust("1 minute");
      expect(yield* Fiber.join(told)).toMatchObject({
        value: { change: { type: "signin", key: "youtube" } },
      });
    }).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make((o) => {
            if (String(o.message).includes("looking at the sign-ins"))
              Deferred.doneUnsafe(refused, Exit.void);
          }),
        ]),
      ),
    );
  },
);

it.effect("keeps a cookies.txt file's sign-in while its drive doesn't answer", () =>
  Effect.gen(function* () {
    const { dir, set, signIns, quiet } = yield* setup;
    const file = path.join(dir, "cookies.txt");
    fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
    set.cookiesFile = file;
    expect(sourceOf(yield* signIns.credential("youtube"))).toBe("file");
    // Emptied while it doesn't answer: what was read stays.
    fs.writeFileSync(file, cookiesTxt([]));
    quiet.add(file);
    expect(sourceOf(yield* signIns.credential("youtube"))).toBe("file");
    quiet.delete(file);
    expect((yield* signIns.credential("youtube"))._tag).toBe("none");
  }),
);

// Bug: a refused read was kept as a file with no cookies until its size,
// time or inode changed, and giving it back to its owner changes none.
it.effect("a cookies.txt file whose read was refused signs in once it can be read again", () =>
  Effect.gen(function* () {
    const { dir, set, signIns, refused } = yield* setup;
    const file = path.join(dir, "cookies.txt");
    fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
    refused.add(file);
    set.cookiesFile = file;
    expect((yield* signIns.credential("youtube"))._tag).toBe("none");
    refused.delete(file);
    expect(sourceOf(yield* signIns.credential("youtube"))).toBe("file");
  }),
);

// Settings takes only a file as the cookies file, but what is at its path
// may change after: a FIFO's read may never end, and a device's may never
// stop.  `mkfifo` is POSIX's.
describe.skipIf(process.platform === "win32")("on POSIX", () => {
  it.effect(
    "a FIFO put where the cookies.txt file was holds no sign-in, as no file there does, whatever a read of it would answer",
    () =>
      Effect.gen(function* () {
        const { dir, set, signIns, piped } = yield* setup;
        const file = path.join(dir, "cookies.txt");
        fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
        set.cookiesFile = file;
        expect(sourceOf(yield* signIns.credential("youtube"))).toBe("file");
        const fifo = path.join(dir, "fifo");
        execFileSync("mkfifo", [fifo]);
        fs.renameSync(fifo, file);
        piped.set(file, cookiesTxt([yt("SID", "from-fifo")]));
        expect((yield* signIns.credential("youtube"))._tag).toBe("none");
      }),
  );
});

it.effect(
  "a browser that keeps failing for one reason is one notice on every record, from the read that began it, which dismiss on one hides on all until another failure begins",
  () =>
    Effect.gen(function* () {
      const { set, browser, signIns, hub } = yield* setup;
      set.mode = "browser";
      set.browser = { name: "chrome" };
      browser.read = { _tag: "unreadable", reason: "app-bound encryption" };
      yield* signIns.settingsChanged;
      const first = (yield* signIns.record("youtube")).notices;
      expect(first).toMatchObject([
        { code: "browser_unreadable", at: "1970-01-01T00:00:00.000000Z" },
      ]);
      // Its Dismiss is the edit that dismisses it.
      expect(first[0]!.actions).toEqual([
        {
          code: "dismiss",
          message: "Dismiss",
          call: {
            _tag: "edit",
            batch: [
              { ref: { _tag: "signin", site: "youtube" }, patch: { dismiss: [first[0]!.id] } },
            ],
          },
        },
      ]);
      // Read again a minute on, failing the same way: the same notice.
      yield* TestClock.adjust("1 minute");
      yield* signIns.credential("youtube");
      expect(browser.reads).toBe(2);
      expect((yield* signIns.record("youtube")).notices).toEqual(first);
      expect((yield* signIns.record("fixture")).notices).toMatchObject([{ id: first[0]!.id }]);
      const skip = (p: ReadonlyArray<string | number>, code: string) => ({ code, path: p });
      expect(
        yield* signIns.write("youtube", { dismiss: [first[0]!.id] }, undefined, false, skip, true),
      ).toMatchObject({ outcome: "changed", changed: [["dismiss"]] });
      expect((yield* signIns.record("youtube")).notices).toEqual([]);
      // Another site's record carried it too, and no longer does.
      expect((yield* signIns.record("fixture")).notices).toEqual([]);
      // A failure for another reason is a new notice, which is published.
      yield* TestClock.adjust("1 minute");
      browser.read = { _tag: "unreadable", reason: "the browser is running" };
      const before = hub.current();
      yield* signIns.credential("youtube");
      expect(hub.current()).toBeGreaterThan(before);
      const next = (yield* signIns.record("youtube")).notices;
      expect(next).toMatchObject([
        {
          code: "browser_unreadable",
          params: { reason: "the browser is running" },
          at: "1970-01-01T00:02:00.000000Z",
        },
      ]);
      expect(next[0]!.id).not.toBe(first[0]!.id);
    }),
);

// A look may take longer than a minute (each folder yt-dlp searches may
// wait 5 s), so a second look started beside it could land an older answer
// last.
it.effect(
  "a read of the browser setting's record while a look runs starts no other look and answers at once with the last look's picks",
  () =>
    Effect.gen(function* () {
      const { profiles, hub, signIns, published } = yield* setup;
      const chrome: BrowserProfile = { browser: "chrome", profile: "Default", label: "Jo" };
      const safari: BrowserProfile = { browser: "safari" };
      profiles.found = [chrome];
      yield* TestClock.adjust("1 minute");
      let from = hub.current();
      yield* signIns.offered("browser", 1);
      yield* published(from);
      const picked = yield* signIns.offered("browser", 1);
      expect(picked.actions.map((a) => a["params"])).toEqual([chrome]);
      // The next look hangs.
      const hold = yield* Deferred.make<void>();
      profiles.hold = hold;
      profiles.found = [safari];
      yield* TestClock.adjust("1 minute");
      const hanging = profiles.looked;
      expect(yield* signIns.offered("browser", 1)).toEqual(picked);
      yield* Deferred.await(hanging);
      const looks = profiles.looks;
      profiles.found = [];
      yield* TestClock.adjust("1 minute");
      expect(yield* signIns.offered("browser", 1)).toEqual(picked);
      // A look the read forked would have run by now.
      yield* Effect.yieldNow;
      expect(profiles.looks).toBe(looks);
      // The look that hung lands its answer, which the next look finds too.
      profiles.found = [safari];
      from = hub.current();
      delete profiles.hold;
      yield* Deferred.succeed(hold, undefined);
      yield* published(from);
      expect((yield* signIns.offered("browser", 1)).actions.map((a) => a["params"])).toEqual([
        { browser: "safari" },
      ]);
    }),
);

// Inside the Flatpak, a read the sandbox keeps from the browser
// says what to share (sites.ts, `inFlatpak`); the notice words it, in
// Flatseal and as `flatpak override`, and offers Explore beside the
// record's cookies.txt file, as it does for a browser it shares that still fails.
// The shares are hand-written, modeled on what the sandbox as shipped
// lacks for Firefox and for Chrome on GNOME; the reasons on yt-dlp's
// cookies.py (2026.08.19).
it.effect(
  "inside the Flatpak, a browser read lacking a share is browser_not_shared, or browser_keyring_not_shared where the keyring is missing, naming the folders to share and the override that shares them; a browser it shares that still fails is browser_unreadable with yt-dlp's reason; each offers Sign in and Dismiss, beside its record's one cookies.txt file",
  () =>
    Effect.gen(function* () {
      const youtube = { _tag: "signin", site: "youtube" };
      const id = "io.github.antonio_orionus.Arroxy";
      const cookiesFile = path.join(os.tmpdir(), "cookies.txt");
      const noKey =
        "some of its cookies could not be decrypted: the system's keyring gave no key for them (cannot decrypt v11 cookies: no key found)";
      const firefoxFiles = [
        "xdg-config/mozilla/firefox:ro",
        "~/.mozilla/firefox:ro",
        "~/.var/app/org.mozilla.firefox/config/mozilla/firefox:ro",
        "~/.var/app/org.mozilla.firefox/.mozilla/firefox:ro",
        "~/snap/firefox/common/.mozilla/firefox:ro",
      ];
      const firefoxCommand = `flatpak override --user ${firefoxFiles.map((f) => `--filesystem=${f}`).join(" ")} ${id}`;
      const chromeCommand = `flatpak override --user --filesystem=xdg-config/google-chrome:ro --talk-name=org.freedesktop.secrets ${id}`;
      for (const [browserId, read, file, expected] of [
        // Firefox, which the shipped sandbox hides: yt-dlp finds no profile.
        [
          "firefox",
          {
            _tag: "unreadable",
            reason:
              "could not find firefox cookies database in '/home/jo/.config/mozilla/firefox', '/home/jo/.mozilla/firefox', '/home/jo/.var/app/org.mozilla.firefox/config/mozilla/firefox', '/home/jo/.var/app/org.mozilla.firefox/.mozilla/firefox', '/home/jo/snap/firefox/common/.mozilla/firefox'",
            flatpak: {
              share: { files: firefoxFiles, keyring: false, command: firefoxCommand },
            },
          },
          undefined,
          {
            code: "browser_not_shared",
            params: { browser: "firefox", files: firefoxFiles, command: firefoxCommand },
            words: ["Firefox", "Flatseal", ...firefoxFiles, firefoxCommand],
          },
        ],
        // Chrome with its folder shared and no keyring: yt-dlp exports the
        // store, decrypting none of its cookies.
        [
          "chrome",
          {
            _tag: "read",
            text: cookiesTxt([]),
            undecrypted: noKey,
            flatpak: {
              share: {
                files: ["xdg-config/google-chrome:ro"],
                keyring: true,
                command: chromeCommand,
              },
            },
          },
          cookiesFile,
          {
            code: "browser_keyring_not_shared",
            params: {
              browser: "chrome",
              files: ["xdg-config/google-chrome:ro"],
              command: chromeCommand,
            },
            words: [
              "Chrome",
              "Flatseal",
              "xdg-config/google-chrome:ro",
              chromeCommand,
              // The words say the keyring reaches every saved secret.
              "every secret saved in it",
            ],
          },
        ],
        // Chrome on KDE, whose key yt-dlp takes from KWallet through a
        // program the sandbox lacks, so no share helps: yt-dlp's reason.
        [
          "chrome",
          { _tag: "read", text: cookiesTxt([]), undecrypted: noKey, flatpak: {} },
          undefined,
          {
            code: "browser_unreadable",
            params: { browser: "chrome", reason: noKey },
          },
        ],
      ] as const)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { set, browser, signIns } = yield* setup;
            set.mode = "browser";
            set.browser = { name: browserId };
            if (file !== undefined) set.cookiesFile = file;
            browser.read = read;
            yield* signIns.settingsChanged;
            const record = yield* signIns.record("youtube");
            const notices = record.notices as ReadonlyArray<{
              id: string;
              message: string;
              params: unknown;
              actions: ReadonlyArray<{ code: string }>;
            }>;
            const { words, ...coded } = { words: [] as ReadonlyArray<string>, ...expected };
            expect(notices).toMatchObject([{ ...coded, cause: "sign_in" }]);
            for (const w of words) expect(notices[0]!.message).toContain(w);
            expect(notices[0]!.params).toEqual(expected.params);
            expect(notices[0]!.actions).toMatchObject([
              {
                code: "sign_in",
                params: {
                  site: "youtube",
                  page: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
                },
              },
              {
                code: "dismiss",
                call: {
                  _tag: "edit",
                  batch: [{ ref: youtube, patch: { dismiss: [notices[0]!.id] } }],
                },
              },
            ]);
            expect(notices[0]!.actions).toHaveLength(2);
            // The cookies.txt file is the record's own offer, once, beside the notice.
            const all = [...record.actions, ...notices[0]!.actions] as ReadonlyArray<{
              code: string;
            }>;
            expect(all.filter((a) => a.code.endsWith("_cookies_file"))).toMatchObject([
              file === undefined
                ? {
                    code: "pick_cookies_file",
                    call: {
                      _tag: "edit",
                      batch: [
                        { ref: { _tag: "setting", key: "cookies_file" }, patch: {} },
                        { ref: youtube, patch: { mode: "file" } },
                      ],
                    },
                    slots: [{ at: ["batch", 0, "patch", "value"], need: "file" }],
                  }
                : {
                    code: "use_cookies_file",
                    call: { _tag: "edit", batch: [{ ref: youtube, patch: { mode: "file" } }] },
                  },
            ]);
          }),
        );
    }),
);

// Every sign-in prompt offers the ways in Explore isn't needed for, so a
// person on any client can sign in: a cookies.txt file, which the File
// source reads, and the site's sign-in in Arroxy's window.
it.effect(
  "a site's sign-in offers, beside its Sign in, a cookies.txt file and its sign-in in Arroxy's window: a pick while no file is set or the site reads the one set, Use your file while the site reads none, neither while its sign-in is Off, and the pick once the site is signed in by the file",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns } = yield* setup;
      const youtube = { _tag: "signin", site: "youtube" };
      const write = (mode: string) =>
        signIns.write("youtube", { mode }, undefined, false, () => ({}), true);
      const offers = Effect.map(signIns.record("youtube"), (r) =>
        (r.actions as ReadonlyArray<{ code: string }>).slice(1),
      );
      const inWindow = {
        code: "sign_in_in_window",
        params: { site: "youtube" },
        message: "Sign in to YouTube in Arroxy's window, under Sites",
      };
      // Its slot is the setting's absent value: sent without a file, it
      // leaves whatever file is set.
      const pick = {
        code: "pick_cookies_file",
        message: "Use a cookies.txt file",
        call: {
          _tag: "edit",
          batch: [
            { ref: { _tag: "setting", key: "cookies_file" }, patch: {} },
            { ref: youtube, patch: { mode: "file" } },
          ],
        },
        slots: [{ at: ["batch", 0, "patch", "value"], need: "file" }],
      };
      expect(yield* offers).toEqual([pick, inWindow]);
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      set.cookiesFile = file;
      // Auto reads the file set, so the pick replaces it.
      expect(yield* offers).toEqual([pick, inWindow]);
      yield* write("off");
      expect(yield* offers).toEqual([]);
      yield* write("browser");
      expect(yield* offers).toEqual([
        {
          code: "use_cookies_file",
          message: "Use your cookies.txt file",
          call: { _tag: "edit", batch: [{ ref: youtube, patch: { mode: "file" } }] },
        },
        inWindow,
      ]);
      yield* write("file");
      yield* signIns.settingsChanged;
      const signedIn = yield* signIns.record("youtube");
      expect(signedIn.state).toBe("signed_in");
      expect(signedIn.actions).toMatchObject([{ code: "sign_in_other_account" }, pick, inWindow]);
    }),
);

// Bug: while the OS asked to unlock the browser's passwords, no download
// started and no client could write until somebody answered.
it.effect(
  "a browser read waiting on the OS's prompt holds a download and an edit 10 seconds at most, once, has the download ask again 5 minutes on, and its sign-in wakes what waits for it when the prompt is answered",
  () =>
    Effect.gen(function* () {
      const { set, signIns, browser, emitted } = yield* setup;
      const answered = yield* Deferred.make<void>();
      // The first read fails, as with the prompt denied, and is made again.
      set.mode = "browser";
      set.browser = { name: "chrome" };
      browser.read = { _tag: "unreadable", reason: "no key" };
      yield* signIns.credential("youtube");
      yield* TestClock.adjust("5 minutes");
      browser.read = { _tag: "read", text: cookiesTxt([yt("SID", "in-browser")]) };
      const open = yield* Deferred.make<void>();
      browser.prompt = Effect.andThen(Deferred.succeed(open, undefined), Deferred.await(answered));
      const asked = yield* Effect.forkChild(signIns.credential("youtube"));
      yield* Deferred.await(open);
      yield* TestClock.adjust("10 seconds");
      const later = { _tag: "none", askAgainAt: (310 + 300) * 1_000_000 };
      expect(yield* Fiber.join(asked)).toMatchObject(later);
      expect(yield* signIns.credential("youtube")).toMatchObject(later);
      yield* signIns.settingsChanged;
      expect(browser.reads).toBe(2);
      yield* Deferred.succeed(answered, undefined);
      yield* emitted(keyOf("youtube"));
      expect(yield* signIns.credential("youtube")).toMatchObject({ _tag: "signed_in" });
      expect(browser.reads).toBe(2);
    }),
);

// Bug: downloads that waited for a sign-in because signed-in downloads were
// chosen went on waiting once they weren't.
it.effect(
  "the downloads waiting for a site's sign-in are woken when its sign-in is turned off, and when signed-in downloads are no longer chosen, for the site or for all",
  () =>
    Effect.gen(function* () {
      const { set, signIns, keys } = yield* setup;
      set.use = "always";
      yield* signIns.settingsChanged;
      // As a step asks before it waits.
      yield* signIns.credential("youtube");
      const woken = (change: Effect.Effect<unknown>) =>
        Effect.gen(function* () {
          keys.length = 0;
          yield* change;
          return keys.includes(keyOf("youtube"));
        });
      const write = (patch: Parameters<typeof signIns.write>[1]) =>
        signIns.write("youtube", patch, undefined, false, () => ({}), true);
      expect(yield* woken(write({ mode: "off" }))).toBe(true);
      expect(yield* woken(write({ mode: null }))).toBe(true);
      expect(yield* woken(write({ use: "needed" }))).toBe(true);
      expect(yield* woken(write({ use: null }))).toBe(true);
      set.use = "needed";
      expect(yield* woken(signIns.settingsChanged)).toBe(true);
      expect(yield* woken(signIns.settingsChanged)).toBe(false);
    }),
);

// A watch opened while a look runs, such as the one a cookie's expiry
// starts, counts from when that look began: the next look reads the
// browser a minute on, never a minute after the tick next wakes.
it.effect(
  "a watch opened while a look runs has the browser read a minute after that look began",
  () =>
    Effect.gen(function* () {
      const { set, browser, signIns, emitted, push, holdLog, keys } = yield* setup;
      set.browser = { name: "firefox" };
      yield* signIns.write("youtube", { mode: "browser" }, undefined, false, () => ({}), true);
      // That mode edit wakes youtube's waits itself; the key waited for
      // below is the browser read's.
      keys.length = 0;
      // The clock starts at the epoch; this sign-in's cookie lasts 30 s.
      yield* push("instagram", "explore", [
        {
          name: "sessionid",
          value: "v",
          domain: ".instagram.com",
          path: "/",
          expires: "1970-01-01T00:00:30Z",
        },
      ]);
      // The look its expiry starts is held where it logs the expiry.
      const held = yield* holdLog((c) => c.type === "signin" && c.key === "instagram");
      yield* TestClock.adjust("30 seconds");
      yield* Deferred.await(held.entered);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* signIns.watching({ ids: ["youtube"] });
          browser.read = { _tag: "read", text: cookiesTxt([yt("SID", "in-browser")]) };
          yield* TestClock.adjust("1 minute");
          yield* Deferred.succeed(held.go, undefined);
          yield* emitted(keyOf("youtube"));
          expect(yield* signIns.record("youtube")).toMatchObject({ state: "signed_in" });
        }),
      );
    }),
);

/** Two places the browser extension was turned on in, as another profile is. */
const [HOME, WORK] = ["home-profile-0001", "work-profile-0001"] as const;
const noted = (path: ReadonlyArray<string | number>, code: string) => ({ path, code });
type SignIns = Effect.Success<typeof setup>["signIns"];
// Pushes of the extension's, each later than the one before: what became of each.
const extensionOf = (signIns: SignIns) => {
  let order = 0;
  return (
    place: string,
    cookies: ReadonlyArray<Omit<Cookie, "expires">>,
    more: {
      readonly pressed?: true;
      readonly stop?: true;
      readonly site?: string;
      readonly order?: number;
    } = {},
  ) => {
    const { site = "youtube", order: at = (order += 1), ...rest } = more;
    const push = { place, cookies, userAgent: `of ${place}`, order: at, ...rest };
    return Effect.map(
      signIns.pushFrom(site, push, noted),
      (r) => r.skipped.map((x) => x["code"])[0] ?? r.outcome,
    );
  };
};
const pressed = { pressed: true } as const;
const stop = { stop: true } as const;
// What an extension is told of a site's sign-in from `place`.
const toldOf = (signIns: SignIns, site: string, place: string, life?: string) =>
  signIns.forExtension(site, {
    ids: [site],
    places: [place],
    ...(life === undefined ? {} : { life }),
  });
const stateOf = (signIns: SignIns, site: string, place: string) =>
  Effect.map(toldOf(signIns, site, place), (x) =>
    x !== undefined && "state" in x ? x.state : undefined,
  );

it.effect(
  "a sign-in from the browser extension is one site's, and the place's the person last pressed for it in: no other renews it, empties it, is told of it or brings back a removed one",
  () =>
    Effect.gen(function* () {
      const { signIns } = yield* setup;
      const sid = (value: string, domain = ".youtube.com") => ({ ...yt("SID", value), domain });
      const push = extensionOf(signIns);
      const its = Effect.map(signIns.credential("youtube"), (st) =>
        st._tag === "signed_in"
          ? [st.credential.place, st.credential.userAgent, st.credential.cookies[0]?.value]
          : st._tag,
      );
      const told = (site: string, place: string) => stateOf(signIns, site, place);
      expect(yield* push(HOME, [sid("home")])).toBe("not_held");
      expect(yield* push(HOME, [sid("home")], pressed)).toBe("changed");
      expect([yield* told("youtube", HOME), yield* told("youtube", WORK)]).toEqual([
        "kept",
        undefined,
      ]);
      expect(yield* push(WORK, [sid("work")], pressed)).toBe("changed");
      expect([yield* told("youtube", HOME), yield* told("youtube", WORK)]).toEqual([
        undefined,
        "kept",
      ]);
      // The first browser's news and its Stop come too late.
      expect(yield* push(HOME, [sid("home")])).toBe("not_held");
      expect(yield* push(HOME, [], stop)).toBe("not_held");
      // Nor does a press take it that would sign no one in.
      expect(yield* push(HOME, [cookie("PREF", ".youtube.com")], pressed)).toBe("not_signed_in");
      expect(yield* its).toEqual([WORK, `of ${WORK}`, "work"]);
      // Nobody asked for news.
      expect(yield* push(WORK, [sid("newer")])).toBe("unchanged");
      expect(yield* its).toEqual([WORK, `of ${WORK}`, "work"]);

      // A cookie of the whole domain signs in no other site of it.
      const shared = [
        sid("a", ".example.org"),
        sid("b", "example.org"),
        sid("c\n", "a.example.org"),
        sid("d", "x\n.a.example.org"),
      ];
      yield* push(HOME, shared, { ...pressed, site: "a.example.org" });
      const a = yield* signIns.credential("a.example.org");
      // Its parent's own cookie, and one no cookies file can hold, stay out.
      expect(a._tag === "signed_in" && a.credential.cookies.map((c) => c.value)).toEqual(["a"]);
      expect((yield* signIns.credential("b.example.org"))._tag).toBe("none");
      expect((yield* signIns.credential("example.org"))._tag).toBe("none");

      const signedIn = yield* signIns.record("youtube");
      expect(signedIn).toMatchObject({ state: "signed_in", source: "extension" });
      expect(signedIn.actions.map((x) => x.code)).toContain("remove");
      yield* signIns.remove("youtube", false);
      expect(yield* push(WORK, [], stop)).toBe("not_held");
      expect(yield* push(WORK, [sid("work")])).toBe("not_held");
      expect(yield* signIns.record("youtube")).toMatchObject({ state: "none" });
      // Explore has nothing of its own to remove.
      expect(yield* signIns.record("youtube")).not.toHaveProperty("clearing");
      expect(yield* told("a.example.org", HOME)).toBe("kept");
      expect(yield* push(WORK, [sid("work")], pressed)).toBe("changed");
      expect(yield* push(WORK, [], stop)).toBe("changed");
      // One sent before the Stop, on a line that broke.
      expect(yield* push(WORK, [sid("work")], { ...pressed, order: 2 })).toBe("not_held");
      expect(yield* its).toBe("none");
      // No push reaches a name that is no single site.
      expect(signedIn.modes).toContain("extension");
      expect((yield* signIns.record("github.io")).modes).not.toContain("extension");
    }),
);

it.effect(
  "a download waits for the extension's fresh cookies while the browser that gave them is there to send them, ten seconds at most, and never while it is closed, but for as long after a start, before which it can't be there",
  () =>
    Effect.gen(function* () {
      const { signIns, emitted, keys } = yield* setup;
      const pushed = extensionOf(signIns);
      const push = (value: string, more = {}) => pushed(HOME, [yt("SID", value)], more);
      const waits = signIns.freshen("youtube");
      const wanted = Effect.map(
        toldOf(signIns, "youtube", HOME),
        (x) => x !== undefined && "wanted" in x && x.wanted === true,
      );
      yield* push("one", pressed);
      expect(yield* waits).toBe("pressed");
      yield* signIns.reachable;
      yield* TestClock.adjust("2 minutes");
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* signIns.listening({ ids: ["youtube"], places: [WORK] });
          // The browser that holds it is closed: nobody could answer.
          yield* signIns.begins([WORK]);
          expect([yield* waits, yield* wanted]).toEqual(["gone", false]);
          // It adds a download, so it is there though it doesn't listen yet, and
          // hears what is wanted as soon as it does.
          yield* signIns.begins([HOME]);
          expect([yield* waits, yield* wanted]).toEqual([130_000_000, true]);
          yield* TestClock.adjust("10 seconds");
          expect(yield* waits).toBe("silent");
          // One question serves a minute, but for what the browser begins after it.
          yield* signIns.begins([HOME]);
          expect(yield* waits).toBe(140_000_000);
          yield* push("one");
          expect(yield* waits).toBe("fresh");
          yield* TestClock.adjust("2 minutes");
          expect(yield* waits).toBe("gone");
          yield* signIns.listening({ ids: ["youtube"], places: [HOME] });
          expect(yield* waits).toBe(260_000_000);
          expect(yield* wanted).toBe(true);
          // The same cookies as before let it go too.
          yield* push("one");
          yield* emitted(pushedKey("youtube"));
          expect([yield* waits, yield* wanted]).toEqual(["fresh", false]);
          yield* TestClock.adjust("2 minutes");
          expect(yield* waits).toBe(380_000_000);
          yield* TestClock.adjust("10 seconds");
          expect(yield* waits).toBe("silent");
          yield* TestClock.adjust("2 minutes");
          // Signed out by the site a moment after a push: the browser may have
          // newer cookies already, and is asked once whether it has.
          yield* push("two", pressed);
          const st = yield* signIns.credential("youtube");
          if (st._tag === "signed_in") yield* signIns.expire(st.credential);
          expect(yield* waits).toBe(510_000_000);
          yield* push("two");
          expect(yield* waits).toBe("pressed");
          // The clock is set back: what came an hour from now answers nothing since.
          yield* TestClock.setTime(60_000);
          expect([yield* waits, yield* wanted]).toEqual([70_000_000, true]);
          yield* TestClock.adjust("10 seconds");
          expect(yield* waits).toBe("silent");
        }),
      );
      // Arroxy starts, and its browser comes back a moment later, or doesn't.
      yield* TestClock.adjust("2 minutes");
      yield* signIns.reachable;
      expect([yield* waits, yield* wanted]).toEqual([200_000_000, false]);
      yield* TestClock.adjust("4 seconds");
      keys.length = 0;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* signIns.listening({ ids: ["youtube"], places: [HOME] });
          yield* emitted(pushedKey("youtube"));
          expect([yield* waits, yield* wanted]).toEqual([204_000_000, true]);
        }),
      );
      yield* TestClock.adjust("2 minutes");
      yield* signIns.reachable;
      yield* TestClock.adjust("10 seconds");
      expect(yield* waits).toBe("gone");
    }),
);

it.effect(
  "a download that asks about a sign-in goes by itself only as that one, however often the browser sent another meanwhile, also at a site where nothing tells two accounts apart",
  () =>
    Effect.gen(function* () {
      const { signIns, sql } = yield* setup;
      yield* signIns.reachable;
      const pushed = extensionOf(signIns);
      const own = (value: string) => [{ ...cookie("sid", "a.example.org"), value }];
      const seen = (value: string) => [yt("SID", "mine"), yt("VISITOR", value)];
      const [ALICE, BOB] = [own("alice"), own("bob")];
      type Jar = ReadonlyArray<Omit<Cookie, "expires">>;
      const rows: ReadonlyArray<readonly [string, string, Jar, ReadonlyArray<Jar>, string]> = [
        ["the same", "a.example.org", ALICE, [ALICE], "goes"],
        ["another", "a.example.org", ALICE, [BOB], "changed"],
        ["another, twice", "a.example.org", ALICE, [BOB, BOB], "changed"],
        ["another, and back", "a.example.org", ALICE, [BOB, ALICE], "goes"],
        ["its session as before", "youtube", seen("one"), [seen("two"), seen("two")], "goes"],
      ];
      for (const [what, site, before, sent, expected] of rows)
        for (const clock of ["goes on", "is set back"]) {
          // Each is another download, made up, so what it asks names no task here.
          yield* sql`PRAGMA foreign_keys = OFF`;
          const task = `${what}, and the clock ${clock}`;
          const { holds } = makeSpending({
            cameFrom: () =>
              Effect.succeed({
                add: "add",
                client: "extension",
                place: HOME,
                page: `https://www.${site === "youtube" ? "youtube.com" : site}/`,
                yes: [],
              }),
            keyOf: rules.keyOf,
            ruled: rules.ruled,
            freshen: signIns.freshen,
            sql,
          });
          /** The waiting download is looked at. */
          const looks = Effect.gen(function* () {
            const hold = yield* holds(task, site, yield* signIns.credential(site), 0);
            return hold?.code === "sign_in" ? hold.params.because : (hold?.code ?? "goes");
          });
          yield* pushed(HOME, before, { site, ...pressed });
          yield* TestClock.adjust("2 minutes");
          yield* signIns.begins([HOME]);
          expect(yield* looks).toBe("browser_sign_in");
          yield* TestClock.adjust("10 seconds");
          expect(yield* looks).toBe("unheard");
          if (clock === "is set back")
            yield* TestClock.setTime(Number(yield* Clock.currentTimeMillis) - 60_000);
          for (const jar of sent) {
            // Other downloads have the browser asked, and this one isn't looked at yet.
            yield* TestClock.adjust("2 minutes");
            yield* signIns.begins([HOME]);
            yield* signIns.freshen(site);
            expect(yield* pushed(HOME, jar, { site })).toBe("changed");
          }
          expect(yield* looks, task).toBe(expected);
          // Looked at once more, it is as it was.
          expect(yield* looks, `${what}, again`).toBe(expected);
        }
    }),
);

it.effect(
  "while the browser's sign-in is in use at a site nothing else is, though it is signed out there, until its Stop or another pick gives the site back to its own setting; Off stays Off",
  () =>
    Effect.gen(function* () {
      const { signIns, set, push: explore } = yield* setup;
      const push = extensionOf(signIns);
      const mine = [yt("SID", "mine")];
      const site = Effect.map(
        Effect.all([signIns.credential("youtube"), signIns.record("youtube")]),
        ([st, r]) => [sourceOf(st), (r.spec as { readonly mode?: string }).mode],
      );
      const pick = (mode: Mode | null) =>
        signIns.write("youtube", { mode }, undefined, false, noted, true);
      yield* explore("youtube", "explore", [yt("SID", "another")]);
      expect(yield* push(HOME, mine, pressed)).toBe("changed");
      expect([yield* site, yield* stateOf(signIns, "youtube", HOME)]).toEqual([
        ["extension", "extension"],
        "kept",
      ]);
      // Signed out in the browser, as one that clears its cookies on closing is:
      // the download waits, and the browser is asked each time.
      yield* TestClock.adjust("2 minutes");
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* signIns.listening({ ids: ["youtube"], places: [HOME] });
          const waits = signIns.freshen("youtube");
          expect(yield* waits).toBeDefined();
          expect(yield* push(HOME, [])).toBe("changed");
          expect(yield* signIns.credential("youtube")).toMatchObject({ _tag: "expired" });
          expect([(yield* site)[1], yield* stateOf(signIns, "youtube", HOME)]).toEqual([
            "extension",
            "signed_out",
          ]);
          yield* TestClock.adjust("2 minutes");
          expect(yield* waits).toBeDefined();
          yield* push(HOME, mine);
          expect(yield* site).toEqual(["extension", "extension"]);
        }),
      );
      yield* push(WORK, mine, pressed);
      yield* push(WORK, [], stop);
      expect(yield* site).toEqual(["explore", undefined]);
      // Any pick is one, though it be what the site's own setting was.
      for (const mode of ["explore", "explore", "auto"] as const) {
        yield* push(HOME, mine, pressed);
        expect(yield* site).toEqual(["extension", "extension"]);
        yield* pick(mode);
        expect([yield* site, yield* stateOf(signIns, "youtube", HOME)]).toEqual([
          ["explore", mode],
          undefined,
        ]);
      }
      yield* pick("off");
      expect(yield* push(HOME, mine, pressed)).toBe("sign_in_unread");
      expect(yield* site).toEqual(["none", "off"]);
      // With every site's off, a pick of the browser's for this one has what holds it used again.
      yield* pick(null);
      yield* push(HOME, mine, pressed);
      set.mode = "off";
      yield* signIns.settingsChanged;
      expect((yield* site)[0]).toBe("none");
      expect((yield* pick("extension")).outcome).toBe("changed");
      expect(yield* site).toEqual(["extension", "extension"]);
    }),
);

it.effect(
  "after an update that names a site anew, the sign-in the extension gave goes by the new name, where it can still be stopped; of two that became one neither is used, nor any other in their place",
  () =>
    Effect.gen(function* () {
      const { sql, make, signIns: before, push: explore } = yield* setup;
      const push = extensionOf(before);
      const insta = [cookie("sessionid", ".instagram.com")];
      yield* push(HOME, [yt("SID", "mine")], pressed);
      yield* push(HOME, insta, { ...pressed, site: "instagram" });
      // As a version kept them that had no rule for either, and knew two Instagrams.
      yield* sql`UPDATE signins_extension SET site = 'youtube.com' WHERE site = 'youtube'`;
      for (const host of ["www.instagram.com", "instagram.com"])
        yield* sql`INSERT INTO signins_extension (site, place, pressed, cookies, at)
          SELECT ${host}, place, pressed, cookies, at FROM signins_extension
          WHERE site = 'instagram'`;
      yield* sql`DELETE FROM signins_extension WHERE site = 'instagram'`;
      yield* explore("instagram", "explore", insta);
      const signIns = yield* make;
      expect(yield* sql`SELECT site FROM signins_extension ORDER BY site`).toEqual([
        { site: "instagram" },
        { site: "youtube" },
      ]);
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("extension");
      expect((yield* signIns.record("youtube")).spec).toEqual({ mode: "extension" });
      expect(yield* signIns.credential("instagram")).toMatchObject({ _tag: "expired", place: "" });
      // The extension asks by the name it knows.
      expect(
        yield* signIns.forExtension("youtube.com", { ids: ["youtube.com"], places: [HOME] }),
      ).toMatchObject({ was: "youtube.com", state: "kept" });
      expect(yield* extensionOf(signIns)(HOME, [], { ...stop, site: "youtube.com" })).toBe(
        "changed",
      );
      expect(yield* signIns.credential("youtube")).toMatchObject({ _tag: "none" });
      expect((yield* signIns.record("youtube")).spec).toEqual({});
    }),
);

it.effect(
  "a yes to one cookies file's or browser profile's account is none to another's, and names neither",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns, browser } = yield* setup;
      const text = cookiesTxt([cookie("sid", ".a.example.org")]);
      browser.read = { _tag: "read", text };
      const accounts: Array<string> = [];
      const reads = (mode: Mode) =>
        Effect.gen(function* () {
          yield* signIns.write("a.example.org", { mode }, undefined, false, noted, true);
          yield* signIns.settingsChanged;
          const st = yield* signIns.credential("a.example.org");
          accounts.push(st._tag === "signed_in" ? st.credential.account : st._tag);
        });
      for (const name of ["one.txt", "two.txt"]) {
        set.cookiesFile = path.join(dir, name);
        fs.writeFileSync(set.cookiesFile, text);
        yield* reads("file");
      }
      for (const profile of ["Ann", "Ben"]) {
        set.browser = { name: "firefox", profile };
        yield* reads("browser");
      }
      expect(new Set(accounts).size).toBe(4);
      for (const a of accounts) expect(a).toMatch(/^[0-9a-f]{64}$/);
    }),
);

// What a browser says as it speaks: its life, none where it can't tell, and when.
const [FIRST, SECOND, THIRD] = ["first-life-000001", "second-life-00001", "third-life-000001"];
type Word = readonly [life: string | undefined, order: number];
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each<readonly [string, ReadonlyArray<Word>, boolean]>([
  [
    "one speaks before and after the other",
    [
      [FIRST, 10],
      [SECOND, 20],
      [FIRST, 30],
    ],
    true,
  ],
  [
    "the clock was set back between them",
    [
      [FIRST, 900_000],
      [SECOND, 20],
    ],
    true,
  ],
  [
    "the browser can't tell which it is",
    [
      [FIRST, 10],
      [undefined, 20],
    ],
    true,
  ],
  [
    "one browser was closed twice",
    [
      [FIRST, 10],
      [SECOND, 20],
      [THIRD, 30],
    ],
    false,
  ],
  [
    "what one sent before it was closed comes late",
    [
      [FIRST, 10],
      [SECOND, 30],
      [FIRST, 20],
    ],
    false,
  ],
])(
  "what a browser gave is lost, and no other sign-in used in its place, where another may go by its name, and only there: %s",
  ([, words, isLost]) =>
    Effect.gen(function* () {
      const { signIns, sql, push: explore } = yield* setup;
      yield* TestClock.adjust("1 minute");
      const place = `${HOME}.0`;
      yield* explore("youtube", "explore", [yt("SID", "another")]);
      yield* extensionOf(signIns)(place, [yt("SID", "mine")], pressed);
      yield* sql`INSERT INTO tasks_adds (key, inputs, profile, client, added, place)
        VALUES ('add', '[]', 'p', 'extension', 0, ${place})`;
      const meets = yield* Effect.forEach(words, ([life, order]) =>
        signIns.meets({ places: [place], order, ...(life === undefined ? {} : { life }) }),
      );
      expect(meets.at(-1)).toBe(isLost);
      expect((yield* toldOf(signIns, "youtube", place, SECOND))?.twin).toBe(
        isLost ? "met" : words.length > 2 && words[2]![0] === THIRD ? "maybe" : undefined,
      );
      // One that can't tell which life it is hears of it too.
      expect((yield* toldOf(signIns, "youtube", place))?.twin).toBe(isLost ? "met" : undefined);
      const st = yield* signIns.credential("youtube");
      expect(st).toMatchObject(
        isLost ? { _tag: "expired", source: "extension" } : { credential: { place } },
      );
      expect(yield* sql`SELECT place FROM tasks_adds`).toEqual([{ place: isLost ? null : place }]);
      // A Stop from there that waited till now is the person's word all the same.
      expect(yield* extensionOf(signIns)(`${WORK}.0`, [], stop)).toBe("not_held");
      yield* extensionOf(signIns)(place, [], { ...stop, order: 99 });
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("explore");
    }),
);

it.effect(
  "a sign-in's write, read, set and removal name a site by its key or a host, under the key links give it; a key no rule, host or earlier record names is refused not_found with the nearest sites",
  () =>
    Effect.gen(function* () {
      const { signIns, sql, push } = yield* setup;
      const w = (key: string) => signIns.write(key, { mode: "file" }, undefined, false, skip, true);
      const skip = (p: ReadonlyArray<string | number>, code: string) => ({ code, path: p });
      const refused = yield* w("youtub");
      expect(refused).toMatchObject({
        outcome: "refused",
        changed: [],
        skipped: [{ code: "not_found" }],
      });
      expect((refused.skipped[0] as { nearest: unknown[] }).nearest[0]).toEqual({
        _tag: "signin",
        site: "youtube",
      });
      for (const [typed, key] of [
        ["youtube.com", "youtube"],
        ["Example.ORG", "example.org"],
        ["www.example.org", "example.org"],
        ["[::1]", "[::1]"],
      ] as const)
        expect(yield* w(typed), typed).toMatchObject({
          outcome: typed === "www.example.org" ? "unchanged" : "changed",
          ref: { site: key },
        });
      // Another spelling of a written site reads, selects and removes the same record.
      for (const spelling of ["www.youtube.com", "YouTube.com"]) {
        expect((yield* signIns.record(spelling)).spec).toEqual({ mode: "file" });
        expect(yield* signIns.inSet({ ids: [spelling] }, "youtube")).toBe(true);
        expect((yield* signIns.select({ ids: [spelling] })).map((r) => r.ref.site)).toEqual([
          "youtube",
        ]);
      }
      yield* push("youtube", "explore", [yt("SID", "v")]);
      expect(yield* signIns.remove("www.youtube.com", false)).toMatchObject({
        ref: { _tag: "signin", site: "youtube" },
        outcome: "removed",
      });
      expect(yield* sql`SELECT source FROM signins_pushed`).toEqual([]);
      // A single-label host no rule names is a typo until something names it.
      expect(yield* w("nas")).toMatchObject({ outcome: "refused" });
      yield* signIns.credential("nas");
      expect(yield* w("nas")).toMatchObject({ outcome: "changed", ref: { site: "nas" } });
      yield* sql`INSERT INTO signins_cleared (site, source, at) VALUES ('oldsite', 'explore', 0)`;
      expect(yield* w("oldsite")).toMatchObject({ outcome: "changed" });
    }),
);

it.effect(
  "a site whose session cookies Arroxy doesn't know says its cookies may be a visit's alone, calling no one signed in, and offers Sign in and Remove",
  () =>
    Effect.gen(function* () {
      const { signIns, pushSet } = yield* setup;
      yield* pushSet({}, "explore", [yt("SID", "v"), cookie("sid", ".example.org")]);
      expect(yield* signIns.record("youtube")).not.toHaveProperty("maybeVisit");
      const visited = yield* signIns.record("example.org");
      expect(visited).toMatchObject({ state: "signed_in", source: "explore", maybeVisit: true });
      expect(visited.message).not.toMatch(/^Signed in/);
      const offers = (visited.actions as ReadonlyArray<{ code: string }>).map((a) => a.code);
      expect([offers[0], offers.at(-1)]).toEqual(["sign_in", "remove"]);
    }),
);

it.effect("a sign-in's mode edit refuses a stale revision; a push never does", () =>
  Effect.gen(function* () {
    const { signIns, push } = yield* setup;
    const skip = (p: ReadonlyArray<string | number>, code: string) => ({ code, path: p });
    const first = yield* signIns.write("youtube", { mode: "file" }, "0", false, skip, true);
    expect(first).toMatchObject({ outcome: "changed", revision: "1", changed: [["mode"]] });
    expect(
      yield* signIns.write("youtube", { use: "always" }, "0", false, skip, true),
    ).toMatchObject({ outcome: "refused", skipped: [{ code: "changed_since" }] });
    expect(yield* push("youtube", "explore", [yt("SID", "v")])).toMatchObject({
      outcome: "changed",
    });
    expect((yield* signIns.record("youtube")).spec).toEqual({ mode: "file" });
    expect(yield* signIns.useOf("youtube")).toBe("needed");
    yield* signIns.write("youtube", { use: "always" }, "1", false, skip, true);
    expect(yield* signIns.useOf("youtube")).toBe("always");
  }),
);

// Explore hands over its whole jar, and every site's sign-in reads
// the cookies for its hosts, so a link from any site browsed there gets a
// sign-in, whichever order the push and the link come in.
const cookie = (name: string, domain: string): Omit<Cookie, "expires"> => ({
  name,
  value: `${name}-v`,
  domain,
  path: "/",
});

it.effect(
  "removing a sign-in drops what Explore pushed for its site, keeping its mode, the file's sign-in and other sites'",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns, pushSet } = yield* setup;
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      set.cookiesFile = file;
      yield* signIns.write("youtube", { mode: "auto" }, undefined, false, () => ({}), true);
      yield* pushSet({}, "explore", [yt("SID", "from-explore"), cookie("sid", ".example.org")]);
      expect(yield* signIns.remove("youtube", false)).toMatchObject({
        ref: { _tag: "signin", site: "youtube" },
        outcome: "removed",
      });
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("file");
      expect((yield* signIns.record("youtube")).spec).toEqual({ mode: "auto" });
      expect(sourceOf(yield* signIns.credential("example.org"))).toBe("explore");
      expect(yield* signIns.remove("youtube", false)).toMatchObject({ outcome: "unchanged" });
      // A set removes the sites it names, and only those.
      yield* pushSet({ ids: ["instagram"] }, "explore", [cookie("sessionid", ".instagram.com")]);
      expect(yield* signIns.remove({ ids: ["instagram"] }, false)).toMatchObject({
        ref: { _tag: "signin", where: { ids: ["instagram"] } },
        outcome: "removed",
      });
      expect((yield* signIns.credential("instagram"))._tag).toBe("none");
      expect(sourceOf(yield* signIns.credential("example.org"))).toBe("explore");
    }),
);

// Sites lists what the user set, never every site a rule names: the
// rest are a search away, in the list `every` names.
it.effect(
  "the list of sign-ins holds only the sites you set: signed in, signed out by the site, or with a source, a use or a profile of their own; signing out of one with nothing else set takes it off once Explore holds none of its cookies; every holds every site",
  () =>
    Effect.gen(function* () {
      const { signIns, push, pushSet, profiled } = yield* setup;
      const listed = Effect.map(signIns.select({}), (rs) => rs.map((r) => r.ref.site));
      const every = Effect.map(signIns.select({ every: true }), (rs) => rs.map((r) => r.ref.site));
      expect(yield* listed).toEqual([]);
      expect(yield* every).toEqual(expect.arrayContaining(["youtube", "instagram", "vimeo"]));
      expect(yield* signIns.inSet({}, "youtube")).toBe(false);
      const skip = () => ({});
      yield* push("youtube", "explore", [yt("SID", "v")]);
      yield* signIns.write("instagram", { mode: "file" }, undefined, false, skip, true);
      yield* signIns.write("x", { use: "always" }, undefined, false, skip, true);
      profiled.add("vimeo");
      expect(yield* listed).toEqual(expect.arrayContaining(["youtube", "instagram", "x", "vimeo"]));
      expect((yield* listed).length).toBe(4);
      expect(yield* signIns.inSet({}, "vimeo")).toBe(true);
      expect(yield* signIns.inSet({}, "tiktok")).toBe(false);
      // A sign-in the site ended stays, to be signed in again.
      const signedIn = yield* signIns.credential("youtube");
      if (signedIn._tag !== "signed_in") return expect.fail("youtube isn't signed in");
      yield* signIns.expire(signedIn.credential);
      expect(yield* listed).toContain("youtube");
      // `ids` still names any site, set or not.
      expect((yield* signIns.select({ ids: ["tiktok"] })).map((r) => r.ref.site)).toEqual([
        "tiktok",
      ]);
      // Signing out leaves a site with nothing else set off the list, once
      // Explore no longer holds its cookies.
      yield* push("youtube", "explore", [yt("SID", "w")]);
      yield* signIns.remove("youtube", false);
      expect(yield* listed).toContain("youtube");
      yield* pushSet({}, "explore", []);
      expect(yield* listed).not.toContain("youtube");
      profiled.delete("vimeo");
      expect(yield* listed).not.toContain("vimeo");
      // A site with a profile that no rule, write or download names is
      // listed after those, and in every's list too.
      profiled.add("example.org");
      expect((yield* listed).at(-1)).toBe("example.org");
      expect((yield* every).at(-1)).toBe("example.org");
      expect(yield* signIns.inSet({}, "example.org")).toBe(true);
    }),
);

// pixiv's, Tumblr's and Bluesky's downloaders sign in with a token or a
// password, never a cookie, so there is no sign-in to set up for them: each
// setting is skipped with the failure's words, and no cookie, from a push or
// from Explore's whole jar, signs one in.
it.effect(
  "a site whose sign-in takes a token skips every sign-in setting and push, and no cookie signs it in",
  () =>
    Effect.gen(function* () {
      const { signIns, push, pushSet, set: settings } = yield* setup;
      const skip = (p: ReadonlyArray<string | number>, code: string, params?: object) => ({
        code,
        path: p,
        ...(params === undefined ? {} : { params }),
      });
      for (const [site, domain] of [
        ["pixiv", ".pixiv.net"],
        ["tumblr", ".tumblr.com"],
        ["bluesky", ".bsky.app"],
      ] as const) {
        const cookie = { name: "session", value: "v", domain, path: "/" };
        const written = yield* signIns.write(
          site,
          { mode: "browser", use: "always" },
          undefined,
          false,
          skip,
          true,
        );
        const refused = (field: string) => ({
          code: "token_sign_in_not_supported_yet",
          path: ["patch", field],
          params: { site },
        });
        expect(written.skipped).toEqual([refused("mode"), refused("use")]);
        expect((yield* push(site, "explore", [cookie])).skipped).toEqual([refused("push")]);
        yield* pushSet({}, "explore", [cookie]);
        expect((yield* signIns.credential(site))._tag).toBe("none");
        // Its record offers no way in and no mode to pick.
        expect(yield* signIns.record(site)).toMatchObject({ actions: [], modes: [] });
        // Not even with every site set to use the sign-in always, which would wait for one.
        settings.use = "always";
        expect(yield* signIns.useOf(site)).toBe("needed");
        settings.use = "needed";
      }
      settings.use = "always";
      expect(yield* signIns.useOf("youtube")).toBe("always");
    }),
);

it.effect(
  "removing a sign-in or turning its own mode Off keeps Explore's pushes from bringing it back: its record shows and publishes the clear, and each push skips it cleared_here with exactly the site's cookies it refused until one carries none of them",
  () =>
    Effect.gen(function* () {
      const { signIns, push, pushSet, publishes } = yield* setup;
      const insta = cookie("sessionid", ".instagram.com");
      const feed = { ...cookie("PREF", "m.youtube.com"), path: "/feed" };
      const jar = [yt("SID", "y"), feed, insta];
      yield* pushSet({}, "explore", jar);
      yield* signIns.remove("youtube", false);
      expect(yield* signIns.record("youtube")).toMatchObject({
        state: "none",
        clearing: ["explore"],
      });
      // Explore hasn't cleared it yet: its cookies aren't kept, and the skip
      // names each by name, domain and path, the other site's left alone.
      expect((yield* pushSet({}, "explore", jar)).skipped).toEqual([
        {
          code: "cleared_here",
          path: ["patch", "push"],
          params: {
            site: "youtube",
            cookies: [
              { name: "SID", domain: ".youtube.com", path: "/" },
              { name: "PREF", domain: "m.youtube.com", path: "/feed" },
            ],
          },
        },
      ]);
      expect((yield* signIns.credential("youtube"))._tag).toBe("none");
      expect(sourceOf(yield* signIns.credential("instagram"))).toBe("explore");
      // A one-site push is skipped the same way.
      expect((yield* push("youtube", "explore", [yt("SID", "y")])).skipped).toMatchObject([
        {
          code: "cleared_here",
          params: {
            site: "youtube",
            cookies: [{ name: "SID", domain: ".youtube.com", path: "/" }],
          },
        },
      ]);
      // Explore cleared it: the clear ends, and the record says so.
      let skipped: ReadonlyArray<object> = [];
      expect(
        yield* publishes(
          Effect.map(pushSet({}, "explore", [insta]), (r) => void (skipped = r.skipped)),
        ),
      ).toEqual(["signin:youtube"]);
      expect(skipped).toEqual([]);
      expect((yield* signIns.record("youtube"))["clearing"]).toBeUndefined();
      // Signed in there again, it is kept as any other.
      yield* pushSet({}, "explore", jar);
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("explore");
      // Its own mode Off clears it the same way.
      yield* signIns.write("instagram", { mode: "off" }, undefined, false, () => ({}), true);
      expect((yield* signIns.record("instagram"))["clearing"]).toEqual(["explore"]);
      expect((yield* pushSet({}, "explore", jar)).skipped).toMatchObject([
        { code: "cleared_here", params: { site: "instagram" } },
      ]);
      // A clear is published where the sign-in's state stays as it was.
      yield* signIns.write("youtube", { mode: "file" }, undefined, false, () => ({}), true);
      expect(yield* publishes(signIns.remove("youtube", false))).toEqual(["signin:youtube"]);
    }),
);

// A data folder of 1.2.0, which only freed what it deleted: a site's cookies
// since, some in pages another table's rows took, and in a copy.
const from120 = async (dir: string) => {
  const file = path.join(dir, "arroxy.db");
  fs.copyFileSync(path.join(import.meta.dirname, "captured/databases/1.2.0.db"), file);
  fs.mkdirSync(path.join(dir, "backups"));
  const old = new DatabaseSync(file);
  const jar = (value: string) => JSON.stringify([yt("SID", value)]);
  old.exec(`PRAGMA secure_delete = OFF;
    INSERT INTO signins_pushed VALUES ('explore', '${jar("LEAVES-in-its-page")}', NULL, 1);
    UPDATE signins_pushed SET cookies = '${jar("LEAVES-in-free-pages".repeat(20_000))}';
    UPDATE signins_pushed SET cookies = '${jar("LEAVES-as-well")}';
    CREATE TABLE since (x);
    INSERT INTO since WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n
      WHERE i < 60) SELECT hex(zeroblob(1200)) FROM n;`);
  await backup(old, path.join(dir, "backups", "arroxy-schema-9.db"));
  old.exec("DELETE FROM signins_pushed");
  old.close();
};
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
it.live.each(["here", "in Explore", "by a Stop in the browser", "by another browser's"])(
  "a sign-in that goes %s leaves a site's cookies nowhere in the data folder, those an earlier version left and its copies' included, and keeps every other site's",
  (where) =>
    Effect.gen(function* () {
      const { dir, signIns, pushSet, erased } = yield* setupOn(from120);
      const insta = { ...cookie("sessionid", ".instagram.com"), value: "STAYS" };
      const visitor = yt("VISITOR_INFO1_LIVE", "STAYS");
      const inBrowser = where.startsWith("by");
      const fromBrowser = extensionOf(signIns);
      if (inBrowser) {
        yield* pushSet({}, "explore", [insta]);
        // What the update owed is done, so only what goes now has the copy cleaned.
        yield* erased;
        yield* fromBrowser(HOME, [yt("SID", "LEAVES-now")], pressed);
        // A copy made with it in, as before an update.
        const now = new DatabaseSync(path.join(dir, "arroxy.db"));
        yield* Effect.promise(() => backup(now, path.join(dir, "backups", "arroxy-schema-99.db")));
        now.close();
      } else yield* pushSet({}, "explore", [yt("SID", "LEAVES-now"), visitor, insta]);
      const holding = (word: string) =>
        fs
          .readdirSync(dir, { recursive: true, encoding: "utf8" })
          .filter((f) => fs.statSync(path.join(dir, f)).isFile())
          .filter((f) => fs.readFileSync(path.join(dir, f)).includes(word));
      yield* where === "here"
        ? signIns.remove("youtube", false)
        : where === "in Explore"
          ? pushSet({}, "explore", [visitor, insta])
          : where === "by a Stop in the browser"
            ? fromBrowser(HOME, [], stop)
            : fromBrowser(WORK, [yt("SID", "another")], pressed);
      yield* erased;
      expect(holding("LEAVES")).toEqual([]);
      expect(holding("STAYS")).toContain("arroxy.db");
      expect(sourceOf(yield* signIns.credential("instagram"))).toBe("explore");
    }),
);

it.effect(
  "what old Arroxy's Explore left names each site it was signed in to, as standing, ended or yours here, never one only visited, and Explore keeps the accounts it holds here",
  () =>
    Effect.gen(function* () {
      const { signIns, pushSet, set } = yield* setup;
      yield* TestClock.setTime(1_000_000);
      const cookie = (domain: string, name: string, expires = 2_000) => ({ domain, name, expires });
      expect(yield* signIns.fromOldExplore([])).toEqual({ sites: [], others: false });
      const left = [
        cookie(".youtube.com", "SID"),
        cookie(".google.com", "NID"),
        cookie(".instagram.com", "sessionid", 900),
        // Reddit was visited, never signed in to.
        cookie(".reddit.com", "loid"),
      ];
      const found = yield* signIns.fromOldExplore(left);
      expect(new Set(found.sites)).toEqual(
        new Set([
          { site: "youtube", state: "brings" },
          { site: "instagram", state: "ended" },
        ]),
      );
      // Only a site whose sign-in Arroxy can't tell may hold another: not a
      // visit to one it knows, nor Google, whose account is YouTube's.
      expect(found.others).toBe(false);
      const forum = [...left, cookie(".forum.test", "sid")];
      expect((yield* signIns.fromOldExplore(forum)).others).toBe(true);
      expect(yield* signIns.exploreKeeps).toEqual([]);

      // Signed in to Google here, which is YouTube's account before YouTube is opened.
      yield* pushSet({}, "explore", [{ ...yt("SID", "invented"), domain: ".google.com" }]);
      expect((yield* signIns.fromOldExplore(left)).sites).toContainEqual({
        site: "youtube",
        state: "kept_yours",
      });
      expect(yield* signIns.exploreKeeps).toEqual(
        expect.arrayContaining(["youtube.com", "google.com"]),
      );
      // Which is no session at YouTube itself.
      expect(yield* signIns.exploreHolds).not.toContain("youtube");

      // Signed in here since, even while the site reads another source.
      yield* pushSet({}, "explore", [yt("SID", "invented")]);
      set.mode = "file";
      expect((yield* signIns.fromOldExplore(left)).sites).toContainEqual({
        site: "youtube",
        state: "kept_yours",
      });
      const keeps = yield* signIns.exploreKeeps;
      expect(keeps).toEqual(expect.arrayContaining(["youtube.com", "google.com"]));
      expect(keeps).not.toContain("instagram.com");
    }),
);
