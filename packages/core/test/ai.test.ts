// The AI services as a person sets them (ai.ts), against a pretend service and
// a pretend proxy on this computer, and programs played by small scripts: no
// real one is looked for or started here.

import { expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Stream } from "effect";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { type Ai, makeSources, NoAnswer, type Programs } from "../src/ai.ts";
import { type Hub, makeHub } from "../src/hub.ts";
import type { By } from "../src/owned.ts";
import { makeReset } from "../src/reset.ts";
import type { Route } from "../src/settings.ts";
import { openFresh } from "./fresh.ts";

type Obj = { readonly [k: string]: unknown };
const KEY = "sk-pretend-0123456789";
const person: By = { session: "s", client: "renderer", agent: false, here: true };

/** A server that notes every request; `reply` gives its status and body, by the path. */
const serve = (reply: (path: string, key: string | undefined) => readonly [number, unknown]) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ url: string; port: number; seen: Array<string>; close: () => void }>((ok) => {
          const seen: Array<string> = [];
          const server = http.createServer((q, r) => {
            seen.push(q.url ?? "");
            const [status, body] = reply(q.url ?? "", q.headers.authorization);
            const events = typeof body === "string";
            r.writeHead(status, {
              "content-type": events ? "text/event-stream" : "application/json",
            });
            r.end(events ? body : JSON.stringify(body));
          });
          server.on("connect", (q, socket) => {
            seen.push(q.url ?? "");
            socket.destroy();
          });
          server.listen(0, "127.0.0.1", () => {
            const { port } = server.address() as AddressInfo;
            const close = () => (server.closeAllConnections(), server.close());
            ok({ url: `http://127.0.0.1:${port}/v1`, port, seen, close });
          });
        }),
    ),
    (s) => Effect.sync(s.close),
  );
const said = (text: string) =>
  `data: ${JSON.stringify({ id: "1", choices: [{ index: 0, delta: { content: text } }] })}\n\n` +
  `data: ${JSON.stringify({ id: "1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n` +
  "data: [DONE]\n\n";
/** A service with one model, for whoever has the key. */
const bakery = serve((at, key) =>
  key !== `Bearer ${KEY}`
    ? [401, { error: { message: "No." } }]
    : at.endsWith("/models")
      ? [200, { data: [{ id: "bread-1" }] }]
      : [200, said("Bread.")],
);

const noPrograms: Programs = {
  environment: () => Promise.resolve({}),
  find: () => Promise.resolve(undefined),
};
const made = (
  programs: Programs = noPrograms,
  route: Route = { _tag: "direct" },
  before?: (keys: string) => void,
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-ai-test-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const kept = path.join(dir, "ai-keys");
    before?.(kept);
    /** The sources as a start of the core makes them, the next ones over what is kept. */
    const start = (of: Programs) =>
      makeSources(
        { sql: db.sql, hub, dataFolder: dir, settings: { routeTo: () => Effect.succeed(route) } },
        of,
      );
    const ai = yield* start(programs);
    const inside = (folder: string) => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
    const apart = path.join(dir, "ai-accounts");
    return {
      ai,
      hub,
      sql: db.sql,
      start,
      keys: () => inside(kept),
      accounts: () => inside(apart),
      /** Until no account's folder is left. */
      allGone: Effect.callback<void>((resume) => {
        const watcher = fs.watch(apart, () => look());
        const look = () => {
          if (inside(apart).length > 0) return;
          watcher.close();
          resume(Effect.void);
        };
        look();
        return Effect.sync(() => watcher.close());
      }),
    };
  });
/** A service's record once its look has ended, which `look` waits for. */
const settled = (ai: Ai, id: string) =>
  Effect.gen(function* () {
    yield* ai.look({ service: id, model: "" });
    const r = yield* ai.records.record(id, true);
    return { ...r!.fields, offered: r!.actions.map((a) => a.code) } as Obj;
  });
