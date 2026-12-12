// The protocol's client side over a frame channel this test plays the
// daemon on, in memory, as a webview's channel would carry it.

import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { expect, it } from "vitest";
import { HANDSHAKE_SECONDS } from "@arroxy/contract/handshake";
import { proofMac, randomToken } from "@arroxy/contract/proof";
import { bootFailureText, type FrameChannel, hello, open, tokenProver } from "../src/session.ts";
import { catalogs } from "../src/catalogs.ts";
import { translator } from "../src/text.ts";

// A daemon that proves itself with `daemonToken` by `kind` and records
// every frame the client sends.
const impostor = (daemonToken: string, kind = "token_hmac") => {
  const sent: Array<{ readonly _tag: string; readonly [k: string]: unknown }> = [];
  const replies: Array<string> = [];
  const channel: FrameChannel = {
    send: (text) =>
      Effect.promise(async () => {
        const f = JSON.parse(text) as { readonly _tag: string; readonly [k: string]: unknown };
        sent.push(f);
        if (f._tag === "challenge") {
          const nonce = randomToken();
          replies.push(
            JSON.stringify({
              _tag: "proof",
              kind,
              nonce,
              mac: await proofMac(daemonToken, "daemon", String(f["nonce"]), nonce),
            }),
          );
        }
      }),
    next: Effect.sync(() => replies.shift()),
    rpc: Effect.die("no session in this test"),
    closed: Effect.never,
    close: Effect.void,
  };
  return { channel, sent };
};

// Bug: once the hellos were through, a session waited for the daemon's
// answer to `session` with no deadline, so a daemon that hung there hung
// its client for good.
it("gives up on a daemon that proves itself and says hello but never answers the session, after the handshake's wait", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const token = randomToken();
      const replies: Array<string> = [];
      // Told once the client asks for its session, its hellos through.
      const asked = yield* Deferred.make<void>();
      const channel: FrameChannel = {
        send: (text) =>
          Effect.promise(async () => {
            const f = JSON.parse(text) as { readonly _tag: string; readonly [k: string]: unknown };
            if (f._tag === "challenge") {
              const nonce = randomToken();
              replies.push(
                JSON.stringify({
                  _tag: "proof",
                  kind: "token_hmac",
                  nonce,
                  mac: await proofMac(token, "daemon", String(f["nonce"]), nonce),
                }),
              );
            }
            if (f._tag === "session") Effect.runSync(Deferred.succeed(asked, undefined));
            if (f._tag === "hello")
              replies.push(
                JSON.stringify({
                  _tag: "hello",
                  versions: { app: "0.0.0", contract: 1 },
                  capabilities: [],
                  daemon: { startId: "s", pid: 1, startedAt: "2026-01-01T00:00:00Z" },
                  state: { code: "ready", message: "Ready" },
                }),
              );
          }),
        // Nothing more after the hello: the answer to `session` never comes.
        next: Effect.suspend(() =>
          replies.length > 0 ? Effect.succeed(replies.shift()) : Effect.never,
        ),
        rpc: Effect.die("no session in this test"),
        closed: Effect.never,
        close: Effect.void,
      };
      const opening = yield* Effect.forkChild(
        Effect.scoped(open(Effect.succeed(channel), tokenProver(token), "test")),
      );
      yield* Deferred.await(asked);
      yield* TestClock.adjust(`${HANDSHAKE_SECONDS} seconds`);
      expect(yield* Fiber.await(opening)).toEqual(
        Exit.fail(expect.objectContaining({ code: "not_answering" })),
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

it("refuses a daemon that can't prove it knows the token, sending it nothing after the challenge", async () => {
  const daemon = impostor(randomToken());
  const exit = await Effect.runPromiseExit(
    hello(Effect.succeed(daemon.channel), tokenProver(randomToken()), "test"),
  );
  expect(exit).toEqual(Exit.fail(expect.objectContaining({ code: "proof_failed" })));
  expect(daemon.sent.map((f) => f._tag)).toEqual(["challenge"]);
});

it("refuses a daemon proving itself by a kind the client didn't offer, sending it nothing after the challenge", async () => {
  const token = randomToken();
  const daemon = impostor(token, "paired_device");
  const exit = await Effect.runPromiseExit(
    hello(Effect.succeed(daemon.channel), tokenProver(token), "test"),
  );
  expect(exit).toEqual(Exit.fail(expect.objectContaining({ code: "proof_failed" })));
  expect(daemon.sent.map((f) => f._tag)).toEqual(["challenge"]);
});

it.each([
  {
    name: "a parameter the message doesn't say goes on a line of its own",
    failure: {
      code: "migration_failed",
      params: { schema: 7, backup: "/data/arroxy.db.backup" },
      message: "Updating the database failed at version 7",
    },
    text: "Updating the database failed at version 7\nbackup: /data/arroxy.db.backup",
  },
  {
    name: "a value inside a longer number is not said",
    failure: {
      code: "disk_on_fire",
      params: { disk: 7, backup: "/b" },
      message: "Disk 17 is on fire",
    },
    text: "Disk 17 is on fire\ndisk: 7\nbackup: /b",
  },
  {
    name: "a newer daemon's code shows its message and every parameter it doesn't say",
    failure: { code: "disk_on_fire", params: { disk: "D:" }, message: "A disk is on fire" },
    text: "A disk is on fire\ndisk: D:",
  },
  {
    name: "a known code reads in the client's catalog, not the daemon's wording",
    failure: {
      code: "database_in_use",
      message: "The SQLite file is locked by PID 4242",
    },
    text: "Another program is using the database",
  },
])("a failed start, for a person: $name", ({ failure, text }) => {
  expect(bootFailureText(translator("en", catalogs), failure as never)).toBe(text);
});
