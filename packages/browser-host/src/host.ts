// What the browser host does with the extension's messages: each becomes a
// call of the contract or a word about Arroxy itself, and what the core
// answers goes back (contract, browserHost.ts, whose words these are).  It
// knows neither how the messages travel nor where the core is, so another way
// to reach a core can serve an extension through it.
//
// Callers can rely on:
// - **It holds no rule of what an extension may do.**  The core does
//   (core, extensionMay.ts); here a message is only read, bounded and carried.
// - **Arroxy is opened by `start` and `show` alone,** never by a look or a
//   call, and no message becomes the handshake's `stop` or `update`.
// - **Nothing of a message is ever logged or put into an error's words:** it
//   may hold the address of a page a person has open.

import { Effect, Fiber, Stream } from "effect";
import type { ArroxyState, BrowserCall, FromHost, HostFailure } from "@arroxy/contract/browserHost";
import { LONGEST_MESSAGE, MOST_CALLS, MOST_WATCHES } from "@arroxy/contract/browserHost";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { isDownloadId } from "@arroxy/client/node/connect";
import { Refused, type Session } from "@arroxy/client/session";

/** The core an extension's messages are for, wherever it runs (core.ts). */
export interface Door {
  /** How Arroxy stands, once that is first known. */
  readonly known: Promise<ArroxyState>;
  /** Each change of it after, the same one never twice in a row. */
  readonly onChange: (f: (state: ArroxyState) => void) => void;
  /** The session with the core, while Arroxy is `ready`. */
  readonly session: () => Pick<Session, "call" | "watch"> | undefined;
  /** Opens Arroxy, its window with it where `window`, at the download `task` where one is named; whether it is on its way. */
  readonly open: (window: boolean, task?: string) => Promise<boolean>;
}

export interface Host {
  /** A message as it came, read from JSON. */
  readonly receive: (message: unknown) => void;
  /** Ends what goes on; resolves once an Arroxy being opened is on its way. */
  readonly close: () => Promise<void>;
}

/**
 * The oldest contract an extension may be built for and still be served; the
 * newest is this app's own.  It moves up only with a contract that drops
 * what such an extension sends or reads.
 */
const OLDEST_CONTRACT = 1;

const calls: ReadonlySet<string> = new Set<BrowserCall>(["plan", "add", "edit", "get", "find"]);

// Deeper than any call of the contract's, and shallow enough that nothing
// that walks a payload runs out of stack.
const DEEPEST = 64;

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const tooDeep = (v: unknown): boolean => {
  let level: ReadonlyArray<unknown> = [v];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > DEEPEST) return true;
    level = level.flatMap((x) => (typeof x === "object" && x !== null ? Object.values(x) : []));
  }
  return false;
};

/**
 * Serves one extension through `door`.  `send` gets the JSON text of each
 * message for it, at most `LONGEST_MESSAGE` bytes of content each.
 */
