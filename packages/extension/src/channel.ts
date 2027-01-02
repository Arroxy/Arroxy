// The one line to Arroxy: the browser starts the host beside the app, and
// this speaks the envelope of `@arroxy/contract/browserHost` to it.  The
// background alone holds one.
//
// Callers can rely on:
// - **It opens by itself and closes by itself:** on the first thing asked, and
//   half a minute after nothing is asked, watched or held.
// - **Nothing starts Arroxy but `start` and `show`,** which a caller sends on
//   a person's press alone.
// - **No limit of the host's is met:** calls and watches past them wait here.
// - **A call always answers,** with what the core said or with why it
//   couldn't; it never throws.  One asked while Arroxy is on its way waits
//   for it.
// - **Opening Arroxy comes to an end:** one that was opened and isn't ready
//   after `LATE_MS` is `late`, what waited for it is answered, and it is
//   `ready` all the same should it come up later.
// - **A watch outlives the line:** it begins anew, from a `reset`, on the next
//   one, until its caller ends it.

import type {
  ArroxyState,
  BrowserCall,
  FromHost,
  HostFailure,
  ToHost,
} from "@arroxy/contract/browserHost";
import type { Port } from "./browser.ts";

// The host's name, the contract's `HOST_NAME` or a test build's own (build.ts).
declare const __HOST_NAME__: string;

// The contract's own numbers, held to it by their types: the extension takes
// no module of it that runs.
type Numbers = typeof import("@arroxy/contract/browserHost");
const MOST_CALLS: Numbers["MOST_CALLS"] = 32;
const MOST_WATCHES: Numbers["MOST_WATCHES"] = 4;
/** The contract this extension was built for. */
const CONTRACT: (typeof import("@arroxy/contract/calls"))["CONTRACT_VERSION"] = 1;

/**
 * How Arroxy stands, as the extension can tell.  `unknown`: not asked yet.
 * `missing`: the browser finds no host, which looks the same whether Arroxy
 * isn't installed, was never opened, is too old to know the extension or keeps
 * browsers away; of the last it is `off`, where Arroxy itself said so before.
 * `late`: it is on its way for so long that something must be wrong.
 */
export type Standing =
  | ArroxyState
  | { readonly is: "unknown" }
  | { readonly is: "missing" }
  | { readonly is: "late" };
/**
 * Whether Arroxy's last word was that it keeps browsers away, kept over the
 * browser's own end: with that switch off no browser is told where the host is,
 * so a new line finds none, and only a host that ran before could say why.
 */
export interface Off {
  readonly get: () => boolean;
  readonly set: (off: boolean) => void;
}

/** The core's refusal of a call, as far as the extension reads it. */
export interface Refused {
  readonly _tag?: string;
  readonly problems?: ReadonlyArray<{ readonly code?: string }>;
}
export type Answer =
  | { readonly ok: unknown }
  | { readonly refused: Refused }
  | { readonly failed: HostFailure | "missing" | "over" };

export interface Channel {
  readonly standing: () => Standing;
  /** Hears each change of `standing`. */
  readonly onStanding: (hear: (now: Standing) => void) => void;
  /**
   * `still`: asked at the very moment it would go out, which may be minutes
   * after it was asked for; once it says no, nothing goes out, and the call
   * failed as `over`.
   */
  readonly call: (call: BrowserCall, payload: unknown, still?: () => boolean) => Promise<Answer>;
  /** Hears the watch's events; ended by calling what it answers. */
  readonly watch: (payload: unknown, hear: (event: unknown) => void) => () => void;
  /** Opens Arroxy in the background.  On a person's press alone. */
  readonly start: () => Promise<Answer>;
  /** Brings Arroxy's window to the front, at the download `task` where one is named.  On a person's press alone. */
  readonly show: (task?: string) => Promise<Answer>;
  /** Keeps the line open, and looks again every few seconds while no host is there, until what it answers is called. */
  readonly hold: () => () => void;
}

/** How long the line stays open with nothing to do. */
export const IDLE_MS = 30_000;
/** How long after a line broke, or wasn't there, the next one is tried, while something needs it. */
export const AGAIN_MS = 3_000;
/** How long a host may take to say hello. */
export const HELLO_MS = 20_000;
/** How long Arroxy may take to come up: a slow computer may unpack it first, and check it for viruses. */
export const LATE_MS = 120_000;
/** The most text the pieces that are on their way may hold, in characters: as much as the core ever answers. */
const MOST_PIECED = 16 * 1024 * 1024;