/** `settled`, once a sign-in has ended. */
const through = (ai: Ai, hub: Hub, id: string) =>
  Effect.gen(function* () {
    const changes = (yield* hub.since(hub.current()))!;
    yield* Stream.make(undefined).pipe(
      Stream.concat(changes),
      Stream.mapEffect(() => ai.records.record(id, false)),
      Stream.filter((r) => r!.fields["state"] !== "signing_in"),
      Stream.take(1),
      Stream.runDrain,
    );
    return yield* settled(ai, id);
  });
const added = (ai: Ai, patch: Obj) =>
  Effect.map(ai.records.write(undefined, patch, person, false), (did) =>
    String((did as { readonly created: Obj }).created["id"]),
  );
/** As one told that it may cost is asked, wherever it is. */
const anywhere = { goesTo: undefined, costs: true };
const answered = (ai: Ai, service: string) =>
  Stream.mkString(
    ai.answer(
      { service, model: "bread-1" },
      { told: "Answer.", about: "We bake.", turns: [{ by: "person", text: "What?" }] },
      anywhere,
    ),
  );

it.live("a server nearby answers by its key, and a person's proxy sees none of it", () =>
  Effect.gen(function* () {
    const service = yield* bakery;
    const proxy = yield* serve(() => [502, {}]);
    const { ai } = yield* made(noPrograms, {
      _tag: "proxy",
      url: `http://127.0.0.1:${proxy.port}`,
    });
    const id = yield* added(ai, { address: service.url, key: KEY });
    const r = yield* settled(ai, id);
    expect(r).toMatchObject({ state: "ready", hasKey: true, models: [{ id: "bread-1" }] });
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(yield* answered(ai, id)).toBe("Bread.");
    expect(proxy.seen).toEqual([]);
    // One elsewhere does go by it.
    const far = yield* added(ai, { address: "https://api.example.com/v1" });
    expect(yield* settled(ai, far)).toMatchObject({ state: "trouble", trouble: "unreachable" });
    expect(proxy.seen).not.toEqual([]);
  }),
);

it.live(
  "nothing is sent to a service that moved to another address or can cost money since it was named for it",
  () =>
    Effect.gen(function* () {
      const open = serve((at) =>
        at.endsWith("/models") ? [200, { data: [{ id: "bread-1" }] }] : [200, said("Bread.")],
      );
      const [service, other] = [yield* open, yield* open];
      const { ai } = yield* made();
      const id = yield* added(ai, { address: service.url });
      const pick = { service: id, model: "bread-1" };
      const under = yield* ai.look(pick);
      const asks = Effect.exit(
        Stream.mkString(
          ai.answer(
            pick,
            { told: "", about: "We bake.", turns: [{ by: "person", text: "?" }] },
            under,
          ),
        ),
      );
      expect(yield* asks).toEqual(Exit.succeed("Bread."));
      const given = () =>
        [service, other].map((s) => s.seen.filter((at) => !at.endsWith("/models")).length);
      expect(given()).toEqual([1, 0]);
      yield* ai.records.write(id, { key: KEY }, person, false);
      expect(String(yield* asks)).toContain("changed");
      yield* ai.records.write(id, { key: null }, person, false);
      expect(yield* asks).toEqual(Exit.succeed("Bread."));
      yield* ai.records.write(id, { address: other.url }, person, false);
      expect(String(yield* asks)).toContain("changed");
      expect(given()).toEqual([2, 0]);
    }),
);

it.live("a model that Ollama has run in its cloud is told as one, and can cost money", () =>
  Effect.gen(function* () {
    // By hand, after Ollama's own types (api/types.go).
    const cloud = { remote_model: "bread-1", remote_host: "https://ollama.com:443" };
    for (const [shown, costs] of [
      [cloud, true],
      [{}, false],
    ] as const) {
      const ollama = yield* serve((at) =>
        at.endsWith("/models") ? [200, { data: [{ id: "bread-1" }] }] : [200, shown],
      );
      const { ai } = yield* made();
      yield* ai.records.write("ollama", { address: ollama.url }, person, false);
      const { models } = yield* settled(ai, "ollama");
      expect(models).toEqual([
        { id: "bread-1", name: "bread-1", ...(costs && { elsewhere: true }) },
      ]);
      const pick = { service: "ollama", model: "bread-1" };
      expect(yield* ai.look(pick)).toMatchObject({ name: "bread-1, Ollama", costs });
    }
  }),
);

