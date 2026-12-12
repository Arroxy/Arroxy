import * as fs from "node:fs";
import { fixtureSites } from "@arroxy/engine-fixture/fixture";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Clock, Deferred, Effect, Exit, Fiber, Option, References, Stream } from "effect";
import { TestClock } from "effect/testing";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { SignInMode } from "@arroxy/contract/values";
import { openDatabase } from "../src/db.ts";
import { type Change, isBehind, type Logged, makeHub } from "../src/hub.ts";
import {
  type BrowserRead,
  type BrowserSetting,
  type Cookie,
  cookiesTxt,
  type Credential,
  keyOf,
  makeSignIns,
  type Mode,
  requestsAs,
} from "../src/signins.ts";
import { makeFiles, Offline } from "../src/files.ts";
import type { BrowserProfile } from "@arroxy/engine-ytdlp/ytdlp";
import { rules } from "./rules.ts";

// Sign-ins over a temp data folder, on settings the test sets, with a
// browser whose read the test sets.  `make` starts another over the same
// database, as the next daemon would.
const setup = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-signins-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const set: {
    mode?: Mode;
    use?: "needed" | "better" | "always";
    cookiesFile?: string;
    browser?: BrowserSetting;
    browserRevision?: number;
  } = {};
  // `reads`: how many times the browser was read.
  const browser: { read: BrowserRead; reads: number } = {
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
  const make = makeSignIns({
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
    // A file in `quiet` is on a drive that doesn't answer.
    files: makeFiles((p, call) =>
      quiet.has(p)
        ? Effect.fail(new Offline({ path: p }))
        : Effect.tryPromise({ try: () => call(() => {}), catch: (e) => e }),
    ),
    sites: rules.signInSites,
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
      }),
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
    keys,
    emitted,
    published,
    publishes,
    hub,
    holdLog,
    osReports,
    quiet,
    signIns,
    make,
    push,
    pushSet,
  };
});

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

it.effect(
  "auto takes Explore's sign-in first, then the file's, never the browser's; a mode picks one source or none",
  () =>
    Effect.gen(function* () {
      const { dir, set, browser, signIns, push } = yield* setup;
      set.browser = { name: "firefox" };
      browser.read = {
        _tag: "read",
        text: cookiesTxt([
          yt("SID", "from-browser"),
          { ...yt("fixture_session", "v"), domain: ".fixture.test" },
        ]),
      };
      const state = Effect.map(signIns.credential("youtube"), sourceOf);
      // A browser with a sign-in is never auto's.
      expect(yield* state).toBe("none");
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      set.cookiesFile = file;
      expect(yield* state).toBe("file");
      yield* push("youtube", "explore", [yt("SID", "from-explore")]);
      expect(yield* state).toBe("explore");
      // Signing out of Explore falls back to the file at once.
      yield* push("youtube", "explore", []);
      expect(yield* state).toBe("file");
      // Each site's mode, else the setting, picks one source.
      set.mode = "browser";
      expect(yield* state).toBe("browser");
      yield* signIns.write("youtube", { mode: "file" }, undefined, false, () => ({}), true);
      expect(yield* state).toBe("file");
      yield* signIns.write("youtube", { mode: "off" }, undefined, false, () => ({}), true);
      expect(yield* state).toBe("none");
      // Another site keeps the setting's.
      expect(sourceOf(yield* signIns.credential("fixture"))).toBe("browser");
    }),
);

// A sign-in's fix follows where the site's sign-in comes from: the
// source of its working or expired sign-in, else the one its mode reads.
it.effect(
  "the source a sign-in fix follows is that of the site's working or expired sign-in, else the one its mode reads first",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns, push } = yield* setup;
      const from = signIns.fixSourceOf("youtube");
      expect(yield* from).toEqual({ _tag: "explore" });
      // A mode reading the browser, before and after one is picked.
      set.mode = "browser";
      expect(yield* from).toEqual({ _tag: "browser" });
      set.browser = { name: "firefox", profile: "Work" };
      expect(yield* from).toEqual({ _tag: "browser", browser: "firefox", profile: "Work" });
      // Auto with only a file's sign-in: the file's.
      set.mode = "auto";
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      set.cookiesFile = file;
      yield* signIns.settingsChanged;
      expect(yield* from).toEqual({ _tag: "file" });
      // Explore's, once it signs in.
      yield* push("youtube", "explore", [yt("SID", "from-explore")]);
      expect(yield* from).toEqual({ _tag: "explore" });
      // An expired sign-in keeps its source, though auto would try Explore first.
      yield* push("youtube", "explore", []);
      const credential = yield* signIns.credential("youtube");
      if (credential._tag !== "signed_in") throw new Error("the file's sign-in should work");
      yield* signIns.expire(credential.credential);
      expect(yield* from).toEqual({ _tag: "file" });
    }),
);

// Explore's Clear and its cookie list's Remove only change Explore's session:
// the core's copy follows by the push of the whole jar that replaces it.
it.effect("Explore's push of a jar with its cookies removed takes them from the core's copy", () =>
  Effect.gen(function* () {
    const { signIns, pushSet } = yield* setup;
    yield* pushSet({}, "explore", [yt("SID", "v")]);
    expect(sourceOf(yield* signIns.credential("youtube"))).toBe("explore");
    yield* pushSet({}, "explore", []);
    expect((yield* signIns.credential("youtube"))._tag).not.toBe("signed_in");
  }),
);

// A visit alone sets cookies on every visitor; only a site's session
// cookie says a person signed in there.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { site: "reddit", domain: ".reddit.com", visitor: "loid", session: "reddit_session" },
  { site: "deviantart", domain: ".deviantart.com", visitor: "__cf_bm", session: "auth_secure" },
  { site: "imgur", domain: ".imgur.com", visitor: "__cf_bm", session: "accesstoken" },
])("a visit's cookies alone don't sign $site in, its session cookie does", (t) =>
  Effect.gen(function* () {
    const { signIns, push } = yield* setup;
    const at = (name: string) => ({ name, value: "v", domain: t.domain, path: "/" });
    yield* push(t.site, "explore", [at(t.visitor)]);
    expect((yield* signIns.credential(t.site))._tag).toBe("none");
    yield* push(t.site, "explore", [at(t.visitor), at(t.session)]);
    expect(sourceOf(yield* signIns.credential(t.site))).toBe("explore");
  }),
);

it.effect(
  "a site's signed-out cookies stay expired, across a restart, until the source has others",
  () =>
    Effect.gen(function* () {
      const { signIns, make, push, keys } = yield* setup;
      yield* push("youtube", "explore", [yt("SID", "old")]);
      const before = yield* signIns.credential("youtube");
      if (before._tag !== "signed_in") return expect.unreachable();
      yield* signIns.expire(before.credential);
      expect(yield* signIns.credential("youtube")).toEqual({
        _tag: "expired",
        source: "explore",
      });
      const next = yield* make;
      expect((yield* next.credential("youtube"))._tag).toBe("expired");
      keys.length = 0;
      yield* push("youtube", "explore", [yt("SID", "new")]);
      expect(sourceOf(yield* next.credential("youtube"))).toBe("explore");
      // "Site signed in": the steps waiting for it wake.
      expect(keys).toContain(keyOf("youtube"));
    }),
);