interface Call {
  readonly send: (id: number) => ToHost;
  readonly done: (a: Answer) => void;
  /** Opens Arroxy, so it goes out however Arroxy stands. */
  readonly opens: boolean;
  readonly still: () => boolean;
  id?: number;
}
interface Watch {
  readonly payload: unknown;
  readonly hear: (event: unknown) => void;
  id?: number;
  /** It was ended a moment ago: asked again at once, a host that ends each would be asked without end. */
  rests?: boolean;
}

const isObj = (x: unknown): x is { readonly [k: string]: unknown } =>
  typeof x === "object" && x !== null && !Array.isArray(x);
/** Whether it is on its way to ready by itself; any other but `ready` may stay so for good. */
export const isComing = (s: Standing): boolean =>
  s.is === "unknown" || s.is === "starting" || s.is === "migrating" || s.is === "stopping";

/** `connect` opens the browser's port to the host by its name. */
export const openChannel = (
  connect: (host: string) => Port,
  version: string,
  lastError: () => unknown = () => undefined,
  off: Off = { get: () => false, set: () => {} },
): Channel => {
  let port: Port | undefined;
  let standing: Standing = { is: "unknown" };
  let greeted = false;
  let next = 1;
  let holds = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  let hello: ReturnType<typeof setTimeout> | undefined;
  const hears = new Set<(now: Standing) => void>();
  const waiting: Array<Call> = [];
  const going = new Map<number, Call>();
  const watches = new Set<Watch>();
  let pieces = new Map<number, string>();

  let late: ReturnType<typeof setTimeout> | undefined;
  const stand = (now: Standing) => {
    if (now.is === "off" || now.is === "ready") off.set(now.is === "off");
    if (JSON.stringify(now) === JSON.stringify(standing)) return;
    standing = now;
    clearTimeout(late);
    if (now.is === "starting")
      late = setTimeout(() => {
        stand({ is: "late" });
        flow();
      }, LATE_MS);
    for (const hear of hears) hear(now);
  };
  const needed = () => holds > 0 || waiting.length > 0 || going.size > 0 || watches.size > 0;
  /** Starts the half minute, or ends it. */
  const rest = () => {
    clearTimeout(idle);
    idle = undefined;
    if (port !== undefined && !needed())
      idle = setTimeout(() => {
        const was = port;
        forget();
        // What it said last may not hold by the next look.
        stand({ is: "unknown" });
        was?.disconnect();
      }, IDLE_MS);
  };
  const forget = () => {
    port = undefined;
    greeted = false;
    pieces = new Map();
    clearTimeout(hello);
    for (const w of watches) delete w.id;
  };
  /** The line is gone: `missing` where no host ever answered on it. */
  const broke = (missing: boolean) => {
    forget();
    const was = [...going.values()];
    going.clear();
    const isOff = missing && off.get();
    stand({ is: isOff ? "off" : missing ? "missing" : "unknown" });
    const none = { failed: isOff ? ("not_ready" as const) : ("missing" as const) };
    for (const c of was) c.done(missing ? none : { failed: "lost" });
    if (missing) for (const c of waiting.splice(0)) c.done(none);
    clearTimeout(again);
    again = undefined;
    if (needed()) again = setTimeout(open, AGAIN_MS);
  };
  const post = (m: ToHost) => port?.postMessage(m);

  /** Sends what may go out now. */
  const flow = () => {
    if (port === undefined) {
      if (needed() && again === undefined) open();
      return;
    }
    if (!greeted) return;
    const ready = standing.is === "ready";
    for (let n = 0; n < waiting.length && going.size < MOST_CALLS;) {
      const c = waiting[n]!;
      if (!c.opens && !ready) {
        if (isComing(standing)) n++;
        else waiting.splice(n, 1)[0]!.done({ failed: "not_ready" });
        continue;
      }
      waiting.splice(n, 1);
      if (!c.still()) {
        c.done({ failed: "over" });
        continue;
      }
      const id = next++;
      going.set(id, c);
      post(c.send(id));
    }
    if (ready) {
      let on = [...watches].filter((w) => w.id !== undefined).length;
      for (const w of watches) {
        if (w.id !== undefined || w.rests === true || on >= MOST_WATCHES) continue;
        on++;
        w.id = next++;
        post({ id: w.id, watch: true, payload: w.payload });
      }
    }
    rest();
  };

  const hear = (m: unknown): void => {
    if (!isObj(m)) return;
    if (typeof m["piece"] === "number" && typeof m["text"] === "string") {
      const text = (pieces.get(m["piece"]) ?? "") + m["text"];
      let held = text.length;
      for (const [k, t] of pieces) if (k !== m["piece"]) held += t.length;
      if (held > MOST_PIECED) {
        // No host of ours sends so much: this line isn't to be trusted.
        const was = port;
        broke(false);
        was?.disconnect();
        return;
      }
      if (m["last"] !== true) return void pieces.set(m["piece"], text);
      pieces.delete(m["piece"]);
      let whole: unknown;
      try {
        whole = JSON.parse(text);
      } catch {
        return;
      }
      if (isObj(whole) && whole["piece"] === undefined) hear(whole);
      return;
    }
    const said = m as unknown as FromHost;
    if ("hello" in said && isObj(said.hello)) {
      greeted = true;
      clearTimeout(hello);
      if (isObj(said.hello.state)) stand(said.hello.state);
      return flow();
    }
    if ("state" in said && isObj(said.state)) {
      stand(said.state);
      return flow();
    }
    if (!("id" in said) || typeof said.id !== "number") return;
    const w = [...watches].find((x) => x.id === said.id);
    if (w !== undefined) {
      if ("event" in said) return w.hear(said.event);
      // Turned away, or its core went: it begins again on the next ready.
      if ("end" in said || "failed" in said || "refused" in said) {
        delete w.id;
        w.rests = true;
        setTimeout(() => {
          w.rests = false;
          flow();
        }, AGAIN_MS);
        if ("refused" in said) watches.delete(w);
        flow();
      }
      return;
    }
    const c = going.get(said.id);
    if (c === undefined) return;
    const answer: Answer | undefined =
      "ok" in said
        ? { ok: said.ok }
        : "refused" in said
          ? { refused: isObj(said.refused) ? (said.refused as Refused) : {} }
          : "failed" in said
            ? { failed: said.failed }
            : undefined;
    if (answer === undefined) return;
    going.delete(said.id);
    // It is on its way from here, though the host's next state may come a moment later.
    if (c.opens && "ok" in answer && (standing.is === "closed" || standing.is === "late"))
      stand({ is: "starting" });
    c.done(answer);
    flow();
  };

  const open = () => {
    again = undefined;
    if (port !== undefined) return;
    let mine: Port;
    try {
      mine = connect(__HOST_NAME__);
    } catch {
      return broke(true);
    }
    port = mine;
    mine.onMessage.addListener((m) => {
      if (port === mine) hear(m);
    });
    mine.onDisconnect.addListener(() => {
      // Read, or Chrome reports it as an error nobody looked at.
      lastError();
      if (port === mine) broke(!greeted);
    });
    hello = setTimeout(() => {
      if (port !== mine || greeted) return;
      broke(true);
      mine.disconnect();
    }, HELLO_MS);
    post({ hello: { contract: CONTRACT, version } });
  };

  const ask = (send: Call["send"], opens: boolean, still = () => true) =>
    new Promise<Answer>((done) => {
      waiting.push({ send, done, opens, still });
      flow();
    });
  return {
    standing: () => standing,
    onStanding: (f) => void hears.add(f),
    call: (call, payload, still) => ask((id) => ({ id, call, payload }), false, still),
    watch: (payload, f) => {
      const w: Watch = { payload, hear: f };
      watches.add(w);
      flow();
      return () => {
        if (!watches.delete(w)) return;
        if (w.id !== undefined) post({ id: w.id, cancel: true });
        flow();
        rest();
      };
    },
    start: () => ask((id) => ({ id, start: true }), true),
    show: (task) =>
      ask((id) => ({ id, show: "window", ...(task === undefined ? {} : { task }) }), true),
    hold: () => {
      holds++;
      flow();
      rest();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holds--;
        rest();
      };
    },
  };
};