it.live("a key goes with its address, with Remove and with a reset, and doesn't come back", () =>
  Effect.gen(function* () {
    const service = yield* bakery;
    const { ai, keys } = yield* made();
    const write = (id: string, patch: Obj) => ai.records.write(id, patch, person, false);
    const id = yield* added(ai, { address: service.url, key: KEY });
    yield* write(id, { address: "http://127.0.0.1:9/v1" });
    expect(keys()).toEqual([]);
    yield* write(id, { address: service.url });
    expect(yield* settled(ai, id)).toMatchObject({ hasKey: false, trouble: "signed_out" });

    yield* write(id, { key: KEY });
    expect(yield* settled(ai, id)).toMatchObject({ hasKey: true, state: "ready" });
    yield* ai.records.remove!(id, person, false);
    expect(keys()).toEqual([]);
    expect(yield* ai.records.record(id, false)).toBeUndefined();

    yield* added(ai, { address: service.url, key: KEY });
    const before = yield* ai.held;
    expect(before).toHaveLength(1);
    expect(before.join()).not.toContain(KEY);
    yield* ai.forget;
    expect([keys(), yield* ai.held]).toEqual([[], []]);
  }),
);

it.live("a key left by a database that knows nothing of it is gone as the core starts", () =>
  Effect.gen(function* () {
    const { ai, keys } = yield* made(noPrograms, { _tag: "direct" }, (kept) => {
      fs.mkdirSync(kept);
      const key = { address: "https://api.openai.com/v1", key: KEY };
      fs.writeFileSync(path.join(kept, "openai.json"), JSON.stringify(key));
    });
    expect(yield* ai.records.record("openai", false)).toMatchObject({
      fields: { hasKey: false, state: "unset" },
    });
    expect(keys()).toEqual([]);
  }),
);

it.live("an address or key that could send a key astray is refused, and nothing is kept", () =>
  Effect.gen(function* () {
    const { ai, keys } = yield* made();
    for (const patch of [
      { address: "htps://api.example.com/v1", key: KEY },
      { address: "http://api.example.com/v1", key: KEY },
      { address: "https://me:pass@api.example.com/v1" },
      { address: "https://api.example.com/v1", key: "two words" },
    ])
      expect(yield* ai.records.write(undefined, patch, person, false)).toMatchObject({
        _tag: "skipped",
        code: "not_settable",
      });
    expect([keys(), yield* ai.held]).toEqual([[], []]);
  }),
);

it.live("only another computer's address over http is told as sending a key unencrypted", () =>
  Effect.gen(function* () {
    const { ai } = yield* made();
    for (const [address, unencrypted] of [
      ["http://192.168.1.5:11434", true],
      // Typed without either, it is http for a server nearby.
      ["nas.local:11434", true],
      ["https://192.168.1.5:11434", undefined],
      ["http://localhost:11434", undefined],
      ["http://127.0.0.1:11434", undefined],
    ] as const) {
      // Off, so that nothing is asked there.
      yield* ai.records.write("ollama", { address, on: false }, person, false);
      const { fields } = (yield* ai.records.record("ollama", false))!;
      expect([address, fields["unencrypted"]]).toEqual([address, unencrypted]);
    }
  }),
);

/**
 * Claude Code as far as a look, a sign-in and a question ask it.  Its sign-in
 * lies outside its folder, under a name made of its path, and a key in its environment does for one, as with
 * the real one (real.programs.ts); it answers with the effort it was asked at.
 */
