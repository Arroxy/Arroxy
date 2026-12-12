// The adapter's stdio, owned here rather than by the SDK's stdio transport,
// so an adapter older than its core can hand the host's connection to the
// one that replaces it in the same process (ARCHITECTURE.md, Agents): it
// knows when no request either way waits for an answer, keeps a 2025 host's
// `initialize`, and stops reading with the bytes it read but made no
// message of.  Messages are JSON-RPC, one a line.

import type { Readable, Writable } from "node:stream";
import {
  deserializeMessage,
  SUBSCRIPTION_ID_META_KEY,
  type JSONRPCMessage,
  serializeMessage,
  type Transport,
} from "@modelcontextprotocol/server";

// **The handover is a contract frozen across versions,** like the
// handshake: an older adapter, or on Windows a relay that is never updated,
// writes it, and every newer adapter reads it.  It is `HANDOVER`, `RELAY`
// and `HANDED_BACK` below, and what the relay
// (packages/shell/launcher/launcher.cs, `Relay`) relies on of MCP's stdio:
// one JSON-RPC message a line; a request's `id` and `method`; that
// `initialize` and `subscriptions/listen` are the requests a connection
// keeps, a listen ending with its result and acknowledged by
// `notifications/subscriptions/acknowledged` carrying its id in
// `_meta["io.modelcontextprotocol/subscriptionId"]`; and that
// `notifications/cancelled` names a request by `params.requestId`.  The
// relay never hands over `unread`: it frames the host's bytes itself and
// sends a new adapter every request the old one never read.

/**
 * The variable an outdated adapter hands its replacement the connection
 * in, as `Handover` JSON; the relay hands each adapter it starts after the
 * first one the same way.
 */
export const HANDOVER = "ARROXY_MCP_HANDOVER";

/** Set to `1` for an adapter the Windows `arroxy` command relays. */
export const RELAY = "ARROXY_MCP_RELAY";

/**
 * The exit code with which a relayed adapter older than its core, with
 * nothing waiting for an answer either way, hands the connection back to
 * the relay, which starts the current one at once and sends it each
 * request this one never read.
 */
export const HANDED_BACK = 75;

/**
 * A host's connection as one adapter hands it to the next: a 2025 host's
 * `initialize` request and a 2026 host's open `subscriptions/listen`
 * requests, each the line as the host sent it, which the next one takes as
 * its own without answering them again; and the bytes read after the last
 * message handled, in base64, which it reads first.
 */
export interface Handover {
  readonly initialize?: string;
  readonly listens?: ReadonlyArray<string>;
  readonly unread?: string;
}

/** The handover in `value`, the variable's text; undefined when there is none or it can't be read. */
export const readHandover = (value: string | undefined): Handover | undefined => {
  if (value === undefined || value === "") return undefined;
  try {
    const h = JSON.parse(value) as { readonly [k: string]: unknown };
    const text = (k: string) => (typeof h[k] === "string" ? { [k]: h[k] } : {});
    const listens = Array.isArray(h["listens"])
      ? { listens: h["listens"].filter((l): l is string => typeof l === "string") }
      : {};
    return { ...text("initialize"), ...listens, ...text("unread") };
  } catch {
    return undefined;
  }
};

type Message = {
  readonly id?: unknown;
  readonly method?: unknown;
  readonly params?: {
    readonly requestId?: unknown;
    readonly _meta?: { readonly [k: string]: unknown };
  };
};
// An id as a key: 1 and "1" are different requests.
const key = (id: unknown) => JSON.stringify(id);
const isRequest = (m: Message) => typeof m.method === "string" && m.id !== undefined;
const isResponse = (m: Message) => m.method === undefined && m.id !== undefined;
const cancelled = (m: Message) =>
  m.method === "notifications/cancelled" ? key(m.params?.requestId) : undefined;

