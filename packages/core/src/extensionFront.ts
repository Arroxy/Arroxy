// The browser extension's way into the front.  What it may ask and see is
// named in extensionMay.ts; here each call is held to that against the records
// as they stand, and goes on as any client's does.
//
// Callers can rely on:
// - **Every call and watch of an extension's session goes through here,** and
//   is refused while the person lets no browser reach Arroxy; a watch ends as
//   they turn that off.
// - **What it adds stays within its limits,** also where calls come together.
// - **A refusal says which value, never in words,** since they may quote what
//   the person set.

import * as dns from "node:dns/promises";
import * as os from "node:os";
import { refusals } from "@arroxy/contract/codes";
import { decodeStrict } from "@arroxy/contract/decode";
import { CookiePush, PressEdit } from "@arroxy/contract/extension";
import { sidesAround } from "@arroxy/os/localAddress";
import { Effect, Semaphore, Stream } from "effect";
import { said } from "./english.ts";
import * as extensionMay from "./extensionMay.ts";
import { type Hub, isBehind } from "./hub.ts";
import type { Obj, Path } from "./namedKeys.ts";
import { type Settings, shippedSettings } from "./settings.ts";
import type { ExtensionAsks, SignIns } from "./signins.ts";
import type { Session, Tasks } from "./tasks.ts";
import { now } from "./time.ts";

type Refused = { readonly [k: string]: unknown };
type Refusal = { readonly _tag: string; readonly message: string; readonly [k: string]: unknown };

// The addresses the system gives a name, its hosts file's included.
const addressesOf = (name: string): Promise<ReadonlyArray<string>> =>
  dns.lookup(name, { all: true }).then((all) => all.map((a) => a.address));
const ownAddresses = (): ReadonlyArray<string> =>
  Object.values(os.networkInterfaces()).flatMap((i) => (i ?? []).map((a) => a.address));
// How long an add may wait for its names' look-ups, and how many go at once,
// few, since each holds one of the threads the core's files are read on.
const NAMES_WAIT = "5 seconds";
const NAMES_AT_ONCE = 8;