const playedClaude = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-played-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })),
  );
  const own = path.join(dir, "own");
  const chain = path.join(dir, "chain");
  const ran = path.join(dir, "ran");
  fs.writeFileSync(ran, "");
  fs.mkdirSync(own);
  fs.mkdirSync(chain);
  const js = path.join(dir, "claude.cjs");
  fs.writeFileSync(
    js,
    `const fs = require("fs"), args = process.argv.slice(2), [a, b] = args;
     const home = process.env.CLAUDE_CONFIG_DIR;
     const mark = ${JSON.stringify(chain)} + "/" + Buffer.from(home).toString("hex").slice(-60);
     const say = (o) => console.log(JSON.stringify(o));
     fs.appendFileSync(${JSON.stringify(ran)}, home + " " + (b ?? a) + "\\n");
     if (b === "status" && process.env.HELD && !home.endsWith("own")) return void setInterval(() => {}, 1e3);
     if (a === "--version") console.log("2.1.357 (Claude Code)");
     else if (b === "login") fs.writeFileSync(mark, home.endsWith("own") ? "anna" : "work");
     else if (b === "logout") fs.rmSync(mark, { force: true });
     else if (b === "status") say(fs.existsSync(mark)
       ? { loggedIn: true, email: fs.readFileSync(mark, "utf8") + "@example.com", subscriptionType: "max" }
       : { loggedIn: process.env.ANTHROPIC_API_KEY !== undefined });
     else {
       const text = args.find((w) => w.startsWith("--effort=")) ?? "none";
       say({ type: "system", subtype: "init", tools: [], mcp_servers: [] });
       say({ type: "stream_event", event: { type: "message_start" } });
       say({ type: "stream_event", event: { delta: { type: "text_delta", text } } });
       say({ type: "stream_event", event: { type: "message_delta", delta: { stop_reason: "end_turn" } } });
       say({ type: "result", is_error: false });
     }`,
  );
  const windows = process.platform === "win32";
  const file = path.join(dir, windows ? "claude.cmd" : "claude");
  fs.writeFileSync(
    file,
    windows
      ? `@"${process.execPath}" "%~dp0claude.cjs" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`,
    { mode: 0o755 },
  );
  const programs = (more: Readonly<Record<string, string>> = {}): Programs => ({
    environment: () => Promise.resolve({ ...process.env, CLAUDE_CONFIG_DIR: own, ...more }),
    find: (kind) => Promise.resolve(kind === "claude" ? file : undefined),
  });
  const signedIn = () =>
    fs.readdirSync(chain).map((name) => fs.readFileSync(path.join(chain, name), "utf8"));
  /** What was asked of it for every account but the person's own, in order. */
  const asked = () =>
    fs
      .readFileSync(ran, "utf8")
      .split("\n")
      .filter((l) => l !== "" && !l.startsWith(own))
      .map((l) => l.split(" ").at(-1));
  /** Until `what` is asked of such an account. */
  const until = (what: string) =>
    Effect.callback<void>((resume) => {
      const watcher = fs.watch(ran, () => look());
      const look = () => {
        if (!asked().includes(what)) return;
        watcher.close();
        resume(Effect.void);
      };
      look();
      return Effect.sync(() => watcher.close());
    });
  return { programs, signedIn, asked, until };
});

it.live("a program that isn't signed in offers a sign-in, on the core's own computer alone", () =>
  Effect.gen(function* () {
    const { programs } = yield* playedClaude;
    const { ai, hub } = yield* made(programs());
    expect(yield* settled(ai, "codex")).toMatchObject({ state: "trouble", trouble: "missing" });
    expect(yield* settled(ai, "claude")).toMatchObject({
      trouble: "signed_out",
      offered: ["sign_in_service", "add_account", "check_service"],
    });
    const signIn = (by: By) => ai.records.write("claude", { signIn: true }, by, false);
    expect(yield* signIn({ ...person, here: false })).toMatchObject({ code: "this_device_only" });
    yield* signIn(person);
    expect(yield* through(ai, hub, "claude")).toMatchObject({
      state: "ready",
      account: "anna@example.com, Max",
      version: "2.1.357",
    });
  }),
);