export class Stdio implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  /** Whether this adapter took the connection over from an older one. */
  readonly replaced: boolean;
  private buffer = Buffer.alloc(0);
  private initialize: string | undefined;
  // Requests the host waits on an answer to, and this adapter's own to the host.
  private readonly fromHost = new Set<string>();
  private readonly toHost = new Set<string>();
  // A 2026 host's open listens, by id: they stay open for as long as the
  // connection, so they never hold a replacement back.
  private readonly listens = new Map<string, string>();
  // What was replayed, whose answers the host already has: the
  // `initialize`'s result and each listen's acknowledgement.
  private readonly replayed = new Set<string>();
  private writing = 0;
  private idlers: Array<() => void> = [];
  private reading = false;
  // Once idle was waited for and reached: no line read after it is handled.
  private held = false;

  private readonly input: Readable;
  private readonly output: Writable;
  private readonly handover: Handover | undefined;

  constructor(input: Readable, output: Writable, handover?: Handover) {
    this.input = input;
    this.output = output;
    this.handover = handover;
    this.replaced = handover !== undefined;
  }

  async start(): Promise<void> {
    const h = this.handover;
    if (h?.initialize !== undefined) {
      this.initialize = h.initialize;
      const opening = deserializeMessage(h.initialize) as Message;
      this.replayed.add(`result ${key(opening.id)}`);
      this.onmessage?.(opening as JSONRPCMessage);
      this.onmessage?.({ jsonrpc: "2.0", method: "notifications/initialized" });
    }
    for (const line of h?.listens ?? []) {
      const listen = deserializeMessage(line) as Message;
      this.listens.set(key(listen.id), line);
      this.replayed.add(`ack ${key(listen.id)}`);
      this.onmessage?.(listen as JSONRPCMessage);
    }
    if (h?.unread !== undefined) this.take(Buffer.from(h.unread, "base64"));
    this.reading = true;
    this.input.on("data", this.onData);
    this.input.once("end", this.onEnd);
  }

  async send(message: JSONRPCMessage): Promise<void> {
    const m = message as Message;
    if (isResponse(m)) {
      if (this.replayed.delete(`result ${key(m.id)}`)) return;
      this.fromHost.delete(key(m.id));
      // A listen ends with its result.
      this.listens.delete(key(m.id));
    } else if (isRequest(m)) this.toHost.add(key(m.id));
    else if (m.method === "notifications/subscriptions/acknowledged") {
      if (this.replayed.delete(`ack ${key(m.params?._meta?.[SUBSCRIPTION_ID_META_KEY])}`)) return;
    } else {
      // A request of its own it gave up on, which the host won't answer.
      const gaveUp = cancelled(m);
      if (gaveUp !== undefined) this.toHost.delete(gaveUp);
    }
    await this.write(message);
  }

  async close(): Promise<void> {
    this.stopReading();
    this.onclose?.();
  }

  /**
   * Resolves once nothing waits for an answer either way and every message
   * sent is written, and from then on handles nothing more the host sends:
   * what it read past that point goes to `handOver`.
   */
  idle(): Promise<void> {
    return new Promise((resolve) => {
      this.idlers.push(resolve);
      this.settle();
    });
  }

  /** Stops reading for good, and answers what the next adapter needs. */
  handOver(): Handover {
    this.stopReading();
    // What the stream read from the pipe that no data event delivered yet.
    for (let chunk: Buffer | null; (chunk = this.input.read() as Buffer | null) !== null;)
      this.buffer = Buffer.concat([this.buffer, chunk]);
    return {
      ...(this.initialize === undefined ? {} : { initialize: this.initialize }),
      ...(this.listens.size === 0 ? {} : { listens: [...this.listens.values()] }),
      ...(this.buffer.length === 0 ? {} : { unread: this.buffer.toString("base64") }),
    };
  }

  private readonly onData = (chunk: Buffer) => this.take(chunk);
  private readonly onEnd = () => void this.close();

  private stopReading() {
    if (!this.reading) return;
    this.reading = false;
    this.input.off("data", this.onData);
    this.input.off("end", this.onEnd);
    this.input.pause();
  }

  private take(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (let at: number; !this.held && (at = this.buffer.indexOf(10)) >= 0;) {
      const line = this.buffer.subarray(0, at).toString("utf8").replace(/\r$/, "");
      this.buffer = this.buffer.subarray(at + 1);
      if (line.trim() === "") continue;
      let m: Message;
      try {
        m = deserializeMessage(line) as Message;
      } catch (e) {
        this.onerror?.(e instanceof Error ? e : new Error(String(e)));
        continue;
      }
      if (m.method === "subscriptions/listen" && m.id !== undefined)
        this.listens.set(key(m.id), line);
      else if (isRequest(m)) {
        this.fromHost.add(key(m.id));
        if (m.method === "initialize") this.initialize = line;
      } else if (isResponse(m)) this.toHost.delete(key(m.id));
      else {
        // One the host cancels may go unanswered; a listen ends.
        const gaveUp = cancelled(m);
        if (gaveUp !== undefined) {
          this.fromHost.delete(gaveUp);
          this.listens.delete(gaveUp);
        }
      }
      this.onmessage?.(m as JSONRPCMessage);
      this.settle();
    }
  }

  private write(message: JSONRPCMessage): Promise<void> {
    this.writing++;
    return new Promise<void>((resolve, reject) =>
      this.output.write(serializeMessage(message), (e) => (e ? reject(e) : resolve())),
    ).finally(() => {
      this.writing--;
      this.settle();
    });
  }

  private settle() {
    if (this.fromHost.size > 0 || this.toHost.size > 0 || this.writing > 0) return;
    if (this.idlers.length === 0) return;
    this.held = true;
    this.stopReading();
    for (const resolve of this.idlers.splice(0)) resolve();
  }
}