export const makeExtensionFront = (deps: {
  readonly tasks: Pick<Tasks, "addedByExtension" | "addedFrom" | "browserGoesOn">;
  readonly settings: Settings;
  readonly signIns: SignIns;
  readonly hub: Hub;
  readonly refuse: (r: Refusal) => Effect.Effect<never, Refused>;
  /** The record a ref names, as `session` reads it. */
  readonly record: (ref: Obj, session: Session) => Effect.Effect<unknown, Refused>;
  /** Carries out a call of any client's, notes it as used, and answers it to its session's device. */
  readonly answers: (
    method: string,
    payload: unknown,
    session: Session,
  ) => Effect.Effect<unknown, Refused>;
  /** Notes a call as used. */
  readonly called: (
    method: string,
    payload: unknown,
    session: Session,
    answer?: unknown,
  ) => Effect.Effect<void>;
  readonly watched: (json: unknown, session: Session) => Stream.Stream<unknown, Refused>;
  /** What a session's device is sent of a value. */
  readonly toSession: (v: unknown, session: Session) => Effect.Effect<unknown>;
  /** A sign-in write's skips for a site. */
  readonly skip: (site: string) => Parameters<SignIns["pushFrom"]>[2];
  /** The addresses this computer's resolver gives a name; the system's own without it. */
  readonly addressesOf?: (name: string) => Promise<ReadonlyArray<string>>;
  /** This computer's own addresses, a test's own in a test. */
  readonly ownAddresses?: () => ReadonlyArray<string>;
}) => {
  const { tasks, settings, signIns, hub, refuse, toSession } = deps;

  // Whether the person lets no browser reach Arroxy.
  const extensionsOff = Effect.suspend(() =>
    Effect.map(
      settings.read("browser_extension"),
      (r) => (r.value ?? shippedSettings["browser_extension"]) === false,
    ),
  ).pipe(Effect.orDie);
  const around = sidesAround(deps.ownAddresses ?? ownAddresses);
  // The index of the first of `links` that leads to this computer or its
  // network, by its name or by a public address this network has, but one at
  // the very address of `page`.  A name is looked up only where a request to it
  // goes out directly: a proxy looks names up itself, and the person chose it
  // so that this computer doesn't.  One that gives no answer in time passes:
  // its download asks again, and reaches only what any pasted link does.
  const leadsHome = (links: ReadonlyArray<unknown>, page: unknown) =>
    Effect.gen(function* () {
      const home = new Set<string>();
      const from = URL.parse(String(page))?.hostname;
      yield* Effect.forEach(
        extensionMay.namesOf(links),
        ([name, link]) =>
          Effect.gen(function* () {
            const said = around.written(name);
            if (said !== undefined) {
              if (said === "local" && name !== from) home.add(name);
              return;
            }
            const route = yield* Effect.orDie(settings.routeTo(link));
            if (route._tag !== "direct") return;
            const found = yield* Effect.promise(() =>
              (deps.addressesOf ?? addressesOf)(name).catch((): ReadonlyArray<string> => []),
            );
            if (found.some((ip) => around.sideOf(ip) === "local")) home.add(name);
          }),
        { concurrency: NAMES_AT_ONCE, discard: true },
      ).pipe(Effect.timeoutOption(NAMES_WAIT));
      const n = links.findIndex((l) => home.has(URL.parse(String(l))?.hostname ?? ""));
      return n < 0 ? undefined : n;
    });

  // An answer, or a watch's event, as the browser extension is sent it: of a
  // sign-in what became of the cookies it pushed, as it asks (`by`), in place of
  // its record.
  const toExtension = (method: string, a: unknown, by: ExtensionAsks) =>
    Effect.gen(function* () {
      const its = (r: unknown) =>
        Effect.gen(function* () {
          const record = r as Obj | undefined;
          if (record?.["_tag"] !== "signin") return r;
          const ref = record["ref"] as Obj;
          const given = yield* signIns.forExtension(String(ref["site"]), by);
          return { _tag: "signin", ref, ...given };
        });
      const at = a as Obj;
      if (method === "get") return extensionMay.answered(method, yield* its(a));
      return extensionMay.answered(method, {
        ...at,
        ...(at["record"] === undefined ? {} : { record: yield* its(at["record"]) }),
        ...(Array.isArray(at["records"])
          ? { records: yield* Effect.forEach(at["records"], its) }
          : {}),
      });
    });
  const notForExtension = (
    path: Path,
    code: "not_for_extensions" | "extensions_off" | "extension_full" = "not_for_extensions",
  ) =>
    refuse({
      _tag: "invalid",
      message: refusals.invalid.message,
      problems: [{ path, ...said(code) }],
    });
  // `work`, which makes at least `many` downloads for the browser extension,
  // where what it added leaves room for them.  One at a time, so that calls sent
  // together each count what the others made.
  const extensionRoom = Semaphore.makeUnsafe(1);
  const withinLimits = <A, E, R>(many: number, work: Effect.Effect<A, E, R>) =>
    extensionRoom.withPermits(1)(
      Effect.gen(function* () {
        const since = (yield* now) - extensionMay.LATELY;
        const { waiting, lately } = yield* Effect.orDie(tasks.addedByExtension(since));
        if (waiting + many > extensionMay.MOST_WAITING || lately + many > extensionMay.MOST_LATELY)
          return yield* notForExtension([], "extension_full");
        return yield* work;
      }),
    );
  // Has Sign-ins hear which browser a call is from, before anything else of it
  // counts; answers whether what it names as its place is no one's.
  const heardFrom = (method: string, json: unknown) => {
    const speaks = extensionMay.speaksOf(method, json);
    return speaks === undefined ? Effect.succeed(false) : signIns.meets(speaks);
  };
  // A call of the browser extension's, as the core is to take it, or refused
  // (extensionMay.ts).  Its edit is one press, whose call is the record's own.
  const askedByExtension = (method: string, json: unknown, session: Session) =>
    Effect.gen(function* () {
      const no = notForExtension;
      if (yield* extensionsOff) return yield* no([], "extensions_off");
      const a = extensionMay.asked(method, json);
      if ("not" in a) return yield* no(a.not.path);
      if (extensionMay.asksDevice(method, a.payload))
        return { ref: { _tag: "device", id: session.device } };
      if (method === "add") {
        const links = (a.payload["inputs"] as ReadonlyArray<Obj> | undefined) ?? [];
        const bad = yield* leadsHome(
          links.map((i) => i["url"]),
          (a.payload["facts"] as Obj | undefined)?.["page"],
        );
        if (bad !== undefined) return yield* no(["inputs", bad]);
      }
      for (const [id, at] of extensionMay.readsOf(a.payload)) {
        const read = yield* deps.record({ _tag: "task", id }, session);
        if (!extensionMay.isIts(read as Obj)) return yield* no(at);
      }
      const isFromNowhere = yield* heardFrom(method, json);
      // An add and a press alone start downloads, which may want its sign-in at once.
      if (method === "add" || method === "edit")
        yield* signIns.begins(extensionMay.speaksOf(method, json)?.places ?? []);
      if (method === "add" && isFromNowhere) {
        const { place: _, ...facts } = a.payload["facts"] as Obj;
        return { ...a.payload, facts };
      }
      if (method !== "edit") return a.payload;
      const edit = decodeStrict(PressEdit, a.payload);
      if (edit._tag === "Failure") return yield* refuse(edit.failure as Refusal);
      const [item, ...more] = edit.success.batch;
      if (item === undefined || more.length > 0) return yield* no(["batch"]);
      const record = yield* toSession(
        yield* deps.record(item.ref, session),
        session,
      ) as Effect.Effect<Obj>;
      const at = ["batch", 0, "patch", "press"];
      if (!extensionMay.isIts(record)) return yield* no(["batch", 0, "ref"]);
      const link = item.patch.press.slots?.link;
      const page =
        link === undefined ? undefined : yield* Effect.orDie(tasks.addedFrom(item.ref.id));
      if (link !== undefined && (yield* leadsHome([link], page)) !== undefined)
        return yield* no([...at, "slots", "link"]);
      const press = extensionMay.pressed(record, item.patch.press, page);
      if (press !== undefined && "not" in press) return yield* no([...at, ...press.not.path]);
      return press === undefined || record["revision"] !== item.revision
        ? yield* refuse({
            _tag: "stale",
            message: refusals.stale.message,
            changed: [{ ref: record["ref"], revision: record["revision"] }],
          } as Refusal)
        : press.payload;
    });

  // The browser extension's push of one site's cookies, which goes to Sign-ins
  // by itself; none where the edit is something else.
  const pushedByExtension = (json: unknown) =>
    Effect.gen(function* () {
      const pushed = extensionMay.pushes(json);
      if (pushed === undefined) return undefined;
      if (yield* extensionsOff) return yield* notForExtension([], "extensions_off");
      if ("not" in pushed) return yield* notForExtension(pushed.not.path);
      const sent = decodeStrict(CookiePush, json);
      if (sent._tag === "Failure") return yield* refuse(sent.failure as Refusal);
      const { site, push } = pushed;
      yield* heardFrom("edit", json);
      // One that takes back what it gave is heard wherever Arroxy has nothing any more.
      if (
        push.stop !== true &&
        (yield* signIns.forExtension(site, { ids: [], places: [] })) === undefined
      )
        return yield* notForExtension(["batch", 0, "ref", "site"]);
      const report = yield* signIns.pushFrom(site, push, deps.skip(site));
      return { results: [report] };
    });

  return {
    call: (method: string, json: unknown, session: Session) =>
      Effect.gen(function* () {
        const pushed = method === "edit" ? yield* pushedByExtension(json) : undefined;
        if (pushed !== undefined) {
          yield* deps.called(method, json, session, pushed);
          return pushed;
        }
        const payload = yield* askedByExtension(method, json, session);
        const makes = extensionMay.makesOf(method, json);
        const a = yield* makes === undefined
          ? deps.answers(method, payload, session)
          : withinLimits(makes, deps.answers(method, payload, session));
        const why = extensionMay.browserGoesOn(method, json);
        if (why !== undefined) yield* Effect.orDie(tasks.browserGoesOn(why.task, why.why));
        return a;
      }).pipe(
        Effect.flatMap((a) => toExtension(method, a, extensionMay.signInsOf(json))),
        Effect.mapError(extensionMay.refusalOf),
      ),
    watch: (json: unknown, session: Session) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // From before the setting is read, so no change of it is missed.
          const changes = (yield* hub.since(hub.current())) ?? Stream.empty;
          const payload = yield* askedByExtension("watch", json, session);
          const turnedOff = changes.pipe(
            Stream.filterEffect((e) =>
              isBehind(e) || (e.change.type === "setting" && e.change.key === "browser_extension")
                ? extensionsOff
                : Effect.succeed(false),
            ),
            Stream.runHead,
          );
          const by = extensionMay.signInsOf(json);
          // Kept open with the watch: it may be asked for cookies meanwhile.
          if (by.places.length > 0) yield* signIns.listening(by);
          return deps.watched(payload, session).pipe(
            Stream.mapEffect((e) => toExtension("watch", e, by)),
            Stream.interruptWhen(turnedOff),
          );
        }),
      ).pipe(Stream.mapError(extensionMay.refusalOf)),
  };
};