// Bug: an expired sign-in was marked by the hash of its cookies still
// unexpired, so when one of them expired, time alone made it look new: it
// came back signed in and woke its steps, which went out with dead cookies.
it.effect("an expired sign-in stays expired when one of its cookies expires", () =>
  Effect.gen(function* () {
    const { signIns, push, keys } = yield* setup;
    yield* push("youtube", "explore", [
      yt("SID", "v"),
      { ...yt("__cf_bm", "short"), expires: "1970-01-01T00:30:00Z" },
    ]);
    const st = yield* signIns.credential("youtube");
    if (st._tag !== "signed_in") return expect.unreachable();
    yield* signIns.expire(st.credential);
    keys.length = 0;
    yield* TestClock.adjust("1 hour");
    expect(yield* signIns.credential("youtube")).toMatchObject({ _tag: "expired" });
    expect(keys).not.toContain(keyOf("youtube"));
  }),
);

it.effect(
  "a cookies.txt cookie's include-subdomains column decides whether the copy a run gets sends it to subdomains",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns } = yield* setup;
      const file = path.join(dir, "cookies.txt");
      // Hand-written in Netscape's format, whose second column says whether
      // subdomains get the cookie; some exporters write a domain cookie
      // with no leading dot.
      fs.writeFileSync(
        file,
        [
          "# Netscape HTTP Cookie File",
          "youtube.com\tTRUE\t/\tTRUE\t0\tSID\tv",
          "www.youtube.com\tFALSE\t/\tTRUE\t0\tHSID\tw",
          "",
        ].join("\n"),
      );
      set.cookiesFile = file;
      const state = yield* signIns.credential("youtube");
      if (state._tag !== "signed_in") return yield* Effect.die(state._tag);
      const lines = cookiesTxt(state.credential.cookies).split("\n");
      expect(lines).toContain(".youtube.com\tTRUE\t/\tTRUE\t0\tSID\tv");
      expect(lines).toContain("www.youtube.com\tFALSE\t/\tTRUE\t0\tHSID\tw");
    }),
);

it.effect(
  "a signed-in request carries the cookies a browser would send with it, and their user agent",
  () =>
    Effect.gen(function* () {
      // Hand-written, by RFC 6265's rules: a domain cookie goes to its
      // subdomains, a host-only one to its host alone, a cookie only under
      // its path, a secure one only over HTTPS; longer paths first.
      const cookie = (name: string, domain: string, extra: Partial<Cookie> = {}): Cookie => ({
        name,
        value: name.toUpperCase(),
        domain,
        path: "/",
        ...extra,
      });
      const credential: Credential = {
        site: "example",
        source: "file",
        hash: "",
        userAgent: "UA/1",
        cookies: [
          cookie("dom", ".example.org"),
          cookie("host", "example.org"),
          cookie("acct", ".example.org", { path: "/account" }),
          cookie("sec", ".example.org", { secure: true }),
        ],
      };
      const seen: Array<readonly [string | undefined, string | undefined]> = [];
      const client = requestsAs(credential)(
        HttpClient.make((req) =>
          Effect.sync(() => {
            seen.push([req.headers["cookie"], req.headers["user-agent"]]);
            return HttpClientResponse.fromWeb(req, new Response(""));
          }),
        ),
      );
      for (const url of [
        "https://example.org/",
        "https://www.example.org/account/x",
        "http://example.org/account",
        "https://example.org/accounts",
        "https://WWW.Example.ORG/",
        "https://notexample.org/",
      ])
        yield* client.execute(HttpClientRequest.get(url)).pipe(Effect.orDie);
      expect(seen).toEqual([
        ["dom=DOM; host=HOST; sec=SEC", "UA/1"],
        ["acct=ACCT; dom=DOM; sec=SEC", "UA/1"],
        ["acct=ACCT; dom=DOM; host=HOST", "UA/1"],
        ["dom=DOM; host=HOST; sec=SEC", "UA/1"],
        ["dom=DOM; sec=SEC", "UA/1"],
        [undefined, "UA/1"],
      ]);
    }),
);

