// The AI's sources (ARCHITECTURE.md, Texts and answers): the services a
// person has, how each stands, their keys, and one way to ask any of them.  The
// package `answers` alone knows how each is spoken to.
//
// What callers rely on:
// - Asked with the whole text and chat each time, a source remembers nothing.
// - It never answers by another model than the one asked, and never asks twice by
//   itself, since each may be paid for.
// - A key lies in a file only the person can read, is sent to its service's own
//   address alone, and is in no record, log, report or error.
// - An agent program is asked only with its tools proven off, since a video's
//   words are a stranger's and could steer it.
// - A second account of a program is Arroxy's alone, and gone with its record or
//   a reset.  The program's own account is the person's: only Sign out and
//   Switch account, pressed for it, touch it.

import * as path from "node:path";
import Undici from "@effect/platform-node/Undici";
import { type Duration, Effect, Fiber, Queue, Scope, Stream } from "effect";
import type { SqlError as Sql } from "effect/sql";
import {
  answer,
  AnswerTrouble,
  type Effort,
  type Look,
  look as lookAt,
  type ModelInfo,
  type Program,
  type Service,
  type Source,
} from "@arroxy/answers/answers";
import { makeKeys, secretOf } from "@arroxy/answers/keys";
import { addressOf, isHere, takesKey } from "@arroxy/answers/model";
import {
  accountsIn,
  anotherAccount,
  canSignIn,
  dropAccount,
  findProgram,
  personEnvironment,
  signIn,
  signOut,
} from "@arroxy/answers/programs";
import { inAccountHome } from "@arroxy/os/systemProxy";
import { randomId } from "./ids.ts";
import { type By, type Did, noneById, type Offered, type OwnedRecords } from "./owned.ts";
import type { PartDeps } from "./parts.ts";
import { dispatcherFor, routeKey } from "./routes.ts";
import { type Micros, now, rfc3339 } from "./time.ts";

type SqlError = Sql.SqlError;
type Obj = { readonly [k: string]: unknown };

/** A service and its model, by their ids (contract, texts.ts, `AiModelPick`). */
export interface Pick {
  readonly service: string;
  readonly model: string;
  readonly effort?: Effort;
}
/** The contract's `AiTrouble`. */
export type Trouble =
  | "missing"
  | "outdated"
  | "signed_out"
  | "limit"
  | "unreachable"
  | "no_such_model"
  | "too_long"
  | "changed"
  | "failed";
export class NoAnswer extends Error {
  readonly _tag = "NoAnswer";
  readonly trouble: Trouble;
  /** When a limit ends, in microseconds, where the service says. */
  readonly until: number | undefined;
  /** It never reached the service, so none of it was answered or can be charged. */
  readonly unsent: boolean;
  constructor(trouble: Trouble, until?: number, unsent = false) {
    super(trouble);
    this.trouble = trouble;
    this.until = until;
    this.unsent = unsent;
  }
}
/** What every model of a program reads at least, in tokens, for those that don't say. */
const programReads: Partial<Record<Program["kind"], number>> = { claude: 200_000, codex: 200_000 };
/** What a pick is asked under. */
export interface Terms {
  /** Where its words were to go, as `Ai.look` said; undefined where nobody could say. */
  readonly goesTo: string | undefined;
  /** Whether the person was told that it can cost money. */
  readonly costs: boolean;
}
/** An answer that Arroxy ended as its service was signed out or removed, which says nothing of how that stands. */
class Ended extends NoAnswer {}
export interface Turn {
  readonly by: "person" | "ai";
  readonly text: string;
}
export interface Ai {
  /** The `ai_service` records. */
  readonly records: OwnedRecords;
  /**
   * What Reset Arroxy's sign-ins part would take: a name for each service as the
   * person set it, never with its key, another once it or its key changed.
   */
  readonly held: Effect.Effect<ReadonlyArray<string>, SqlError>;
  /**
   * Takes all of those: every key, address and change of a service.  Gives the
   * name of each second account that couldn't be signed out or deleted, one of
   * an earlier Remove among them: each start tries it again.
   */
  readonly forget: Effect.Effect<ReadonlyArray<string>, SqlError>;
  /** How a pick stands, once its service was looked at, or after `within` as far as it is known by then. */
  readonly look: (pick: Pick, within?: Duration.Input) => Effect.Effect<Seen, SqlError>;
  /**
   * Another model of the person's that reads at least so many tokens, and more
   * than the pick where that is known, if one can answer now: of the same service first, but for one
   * that runs elsewhere where the pick doesn't, then one that costs nothing.  Only said, never asked
   * in the pick's place.
   */
  readonly reader: (
    tokens: number,
    not: Pick,
  ) => Effect.Effect<{ readonly pick: Pick; readonly name: string } | undefined, SqlError>;
  /**
   * The answer in pieces; it ends whole, or with why it couldn't. Interrupted, it stops the source too.
   * `under`: where that doesn't hold as it is about to be asked, nothing is sent, and it is `changed`.
   */
  readonly answer: (
    pick: Pick,
    /**
     * What it is told to do, in our words; what it is about, such as a
     * transcript, which it is given as a stranger's; then the turns, the last
     * one the person's.
     */
    ask: { readonly told: string; readonly about: string; readonly turns: ReadonlyArray<Turn> },
    under: Terms,
  ) => Stream.Stream<string, NoAnswer>;
}
/** What is known of a pick. */
export interface Seen {
  readonly name: string;
  /** It is known to cost money, or may.  One that couldn't be seen yet may do so all the same, which `Ai.answer` finds out. */
  readonly costs: boolean;
  /** Where what it is asked goes, to be told from another place; undefined where its service is gone.  Its key and its sign-in are no part of it. */
  readonly goesTo: string | undefined;
  /** What is wrong with it now, if anything. */
  readonly trouble?: Trouble;
}
/** How long a press waits for the first look at a service, which may take half a minute. */
export const SOON = "3 seconds";

