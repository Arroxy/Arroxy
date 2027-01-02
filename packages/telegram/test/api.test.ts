// What the bot relies on of its way to Telegram (src/api.ts), against a
// hand-written stand-in of the Bot API that answers as its documentation says
// (core.telegram.org/bots/api, 10.5), and a proxy before it.

import * as http from "node:http";
import * as net from "node:net";
import { NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Exit, Layer, Redacted } from "effect";
import { makeApi, type NotDone } from "../src/api.ts";
import { sayer, timed } from "../src/words.ts";

const KEY = "8123456789:AAHkeyOfTheTest";
type Reply = { readonly status: number; readonly body?: unknown; readonly to?: string };
const refusal = (code: number, description: string, more: object = {}): Reply => ({
  status: code,
  body: { ok: false, error_code: code, description, ...more },
});
const ok = (result: unknown): Reply => ({ status: 200, body: { ok: true, result } });

const listening = (server: http.Server) =>
  Effect.acquireRelease(
    Effect.callback<number>((done) => {
      server.listen(0, "127.0.0.1", () =>
        done(Effect.succeed((server.address() as net.AddressInfo).port)),
      );
    }),
    () =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  );

// The stand-in, what it was asked, and the api that reaches it through a proxy.
const standIn = (answer: (method: string, body: any) => Reply) =>
  Effect.gen(function* () {
    const asked: Array<{ readonly path: string; readonly body: any }> = [];
    const through: Array<string> = [];
    const bot = http.createServer((q, a) => {
      let text = "";
      q.on("data", (d) => (text += d));
      q.on("end", () => {
        const body = text === "" ? undefined : JSON.parse(text);
        asked.push({ path: q.url ?? "", body });
        const r = answer((q.url ?? "").split("/").at(-1) ?? "", body);
        a.writeHead(r.status, {
          "content-type": "application/json",
          ...(r.to === undefined ? {} : { location: r.to }),
        });
        a.end(JSON.stringify(r.body ?? {}));
      });
    });
    const proxy = http.createServer().on("connect", (q, socket: net.Socket) => {
      through.push(q.url ?? "");
      const [host, port] = (q.url ?? "").split(":");
      const up = net.connect(Number(port), host, () => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        up.pipe(socket);
        socket.pipe(up);
      });
      for (const s of [up, socket]) s.on("error", () => (up.destroy(), socket.destroy()));
    });
    const at = yield* listening(bot);
    const before = yield* listening(proxy);
    const agent = yield* Effect.acquireRelease(
      Effect.sync(
        () => new Undici.ProxyAgent({ uri: `http://127.0.0.1:${before}`, proxyTunnel: true }),
      ),
      (d) => Effect.promise(() => d.destroy()),
    );
    const client = NodeHttpClient.layerUndiciNoDispatcher.pipe(
      Layer.provide(Layer.succeed(NodeHttpClient.Dispatcher, agent)),
    );
    const api = yield* makeApi({ key: Redacted.make(KEY), at: `http://127.0.0.1:${at}` }).pipe(
      Effect.provide(client),
    );
    return { api, asked, through, at };
  });
const whyOf = <A>(e: Effect.Effect<A, NotDone>) => Effect.map(Effect.flip(e), (f) => f.why);