it.live(
  "a second account is signed in and out apart from the person's own, which stays as it is",
  () =>
    Effect.gen(function* () {
      const { programs, signedIn } = yield* playedClaude;
      // A key set in the person's terminal is their own account's alone.
      const { ai, hub, accounts } = yield* made(programs({ ANTHROPIC_API_KEY: KEY }));
      const write = (id: string, patch: Obj) => ai.records.write(id, patch, person, false);
      const add = Effect.map(write("claude", { addAccount: true }), (did) =>
        String((did as { readonly created: Obj }).created["id"]),
      );
      yield* write("claude", { signIn: true });
      yield* through(ai, hub, "claude");

      const second = yield* add;
      expect(yield* settled(ai, second)).toMatchObject({
        program: "claude",
        trouble: "signed_out",
      });
      expect((yield* ai.records.record(second, false))!.message).toBe("Claude Code 2");
      yield* write(second, { signIn: true });
      expect(yield* through(ai, hub, second)).toMatchObject({ account: "work@example.com, Max" });
      expect(yield* settled(ai, "claude")).toMatchObject({ account: "anna@example.com, Max" });
      yield* write(second, { signOut: true });
      expect(yield* settled(ai, second)).toMatchObject({ trouble: "signed_out" });

      yield* write(second, { signIn: true });
      yield* through(ai, hub, second);
      yield* ai.records.remove!(second, person, false);
      expect([accounts(), signedIn()]).toEqual([[], ["anna"]]);
      const third = yield* add;
      yield* write(third, { signIn: true });
      yield* through(ai, hub, third);
      expect(signedIn()).toHaveLength(2);
      expect(yield* ai.forget).toEqual([]);
      expect([accounts(), yield* ai.held]).toEqual([[], []]);
      expect(signedIn()).toEqual(["anna"]);
    }),
);

it.live(
  "an account that can't be signed out is named by Remove and by Reset Arroxy, whose sign-ins are reset all the same, and goes at a start once its program is back",
  () =>
    Effect.gen(function* () {
      // On macOS alone an account outlives its program, whose Keychain entry no
      // other program finds; elsewhere its sign-in lies in the folder, which goes.
      const outlives = process.platform === "darwin";
      const { programs, signedIn } = yield* playedClaude;
      let here = true;
      const played: Programs = {
        ...programs(),
        find: (kind, env) => (here ? programs().find(kind, env) : Promise.resolve(undefined)),
      };
      const { ai, hub, sql, start, accounts, keys, allGone } = yield* made(played);
      const second = Effect.gen(function* () {
        const did = yield* ai.records.write("claude", { addAccount: true }, person, false);
        const id = String((did as { readonly created: Obj }).created["id"]);
        yield* ai.records.write(id, { signIn: true }, person, false);
        expect(yield* through(ai, hub, id)).toMatchObject({ account: "work@example.com, Max" });
        return id;
      });
      const removed = yield* second;
      yield* second;
      yield* ai.records.write("openai", { key: KEY, on: false }, person, false);

      here = false;
      expect(yield* ai.records.remove!(removed, person, false)).toEqual({
        _tag: "removed",
        ...(outlives && {
          notices: [{ code: "sign_in_stays", params: { name: "Claude Code 2" } }],
        }),
      });
      const reset = makeReset({
        sql,
        tasks: {
          removable: Effect.succeed({ rows: [], count: 0, running: 0 }),
          removableUnfinished: Effect.succeed(0),
        },
        settings: {
          resetItems: () =>
            Effect.succeed({ settings: [], profiles: [], signIns: { sources: [], rest: [] } }),
        },
        signIns: { resetSites: Effect.succeed({ signedIn: [], set: [], as: () => "" }) },
        leave: () => Effect.void,
        forgetAccounts: Effect.void,
        services: ai,
        write: () => Effect.die("nothing to write"),
        skip: (code: string) => ({ code }),
        changed: Effect.void,
      } as unknown as Parameters<typeof makeReset>[0]);
      const session = { device: "d", client: "app" } as Parameters<typeof reset.record>[0];
      const { revision } = (yield* reset.record(session)) as { readonly revision: string };
      const yes = { parts: ["sign_ins"] as const, shown: revision };
      const report = yield* (yield* reset.answer(yes, session, false)).run!;
      expect(report).toMatchObject({ outcome: "changed", changed: [["parts", "sign_ins"]] });
      expect(report["skipped"]).toEqual([]);
      const told = report["notices"] as ReadonlyArray<Obj>;
      // The one removed before has its program's name alone left.
      expect(told.map((n) => (n["params"] as Obj)["name"]).toSorted()).toEqual(
        outlives ? ["Claude Code", "Claude Code 3"] : [],
      );
      expect(JSON.stringify(told)).not.toContain("example.com");
      expect([keys(), yield* ai.held, accounts().length]).toEqual([[], [], outlives ? 2 : 0]);
      if (!outlives) return;

      here = true;
      yield* start(played);
      yield* allGone;
      expect(signedIn()).toEqual([]);
    }),
);