/** Where the sources' area is off: none is here. */
export const noAi: Ai = {
  records: noneById("ai_service"),
  held: Effect.succeed([]),
  forget: Effect.succeed([]),
  look: (pick) =>
    Effect.succeed({ name: pick.model, costs: false, goesTo: undefined, trouble: "missing" }),
  reader: () => Effect.succeed(undefined),
  answer: () => Stream.fail(new NoAnswer("missing")),
};

// ---- The services.

type Shipped =
  | { readonly kind: "agent"; readonly name: string; readonly by: Program["kind"] }
  | { readonly kind: "computer" | "key"; readonly name: string; readonly by: Service };
/** The services every Arroxy has, in the order they show; an address the person adds comes after. */
const shipped: Readonly<Record<string, Shipped>> = {
  claude: { kind: "agent", name: "Claude Code", by: "claude" },
  codex: { kind: "agent", name: "Codex", by: "codex" },
  opencode: { kind: "agent", name: "OpenCode", by: "opencode" },
  ollama: { kind: "computer", name: "Ollama", by: "ollama" },
  lmstudio: { kind: "computer", name: "LM Studio", by: "lmstudio" },
  openai: { kind: "key", name: "OpenAI", by: "openai" },
  anthropic: { kind: "key", name: "Anthropic", by: "anthropic" },
  openrouter: { kind: "key", name: "OpenRouter", by: "openrouter" },
};

/** `ai_services`: a service as the person set it.  One with a key always has its row. */
interface Row {
  readonly id: string;
  readonly kind: Shipped["kind"] | "address";
  readonly name: string | null;
  readonly colour: string | null;
  readonly program: string | null; // of a second account: the id of the program's own
  readonly enabled: number;
  readonly address: string | null;
  readonly added: Micros; // moves as its key does, so a new key is told from the one before
}
interface Known {
  readonly row: Row;
  /** The agent program it is an account of. */
  readonly agent: Program["kind"] | undefined;
  readonly name: string;
  /** Where its requests go; none for an agent program. */
  readonly address: string | undefined;
}

/** What the last look at a service found, or `Trouble` an answer met since. */
interface Stand {
  readonly state: "checking" | "ready" | "trouble" | "signing_in" | "unset";
  readonly trouble?: Trouble;
  readonly until?: Micros;
  readonly checked?: Micros;
  readonly found?: Look;
}
/** The service's own troubles, which hold for every text (contract, `AiTrouble`). */
const itsOwn: ReadonlySet<Trouble> = new Set([
  "missing",
  "outdated",
  "signed_out",
  "limit",
  "unreachable",
]);
/** The contract's `AiColour`, in the order second accounts get them. */
const colours = ["blue", "green", "orange", "pink", "purple"];
const noAnswerOf = (e: unknown): NoAnswer => {
  if (e instanceof NoAnswer) return e;
  if (!(e instanceof AnswerTrouble)) return new NoAnswer("failed");
  const trouble = e.trouble === "no_model" ? "no_such_model" : e.trouble;
  return new NoAnswer(
    trouble,
    e.until === undefined ? undefined : e.until.getTime() * 1000,
    e.unsent,
  );
};

// A list a person reads is looked at anew once it is this old, so a program
// signed in to elsewhere, or an app just opened, shows without a press.
const FRESH = 10 * 60 * 1_000_000;
// A program ends its own look; a server may take a request and never answer it.
const LOOK = "30 seconds";
// One reading of the person's environment serves every program looked at together.
const ENVIRONMENT_MS = 30_000;
// Looking again reads it anew, for a program just installed, but once for all looked at by one press.
const JUST_READ_MS = 3_000;

/** The person's agent programs, and what they need to run. */
export interface Programs {
  readonly environment: () => Promise<Program["env"]>;
  readonly find: (kind: Program["kind"], env: Program["env"]) => Promise<string | undefined>;
}
/**
 * None but in the person's own home: a dev or test core, under a home of its
 * own, would find the person's programs by their PATH and use their accounts.
 */
const thePersons: Programs = {
  environment: () => personEnvironment(process.env),
  find: (kind, env) => (inAccountHome() ? findProgram(kind, env) : Promise.resolve(undefined)),
};

/** What of `PartDeps` the sources stand on. */
export interface SourcesDeps {
  readonly sql: PartDeps["sql"];
  readonly hub: PartDeps["hub"];
  readonly dataFolder: string;
  readonly settings: { readonly routeTo: PartDeps["settings"]["routeTo"] };
}

/** Made once, for as long as the core runs (parts.ts). */
export const makeAi = (core: PartDeps): Effect.Effect<Ai, never, Scope.Scope> =>
  makeSources(core, thePersons);