export const makeHost = (door: Door, send: (json: string) => void): Host => {
  let greeted = false;
  let closed = false;
  // Which side is too old, by the contract the extension names: Arroxy's own
  // state says nothing more to an extension it can't serve.
  let unfit: ArroxyState | undefined;
  let pieces = 0;
  const going = new Map<number, { readonly watch: boolean; readonly end: () => void }>();
  // The opening of Arroxy on its way, without its window, with it, or with it at a
  // download; a later one of the same sort joins it.
  const opening = new Map<string, Promise<boolean>>();

  const say = (m: FromHost) => {
    if (closed) return;
    const json = JSON.stringify(m);
    if (Buffer.byteLength(json) <= LONGEST_MESSAGE) return send(json);
    // By characters, each at most three bytes, or two where it is escaped again.
    const step = Math.floor(LONGEST_MESSAGE / 3);
    const piece = ++pieces;
    for (let at = 0; at < json.length; at += step)
      send(
        JSON.stringify({
          piece,
          text: json.slice(at, at + step),
          ...(at + step >= json.length ? { last: true } : {}),
        } satisfies FromHost),
      );
  };
  const fail = (id: number, failed: HostFailure) => say({ id, failed });

  const hello = async (h: unknown) => {
    const contract = isObj(h) ? h["contract"] : undefined;
    if (greeted || !Number.isSafeInteger(contract)) return;
    greeted = true;
    if ((contract as number) > CONTRACT_VERSION) unfit = { is: "core_older" };
    else if ((contract as number) < OLDEST_CONTRACT) unfit = { is: "extension_older" };
    // What changed while the first state was looked for is told after it.
    let told: ArroxyState | undefined;
    let changed: ArroxyState | undefined;
    if (unfit === undefined)
      door.onChange((state) => {
        if (told === undefined) changed = state;
        else say({ state });
      });
    told = unfit ?? (await door.known);
    say({
      hello: { contracts: [OLDEST_CONTRACT, CONTRACT_VERSION], app: APP_VERSION, state: told },
    });
    if (changed !== undefined) say({ state: changed });
  };

  const open = (id: number, window: boolean, named?: unknown) => {
    // One that is no id opens the window where it was.
    const task = typeof named === "string" && isDownloadId(named) ? named : undefined;
    const sort = `${window} ${task ?? ""}`;
    const opened =
      opening.get(sort) ??
      door
        .open(window, task)
        .catch(() => false)
        .finally(() => opening.delete(sort));
    opening.set(sort, opened);
    void opened.then((ok) => (ok ? say({ id, ok: {} }) : fail(id, "not_opened")));
  };

  // Runs `work`, whose end says what it came to, until it is done or cancelled.
  const run = (id: number, watch: boolean, work: Effect.Effect<void>) => {
    const entry = { watch, end: () => {} };
    going.set(id, entry);
    const fiber = Effect.runFork(work);
    entry.end = () => void Effect.runFork(Fiber.interrupt(fiber));
    fiber.addObserver(() => {
      if (going.get(id) === entry) going.delete(id);
    });
  };

  const ask = (id: number, watch: boolean, method: string, payload: unknown) => {
    const session = unfit === undefined ? door.session() : undefined;
    if (session === undefined) return fail(id, "not_ready");
    if (!isObj(payload) || tooDeep(payload)) return fail(id, "malformed");
    const many = [...going.values()].filter((g) => g.watch === watch).length;
    if (many >= (watch ? MOST_WATCHES : MOST_CALLS)) return fail(id, "busy");
    if (!watch)
      return run(
        id,
        false,
        session.call(method, payload).pipe(
          Effect.match({
            onSuccess: (ok) => say({ id, ok }),
            onFailure: (e) =>
              e instanceof Refused ? say({ id, refused: e.refusal }) : fail(id, "lost"),
          }),
          Effect.catchDefect(() => Effect.sync(() => fail(id, "lost"))),
        ),
      );
    run(
      id,
      true,
      Stream.runForEach(session.watch(payload), (event) =>
        Effect.sync(() => say({ id, event })),
      ).pipe(
        Effect.catch((e) =>
          Effect.sync(() => {
            if (e instanceof Refused) say({ id, refused: e.refusal });
          }),
        ),
        Effect.catchDefect(() => Effect.void),
        // However it ended, its cancelling included.
        Effect.ensuring(Effect.sync(() => say({ id, end: true }))),
      ),
    );
  };

  return {
    receive: (m) => {
      if (closed || !isObj(m)) return;
      if (Object.hasOwn(m, "hello")) return void hello(m["hello"]);
      const id = m["id"];
      // Nothing to answer one without an id by.
      if (!Number.isSafeInteger(id)) return;
      const n = id as number;
      if (m["cancel"] === true) return going.get(n)?.end();
      if (going.has(n)) return fail(n, "malformed");
      if (!greeted) return fail(n, "not_ready");
      if (m["start"] === true) return open(n, false);
      if (m["show"] === "window") return open(n, true, m["task"]);
      if (m["watch"] === true) return ask(n, true, "watch", m["payload"]);
      if (typeof m["call"] === "string" && calls.has(m["call"]))
        return ask(n, false, m["call"], m["payload"]);
      fail(n, "unsupported");
    },
    close: async () => {
      closed = true;
      for (const g of going.values()) g.end();
      await Promise.all(opening.values());
    },
  };
};