it.effect("a renewed cookies.txt signs its site in again by itself", () =>
  Effect.gen(function* () {
    const { dir, set, signIns, emitted, osReports } = yield* setup;
    const file = path.join(dir, "cookies.txt");
    fs.writeFileSync(file, cookiesTxt([]));
    set.cookiesFile = file;
    expect((yield* signIns.credential("youtube"))._tag).toBe("none");
    // Renewed as a cron job does: a new file renamed into place.
    fs.writeFileSync(`${file}.new`, cookiesTxt([yt("SID", "renewed")]));
    fs.renameSync(`${file}.new`, file);
    osReports(file);
    yield* emitted(keyOf("youtube"));
    expect(sourceOf(yield* signIns.credential("youtube"))).toBe("file");
  }),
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

// A look moves what every record reads before it logs each site it moved,
// so each sign-in reads as changing while it runs: a watch resumed then
// counts a site the look moved and hadn't logged as one its client may hold.
it.effect("a watch resumed during a look holds a sign-in the look moved and logs after", () =>
  Effect.gen(function* () {
    const { dir, set, signIns, hub, holdLog } = yield* setup;
    const file = path.join(dir, "cookies.txt");
    fs.writeFileSync(
      file,
      cookiesTxt([
        { name: "sessionid", value: "a", domain: ".instagram.com", path: "/" },
        yt("SID", "b"),
      ]),
    );
    set.cookiesFile = file;
    const from = hub.current();
    // The look logs Instagram before YouTube.
    const g = yield* holdLog((c) => c.type === "signin" && c.key === "instagram");
    const look = yield* Effect.forkChild(signIns.settingsChanged);
    yield* Deferred.await(g.entered);
    expect((yield* signIns.record("youtube"))["state"]).toBe("signed_in");
    expect(hub.changingNow().keys).not.toContain("signin:youtube");
    // A watch of the sign-ins not signed in, resumed now.
    const members = Effect.map(
      Effect.forEach(rules.signInSites, (s) => signIns.record(s)),
      (rs) => new Set(rs.filter((r) => r["state"] === "none").map((r) => r["ref"]["site"])),
    );
    const r = yield* hub.resume(from, members);
    yield* Deferred.succeed(g.go, undefined);
    yield* Fiber.join(look);
    const youtube = Option.getOrThrow(
      yield* Stream.runHead(
        r.events.pipe(
          Stream.flattenIterable,
          Stream.filter((e) => !isBehind(e) && e.change.key === "youtube"),
        ),
      ),
    ) as Logged;
    expect(r.held(youtube)).toBe(true);
  }).pipe(Effect.scoped),
);

it.effect(
  "a sign-in's record shows its state in words naming its site, its source and hosts but never its cookies, every mode its site may pick from auto to off, and why the browser can't be read",
  () =>
    Effect.gen(function* () {
      const { set, browser, signIns, push } = yield* setup;
      yield* push("youtube", "explore", [yt("SID", "s3cret-value")]);
      const rec = yield* signIns.record("youtube");
      // Clients list these as they come, so every value the contract
      // takes for a site's mode is there, the local browser included, with
      // auto first and Never last.
      const modes = (rec as { modes: ReadonlyArray<string> }).modes;
      expect([...modes].sort()).toEqual([...SignInMode.strict.literals].sort());
      expect([modes[0], modes.at(-1)]).toEqual(["auto", "off"]);
      expect(rec).toMatchObject({
        ref: { _tag: "signin", site: "youtube" },
        message: "Signed in to YouTube",
        state: "signed_in",
        source: "explore",
        hosts: expect.arrayContaining(["youtube.com"]),
        notices: [],
      });
      expect(JSON.stringify(rec)).not.toContain("s3cret-value");
      set.mode = "browser";
      set.browser = { name: "chrome" };
      browser.read = { _tag: "unreadable", reason: "app-bound encryption" };
      yield* signIns.settingsChanged;
      expect(yield* signIns.record("youtube")).toMatchObject({
        message: "Not signed in to YouTube",
        state: "none",
        notices: [
          {
            code: "browser_unreadable",
            params: { browser: "chrome", reason: "app-bound encryption" },
          },
        ],
      });
    }),
);

it.effect(
  "a read of a sign-in's record shows what the last look raised, wakes no step and publishes nothing; a stale browser is read again behind it, at most once a minute",
  () =>
    Effect.gen(function* () {
      const { dir, set, browser, signIns, keys, emitted, published, hub } = yield* setup;
      set.mode = "browser";
      set.browser = { name: "firefox" };
      browser.read = { _tag: "read", text: cookiesTxt([yt("SID", "in-browser")]) };
      // Never read yet: the record shows what is known, and the read it
      // starts signs the site in and publishes the record.
      const before = hub.current();
      expect(yield* signIns.record("youtube")).toMatchObject({ state: "none" });
      yield* emitted(keyOf("youtube"));
      yield* published(before);
      expect(browser.reads).toBe(1);
      const quiet = { seq: hub.current(), keys: keys.length };
      expect(yield* signIns.record("youtube")).toMatchObject({ state: "signed_in" });
      expect({ seq: hub.current(), keys: keys.length, reads: browser.reads }).toEqual({
        ...quiet,
        reads: 1,
      });
      // A change no look has seen yet doesn't show in the read, which
      // raises nothing: a record shows what was raised.
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      set.cookiesFile = file;
      set.mode = "file";
      expect(yield* signIns.record("youtube")).toMatchObject({ state: "none" });
      expect({ seq: hub.current(), keys: keys.length }).toEqual(quiet);
      set.mode = "browser";
      delete set.cookiesFile;
      // A minute on, signed out in the browser: the next read shows the
      // last read, and the one it starts publishes the change.
      yield* TestClock.adjust("1 minute");
      browser.read = { _tag: "read", text: cookiesTxt([]) };
      expect(yield* signIns.record("youtube")).toMatchObject({ state: "signed_in" });
      yield* published(quiet.seq);
      expect(browser.reads).toBe(2);
      expect(yield* signIns.record("youtube")).toMatchObject({ state: "none" });
    }),
);

it.effect("a cookies.txt file set as the core starts shows in its records from the start", () =>
  Effect.gen(function* () {
    const { dir, set, make } = yield* setup;
    const file = path.join(dir, "cookies.txt");
    fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
    set.cookiesFile = file;
    set.mode = "file";
    const next = yield* make;
    expect(yield* next.record("youtube")).toMatchObject({ state: "signed_in", source: "file" });
  }),
);

it.effect(
  "a browser that can't be read is asked again only once its failed read is a minute old",
  () =>
    Effect.gen(function* () {
      const { set, browser, signIns } = yield* setup;
      set.mode = "browser";
      set.browser = { name: "chrome" };
      browser.read = { _tag: "unreadable", reason: "app-bound encryption" };
      yield* signIns.credential("youtube");
      yield* signIns.credential("youtube");
      expect(browser.reads).toBe(1);
      yield* TestClock.adjust("1 minute");
      yield* signIns.credential("youtube");
      expect(browser.reads).toBe(2);
    }),
);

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

it.effect(
  "a browser read that kept some cookies and couldn't decrypt the rest signs in each site its kept cookies sign in, with no notice there, and shows browser_unreadable with its reason on the others, one notice while the reason stays",
  () =>
    Effect.gen(function* () {
      const { set, browser, signIns } = yield* setup;
      set.mode = "browser";
      set.browser = { name: "chrome" };
      const reason = "the system's keyring gave no key for some of its cookies";
      browser.read = {
        _tag: "read",
        text: cookiesTxt([yt("SID", "kept")]),
        undecrypted: reason,
      };
      yield* signIns.settingsChanged;
      expect(yield* signIns.record("youtube")).toMatchObject({
        state: "signed_in",
        source: "browser",
        notices: [],
      });
      const other = yield* signIns.record("fixture");
      expect(other).toMatchObject({
        state: "none",
        notices: [{ code: "browser_unreadable", params: { browser: "chrome", reason } }],
      });
      // Read again a minute on, the same reason: the same notice.
      yield* TestClock.adjust("1 minute");
      yield* signIns.credential("fixture");
      expect(browser.reads).toBe(2);
      expect((yield* signIns.record("fixture")).notices).toEqual(other.notices);
    }),
);

it.effect(
  "a Chrome-family browser yt-dlp can't read on Windows is browser_locked naming it, offering Sign in, each Firefox profile found, picked with the browser setting's revision, a cookies.txt file to pick while none is set and else the one set, and Dismiss; any other failed read is browser_unreadable",
  () =>
    Effect.gen(function* () {
      const youtube = { _tag: "signin", site: "youtube" };
      const skip = (p: ReadonlyArray<string | number>, code: string) => ({ code, path: p });
      // The reasons are yt-dlp's two (cookies.py), which the yt-dlp adapter
      // marks `locked`, with the Firefox profiles yt-dlp would find:
      // app-bound encryption, and the store held open.  A cookies.txt file
      // is picked into the setting while it is unset, else used as set.
      // Each browser with the error measured on it in Windows 11:
      // Chrome closed, and Edge, which stays running once its window closes.
      const cookiesFile = path.join(os.tmpdir(), "cookies.txt");
      const firefox: ReadonlyArray<BrowserProfile> = [
        { browser: "firefox", profile: "abc.default-release", label: "default-release" },
        { browser: "firefox", profile: "xyz.work", label: "Work" },
      ];
      for (const [browserId, name, reason, found, file] of [
        [
          "chrome",
          "Chrome",
          "Failed to decrypt with DPAPI. See  https://github.com/yt-dlp/yt-dlp/issues/10927  for more info",
          firefox,
          undefined,
        ],
        [
          "edge",
          "Microsoft Edge",
          "Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271  for more info",
          [],
          cookiesFile,
        ],
      ] as const)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { set, browser, signIns } = yield* setup;
            set.mode = "browser";
            set.browser = { name: browserId };
            set.browserRevision = 4;
            if (file !== undefined) set.cookiesFile = file;
            browser.read = { _tag: "unreadable", reason, locked: { firefox: found } };
            yield* signIns.settingsChanged;
            const rec = yield* signIns.record("youtube");
            const notices = rec.notices as ReadonlyArray<{
              id: string;
              params: unknown;
              actions: ReadonlyArray<unknown>;
            }>;
            expect(notices).toMatchObject([
              {
                code: "browser_locked",
                message: `Arroxy can't read ${name}'s sign-ins on Windows`,
                cause: "sign_in",
              },
            ]);
            // yt-dlp's words aren't the user's: the notice names the browser
            // alone, by its id; the message words it as its maker writes it.
            expect(notices[0]!.params).toEqual({ browser: browserId });
            const id = notices[0]!.id;
            expect(notices[0]!.actions).toEqual([
              // Sign in opens YouTube's sign-in page in Explore.
              {
                code: "sign_in",
                params: {
                  site: "youtube",
                  page: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
                  source: { _tag: "explore" },
                },
                message: expect.any(String),
              },
              ...found.map(({ profile, label }) => ({
                code: "use_browser_profile",
                params: { browser: "firefox", profile, label },
                message: `Use Firefox's sign-ins from ${label}`,
                call: {
                  _tag: "edit",
                  batch: [
                    {
                      ref: { _tag: "setting", key: "browser" },
                      revision: "4",
                      patch: { value: { name: "firefox", profile } },
                    },
                  ],
                },
              })),
              file === undefined
                ? {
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
                  }
                : {
                    code: "use_cookies_file",
                    message: "Use your cookies.txt file",
                    call: { _tag: "edit", batch: [{ ref: youtube, patch: { mode: "file" } }] },
                  },
              {
                code: "dismiss",
                message: "Dismiss",
                call: { _tag: "edit", batch: [{ ref: youtube, patch: { dismiss: [id] } }] },
              },
            ]);
            expect(
              yield* signIns.write("youtube", { dismiss: [id] }, undefined, false, skip, true),
            ).toMatchObject({ outcome: "changed", changed: [["dismiss"]] });
            expect((yield* signIns.record("youtube")).notices).toEqual([]);
          }),
        );
      // Any other failure is told as yt-dlp said it, as before.
      const { set, browser, signIns } = yield* setup;
      set.mode = "browser";
      set.browser = { name: "chrome" };
      browser.read = {
        _tag: "unreadable",
        reason: "could not find chrome cookies database in 'C:\\Users\\jo\\AppData\\Local'",
      };
      yield* signIns.settingsChanged;
      expect((yield* signIns.record("youtube")).notices).toMatchObject([
        {
          code: "browser_unreadable",
          params: { browser: "chrome", reason: browser.read.reason },
          actions: [{ code: "dismiss" }],
        },
      ]);
    }),
);

