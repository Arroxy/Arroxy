// The one language a page's workers read.  Electron gives a page and its
// dedicated workers the list it built for that page, the app's locale and
// the system's languages; stock Chromium gives one language.  The page
// extension can cut a page's own `navigator.languages`, but it has no code
// in a worker, so the session's workers are reached through the debugger
// instead: each dedicated worker of a page, and of its frames of other
// sites, is told the language by
// `Network.setUserAgentOverride`, which keeps its user agent and
// `userAgentData` as they are.  It also makes the worker's own requests carry
// that language alone as `Accept-Language`, where Chromium's carry the list
// with its weights, which the session's request hook writes back
// (`chromiumLook.ts`).
//
// Shared and service workers need none of this: Electron sets its list on
// each web contents alone, never on the workers no page owns, so they read
// the app's locale by itself, as Chromium's read its one language.
//
// The debugger is the page's only while it is attached: if it can't be,
// everything else works as without this.  A target the debugger found is
// held until it is resumed, so every one is resumed, whatever its handling
// did or took: a frame or worker is never kept waiting for a reply that
// doesn't come (`holdMs` bounds one).

/** The part of a web contents' debugger this module uses. */
export interface Cdp {
  readonly attach: (version: string) => void;
  readonly isAttached: () => boolean;
  readonly sendCommand: (method: string, params?: object, session?: string) => Promise<unknown>;
  readonly on: (
    event: "message",
    listener: (
      event: unknown,
      method: string,
      params: { readonly sessionId: string; readonly targetInfo: { readonly type: string } },
      session: string,
    ) => void,
  ) => unknown;
}

/** How long a target's handling may take before it is resumed anyway. */
const holdMs = 1_000;

/**
 * Makes the dedicated workers of the page `debug` belongs to, and of its
 * frames of other sites, read `acceptLanguage` as their language.
 */
export const workersSpeak = (
  debug: Cdp,
  speech: { readonly userAgent: string; readonly acceptLanguage: string },
  deps: {
    readonly after?: (ms: number, f: () => void) => () => void;
    readonly failed?: (what: string, e: unknown) => void;
  } = {},
): void => {
  const after =
    deps.after ??
    ((ms, f) => {
      const t = setTimeout(f, ms);
      return () => clearTimeout(t);
    });
  const failed = deps.failed ?? ((what, e) => console.error(`Explore's ${what}:`, e));
  const tell = (method: string, params: object, session?: string) =>
    debug.sendCommand(method, params, session);
  const follow = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };

  // Answers within `holdMs`, or gives up on the answer.
  const bounded = (reply: Promise<unknown>) =>
    new Promise<void>((done) => {
      const stop = after(holdMs, () => {
        failed("worker language", new Error("no reply in time"));
        done();
      });
      const finish = () => {
        stop();
        done();
      };
      reply.then(finish, (e: unknown) => {
        failed("worker language", e);
        finish();
      });
    });

  const found = async (session: string, type: string) => {
    try {
      // A frame of another site is a target of its own, and a worker's own
      // workers are found through it.
      if (type === "worker") {
        await bounded(tell("Network.setUserAgentOverride", speech, session));
        await bounded(tell("Target.setAutoAttach", follow, session));
      } else if (type === "iframe") await bounded(tell("Target.setAutoAttach", follow, session));
    } finally {
      await tell("Runtime.runIfWaitingForDebugger", {}, session).catch(() => {});
    }
  };

  try {
    if (!debug.isAttached()) debug.attach("1.3");
  } catch (e) {
    failed("debugger", e);
    return;
  }
  debug.on("message", (_event, method, params) => {
    if (method === "Target.attachedToTarget")
      void found(params.sessionId, params.targetInfo.type).catch((e: unknown) =>
        failed("worker language", e),
      );
  });
  void tell("Target.setAutoAttach", follow).catch((e: unknown) => failed("worker language", e));
};