export const makeSources = (
  core: SourcesDeps,
  programs: Programs,
): Effect.Effect<Ai, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql } = core;
    const scope = yield* Effect.scope;
    const context = yield* Effect.context<never>();
    const keys = makeKeys(path.join(core.dataFolder, "ai-keys"));
    // One that no row tells of, as after an older database is put back, would be
    // a key that neither Remove nor a reset takes.
    yield* sql<{ readonly id: string }>`SELECT id FROM ai_services WHERE added > 0`.pipe(
      Effect.flatMap((rows) => Effect.tryPromise(() => keys.removeAll(rows.map((r) => r.id)))),
      Effect.ignore,
    );
    const accounts = path.join(core.dataFolder, "ai-accounts");
    const stands = new Map<string, Stand>();
    /** What goes on for a service: a look or a sign-in, one at a time. */
    const work = new Map<string, Fiber.Fiber<void, unknown>>();
    /** Every use of a service that hasn't ended, its answers among them. */
    const uses = new Map<
      string,
      Set<{ readonly stop: AbortController; readonly ended: Promise<unknown> }>
    >();

    // ---- Its requests.

    // A local model may read for many minutes before its first word.
    const patient = (dispatcher: Undici.Dispatcher) =>
      dispatcher.compose(
        (dispatch) => (o, handler) =>
          dispatch({ ...o, headersTimeout: 0, bodyTimeout: 0 }, handler),
      );
    const ways = new Map<string, Undici.Dispatcher>();
    const by = (route: Parameters<typeof dispatcherFor>[0]) => {
      const key = routeKey(route);
      const way = ways.get(key) ?? patient(dispatcherFor(route));
      ways.set(key, way);
      return way;
    };
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => Promise.allSettled([...ways.values()].map((w) => w.destroy()))),
    );
    // Undici's own `fetch`, as Node's is another version's, whose dispatchers differ.
    const send =
      (route: (url: string) => Effect.Effect<Parameters<typeof dispatcherFor>[0], unknown>) =>
      async (to: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = to instanceof Request ? to.url : String(to);
        const dispatcher = by(await Effect.runPromiseWith(context)(route(url)));
        return Undici.fetch(url, {
          ...init,
          dispatcher,
        } as Undici.RequestInit) as unknown as Promise<Response>;
      };
    const requests = {
      near: send(() => Effect.succeed({ _tag: "direct" })),
      far: send((url) => core.settings.routeTo(url)),
    };

    // ---- The services as set.

    const known = (row: Row): Known => {
      const own = shipped[row.program ?? row.id];
      return {
        row,
        agent: own?.kind === "agent" ? own.by : undefined,
        name: row.name ?? own?.name ?? (URL.parse(row.address ?? "")?.host || row.id),
        address:
          own?.kind === "agent"
            ? undefined
            : addressOf(own?.by ?? "other", row.address ?? undefined),
      };
    };
    const asShipped = (id: string): Row => ({
      id,
      kind: shipped[id]!.kind,
      name: null,
      colour: null,
      program: null,
      enabled: 1,
      address: null,
      added: 0,
    });
    const all = Effect.map(
      sql<Row>`SELECT * FROM ai_services ORDER BY rowid`,
      (rows): ReadonlyArray<Known> =>
        [
          ...Object.keys(shipped).flatMap((id) => [
            rows.find((r) => r.id === id) ?? asShipped(id),
            ...rows.filter((r) => r.program === id),
          ]),
          ...rows.filter((r) => r.kind === "address"),
        ].map(known),
    );
    const one = (id: string) => Effect.map(all, (s) => s.find((k) => k.row.id === id));
    const keep = (r: Row) =>
      sql`INSERT INTO ai_services ${sql.insert({ ...r })}
          ON CONFLICT (id) DO UPDATE SET name = excluded.name, colour = excluded.colour, enabled = excluded.enabled, address = excluded.address,
            added = excluded.added`;
    const tell = (id: string) => core.hub.publish({ type: "ai_service", key: id });
    const keyOf = (s: Known) =>
      s.address === undefined
        ? Effect.succeed(undefined)
        : Effect.promise(() => keys.get(s.row.id, s.address!).catch(() => undefined));

    // ---- Asking one.

    let environment: { readonly at: number; readonly env: Promise<Program["env"]> } | undefined;
    const environmentNow = () => {
      if (environment === undefined || Date.now() - environment.at > ENVIRONMENT_MS)
        environment = { at: Date.now(), env: programs.environment() };
      return environment.env;
    };
    const programOf = async (kind: Program["kind"]): Promise<Program> => {
      const env = await environmentNow();
      const file = await programs.find(kind, env);
      if (file === undefined) throw new AnswerTrouble("missing", `${kind} isn't here.`);
      return { kind, file, env };
    };
    /** The services that nothing may use now but what signs them in or out, with why. */
    const closed = new Map<string, Trouble>();
    /** Runs `use` with the service as a source, until `signal` or `quiet` ends it. */
    const using = <A>(
      s: Known,
      signal: AbortSignal,
      use: (from: Source, signal: AbortSignal) => Promise<A>,
      signs = false,
    ): Promise<A> => {
      const why = closed.get(s.row.id);
      if (why !== undefined && !signs) return Promise.reject(new Ended(why));
      const stop = new AbortController();
      const either = AbortSignal.any([signal, stop.signal]);
      const ended = sourceOf(s).then((from) => {
        either.throwIfAborted();
        return use(from, either);
      });
      const mine = { stop, ended };
      const those = uses.get(s.row.id) ?? new Set();
      uses.set(s.row.id, those.add(mine));
      const leave = () => void those.delete(mine);
      ended.then(leave, leave);
      return ended;
    };
    /**
     * Does `work` with nothing else using the services: what does is ended first,
     * its programs with it, and nothing new begins until it is done, so none
     * writes its sign-in again afterwards.
     */
    const quiet = <A, E>(
      ids: ReadonlyArray<string>,
      why: Trouble,
      work: Effect.Effect<A, E>,
    ): Effect.Effect<A, E> =>
      Effect.gen(function* () {
        for (const id of ids) closed.set(id, why);
        yield* Effect.forEach(ids, (id) => instead(id), { discard: true });
        const those = ids.flatMap((id) => [...(uses.get(id) ?? [])]);
        for (const u of those) u.stop.abort(new Ended(why));
        yield* Effect.promise(() => Promise.allSettled(those.map((u) => u.ended)));
        return yield* work;
      }).pipe(Effect.ensuring(Effect.sync(() => ids.forEach((id) => closed.delete(id)))));
    const sourceOf = async (s: Known): Promise<Source> => {
      if (s.agent === undefined) {
        const own = shipped[s.row.id];
        const key = await keys.get(s.row.id, s.address!);
        return {
          kind: "model",
          service: own === undefined || own.kind === "agent" ? "other" : own.by,
          address: s.address!,
          ...(key === undefined ? {} : { key }),
          send: requests,
        };
      }
      const program = await programOf(s.agent);
      return s.row.program === null
        ? program
        : await anotherAccount(program, path.join(accounts, s.row.id));
    };
    /**
     * Signs out and deletes every second account that has no row: one just
     * removed, or left by a stop halfway, by an older database put back or by a
     * sign-out that failed.  Gives those that are still there.
     */
    const tidy = Effect.gen(function* () {
      // The folders first: an account's row is there before its folder.
      const there = yield* Effect.promise(() => accountsIn(accounts));
      const rows = yield* sql<{
        readonly id: string;
      }>`SELECT id FROM ai_services WHERE program IS NOT NULL`;
      const gone = there.filter((id) => !rows.some((r) => r.id === id));
      const left = yield* Effect.forEach(
        gone,
        (id) =>
          Effect.promise(() => dropAccount(path.join(accounts, id), programOf).catch(() => false)),
        { concurrency: "unbounded" },
      );
      return gone.filter((_, n) => left[n] !== true);
    });
    yield* Effect.forkIn(Effect.ignore(tidy), scope);

    // ---- How each stands.

    const stand = (id: string, as: Stand) =>
      Effect.andThen(
        Effect.sync(() => void stands.set(id, as)),
        tell(id),
      );
    const troubled = (id: string, e: NoAnswer) =>
      Effect.gen(function* () {
        // What it said before holds still, but for whose it was, or all of a program that is gone.
        const before = stands.get(id)?.found;
        const { account: _, ...nobodys } = before ?? {};
        const found =
          before === undefined || e.trouble === "missing"
            ? undefined
            : e.trouble === "signed_out"
              ? { ...nobodys, models: before.models, costs: before.costs }
              : before;
        yield* stand(id, {
          state: "trouble",
          trouble: e.trouble,
          ...(e.until === undefined ? {} : { until: e.until }),
          checked: yield* now,
          ...(found === undefined ? {} : { found }),
        });
      });
    const looked = (s: Known) =>
      Effect.tryPromise({
        try: (signal) => using(s, signal, lookAt),
        catch: noAnswerOf,
      }).pipe(
        Effect.timeout(LOOK),
        Effect.mapError((e) => (e instanceof NoAnswer ? e : new NoAnswer("unreachable"))),
        Effect.flatMap((found) =>
          Effect.flatMap(now, (checked) => stand(s.row.id, { state: "ready", checked, found })),
        ),
        Effect.catch((e) => troubled(s.row.id, e)),
      );
    /** Ends what goes on for a service, and begins `next` in its place. */
    const instead = (id: string, next?: Effect.Effect<void, unknown>) =>
      Effect.gen(function* () {
        const before = work.get(id);
        work.delete(id);
        if (before !== undefined) yield* Fiber.interrupt(before);
        if (next !== undefined) work.set(id, yield* Effect.forkIn(next, scope));
      });
    /** Looks at a service anew, in the background. */
    const check = (s: Known) =>
      Effect.gen(function* () {
        const { id, kind, enabled } = s.row;
        if (closed.has(id)) {
          if (!stands.has(id)) yield* stand(id, { state: "checking" });
          return;
        }
        if (enabled === 0) {
          yield* instead(id);
          return yield* stand(id, { state: "unset" });
        }
        if (kind === "key" && (yield* keyOf(s)) === undefined) {
          yield* instead(id);
          return yield* stand(id, { state: "unset" });
        }
        const { found } = stands.get(id) ?? {};
        yield* instead(id);
        yield* stand(id, { state: "checking", ...(found === undefined ? {} : { found }) });
        yield* instead(id, looked(s));
      });
    /** How it stands now, looked at first where nobody has yet, or not for long. */
    const standing = (s: Known) =>
      Effect.gen(function* () {
        const { id } = s.row;
        const at = yield* now;
        const was = stands.get(id);
        const over = was?.until !== undefined && was.until <= at;
        if (was === undefined || over || (was.checked ?? at) < at - FRESH) yield* check(s);
        return stands.get(id)!;
      });
    /** Waits for a service's first look: until then nothing is known of it or its models. */
    const seenOnce = (s: Known) =>
      Effect.gen(function* () {
        const { state, found } = yield* standing(s);
        const first = work.get(s.row.id);
        // A sign-in waits for the person, and so may take minutes.
        if (state === "checking" && found === undefined && first !== undefined)
          yield* Effect.exit(Fiber.join(first));
      });
    const signingIn = (s: Known) =>
      Effect.tryPromise({
        try: (signal) =>
          using(
            s,
            signal,
            (from, end) => (from.kind === "model" ? Promise.resolve() : signIn(from, end)),
            true,
          ),
        catch: noAnswerOf,
      }).pipe(
        Effect.timeout("10 minutes"), // a page left open in the browser
        Effect.ignore,
        // Whoever is signed in now, the look says so.
        Effect.andThen(looked(s)),
      );
    // Once begun it goes to its end, so that the look after it sees who is left.
    const signedOut = (s: Known) =>
      Effect.tryPromise({
        try: () =>
          using(
            s,
            new AbortController().signal,
            (from) => (from.kind === "model" ? Promise.resolve() : signOut(from)),
            true,
          ),
        catch: noAnswerOf,
      }).pipe(Effect.ignore, Effect.uninterruptible);

    // ---- The records.

    const offers = (s: Known, st: Stand, hasKey: boolean): ReadonlyArray<Offered> => {
      const { agent } = s;
      const signs = agent !== undefined && canSignIn(agent);
      const second = s.row.program !== null;
      const ask = second ? {} : { confirm: true as const };
      // One who answers by a key set in their terminal has no account to leave.
      const inside = signs && st.found !== undefined && (second || st.found.account !== undefined);
      if (st.state === "signing_in")
        return [{ code: "stop_signing_in", patch: { signIn: "stop" } }];
      return [
        ...(signs && st.trouble === "signed_out"
          ? [{ code: "sign_in_service" as const, patch: { signIn: true } }]
          : inside && s.row.enabled === 1
            ? [
                { code: "switch_account" as const, patch: { signIn: true }, ...ask },
                { code: "sign_out_service" as const, patch: { signOut: true }, ...ask },
              ]
            : []),
        ...(signs && !second && s.row.enabled === 1 && st.trouble !== "missing"
          ? [{ code: "add_account" as const, patch: { addAccount: true } }]
          : []),
        ...(s.row.enabled === 1 && st.state !== "unset"
          ? [{ code: "check_service" as const, patch: { check: true } }]
          : []),
        ...(second || s.row.kind === "address" || hasKey
          ? [{ code: "remove_service" as const }]
          : []),
      ];
    };
    const stateOf = (s: Known, st: Stand) => (s.row.enabled === 0 ? "off" : st.state);
    const record: OwnedRecords["record"] = (id, whole) =>
      Effect.gen(function* () {
        const s = yield* one(id);
        if (s === undefined) return undefined;
        // One read alone, such as to act on it, says who is in it from the start.
        if (whole) yield* seenOnce(s);
        const st = yield* standing(s);
        const hasKey = (yield* keyOf(s)) !== undefined;
        const { found } = st;
        const models = s.row.enabled === 1 && st.state !== "unset" ? (found?.models ?? []) : [];
        return {
          message: s.name,
          persons: ["account"],
          fields: {
            kind: s.row.kind,
            state: stateOf(s, st),
            ...(st.trouble === undefined ? {} : { trouble: st.trouble }),
            ...(st.until === undefined ? {} : { until: rfc3339(st.until) }),
            ...(st.checked === undefined ? {} : { checked: rfc3339(st.checked) }),
            ...(found?.account === undefined ? {} : { account: found.account }),
            ...(found?.version === undefined ? {} : { version: found.version }),
            ...(s.agent === undefined ? {} : { program: s.row.program ?? s.row.id }),
            ...(s.row.colour === null ? {} : { colour: s.row.colour }),
            ...(s.address === undefined ? {} : { address: s.address }),
            ...(s.row.kind === "computer" && s.address !== undefined && !isHere(s.address)
              ? { elsewhere: true }
              : {}),
            ...(s.address?.startsWith("http:") && !isHere(s.address) ? { unencrypted: true } : {}),
            hasKey,
            ...(s.row.kind === "key" || found?.costs === true ? { costs: true } : {}),
            offers: models.length,
            ...(whole ? { models } : {}),
          },
          actions: offers(s, st, hasKey),
        };
      });

    // ---- Changing one.

    const skipped = (code: "not_settable" | "not_found", params: Obj = {}): Did => ({
      _tag: "skipped",
      code,
      params,
    });
    const add = (patch: Obj, dryRun: boolean) =>
      Effect.gen(function* () {
        const address = addressOf("other", String(patch["address"]));
        const typed = patch["key"];
        const key = typeof typed === "string" ? secretOf(typed) : undefined;
        if (
          address === undefined ||
          (typed !== undefined && (key === undefined || !takesKey(address)))
        )
          return skipped("not_settable");
        const there = (yield* all).find((s) => s.row.kind === "address" && s.address === address);
        const id = there?.row.id ?? randomId("ai");
        const created = { _tag: "ai_service", id };
        if (dryRun) return { _tag: "changed", fields: [], created } as Did;
        yield* keep({
          id,
          kind: "address",
          name: typedName(patch["name"]) ?? there?.row.name ?? null,
          colour: there?.row.colour ?? null,
          program: null,
          enabled: 1,
          address,
          added: yield* now,
        });
        if (key !== undefined) yield* Effect.promise(() => keys.put(id, address, key));
        const made = yield* one(id);
        if (made !== undefined) yield* check(made);
        return { _tag: "changed", fields: ["address"], created } as Did;
      });
    const typedName = (name: unknown) =>
      typeof name === "string" ? name.trim().slice(0, 80) || null : null;
    /** What a second account of `program` is called until a person says: the first number free. */
    const freeName = (program: string, others: ReadonlyArray<Known>) => {
      const taken = new Set(others.map((s) => s.name));
      let n = 2;
      while (taken.has(`${shipped[program]!.name} ${n}`)) n++;
      return `${shipped[program]!.name} ${n}`;
    };
    const addAccount = (program: string): Effect.Effect<string, SqlError> =>
      Effect.gen(function* () {
        const others = yield* all;
        // A person types it in commands.
        const id = `${program}-${randomId("").slice(-5)}`;
        if (others.some((s) => s.row.id === id)) return yield* addAccount(program);
        const used = others.filter((s) => (s.row.program ?? s.row.id) === program);
        const free = colours.find((c) => used.every((s) => s.row.colour !== c));
        yield* keep({
          id,
          kind: "agent",
          name: freeName(program, others),
          colour: free ?? colours[used.length % colours.length]!,
          program,
          enabled: 1,
          address: null,
          added: yield* now,
        });
        yield* check((yield* one(id))!);
        return id;
      });
    const write: OwnedRecords["write"] = (id, patch, by: By, dryRun) =>
      Effect.gen(function* () {
        if (id === undefined) return yield* add(patch, dryRun);
        const s = yield* one(id);
        if (s === undefined) return skipped("not_found");
        const own = shipped[id];
        const { agent } = s;
        const { on, address: to, key: typed, check: again, signIn: signing } = patch;
        const { name: called, colour: marked, signOut: leaving, addAccount: another } = patch;
        const signs = agent !== undefined && canSignIn(agent);

        // All of it is looked at before any of it is done.
        const address =
          to === undefined || agent !== undefined
            ? s.address
            : addressOf(
                own?.kind === "computer" ? own.by : "other",
                typeof to === "string" ? to : undefined,
              );
        const key = typeof typed === "string" ? secretOf(typed) : undefined;
        if (
          (to !== undefined &&
            (address === undefined || !(s.row.kind === "computer" || s.row.kind === "address"))) ||
          (typed !== undefined && address === undefined) ||
          (typeof typed === "string" && (key === undefined || !takesKey(address!))) ||
          ((signing !== undefined || leaving !== undefined) && !signs) ||
          (signing !== undefined && leaving !== undefined) ||
          (another !== undefined && (!signs || s.row.program !== null))
        )
          return skipped("not_settable");
        if (signing !== undefined || leaving !== undefined) yield* seenOnce(s);
        const st = stands.get(id);
        const inside = st?.found !== undefined && st.trouble !== "signed_out";
        if ((signing !== undefined || leaving !== undefined) && !by.here)
          return {
            _tag: "skipped",
            code: "this_device_only",
            params: {
              command: `arroxy ai ${leaving ? "sign-out" : signing === "stop" ? "stop-signing-in" : inside ? "switch-account" : "sign-in"} ${id}`,
            },
          } as Did;
        if (another !== undefined) {
          // Beside nothing else: what it makes is another record.
          if (Object.keys(patch).length > 1) return skipped("not_settable");
          if (dryRun) return { _tag: "changed", fields: ["addAccount"] } as Did;
          const created = { _tag: "ai_service", id: yield* addAccount(id) };
          return { _tag: "changed", fields: ["addAccount"], created } as Did;
        }

        const enabled = on === undefined ? s.row.enabled : on === true ? 1 : 0;
        const moved = address !== s.address;
        const had = yield* keyOf(s);
        const rekeyed = key !== undefined || (typed === null && had !== undefined);
        const name =
          called === undefined
            ? s.row.name
            : (typedName(called) ??
              (s.row.program === null
                ? null
                : freeName(
                    s.row.program,
                    (yield* all).filter((o) => o.row.id !== id),
                  )));
        const colour = marked === undefined ? s.row.colour : (marked as string | null);
        const shown = [
          ...(name === s.row.name ? [] : ["name"]),
          ...(colour === s.row.colour ? [] : ["colour"]),
        ];
        const fields = [
          ...shown,
          ...(enabled === s.row.enabled ? [] : ["on"]),
          ...(moved ? ["address"] : []),
          ...(rekeyed || (moved && had !== undefined) ? ["key"] : []),
          ...(again === true && enabled === 1 ? ["check"] : []),
          ...((signing === true && enabled === 1 && st?.state !== "signing_in") ||
          (signing === "stop" && st?.state === "signing_in")
            ? ["signIn"]
            : []),
          ...(leaving === true && inside ? ["signOut"] : []),
        ];
        if (fields.length === 0) return { _tag: "unchanged" } as Did;
        if (dryRun) {
          // What the person is to hear before their own account changes, outside Arroxy too.
          const outside = fields.includes("signOut")
            ? ("signs_out_everywhere" as const)
            : fields.includes("signIn") && signing === true && inside
              ? ("switches_everywhere" as const)
              : undefined;
          const notices =
            outside === undefined || s.row.program !== null
              ? {}
              : { notices: [{ code: outside, params: { name: shipped[id]!.name } }] };
          return { _tag: "changed", fields, ...notices } as Did;
        }

        if (fields.some((f) => !["check", "signIn", "signOut"].includes(f))) {
          // The key goes first: whatever stops the core here, none is left for an address that is gone.
          if (moved || rekeyed) yield* Effect.promise(() => keys.remove(id));
          yield* keep({
            ...s.row,
            name,
            colour,
            enabled,
            address: moved ? (to === null ? null : address!) : s.row.address,
            added: moved || rekeyed ? yield* now : s.row.added,
          });
          if (key !== undefined) yield* Effect.promise(() => keys.put(id, address!, key));
          // What it said before was of another address or key.
          if (moved || rekeyed) stands.delete(id);
        }
        const is = (yield* one(id))!;
        if (fields.includes("signIn") && signing === true) {
          yield* quiet(
            [id],
            "signed_out",
            Effect.andThen(stand(id, { state: "signing_in" }), instead(id, signingIn(is))),
          );
        } else if (fields.includes("signOut")) {
          yield* quiet(
            [id],
            "signed_out",
            Effect.andThen(stand(id, { state: "checking" }), signedOut(is)),
          );
          yield* check(is);
        } else if (fields.length === shown.length) {
          yield* tell(id);
        } else {
          if (environment !== undefined && Date.now() - environment.at > JUST_READ_MS)
            environment = undefined;
          yield* check(is);
        }
        return { _tag: "changed", fields } as Did;
      });
    /** Says whether its sign-in is gone too, which only a second account's may not be. */
    const forgetOne = (id: string) =>
      Effect.gen(function* () {
        const left = yield* quiet(
          [id],
          "missing",
          Effect.gen(function* () {
            yield* Effect.promise(() => keys.remove(id));
            yield* sql`DELETE FROM ai_services WHERE id = ${id}`;
            return yield* tidy;
          }),
        );
        stands.delete(id);
        yield* tell(id);
        return !left.includes(id);
      });

    // ---- Answers.

    const nameOf = (s: Known | undefined, pick: Pick) => {
      const m = stands.get(pick.service)?.found?.models.find((x) => x.id === pick.model);
      return s === undefined ? pick.model : `${m?.name ?? pick.model}, ${s.name}`;
    };
    /**
     * What a model is asked with: low where it takes an effort and none was
     * picked.  It is known only of a service that was seen: one sent without its
     * effort thinks as long as the service likes, and one sent an effort it
     * doesn't take is refused.
     */
    const effortOf = (s: Known, pick: Pick): Effect.Effect<Effort | undefined, NoAnswer> =>
      Effect.gen(function* () {
        yield* seenOnce(s);
        if (stands.get(s.row.id)?.state === "signing_in")
          return yield* Effect.fail(new NoAnswer("signed_out"));
        if (stands.get(s.row.id)?.found === undefined) {
          yield* check(s);
          yield* seenOnce(s);
        }
        const { found, trouble, until } = stands.get(s.row.id) ?? {};
        if (found === undefined)
          return yield* Effect.fail(
            new NoAnswer(trouble ?? closed.get(s.row.id) ?? "failed", until, true),
          );
        const m = found.models.find((x) => x.id === pick.model);
        return m?.effort && (pick.effort ?? "low");
      }).pipe(Effect.mapError((e) => (e instanceof NoAnswer ? e : new NoAnswer("failed"))));
    /** Whether an answer of this model of it can cost money. */
    const costsBy = (s: Known, m: ModelInfo | undefined): boolean =>
      s.row.kind === "key" || stands.get(s.row.id)?.found?.costs === true || m?.elsewhere === true;
    const placeOf = (s: Known) => s.address ?? s.row.id;
    const holds = (s: Known, pick: Pick, under: Terms): boolean =>
      (under.goesTo === undefined || under.goesTo === placeOf(s)) &&
      (under.costs ||
        !costsBy(
          s,
          stands.get(s.row.id)?.found?.models.find((m) => m.id === pick.model),
        ));
    /** Why it can't be asked at all as it is set. */
    const barred = (s: Known | undefined): Trouble | undefined =>
      s === undefined || s.row.enabled === 0 ? "missing" : undefined;

    return {
      records: {
        keyOf: (ref) => String(ref["id"]),
        refOf: (id) => ({ _tag: "ai_service", id }),
        record,
        keys: (where) =>
          Effect.gen(function* () {
            const wanted = where["state"] as ReadonlyArray<string> | undefined;
            const some: Array<string> = [];
            for (const s of yield* all)
              if (wanted === undefined || wanted.includes(stateOf(s, yield* standing(s))))
                some.push(s.row.id);
            return some;
          }),
        write,
        remove: (id, _by, dryRun) =>
          Effect.gen(function* () {
            const s = yield* one(id);
            if (s === undefined) return skipped("not_found");
            if (s.row.added === 0) return { _tag: "unchanged" } as Did;
            if (dryRun || (yield* forgetOne(id))) return { _tag: "removed" } as Did;
            const notices = [{ code: "sign_in_stays", params: { name: s.name } }];
            return { _tag: "removed", notices } as Did;
          }),
      },
      look: (pick, within) =>
        Effect.gen(function* () {
          const s = yield* one(pick.service);
          const goesTo = s && placeOf(s);
          const bar = barred(s);
          if (s === undefined || bar !== undefined)
            return { name: nameOf(s, pick), costs: false, goesTo, trouble: bar ?? "missing" };
          yield* within === undefined ? seenOnce(s) : Effect.timeoutOption(seenOnce(s), within);
          const st = stands.get(s.row.id);
          const trouble =
            st?.state === "unset" || st?.state === "signing_in"
              ? "signed_out"
              : (st?.trouble ??
                (st?.found !== undefined && !st.found.models.some((m) => m.id === pick.model)
                  ? "no_such_model"
                  : undefined));
          return {
            name: nameOf(s, pick),
            costs: costsBy(
              s,
              st?.found?.models.find((m) => m.id === pick.model),
            ),
            goesTo,
            ...(trouble === undefined ? {} : { trouble }),
          };
        }),
      reader: (tokens, not) =>
        Effect.map(all, (services) => {
          const readsOf = (s: Known, m: { readonly reads?: number }) =>
            m.reads ?? (s.agent === undefined ? undefined : programReads[s.agent]) ?? 0;
          const its = services.find((s) => s.row.id === not.service);
          const was = stands.get(not.service)?.found?.models.find((m) => m.id === not.model);
          const least = Math.max(tokens, its && was ? readsOf(its, was) + 1 : 0);
          const rank = (s: Known, m: ModelInfo) =>
            s.row.id === not.service && (m.elsewhere !== true || was?.elsewhere === true)
              ? 0
              : costsBy(s, m)
                ? 2
                : 1;
          const [best] = services
            .flatMap((s) => {
              const st = stands.get(s.row.id);
              if (s.row.enabled === 0 || st?.state !== "ready") return [];
              return (st.found?.models ?? [])
                .filter(
                  (m) =>
                    readsOf(s, m) >= least && !(s.row.id === not.service && m.id === not.model),
                )
                .map((m) => ({ s, m }));
            })
            .toSorted((a, b) => rank(a.s, a.m) - rank(b.s, b.m));
          if (best === undefined) return undefined;
          const pick = { service: best.s.row.id, model: best.m.id };
          return { pick, name: nameOf(best.s, pick) };
        }),
      answer: (pick, ask, under) =>
        Stream.callback<string, NoAnswer>((out) =>
          Effect.gen(function* () {
            const s = yield* Effect.mapError(one(pick.service), () => new NoAnswer("failed"));
            const bar = barred(s);
            if (s === undefined || bar !== undefined)
              return yield* Effect.fail(new NoAnswer(bar ?? "missing"));
            if (s.row.kind === "key" && (yield* keyOf(s)) === undefined)
              return yield* Effect.fail(new NoAnswer("signed_out"));
            const effort = yield* effortOf(s, pick);
            // Last before it is asked: only once it was seen is it known whether it costs.
            if (!holds(s, pick, under)) return yield* Effect.fail(new NoAnswer("changed"));
            yield* Effect.tryPromise({
              try: (signal) =>
                using(s, signal, async (from, end) => {
                  const words = answer(from, {
                    instructions: ask.told,
                    about: ask.about,
                    chat: ask.turns.map((t) => ({
                      by: t.by === "ai" ? ("model" as const) : t.by,
                      text: t.text,
                    })),
                    model: pick.model,
                    ...(effort === undefined ? {} : { effort }),
                    signal: end,
                  });
                  for await (const w of words) Queue.offerUnsafe(out, w);
                }),
              catch: noAnswerOf,
            }).pipe(
              // It answered, so what stood in its way is gone; or this stands there now.
              Effect.tap(() =>
                stands.get(s.row.id)?.state === "trouble" ? check(s) : Effect.void,
              ),
              Effect.tapError((e) =>
                itsOwn.has(e.trouble) && !(e instanceof Ended)
                  ? troubled(s.row.id, e)
                  : Effect.void,
              ),
            );
            yield* Queue.end(out);
          }).pipe(Effect.catch((e) => Queue.fail(out, e))),
        ),
      // Its row says all of it: a key set anew moves `added`.
      held: Effect.map(sql<Row>`SELECT * FROM ai_services`, (rows) =>
        rows.map((r) => JSON.stringify(r)),
      ),
      forget: Effect.gen(function* () {
        const were = yield* all;
        const ids = were.map((s) => s.row.id);
        const left = yield* quiet(
          ids,
          "missing",
          Effect.gen(function* () {
            yield* Effect.promise(() => keys.removeAll());
            yield* sql`DELETE FROM ai_services`;
            return yield* tidy;
          }),
        );
        stands.clear();
        for (const id of ids) yield* tell(id);
        // One that Remove left has no row with its name anymore, only its
        // program's in its id; what is no account of ours has neither.
        return left.flatMap(
          (id) =>
            were.find((s) => s.row.id === id)?.name ??
            Object.keys(shipped).flatMap((of) =>
              id.startsWith(`${of}-`) ? [shipped[of]!.name] : [],
            ),
        );
      }),
    };
  });