// A client offers the browser profiles as a pick for the `browser`
// setting.  A browser tells no one a profile was made, so a read of the
// record looks again a minute on, never waiting on the look itself.
it.effect(
  "the browser setting's record offers each browser profile a look found, each picked with the setting's revision; a read a minute after the last look starts the next, and a look publishes the record only when what it found changed",
  () =>
    Effect.gen(function* () {
      const { profiles, hub, make } = yield* setup;
      const chrome: BrowserProfile = { browser: "chrome", profile: "Profile 1", label: "Work" };
      const safari: BrowserProfile = { browser: "safari" };
      // What the record offers once a look has ended, so nothing is pending.
      const picks = (revision: string, ...found: ReadonlyArray<BrowserProfile>) => ({
        actions: found.map((p) => ({
          ...(p.profile === undefined
            ? {
                code: "use_browser",
                params: { browser: p.browser },
                message: "Use Safari's sign-ins",
              }
            : {
                code: "use_browser_profile",
                params: { browser: p.browser, profile: p.profile, label: p.label },
                message: "Use Chrome's sign-ins from Work",
              }),
          call: {
            _tag: "edit",
            batch: [
              {
                ref: { _tag: "setting", key: "browser" },
                revision,
                patch: {
                  value: {
                    name: p.browser,
                    ...(p.profile === undefined ? {} : { profile: p.profile }),
                  },
                },
              },
            ],
          },
        })),
      });
      // The next publish of the browser setting's record after `from`.
      const browserPublished = (from: number) =>
        Effect.gen(function* () {
          const events = yield* hub.since(from);
          return yield* Stream.runHead(
            events!.pipe(
              Stream.filter(
                (e) => "change" in e && e.change.type === "setting" && e.change.key === "browser",
              ),
            ),
          );
        }).pipe(Effect.scoped);
      // The setup's own Sign-ins has looked, finding none.
      profiles.found = [chrome, safari];
      let from = hub.current();
      // As a core starts, it looks.
      const signIns = yield* make;
      yield* browserPublished(from);
      expect(yield* signIns.offered("browser", 3)).toEqual(picks("3", chrome, safari));
      expect(yield* signIns.offered("cookies_file", 3)).toEqual({ actions: [] });
      // Within the minute, a read shows the last look's and starts none.
      profiles.found = [safari];
      const looks = profiles.looks;
      yield* TestClock.adjust("59 seconds");
      expect(yield* signIns.offered("browser", 3)).toEqual(picks("3", chrome, safari));
      // A look the read forked would have run by now.
      yield* Effect.yieldNow;
      expect(profiles.looks).toBe(looks);
      // A minute on, a read starts the next look.
      yield* TestClock.adjust("1 second");
      from = hub.current();
      yield* signIns.offered("browser", 4);
      yield* browserPublished(from);
      expect(profiles.looks).toBe(looks + 1);
      expect(yield* signIns.offered("browser", 4)).toEqual(picks("4", safari));
      // A look that finds the same publishes nothing: the next publish is
      // the look after it, which found a change.
      from = hub.current();
      yield* TestClock.adjust("1 minute");
      const same = profiles.looked;
      yield* signIns.offered("browser", 4);
      yield* Deferred.await(same);
      profiles.found = [chrome];
      yield* TestClock.adjust("1 minute");
      yield* signIns.offered("browser", 4);
      yield* browserPublished(from);
      expect(yield* signIns.offered("browser", 4)).toEqual(picks("4", chrome));
      const events = yield* Stream.runCollect(
        Stream.take((yield* hub.since(from))!, hub.current() - from),
      ).pipe(Effect.scoped);
      expect(
        [...events].filter(
          (e) => "change" in e && e.change.type === "setting" && e.change.key === "browser",
        ),
      ).toHaveLength(1);
    }),
);