it.live(
  "an account taken off while an answer waits for it is signed out last, with nothing after",
  () =>
    Effect.gen(function* () {
      const { programs, asked, until } = yield* playedClaude;
      const { ai, accounts } = yield* made(programs({ HELD: "1" }));
      const did = yield* ai.records.write("claude", { addAccount: true }, person, false);
      const id = String((did as { readonly created: Obj }).created["id"]);
      const waiting = yield* Effect.forkChild(Effect.flip(answered(ai, id)), {
        startImmediately: true,
      });
      yield* until("status");
      yield* ai.records.remove!(id, person, false);
      expect(yield* Fiber.join(waiting)).toMatchObject({ trouble: "missing" });
      expect(asked().filter((a) => a === "status").length).toBeLessThanOrEqual(1);
      expect(asked().at(-1)).toBe("logout");
      expect(accounts()).toEqual([]);
    }),
);

it.live(
  "a person hears it first when their own account, used outside Arroxy too, would change",
  () =>
    Effect.gen(function* () {
      const { programs, signedIn } = yield* playedClaude;
      const { ai, hub } = yield* made(programs());
      const write = (patch: Obj, dryRun: boolean) =>
        ai.records.write("claude", patch, person, dryRun);
      yield* write({ signIn: true }, false);
      yield* through(ai, hub, "claude");
      const { actions } = (yield* ai.records.record("claude", false))!;
      expect(actions.filter((a) => a.confirm).map((a) => a.code)).toEqual([
        "switch_account",
        "sign_out_service",
      ]);
      expect(yield* write({ signIn: true }, true)).toMatchObject({
        notices: [{ code: "switches_everywhere", params: { name: "Claude Code" } }],
      });
      expect(yield* write({ signOut: true }, true)).toMatchObject({
        notices: [{ code: "signs_out_everywhere", params: { name: "Claude Code" } }],
      });
      expect(signedIn()).toEqual(["anna"]);
      yield* write({ signOut: true }, false);
      expect(yield* settled(ai, "claude")).toMatchObject({ trouble: "signed_out" });
    }),
);

it.live("a model that takes an effort is asked at low until a person picks another", () =>
  Effect.gen(function* () {
    const { programs } = yield* playedClaude;
    const { ai } = yield* made(programs({ ANTHROPIC_API_KEY: KEY }));
    const ask = (more: Obj) =>
      Stream.mkString(
        ai.answer(
          { service: "claude", model: "opus", ...more },
          { told: "Answer.", about: "We bake.", turns: [{ by: "person", text: "What?" }] },
          anywhere,
        ),
      );
    expect(yield* ask({})).toBe("--effort=low");
    expect(yield* ask({ effort: "high" })).toBe("--effort=high");
  }),
);

it.live("a service at its limit says so until it ends, whoever met it", () =>
  Effect.gen(function* () {
    let full = false;
    const service = yield* serve((at) =>
      at.endsWith("/models")
        ? [200, { data: [{ id: "bread-1" }] }]
        : full
          ? [429, { error: { message: "Rate limit reached.", code: "rate_limit_exceeded" } }]
          : [200, said("Bread.")],
    );
    const { ai } = yield* made();
    const id = yield* added(ai, { address: service.url });
    yield* settled(ai, id);
    full = true;
    const error = yield* Effect.flip(answered(ai, id));
    expect(error).toBeInstanceOf(NoAnswer);
    expect(yield* ai.look({ service: id, model: "bread-1" })).toMatchObject({ trouble: "limit" });
    full = false;
    expect(yield* answered(ai, id)).toBe("Bread.");
    expect((yield* ai.look({ service: id, model: "bread-1" })).trouble).toBeUndefined();
  }),
);
