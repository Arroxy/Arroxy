// The app's window as the journey's passes reach it: through Chromium's
// debugging port, which the pass has the app open.

/** What evaluating an expression in the window came to. */
export type Evaluated =
  | { readonly _tag: "value"; readonly value: unknown }
  | { readonly _tag: "thrown"; readonly message: string }
  // The window went away before it answered, as an app that quits does.
  | { readonly _tag: "closed" }
  // It gave no answer within the look's limit, which says nothing of what
  // it would answer.
  | { readonly _tag: "late" };

// The websocket addresses of `/json`'s pages whose own address starts with
// `at`, in its order.
const pageTargets = (targets: unknown, at: string): ReadonlyArray<string> =>
  Array.isArray(targets)
    ? (targets as ReadonlyArray<Record<string, unknown>>).flatMap((t) =>
        t["type"] === "page" &&
        typeof t["webSocketDebuggerUrl"] === "string" &&
        String(t["url"] ?? "").startsWith(at)
          ? [t["webSocketDebuggerUrl"]]
          : [],
      )
    : [];

/** Runs `expression` in the page at `url`, waiting for its promise up to `limit` ms by `clock`'s timer, and says how it ended. */
export const evaluate = (
  url: string,
  expression: string,
  limit: number,
  clock: Pick<Clock, "timer"> = realClock,
): Promise<Evaluated> =>
  new Promise((resolve) => {
    const socket = new WebSocket(url);
    let settled = false;
    const cancel = clock.timer(Math.max(limit, 1), () => done({ _tag: "late" }));
    const done = (e: Evaluated) => {
      if (settled) return;
      settled = true;
      cancel();
      resolve(e);
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    };
    let connected = false;
    socket.addEventListener("open", () => {
      connected = true;
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    });
    socket.addEventListener("message", (m) => {
      const answer = JSON.parse(String(m.data)) as {
        id?: number;
        result?: {
          result?: { value?: unknown };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        };
        error?: { message?: string };
      };
      if (answer.id !== 1) return;
      const thrown = answer.result?.exceptionDetails;
      if (answer.error !== undefined) done({ _tag: "thrown", message: answer.error.message ?? "" });
      else if (thrown !== undefined)
        done({ _tag: "thrown", message: thrown.exception?.description ?? thrown.text ?? "" });
      else done({ _tag: "value", value: answer.result?.result?.value });
    });
    socket.addEventListener("close", () => done({ _tag: "closed" }));
    // A connection that resets after it was made is an app that quit mid-call, as a closed one is.
    socket.addEventListener("error", () =>
      done(
        connected
          ? { _tag: "closed" }
          : { _tag: "thrown", message: "the window's debugging port refused the connection" },
      ),
    );
  });

/**
 * The websocket addresses of the pages the app with debugging port `port`
 * lists, in its order: all, or those whose own address starts with `at`.
 * Not every page answers: on Windows the app has a hidden window that loads
 * nothing.  Rejects while nothing answers at the port.
 */
export const pagesAt = async (port: number, at = ""): Promise<ReadonlyArray<string>> =>
  pageTargets(await (await fetch(`http://127.0.0.1:${String(port)}/json`)).json(), at);

/** Time as the pass reads it: milliseconds since some start, and a wait. */
export interface Clock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /**
   * Calls `late` once an answer has been waited for `ms`, unless what it
   * returns is called first.  A test's fires when its window never answers,
   * not by the time a loaded computer took over one that does.
   */
  readonly timer: (ms: number, late: () => void) => () => void;
}

/** The machine's own clock. */
export const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
  timer: (ms, late) => {
    const t = setTimeout(late, ms);
    return () => clearTimeout(t);
  },
};

/**
 * Looks every `poll` ms until `look` answers something, or `limit` ms pass:
 * `undefined`.  A look that waits on the window may wait the step's whole
 * `limit` by `clock`'s timer, never the time left until it: a look begun just
 * before the limit still gets its answer.
 */
export const until = async <T>(
  clock: Clock,
  look: (limit: number) => Promise<T | undefined> | T | undefined,
  limit: number,
  poll: number,
): Promise<T | undefined> => {
  const end = clock.now() + limit;
  for (;;) {
    const found = await look(limit);
    if (found !== undefined) return found;
    await clock.sleep(poll);
    if (clock.now() >= end) return undefined;
  }
};