// Until the first look ends, no picks can't be told from none found,
// so the record says its offer is pending; a later look keeps the last
// answer, so it never does.
it.effect(
  "the browser setting's offer is pending until the core's first look at the browser profiles ends, which publishes the record even when it found none; a later look never makes it pending",
  () =>
    Effect.gen(function* () {
      const { profiles, hub, make } = yield* setup;
      // The next publish of the browser setting's record after `from`.
      const browserPublished = (from: number) =>
        Effect.gen(function* () {
          const events = yield* hub.since(from);
          return yield* Stream.runHead(
            events!.pipe(
              Stream.filter(
                (e) => "change" in e && e.change.type === "setting" && e.change.key === "browser",
              ),
            ),
          );
        }).pipe(Effect.scoped);
      // The setup's own Sign-ins has looked, finding none; a new one's
      // first look hangs, finding none too.
      const first = yield* Deferred.make<void>();
      profiles.hold = first;
      const looking = profiles.looked;
      const signIns = yield* make;
      yield* Deferred.await(looking);
      expect(yield* signIns.offered("browser", 1)).toEqual({ actions: [], pending: true });
      expect(yield* signIns.offered("cookies_file", 1)).toEqual({ actions: [] });
      const from = hub.current();
      delete profiles.hold;
      yield* Deferred.succeed(first, undefined);
      yield* browserPublished(from);
      expect(yield* signIns.offered("browser", 1)).toEqual({ actions: [] });
      // A minute on, a read starts the next look, which hangs: the record
      // keeps the last answer and isn't pending.
      const next = yield* Deferred.make<void>();
      profiles.hold = next;
      yield* TestClock.adjust("1 minute");
      const hanging = profiles.looked;
      yield* signIns.offered("browser", 1);
      yield* Deferred.await(hanging);
      expect(yield* signIns.offered("browser", 1)).toEqual({ actions: [] });
      delete profiles.hold;
      yield* Deferred.succeed(next, undefined);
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
// Flatseal and as `flatpak override`, and offers Explore and a cookies.txt
// file beside it, as it does for a browser it shares that still fails.
// The shares are hand-written, modeled on what the sandbox as shipped
// lacks for Firefox and for Chrome on GNOME; the reasons on yt-dlp's
// cookies.py (2026.08.19).
it.effect(
  "inside the Flatpak, a browser read lacking a share is browser_not_shared, or browser_keyring_not_shared where the keyring is missing, naming the folders to share and the override that shares them; a browser it shares that still fails is browser_unreadable with yt-dlp's reason; each offers Sign in, a cookies.txt file and Dismiss",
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
            const notices = (yield* signIns.record("youtube")).notices as ReadonlyArray<{
              id: string;
              message: string;
              params: unknown;
              actions: ReadonlyArray<unknown>;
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
              {
                code: "dismiss",
                call: {
                  _tag: "edit",
                  batch: [{ ref: youtube, patch: { dismiss: [notices[0]!.id] } }],
                },
              },
            ]);
            expect(notices[0]!.actions).toHaveLength(3);
          }),
        );
    }),
);

// A browser that only visited YouTube holds its visitor cookies, which
// YouTube sets on every visit, and none of Google's session cookies
// (measured: a Chrome that opened youtube.com signed out held 7, which read
// as signed in).  Hand-written, the names modeled on Google's published
// list of YouTube's cookies; Sites' rule names the session's.
it.effect(
  "a source that holds only a site's visitor cookies, none of its session cookies, isn't signed in",
  () =>
    Effect.gen(function* () {
      const { dir, set, browser, signIns, pushSet } = yield* setup;
      const visitor = cookiesTxt([
        yt("VISITOR_INFO1_LIVE", "v"),
        yt("YSC", "y"),
        yt("PREF", "p"),
        yt("__Secure-ROLLOUT_TOKEN", "r"),
      ]);
      set.mode = "browser";
      set.browser = { name: "chrome" };
      browser.read = { _tag: "read", text: visitor };
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("none");
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, visitor);
      set.cookiesFile = file;
      set.mode = "file";
      yield* signIns.settingsChanged;
      expect(yield* signIns.record("youtube")).toMatchObject({
        state: "none",
        message: "Not signed in to YouTube",
      });
      // Automatic passes over a source with visitor cookies alone to the
      // next that holds the sign-in.
      fs.writeFileSync(file, cookiesTxt([yt("SID", "in-file")]));
      yield* pushSet({}, "explore", [yt("VISITOR_INFO1_LIVE", "v"), yt("YSC", "y")]);
      set.mode = "auto";
      yield* signIns.settingsChanged;
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("file");
    }),
);

it.effect(
  "one read of the browser answers every site for a minute, and signs in each site it holds",
  () =>
    Effect.gen(function* () {
      const { set, browser, signIns, keys } = yield* setup;
      set.mode = "browser";
      set.browser = { name: "firefox" };
      browser.read = {
        _tag: "read",
        text: cookiesTxt([
          yt("SID", "in-browser"),
          { ...yt("fixture_session", "v"), domain: ".fixture.test" },
        ]),
      };
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("browser");
      // The read for YouTube's attempt woke the steps waiting at the
      // fixture site too, and answers that site's own attempt.
      expect(keys).toContain(keyOf("fixture"));
      yield* TestClock.adjust("59 seconds");
      expect(sourceOf(yield* signIns.credential("fixture"))).toBe("browser");
      expect(browser.reads).toBe(1);
      yield* TestClock.adjust("1 second");
      yield* signIns.credential("fixture");
      expect(browser.reads).toBe(2);
    }),
);

it.effect(
  "a sign-in's record is published once whenever its state changes, an expiry and a mode edit included, and never when a look finds it as it was",
  () =>
    Effect.gen(function* () {
      const { signIns, push, publishes } = yield* setup;
      expect(yield* publishes(push("youtube", "explore", [yt("SID", "old")]))).toEqual([
        "signin:youtube",
      ]);
      // The same cookies again change nothing.
      expect(yield* publishes(push("youtube", "explore", [yt("SID", "old")]))).toEqual([]);
      const st = yield* signIns.credential("youtube");
      if (st._tag !== "signed_in") return expect.unreachable();
      expect(yield* publishes(signIns.credential("youtube"))).toEqual([]);
      expect(yield* publishes(signIns.expire(st.credential))).toEqual(["signin:youtube"]);
      expect(yield* publishes(push("youtube", "explore", [yt("SID", "new")]))).toEqual([
        "signin:youtube",
      ]);
      expect(yield* publishes(push("youtube", "explore", []))).toEqual(["signin:youtube"]);
      expect((yield* signIns.record("youtube")).state).toBe("none");
      yield* push("youtube", "explore", [yt("SID", "again")]);
      expect(
        yield* publishes(
          signIns.write("youtube", { mode: "off" }, undefined, false, () => ({}), true),
        ),
      ).toEqual(["signin:youtube"]);
    }),
);

