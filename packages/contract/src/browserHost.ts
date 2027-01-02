// What the browser extension and the browser host (packages/browser-host) say
// to each other over the browser's native messaging: a thin envelope around
// the contract's own calls, one JSON object a message.  Types and a few
// numbers, with no import that runs: the extension takes it without Effect.
//
// The two update apart, so this envelope is frozen as the handshake is:
// fields and messages are only added, never changed or reused; a reader
// ignores a field it doesn't know, and the host answers a message it doesn't
// know `unsupported`.  The calls inside are the contract's, whose version
// `hello` names.

/** The host's name, by which every browser finds it. */
export const HOST_NAME = "com.arroxy.browser";

/** The most calls that go on at once, and watches: the extension queues past them; the host refuses `busy`. */
export const MOST_CALLS = 32;
export const MOST_WATCHES = 4;

/** The longest text of a message's JSON the host sends whole, in UTF-8 bytes; a browser takes 1 MiB. */
export const LONGEST_MESSAGE = 512 * 1024;
/** The longest message the host reads, in bytes, checked before it is read. */
export const LONGEST_READ = 1024 * 1024;

/** The calls that cross; the core's gate (extensionMay.ts) says what each may hold. */
export type BrowserCall = "plan" | "add" | "edit" | "get" | "find";

/**
 * How Arroxy stands, as the host sees it.  `closed`: no core runs, and the
 * host starts none until a message says `start`.  `core_older`,
 * `extension_older`: their contracts don't fit, and which of them has to
 * update.  `off`: the person lets no browser reach Arroxy.
 */
export type ArroxyState =
  | { readonly is: "closed" }
  | { readonly is: "starting" }
  | { readonly is: "migrating" }
  | { readonly is: "stopping" }
  | { readonly is: "ready" }
  /** The core's own code for why it couldn't start, and no text of it, which may hold a path. */
  | { readonly is: "failed"; readonly code: string }
  | { readonly is: "core_older" }
  | { readonly is: "extension_older" }
  | { readonly is: "off" };

/** Why the host itself, and not the core, didn't answer a message. */
export type HostFailure =
  /** A message this host doesn't know: the extension is the newer side. */
  | "unsupported"
  /** A message it knows, not as it is to be. */
  | "malformed"
  /** No hello came first, or the core isn't `ready`; the state says more. */
  | "not_ready"
  /** Past `MOST_CALLS` or `MOST_WATCHES`. */
  | "busy"
  /** The connection to the core went while it answered: what it did isn't known. */
  | "lost"
  /** `start` or `show` couldn't open Arroxy. */
  | "not_opened";

/** What the extension sends. */
export type ToHost =
  /** First, once.  `contract`: the version the extension was built for. */
  | { readonly hello: { readonly contract: number; readonly version: string } }
  /**
   * Opens Arroxy, in the background, where it is closed.  Sent on a person's
   * press alone.  Answered `ok`, `{}`, once it is on its way; the `state`
   * messages tell the rest.
   */
  | { readonly id: number; readonly start: true }
  /** Brings Arroxy's window to the front, at the download `task` where one is named, opening Arroxy where it is closed.  On a press alone. */
  | { readonly id: number; readonly show: "window"; readonly task?: string }
  | { readonly id: number; readonly call: BrowserCall; readonly payload: unknown }
  | { readonly id: number; readonly watch: true; readonly payload: unknown }
  /** Ends a call's wait or a watch.  A call already sent may still be carried out. */
  | { readonly id: number; readonly cancel: true };

/** What the host sends. */
export type FromHost =
  /**
   * Answers `hello`.  `contracts`: the versions this host takes, both included;
   * `app`: the version of the Arroxy it came with.
   */
  | {
      readonly hello: {
        readonly contracts: readonly [number, number];
        readonly app: string;
        readonly state: ArroxyState;
      };
    }
  /** Each change of it after. */
  | { readonly state: ArroxyState }
  | { readonly id: number; readonly ok: unknown }
  /** The core refused the call whole: the contract's `Refusal`. */
  | { readonly id: number; readonly refused: unknown }
  | { readonly id: number; readonly failed: HostFailure }
  /** A watch's next event, the contract's `WatchEvent`. */
  | { readonly id: number; readonly event: unknown }
  /** A watch is over: cancelled, its core gone, or turned away. */
  | { readonly id: number; readonly end: true }
  /**
   * A piece of a longer message: the texts of the pieces with one `piece`,
   * joined in the order they came until `last`, are its JSON.  Pieces of two
   * messages may alternate.
   */
  | { readonly piece: number; readonly text: string; readonly last?: true };
