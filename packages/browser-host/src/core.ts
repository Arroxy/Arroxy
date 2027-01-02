// The core of this computer's data folder, for an extension (host.ts,
// `Door`): how it stands, followed for as long as the host runs, and the
// session with it while it is ready.
//
// **Following never starts nor replaces a core:** it only connects, so an
// older one is left as it is.  Opening the app is a press's alone, and what the
// app then does about an older core is the app's.

import { Cause, Deferred, Effect, Exit, Schedule, Scope, Stream } from "effect";
import type { ArroxyState } from "@arroxy/contract/browserHost";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { AT_DOWNLOAD, connect, HIDDEN, type Launch } from "@arroxy/client/node/connect";
import { type ConnectError, Refused, type Session } from "@arroxy/client/session";
import { isUserDataFolder } from "@arroxy/os/dataFolder";
import { lockHeld } from "@arroxy/os/lock";
import type { Door } from "./host.ts";

// How often it looks where nothing tells it: no core runs, one starts or
// stops, or browsers are turned away.
const LOOK = "1 second";
// How long a first look may keep an extension waiting before it hears what
// the data folder alone says.
const FIRST = "1 second";
// How long an app that was opened may say nothing, neither ending nor taking
// the data folder, before it counts as on its way: on Windows it is started by
// a program that takes a few seconds itself, and ending that sooner would
// leave nothing opened.
const ON_ITS_WAY = "20 seconds";

/** What `coreDoor` is given; a test gives its own `launch`. */
export interface DoorHost {
  readonly folder: string;
  // How the app is opened (`launchApp`), or none where it can't be.
  readonly launch: Launch | undefined;
  /** Whether this host's own files are gone, as the portable build's are once it is quit. */
  readonly gone: () => boolean;
  /**
   * Called where the core that runs now is another app's than this host, after
   * one of this host's own, or where none runs and this host's files are gone:
   * Arroxy was updated, quit or removed, and the browser finds the current
   * host, or none, once this one has ended.
   */
  readonly outdated: () => void;
}

const isOff = (e: unknown) =>
  e instanceof Refused &&
  ((e.refusal["problems"] as ReadonlyArray<{ readonly code?: unknown }> | undefined) ?? []).some(
    (p) => p.code === "extensions_off",
  );

// A set of downloads with none in it, whose watch lasts as long as browsers may
// reach the core: turning them away ends it, or refuses it.
const nothing = { of: { _tag: "task", where: { ids: ["none"] } } };