// A download waiting for a site's sign-in while it was Off goes on by
// itself once the person turns it back on.
it.effect("turning a site's sign-in back on from Off wakes what waits for its sign-in", () =>
  Effect.gen(function* () {
    const { signIns, keys } = yield* setup;
    yield* signIns.write("youtube", { mode: "off" }, undefined, false, () => ({}), true);
    keys.length = 0;
    yield* signIns.write("youtube", { mode: "auto" }, undefined, false, () => ({}), true);
    expect(keys).toContain("signin:youtube");
  }),
);

it.effect(
  "a renewed cookies.txt its watcher missed signs its sites in within a minute, a site no rule names included",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns, emitted } = yield* setup;
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([]));
      set.cookiesFile = file;
      yield* signIns.settingsChanged;
      // A step at a site no rule names asked for its sign-in.
      expect((yield* signIns.credential("example.org"))._tag).toBe("none");
      fs.writeFileSync(
        file,
        cookiesTxt([
          yt("SID", "renewed"),
          { name: "sid", value: "v", domain: ".example.org", path: "/" },
        ]),
      );
      // No word from the watcher, as on a network mount.
      yield* TestClock.adjust("1 minute");
      yield* emitted(keyOf("youtube"));
      yield* emitted(keyOf("example.org"));
    }),
);

it.effect(
  "a pushed sign-in whose cookie expires changes its record as the expiry passes, and only once a look logs it: published, with that time as its change",
  () =>
    Effect.gen(function* () {
      const { signIns, push, published, hub } = yield* setup;
      // The clock starts at the epoch; this cookie lasts two minutes.
      yield* push("youtube", "explore", [{ ...yt("SID", "v"), expires: "1970-01-01T00:02:00Z" }]);
      expect(yield* signIns.record("youtube")).toMatchObject({ state: "signed_in" });
      const before = hub.current();
      // Read past the expiry before the look that logs it, as a clock fixed
      // there stands for: still signed in, so the record changes only with
      // a logged change, which a resumed watch can't miss.
      const later = 3 * 60 * 1000;
      const fixed: Clock.Clock = {
        currentTimeMillisUnsafe: () => later,
        currentTimeMillis: Effect.succeed(later),
        currentTimeNanosUnsafe: () => BigInt(later) * 1_000_000n,
        currentTimeNanos: Effect.succeed(BigInt(later) * 1_000_000n),
        monotonicTimeNanosUnsafe: () => BigInt(later) * 1_000_000n,
        monotonicTimeNanos: Effect.succeed(BigInt(later) * 1_000_000n),
        sleep: () => Effect.void,
      };
      expect(
        yield* signIns.record("youtube").pipe(Effect.provideService(Clock.Clock, fixed)),
      ).toMatchObject({ state: "signed_in" });
      expect(hub.current()).toBe(before);
      yield* TestClock.adjust("3 minutes");
      expect(hub.current()).toBeGreaterThan(before);
      expect(yield* published(before)).toMatchObject({
        value: { change: { type: "signin", key: "youtube" } },
      });
      expect(yield* signIns.record("youtube")).toMatchObject({
        state: "none",
        changed: "1970-01-01T00:02:00.000000Z",
      });
    }),
);

// A browser tells no one it changed, so a sign-in made there reaches
// a watch only if Sign-ins looks: each minute while a watch covering such a
// site is open, and never otherwise, since each read runs a tool and may
// raise the OS's key-store prompt.
it.effect(
  "while a watch covers a site whose sign-in reads the browser, the browser is read each minute and a sign-in made there is published",
  () =>
    Effect.gen(function* () {
      const { set, browser, signIns, keys, emitted } = yield* setup;
      set.mode = "browser";
      set.browser = { name: "firefox" };
      yield* signIns.settingsChanged;
      const reads = browser.reads;
      browser.read = { _tag: "read", text: cookiesTxt([yt("SID", "in-browser")]) };
      yield* TestClock.adjust("3 minutes");
      expect(browser.reads).toBe(reads);
      expect(keys).not.toContain(keyOf("youtube"));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* signIns.watching({ ids: ["youtube"] });
          yield* TestClock.adjust("1 minute");
          yield* emitted(keyOf("youtube"));
          // And again the next minute: a sign-in made anew there.
          keys.length = 0;
          browser.read = { _tag: "read", text: cookiesTxt([yt("SID", "anew")]) };
          yield* TestClock.adjust("1 minute");
          yield* emitted(keyOf("youtube"));
        }),
      );
      const after = browser.reads;
      yield* TestClock.adjust("3 minutes");
      expect(browser.reads).toBe(after);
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

it.effect(
  "a mode edit or a settings edit that brings a working sign-in wakes its steps at once",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns, keys } = yield* setup;
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      set.cookiesFile = file;
      yield* signIns.write("youtube", { mode: "off" }, undefined, false, () => ({}), true);
      keys.length = 0;
      yield* signIns.write("youtube", { mode: "file" }, undefined, false, () => ({}), true);
      expect(keys).toEqual([keyOf("youtube")]);
      // A file named by a settings edit: every site it signs in wakes, the
      // fixture site's siblings under its domain too, never YouTube, which
      // it no longer signs in.
      const other = path.join(dir, "other.txt");
      fs.writeFileSync(
        other,
        cookiesTxt([{ ...yt("fixture_session", "v"), domain: ".fixture.test" }]),
      );
      set.cookiesFile = other;
      set.mode = "file";
      keys.length = 0;
      yield* signIns.settingsChanged;
      expect([...keys].sort()).toEqual(fixtureSites.map((f) => keyOf(f.site)).sort());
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
const valuesOf = (s: { readonly _tag: string; readonly credential?: Credential }) =>
  s.credential?.cookies.map((c) => c.value).toSorted();

