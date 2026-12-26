// Sign-ins over the wire (ARCHITECTURE.md, Sign-ins): a list only an
// account sees waits for a sign-in, which a push through `edit` brings, as
// Explore sends it; its public entry still goes out
// anonymous; the sign-in reads back without its cookies, and a watch of
// the signed-in sites sees it join and leave; and a settings
// edit naming a cookies.txt file releases a step waiting on it; and a
// core started as a user's is, without `--fixture-site`, has no fixture
// site among its sign-ins or its sites.  Who each
// attempt goes out as, expiry and the account's pacing are tested in
// process (core/test/sites.test.ts, signins.test.ts).

import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Queue, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

let site: fixture.Site;
let daemon: Daemon;
let data: string;

const call = (method: string, payload: unknown, client = "cli", folder = data) =>
  Effect.scoped(
    Effect.flatMap(connect(folder, client), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;

beforeAll(async () => {
  site = await fixture.start(
    [
      fixture.item("open"),
      { ...fixture.item("gated"), signIn: true },
      { ...fixture.item("filed"), signIn: true },
    ],
    {
      lists: [
        {
          id: "later",
          kind: "playlist",
          title: "Watch later",
          account: "alice",
          entries: [{ item: "open" }, { item: "gated" }],
        },
      ],
    },
  );
  data = tempFolder("data");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    }),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

it.live(
  "a list only an account sees waits for a sign-in, a push walks it signed in, and its public entry goes out anonymous; a watch of the signed-in sites sees the site join and leave",
  () =>
    Effect.gen(function* () {
      const added = yield* call("add", {
        inputs: [{ _tag: "link", url: fixture.listLink("later") }],
        choices: { folder: tempFolder("out") },
      });
      const ref = added["tasks"][0].ref as Obj;
      const waiting = yield* call("wait", { ref });
      expect(waiting["onPerson"]["tasks"][0]["state"]["wait"]).toMatchObject({
        _tag: "held",
        hold: {
          code: "sign_in",
          params: { site: "fixture", why: "sign_in" },
          movedBy: "person",
          // Sign in, and beside it the ways in that need no Explore, as a
          // client on the core's computer is offered them.
          actions: [
            { code: "sign_in", params: { site: "fixture" } },
            { code: "pick_cookies_file" },
            { code: "sign_in_in_window", params: { site: "fixture" } },
          ],
        },
      });

      // A watch of the signed-in sites, live before the push.
      const s = yield* connect(data, "renderer");
      const live = yield* Deferred.make<void>();
      // The fixture site's events, in order: its record joining, its leaving.
      const fixtureEvents = yield* Queue.unbounded<Obj>();
      const joined = yield* s
        .watch({ of: { _tag: "signin", where: { state: ["signed_in"] } } })
        .pipe(
          Stream.tap((e) =>
            (e as Obj)["_tag"] === "live" ? Deferred.succeed(live, undefined) : Effect.void,
          ),
          Stream.filter(
            (e) => ((e as Obj)["record"]?.["ref"] ?? (e as Obj)["ref"])?.["site"] === "fixture",
          ),
          Stream.runForEach((e) => Queue.offer(fixtureEvents, e as Obj)),
          Effect.forkScoped,
        );
      // A refused watch ends before it is live, and its join says why.
      yield* Effect.raceFirst(Deferred.await(live), Fiber.await(joined));

      const cookie = site.signIn("alice");
      const pushed = yield* call("edit", {
        batch: [
          {
            ref: { _tag: "signin", site: "fixture" },
            patch: { push: { source: "explore", cookies: [cookie] } },
          },
        ],
      });
      expect(pushed["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* Effect.raceFirst(Queue.take(fixtureEvents), Fiber.join(joined))).toMatchObject({
        _tag: "record",
        record: { state: "signed_in", source: "explore" },
      });

      const done = yield* call("wait", { ref });
      expect(done["settled"]).toBe(true);
      expect(done["groups"].map((g: Obj) => [g["key"], g["count"]])).toEqual([
        [{ state: "done" }, 2],
      ]);
      // The list and the gated item went out signed in; the public one didn't.
      expect(site.signedIn.some((r) => r.startsWith("/list/later "))).toBe(true);
      expect(site.signedIn.some((r) => r.startsWith("/item/gated/file "))).toBe(true);
      expect(site.signedIn.filter((r) => r.startsWith("/item/open"))).toEqual([]);

      const record = yield* call("get", { ref: { _tag: "signin", site: "fixture" } });
      expect(record).toMatchObject({ state: "signed_in", source: "explore" });
      expect(JSON.stringify(record)).not.toContain(cookie.value);

      // Signed out of Explore, the site leaves the watched set.
      yield* call("edit", {
        batch: [
          {
            ref: { _tag: "signin", site: "fixture" },
            patch: { push: { source: "explore", cookies: [] } },
          },
        ],
      });
      expect(yield* Queue.take(fixtureEvents)).toMatchObject({
        _tag: "left",
        ref: { _tag: "signin", site: "fixture" },
      });
    }).pipe(Effect.scoped),
);

it.live(
  "a settings edit that names a cookies.txt holding a sign-in releases the task waiting for one",
  () =>
    Effect.gen(function* () {
      // Only the file signs the site in from here, whatever was pushed.
      yield* call("edit", {
        batch: [{ ref: { _tag: "signin", site: "fixture" }, patch: { mode: "file" } }],
      });
      const added = yield* call("add", {
        inputs: [{ _tag: "link", url: fixture.link("filed") }],
        choices: { folder: tempFolder("out") },
      });
      const ref = added["tasks"][0].ref as Obj;
      const waiting = yield* call("wait", { ref });
      expect(waiting["onPerson"]["tasks"][0]["state"]["wait"]).toMatchObject({
        hold: { code: "sign_in", params: { site: "fixture" } },
      });

      // Hand-written in the Netscape format every downloader reads.
      const c = site.signIn("bob");
      const file = path.join(tempFolder("cookies"), "cookies.txt");
      fs.writeFileSync(
        file,
        `# Netscape HTTP Cookie File\n${c.domain}\t${c.domain.startsWith(".") ? "TRUE" : "FALSE"}\t${c.path}\tFALSE\t0\t${c.name}\t${c.value}\n`,
      );
      yield* call("edit", {
        batch: [{ ref: { _tag: "setting", key: "cookies_file" }, patch: { value: file } }],
      });

      const done = yield* call("wait", { ref });
      expect(done["settled"]).toBe(true);
      expect(done["groups"].map((g: Obj) => [g["key"], g["count"]])).toEqual([
        [{ state: "done" }, 1],
      ]);
      expect(site.signedIn.some((r) => r.startsWith("/item/filed/file bob"))).toBe(true);
    }),
);

// Bug: every core had the fixture site, Arroxy's test site, so a user's
// Sign-ins listed "fixture".
it.live(
  "a core started without --fixture-site, as a user's is, lists no fixture sign-in and reads a fixture link as any other host's",
  () =>
    Effect.gen(function* () {
      const own = tempFolder("data");
      const plain = startDaemon(own, [], { fixtureSite: false });
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => {
          plain.process.kill("SIGTERM");
          return plain.exited;
        }),
      );
      yield* Effect.promise(() => plain.next("ready"));
      const signIns = yield* call(
        "find",
        { of: { _tag: "signin", where: { every: true } } },
        "cli",
        own,
      );
      const sites = signIns["records"].map((r: Obj) => r["ref"]["site"]);
      expect(sites).toContain("youtube");
      expect(sites).not.toContain("fixture");
      const planned = yield* call(
        "plan",
        { of: { _tag: "links", inputs: [{ _tag: "link", url: fixture.link("open") }] } },
        "cli",
        own,
      );
      expect(planned["planned"][0]["input"]).toMatchObject({ site: "fixture.test" });
    }),
);