/** The door to the core of `folder`, and what ends its following. */
export const coreDoor = (
  h: DoorHost,
): { readonly door: Door; readonly close: () => Promise<void> } => {
  const known = Deferred.makeUnsafe<ArroxyState>();
  let state: ArroxyState | undefined;
  let told: (state: ArroxyState) => void = () => {};
  let session: Session | undefined;
  // Whether a core of this host's own app has been met.
  let own = false;

  const tell = (next: ArroxyState) => {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    const first = state === undefined;
    state = next;
    if (first) Deferred.doneUnsafe(known, Exit.succeed(next));
    else told(next);
  };

  // No core answers: none runs, or one holds the folder and doesn't listen yet,
  // or no longer.
  const silent = (): ArroxyState =>
    lockHeld(h.folder) !== true
      ? { is: "closed" }
      : state?.is === "ready" || state?.is === "off" || state?.is === "stopping"
        ? { is: "stopping" }
        : { is: "starting" };

  const without = (e: ConnectError): ArroxyState => {
    if (e.code === "none_running" || e.code === "unreachable" || e.code === "closed")
      return silent();
    if (e.refused?.code === "contract_mismatch") {
      if (e.refused.older === "daemon") return { is: "core_older" };
      if (own) h.outdated();
    }
    if (e.refused?.code === "not_ready") {
      const at = e.refused.params?.["state"];
      if (at === "stopping") return { is: "stopping" };
      // Its words may hold a path: only the code goes on.
      return { is: "failed", code: e.failure?.code ?? "start_failed" };
    }
    return { is: "failed", code: e.refused?.code ?? e.code };
  };

  // The session's life: ready until the core ends it, or turns browsers away.
  // Answers whether it was ever ready.
  const serve = (s: Session) =>
    Effect.gen(function* () {
      let ready = false;
      const end = yield* Effect.exit(
        Stream.runForEach(s.watch(nothing), (e) =>
          Effect.sync(() => {
            if ((e as { readonly _tag?: unknown })._tag !== "live") return;
            ready = true;
            session = s;
            tell({ is: "ready" });
          }),
        ),
      );
      session = undefined;
      const why = Exit.isFailure(end) ? Cause.squash(end.cause) : undefined;
      if (why instanceof Refused)
        tell(isOff(why) ? { is: "off" } : { is: "failed", code: "refused" });
      return ready;
    });

  const follow = Effect.gen(function* () {
    for (;;) {
      const met = yield* Effect.exit(
        Effect.scoped(
          Effect.gen(function* () {
            const s = yield* connect(h.folder, "extension", (hello) =>
              tell({ is: hello.state.code === "migrating" ? "migrating" : "starting" }),
            );
            if (s.hello.versions.app === APP_VERSION) own = true;
            else if (own) h.outdated();
            return yield* serve(s);
          }),
        ),
      );
      if (Exit.isFailure(met)) {
        const e = Cause.squash(met.cause) as Partial<ConnectError>;
        tell(
          e._tag === "ConnectError"
            ? without(e as ConnectError)
            : { is: "failed", code: "start_failed" },
        );
        // What it would open is gone as well.
        if (state?.is === "closed" && h.gone()) h.outdated();
      }
      // One that was ready is asked at once why it ended.
      if (Exit.isFailure(met) || !met.value) yield* Effect.sleep(LOOK);
    }
  });

  const scope = Effect.runSync(Scope.make());
  const first = Effect.andThen(
    Effect.sleep(FIRST),
    Effect.sync(() => {
      if (state === undefined) tell(silent());
    }),
  );
  Effect.runSync(
    Effect.all([Effect.forkScoped(follow), Effect.forkScoped(first)]).pipe(Scope.provide(scope)),
  );

  const open = (window: boolean, task?: string): Effect.Effect<boolean> =>
    Effect.suspend(() => {
      if (
        !window &&
        (state?.is === "ready" || state?.is === "starting" || state?.is === "migrating")
      )
        return Effect.succeed(true);
      if (h.launch === undefined) return Effect.succeed(false);
      const wasHeld = lockHeld(h.folder) === true;
      // The user's own folder isn't named: an AppImage whose file is called
      // `arroxy` takes a start with any other first argument for the command's
      // (packages/shell/src/appImageCommand.ts).
      const opened = h.launch([
        ...(window ? (task === undefined ? [] : [AT_DOWNLOAD + task]) : [HIDDEN]),
        ...(isUserDataFolder(h.folder) ? [] : ["--data", h.folder]),
      ]);
      const ended = Effect.callback<boolean>((resume) => {
        opened.process.once("error", () => resume(Effect.succeed(false)));
        // One that hands over to an Arroxy already open ends at once, well.
        opened.process.once("exit", (code) => resume(Effect.succeed(code === 0)));
      });
      const holds = Effect.sync(() => !wasHeld && lockHeld(h.folder) === true).pipe(
        Effect.repeat({ until: (held) => held, schedule: Schedule.spaced("200 millis") }),
      );
      return Effect.raceFirst(
        Effect.raceFirst(ended, holds),
        Effect.as(Effect.sleep(ON_ITS_WAY), true),
      ).pipe(Effect.ensuring(Effect.sync(opened.release)));
    });

  return {
    door: {
      known: Effect.runPromise(Deferred.await(known)),
      onChange: (f) => void (told = f),
      session: () => session,
      open: (window, task) => Effect.runPromise(open(window, task)),
    },
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
};