it.effect(
  "Explore's whole jar signs in every site its cookies are for, a parent domain's reaching the sites of its subdomains; the list shows the sites rules name and those a download asked for, never every domain in the jar",
  () =>
    Effect.gen(function* () {
      const { signIns, pushSet, keys } = yield* setup;
      // A step at example.org asked for its sign-in before Explore had one.
      expect((yield* signIns.credential("example.org"))._tag).toBe("none");
      yield* pushSet({}, "explore", [
        yt("SID", "y"),
        cookie("sid", ".example.org"),
        cookie("cart", "www.shop.test"),
        cookie("uid", ".ads.tracker.test"),
      ]);
      expect(keys).toContain(keyOf("example.org"));
      const listed = Effect.map(signIns.select({}), (rs) => rs.map((r) => r.ref.site));
      expect(yield* listed).toEqual(expect.arrayContaining(["youtube", "example.org"]));
      expect(yield* listed).not.toContain("shop.test");
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("explore");
      expect(valuesOf(yield* signIns.credential("example.org"))).toEqual(["sid-v"]);
      // A link from a subdomain no cookie names gets the parent's cookie.
      expect(valuesOf(yield* signIns.credential("blog.example.org"))).toEqual(["sid-v"]);
      expect(valuesOf(yield* signIns.credential("shop.test"))).toEqual(["cart-v"]);
      expect(yield* listed).toEqual(
        expect.arrayContaining(["youtube", "example.org", "blog.example.org", "shop.test"]),
      );
      expect(yield* listed).not.toContain("ads.tracker.test");
      // Still answered by its key, as every site is.
      expect(yield* signIns.record("ads.tracker.test")).toMatchObject({
        state: "signed_in",
        source: "explore",
      });
    }),
);

// Every list of sign-ins reads in one order: the rules' sites most popular
// first, then the sites only a sign-in or a download named.
it.effect("lists the sign-ins most popular site first, the ones a write named last", () =>
  Effect.gen(function* () {
    const { signIns, pushSet } = yield* setup;
    // A download at a site no rule names asks for its sign-in.
    yield* signIns.credential("example.org");
    yield* pushSet({}, "explore", [cookie("sid", ".example.org")]);
    const listed = (yield* signIns.select({})).map((r) => r.ref.site);
    expect(listed).toEqual([...rules.signInSites, "example.org"]);
    expect(listed[0]).toBe("youtube");
  }),
);

it.effect(
  "a push to a set of sign-ins replaces its source's cookies for the set's hosts alone, and a one-site push is the set of that site",
  () =>
    Effect.gen(function* () {
      const { signIns, push, pushSet } = yield* setup;
      const insta = cookie("sessionid", ".instagram.com");
      yield* pushSet({ ids: ["youtube", "instagram"] }, "explore", [yt("SID", "a"), insta]);
      // A cookie outside the set's hosts isn't kept.
      yield* pushSet({ ids: ["youtube"] }, "explore", [
        yt("SID", "b"),
        cookie("sid", ".example.org"),
      ]);
      expect(valuesOf(yield* signIns.credential("youtube"))).toEqual(["b"]);
      expect(valuesOf(yield* signIns.credential("instagram"))).toEqual(["sessionid-v"]);
      expect((yield* signIns.credential("example.org"))._tag).toBe("none");
      yield* push("instagram", "explore", []);
      expect((yield* signIns.credential("instagram"))._tag).toBe("none");
      expect(valuesOf(yield* signIns.credential("youtube"))).toEqual(["b"]);
    }),
);

it.effect(
  "a whole jar pushed again raises site signed in only for the sites whose cookies changed, and an identical one changes nothing",
  () =>
    Effect.gen(function* () {
      const { pushSet, keys, hub } = yield* setup;
      const jar = [yt("SID", "y"), cookie("sid", ".example.org")];
      yield* pushSet({}, "explore", jar);
      const before = { seq: hub.current(), keys: keys.length };
      yield* pushSet({}, "explore", jar);
      expect({ seq: hub.current(), keys: keys.length }).toEqual(before);
      yield* pushSet({}, "explore", [yt("SID", "rotated"), cookie("sid", ".example.org")]);
      expect(keys.slice(before.keys)).toEqual([keyOf("youtube")]);
    }),
);

// Sign in with another account sets new session cookies, which is
// what ends Explore's "Sign in to …" banner (its record's `changed`).
it.effect(
  "a sign-in changes when a value of its site's session cookies changes and when they go as it signs out, which leaves it not signed in, not when its other cookies rotate, and a site whose rule names none changes only with its state",
  () =>
    Effect.gen(function* () {
      const { signIns, pushSet } = yield* setup;
      const changed = Effect.gen(function* () {
        return {
          youtube: (yield* signIns.record("youtube")).changed,
          other: (yield* signIns.record("example.org")).changed,
        };
      });
      // A site no rule names is compared once a download has asked for it.
      yield* signIns.credential("example.org");
      yield* pushSet({}, "explore", [
        yt("SID", "a"),
        yt("__Secure-1PSIDTS", "1"),
        cookie("sid", ".example.org"),
      ]);
      const first = yield* changed;
      yield* TestClock.adjust("1 minute");
      yield* pushSet({}, "explore", [
        yt("SID", "a"),
        yt("__Secure-1PSIDTS", "2"),
        { ...cookie("sid", ".example.org"), value: "rotated" },
      ]);
      expect(yield* changed).toEqual(first);
      yield* TestClock.adjust("1 minute");
      yield* pushSet({}, "explore", [
        yt("SID", "b"),
        yt("__Secure-1PSIDTS", "2"),
        { ...cookie("sid", ".example.org"), value: "rotated" },
      ]);
      expect(yield* changed).toEqual({
        youtube: "1970-01-01T00:02:00.000000Z",
        other: first.other,
      });
      // Signed out on the page: the session cookie goes, others stay, and
      // what stays signs no one in.
      yield* TestClock.adjust("1 minute");
      yield* pushSet({}, "explore", [
        yt("__Secure-1PSIDTS", "3"),
        { ...cookie("sid", ".example.org"), value: "rotated" },
      ]);
      expect(yield* signIns.record("youtube")).toMatchObject({
        state: "none",
        changed: "1970-01-01T00:03:00.000000Z",
      });
    }),
);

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

