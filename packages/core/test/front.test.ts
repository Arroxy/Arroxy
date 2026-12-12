// What the front refuses to serve: its own bugs, never a client's input;
// and what its watches open in the modules they read.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Stream } from "effect";
import { TestClock } from "effect/testing";
import { AnyRecord } from "@arroxy/contract/records";
import { openDatabase } from "../src/db.ts";
import { encode, makeFront } from "../src/front.ts";
import { makeHub } from "../src/hub.ts";
import { type BrowserRead, cookiesTxt, makeSignIns } from "../src/signins.ts";
import { makeFiles } from "../src/files.ts";
import { rules } from "./rules.ts";
import type { Tasks } from "../src/tasks.ts";
import type { Settings } from "../src/settings.ts";
import type { Homes } from "../src/shipped.ts";

describe("an answer the front sends", () => {
  // Cancel is never served on a sign-in, so a core that put it there
  // has a bug, which no client should have to judge.
  it.effect("dies on an action its record type isn't served on, before encoding", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        encode(AnyRecord, {
          _tag: "signin",
          ref: { _tag: "signin", site: "youtube" },
          actions: [{ code: "cancel", message: "Cancel", call: { _tag: "edit", batch: [] } }],
        }),
      );
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
        'Actions off their record types: [["cancel","signin"]]',
      );
    }),
  );
});

describe("a watch of a sign-in", () => {
  // A browser tells no one it changed, so Sign-ins reads it each
  // minute only while a watch covers a site whose sign-in reads it; the
  // front's watch is what opens that.
  it.effect(
    "shows a sign-in made in the browser within a minute, while the site's sign-in reads the browser",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.acquireRelease(
          Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-front-"))),
          (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
        );
        const db = yield* openDatabase(dir, 1, () => Effect.void);
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        const hub = yield* makeHub;
        const browser: { read: BrowserRead } = { read: { _tag: "read", text: cookiesTxt([]) } };
        const signIns = yield* makeSignIns({
          sql: db.sql,
          hub,
          settings: {
            mode: Effect.succeed("browser"),
            use: Effect.succeed("needed" as const),
            cookiesFile: Effect.succeed(undefined),
            browser: Effect.succeed({ name: "firefox" }),
            browserRevision: Effect.succeed(1),
          },
          hostsOf: rules.hostsOf,
          keyOf: rules.keyOf,
          pageOf: rules.signInPageOf,
          otherAccountOf: rules.otherAccountOf,
          sessionOf: rules.sessionCookiesOf,
          takesSignIn: rules.takesSignIn,
          files: makeFiles((_, call) =>
            Effect.tryPromise({ try: () => call(() => {}), catch: (e) => e }),
          ),
          sites: rules.signInSites,
          onKey: () => Effect.void,
          onMode: () => Effect.void,
          readBrowser: () => Effect.sync(() => browser.read),
          browsers: Effect.succeed([]),
          watchDir: () => ({ close: () => {} }),
        });
        // The browser read now, so the watch's first records read no other.
        yield* signIns.settingsChanged;
        // A sign-in watch reads only Sign-ins and the log.
        const front = makeFront({
          tasks: {} as Tasks,
          settings: {} as Settings,
          signIns,
          hub,
          startId: "s",
          app: "0.0.0",
          contract: 1,
          homes: {} as Homes,
          home: "/home/u",
          sites: rules.names,
          popular: rules.popular,
          tools: () => [],
          retryTool: () => Effect.void,
          found: () => [],
          installs: () => [],
          notices: () => Effect.succeed([]),
          releaseNotes: { version: "0.0.0", page: "https://example.test/notes/0.0.0" },
          notes: () => Effect.succeed({ language: "en", releases: [] }),
          dismiss: () => Effect.succeed(false),
          diagnostics: Effect.succeed({
            platform: { os: "", release: "", arch: "", runtime: "" },
            setups: [],
          }),
          redact: (v) => v,
          update: () => undefined,
          routeChanged: Effect.void,
          settingsChanged: signIns.settingsChanged,
          signInSourceChanged: Effect.void,
          thumbnail: () => Effect.succeed({ _tag: "absent" }),
          results: {} as never,
          snapshot: db.snapshot,
        });
        type Rec = { readonly [k: string]: any };
        const pull = yield* Stream.toPull(
          front.watch(
            { of: { _tag: "signin", site: "youtube" } },
            {
              device: "d",
              client: "renderer",
            },
          ) as Stream.Stream<Rec, Rec>,
        );
        const ready: Array<Rec> = [];
        const next = Effect.gen(function* () {
          if (ready.length === 0) ready.push(...(yield* pull));
          return ready.shift()!;
        });
        let e = yield* next;
        while (e["_tag"] !== "live") {
          if (e["_tag"] === "record") expect(e["record"]["state"]).toBe("none");
          e = yield* next;
        }
        browser.read = {
          _tag: "read",
          text: cookiesTxt([
            { name: "SID", value: "in-browser", domain: ".youtube.com", path: "/" },
          ]),
        };
        yield* TestClock.adjust("1 minute");
        expect(yield* next).toMatchObject({
          _tag: "record",
          record: {
            ref: { _tag: "signin", site: "youtube" },
            state: "signed_in",
            source: "browser",
          },
        });
      }).pipe(Effect.scoped),
  );
});