it.effect("every request goes by the person's proxy, and a redirect is never followed", () =>
  Effect.gen(function* () {
    const { api, asked, through, at } = yield* standIn((method) =>
      method === "getMe" ? { status: 302, to: "/elsewhere" } : ok(true),
    );
    expect(yield* whyOf(api.self)).toEqual({ _tag: "refused" });
    expect(asked.map((a) => a.path)).toEqual([`/bot${KEY}/getMe`]);
    expect(through).toEqual([`127.0.0.1:${at}`]);
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a key it takes no more", refusal(401, "Unauthorized"), { _tag: "key" }],
  ["a key it never knew", refusal(404, "Not Found"), { _tag: "key" }],
  [
    "another program on the same bot",
    refusal(409, "Conflict: terminated by other getUpdates request"),
    { _tag: "taken" },
  ],
  [
    "a bot the person stopped",
    refusal(403, "Forbidden: bot was blocked by the user"),
    { _tag: "stopped" },
  ],
  [
    "a message too old to be deleted",
    refusal(400, "Bad Request: message can't be deleted for everyone"),
    { _tag: "refused" },
  ],
  [
    "too many messages",
    refusal(429, "Too Many Requests: retry after 7", { parameters: { retry_after: 7 } }),
    { _tag: "slow_down", after: Duration.seconds(7) },
  ],
  ["trouble at Telegram's", refusal(502, "Bad Gateway"), { _tag: "unreachable", sent: false }],
] as const)("%s is told apart, and no failure holds the key", ([, reply, why]) =>
  Effect.gen(function* () {
    const { api } = yield* standIn(() => reply);
    const exit = yield* Effect.exit(api.updates(undefined, Duration.zero));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(`${JSON.stringify(exit)} ${String(exit)}`).not.toContain("AAHkeyOfTheTest");
    expect(yield* whyOf(api.updates(undefined, Duration.zero))).toEqual(why);
  }),
);

it.effect("a picture the person gave their bot is never replaced", () =>
  Effect.gen(function* () {
    const { api, asked } = yield* standIn(() => ok({ total_count: 1, photos: [] }));
    yield* api.pictured(1234);
    expect(asked.map((a) => a.path)).toEqual([`/bot${KEY}/getUserProfilePhotos`]);
  }),
);

it.effect("a message that may have arrived is not sent twice", () =>
  Effect.gen(function* () {
    const { api, asked } = yield* standIn(() => refusal(502, "Bad Gateway"));
    expect(yield* whyOf(api.send(7, { text: "done" }))).toEqual({
      _tag: "unreachable",
      sent: true,
    });
    expect(asked).toHaveLength(1);
  }),
);

it.effect("an update the bot can't read keeps its number, so those after it still come", () =>
  Effect.gen(function* () {
    const from = { id: 5, is_bot: false, first_name: "Sam" };
    const said = { message_id: 1, from, chat: { id: 5, type: "private" }, text: "hi" };
    const { api } = yield* standIn(() =>
      ok([
        { update_id: 10, message: { message_id: "odd" } },
        { update_id: 11, message: said },
      ]),
    );
    expect(yield* api.updates(undefined, Duration.zero)).toEqual([
      { update_id: 10 },
      { update_id: 11, message: said },
    ]);
  }),
);

it.effect(
  "a time goes as one that Telegram shows in the phone's own time zone, the rest of the message in its place",
  () =>
    Effect.gen(function* () {
      const { api, asked } = yield* standIn(() => ok({ message_id: 1 }));
      const say = sayer((_, v) => `${v!["at"]}, then ${v!["title"]}`);
      const now = Date.UTC(2027, 0, 1, 20, 30);
      const hour = 3_600_000;
      yield* api.send(5, say("x", { at: timed(now + hour, now, "9:30 PM"), title: "A clip" }));
      yield* api.send(5, say("x", { at: timed(now + 48 * hour, now, "Jan 3"), title: "A clip" }));
      const read = asked.map(({ body }) => {
        const { text, entities } = body as { text: string; entities: ReadonlyArray<any> };
        return [
          text,
          entities.map((e) => [
            text.slice(e.offset, e.offset + e.length),
            e.type,
            ...(e.type === "date_time" ? [e.unix_time, e.date_time_format] : []),
          ]),
        ];
      });
      expect(read).toEqual([
        [
          "9:30 PM, then A clip",
          [
            ["A clip", "bold"],
            ["9:30 PM", "date_time", (now + hour) / 1000, "t"],
          ],
        ],
        [
          "Jan 3, then A clip",
          [
            ["A clip", "bold"],
            ["Jan 3", "date_time", (now + 48 * hour) / 1000, "Dt"],
          ],
        ],
      ]);
    }),
);