// The cleared jar and its mark are one write: a removal that fails
// between them leaves Explore's cookies to clear again, never a cleared jar
// with no mark, which Explore's next push would fill back up.
it.effect("a removal that can't mark Explore's clear leaves its cookies as they were", () =>
  Effect.gen(function* () {
    const { signIns, pushSet, sql } = yield* setup;
    yield* pushSet({}, "explore", [yt("SID", "y")]);
    yield* sql`CREATE TRIGGER no_mark BEFORE INSERT ON signins_cleared
      BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END`;
    expect(Exit.isFailure(yield* Effect.exit(signIns.remove("youtube", false)))).toBe(true);
    expect(sourceOf(yield* signIns.credential("youtube"))).toBe("explore");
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

it.effect(
  "turning every sign-in Off clears nothing from Explore, which its next push files as before",
  () =>
    Effect.gen(function* () {
      const { set, signIns, pushSet } = yield* setup;
      yield* pushSet({}, "explore", [yt("SID", "y")]);
      set.mode = "off";
      yield* signIns.settingsChanged;
      expect((yield* pushSet({}, "explore", [yt("SID", "y")])).skipped).toEqual([]);
      set.mode = "auto";
      yield* signIns.settingsChanged;
      expect(sourceOf(yield* signIns.credential("youtube"))).toBe("explore");
    }),
);

it.effect(
  "a sign-in's record offers Sign in on the page its site's rule names, Sign in with another account once signed in, and Remove, marked as deleting, only while Explore signed it in",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns, push } = yield* setup;
      const offered = (site: string) =>
        Effect.map(signIns.record(site), (r) =>
          (
            r.actions as ReadonlyArray<{
              code: string;
              params?: object;
              call?: object;
              deletes?: true;
            }>
          ).map((a) => [a.code, a.params ?? a.call, ...(a.deletes ? ["deletes"] : [])]),
        );
      const login = "https://www.instagram.com/accounts/login/";
      expect(yield* offered("instagram")).toEqual([
        ["sign_in", { site: "instagram", page: login, source: { _tag: "explore" } }],
      ]);
      yield* push("instagram", "explore", [cookie("sessionid", ".instagram.com")]);
      expect(yield* offered("instagram")).toEqual([
        ["sign_in_other_account", { site: "instagram", page: login, source: { _tag: "explore" } }],
        [
          "remove",
          { _tag: "remove", batch: [{ ref: { _tag: "signin", site: "instagram" } }] },
          "deletes",
        ],
      ]);
      // Signed in by the cookies.txt file: nothing pushed to remove.
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([cookie("sid", ".example.org")]));
      set.cookiesFile = file;
      yield* signIns.settingsChanged;
      // Renewed in the file, so its way in names no page to open in Explore.
      expect(yield* offered("example.org")).toEqual([
        ["sign_in_other_account", { site: "example.org", source: { _tag: "file" } }],
      ]);
    }),
);

// Google's account spans its own hosts, so a person who signs in as another
// account in Explore starts from a jar without YouTube's and Google's
// cookies; no other fix, source or site clears anything.
it.effect(
  "Sign in with another account names the hosts Explore clears first only on an Explore fix of a site whose account spans more hosts than its own, never a plain Sign in or another source's",
  () =>
    Effect.gen(function* () {
      const { dir, set, signIns, push } = yield* setup;
      const signInOffers = (site: string) =>
        Effect.map(signIns.record(site), (r) =>
          (
            r.actions as ReadonlyArray<{
              code: string;
              message: string;
              params: { clear?: ReadonlyArray<string>; account?: string };
            }>
          )
            .filter((a) => a.code.startsWith("sign_in"))
            .map((a) => [a.code, a.params.clear, a.params.account, a.message] as const),
        );
      const says = (message: string | undefined) => message?.includes("signs you out of");
      const plain = (yield* signInOffers("youtube"))[0];
      expect([plain?.[0], plain?.[1], plain?.[2], says(plain?.[3])]).toEqual([
        "sign_in",
        undefined,
        undefined,
        false,
      ]);
      // Signed in by a file, which Explore doesn't touch.
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([yt("SID", "from-file")]));
      set.cookiesFile = file;
      yield* signIns.settingsChanged;
      const filed = (yield* signInOffers("youtube"))[0];
      expect([filed?.[0], filed?.[1], filed?.[2], says(filed?.[3])]).toEqual([
        "sign_in_other_account",
        undefined,
        undefined,
        false,
      ]);
      // Signed in by Explore, which then has the cookies to clear, and the
      // words say the person is signed out of Google first.
      yield* push("youtube", "explore", [yt("SID", "from-explore")]);
      const offer = (yield* signInOffers("youtube"))[0];
      expect(offer?.[0]).toBe("sign_in_other_account");
      expect(offer?.[1]).toEqual(expect.arrayContaining(["youtube.com", "google.com"]));
      expect(offer?.[2]).toBe("Google");
      expect(offer?.[3]).toContain("signs you out of Google here first");
      // A site whose account is its own hosts' clears nothing.
      yield* push("instagram", "explore", [cookie("sessionid", ".instagram.com")]);
      const other = (yield* signInOffers("instagram"))[0];
      expect([other?.[0], other?.[1], other?.[2], says(other?.[3])]).toEqual([
        "sign_in_other_account",
        undefined,
        undefined,
        false,
      ]);
    }),
);

it.effect(
  "a removal and a push of other sites that run at once both land: neither store undoes the other",
  () =>
    Effect.gen(function* () {
      const { signIns, pushSet } = yield* setup;
      yield* pushSet({ ids: ["youtube"] }, "explore", [yt("SID", "e")]);
      // Each fiber yields every few steps, as a busy core's may between any two.
      yield* Effect.all(
        [
          pushSet({ ids: ["instagram"] }, "explore", [cookie("sessionid", ".instagram.com")]),
          signIns.remove("youtube", false),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(References.MaxOpsBeforeYield, 4));
      expect((yield* signIns.credential("youtube"))._tag).toBe("none");
      expect(sourceOf(yield* signIns.credential("instagram"))).toBe("explore");
    }),
);

it.effect("a dry run of a set push or a removal reports what it would do and changes nothing", () =>
  Effect.gen(function* () {
    const { signIns, pushSet, publishes } = yield* setup;
    yield* pushSet({}, "explore", [yt("SID", "y"), cookie("sid", ".example.org")]);
    yield* signIns.remove("youtube", false);
    yield* pushSet({ ids: ["instagram"] }, "explore", [cookie("sessionid", ".instagram.com")]);
    const changes = yield* publishes(
      Effect.gen(function* () {
        // The pending clear is reported, and stays.
        expect(
          (yield* signIns.pushSet(
            {},
            { source: "explore", cookies: [yt("SID", "y")] },
            true,
            () => ({
              code: "cleared_here",
            }),
          )).skipped,
        ).toEqual([{ code: "cleared_here" }]);
        expect(
          (yield* signIns.pushSet({}, { source: "explore", cookies: [] }, true, () => ({})))
            .outcome,
        ).toBe("changed");
        expect(yield* signIns.remove("instagram", true)).toMatchObject({ outcome: "removed" });
      }),
    );
    expect(changes).toEqual([]);
    expect((yield* signIns.record("youtube"))["clearing"]).toEqual(["explore"]);
    expect(sourceOf(yield* signIns.credential("instagram"))).toBe("explore");
    expect(sourceOf(yield* signIns.credential("example.org"))).toBe("explore");
  }),
);

it.effect("a set push leaves the pending clears of sites outside its set alone", () =>
  Effect.gen(function* () {
    const { signIns, pushSet } = yield* setup;
    yield* pushSet({}, "explore", [yt("SID", "y"), cookie("sessionid", ".instagram.com")]);
    yield* signIns.remove("youtube", false);
    // A push for Instagram alone carries no YouTube cookie, which ends no
    // clear outside its set.
    expect(
      (yield* pushSet({ ids: ["instagram"] }, "explore", [cookie("sessionid", ".instagram.com")]))
        .skipped,
    ).toEqual([]);
    expect((yield* signIns.record("youtube"))["clearing"]).toEqual(["explore"]);
  }),
);
