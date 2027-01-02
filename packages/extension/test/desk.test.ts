// What the background asks of Arroxy over a line that breaks: a made-up
// browser port in the host's place, as no real one breaks on cue.

import type { FromHost, ToHost } from "@arroxy/contract/browserHost";
import { expect, it, onTestFinished, vi } from "vitest";
import { makeDesk } from "../src/background/desk.ts";
import { openSession } from "../src/background/session.ts";
import type { Port } from "../src/browser.ts";
import { AGAIN_MS, LATE_MS, openChannel } from "../src/channel.ts";

vi.stubGlobal("__HOST_NAME__", "com.arroxy.browser");

/** Each line the channel opens, as the host's side of it. */
const lines = () => {
  const open: Array<{ sent: Array<ToHost>; say: (m: FromHost) => void; breaks: () => void }> = [];
  const connect = (): Port => {
    const hears: Array<(m: unknown, p: Port) => void> = [];
    const ends: Array<(p: Port) => void> = [];
    const sent: Array<ToHost> = [];
    const port: Port = {
      name: "host",
      onMessage: { addListener: (f) => void hears.push(f), removeListener: () => {} },
      onDisconnect: { addListener: (f) => void ends.push(f), removeListener: () => {} },
      postMessage: (m) => void sent.push(m as ToHost),
      disconnect: () => {},
    };
    open.push({
      sent,
      say: (m) => hears.forEach((f) => f(m, port)),
      breaks: () => ends.forEach((f) => f(port)),
    });
    return port;
  };
  return { open, connect };
};
/** The host says how Arroxy stands as it greets. */
const greets = (is: "ready" | "closed" | "off"): FromHost => ({
  hello: { contracts: [1, 1], app: "1.5.0", state: { is } },
});
const hello = greets("ready");
/** The browser's storage, in memory. */
const memory = () => {
  const kept: { [key: string]: unknown } = {};
  return {
    get: async () => kept,
    set: async (x: object) => void Object.assign(kept, x),
    remove: async () => {},
  };
};
const adds = (sent: ReadonlyArray<ToHost>) =>
  sent.flatMap((m) => ("call" in m && m.call === "add" ? [m] : []));

it("a press whose answer was lost with the line is asked again as the same add, and an answer in pieces is read", async () => {
  vi.useFakeTimers();
  try {
    const { open, connect } = lines();
    const desk = makeDesk(
      openChannel(connect, "1"),
      openSession(memory()),
      { of: async () => undefined, here: async () => undefined },
      () => {},
      () => {},
    );
    const link = "https://kites.example/watch/1";
    const taken = desk.take([{ link, title: "A kite", kind: "video" }], {
      from: { page: link, whose: undefined },
    });
    await vi.advanceTimersByTimeAsync(0);
    open[0]!.say(hello);
    await vi.advanceTimersByTimeAsync(0);
    const [first] = adds(open[0]!.sent);
    open[0]!.breaks();
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    open[1]!.say(hello);
    await vi.advanceTimersByTimeAsync(0);
    const [second] = adds(open[1]!.sent);
    expect(second?.payload).toEqual(first?.payload);
    const text = JSON.stringify({
      id: second!.id,
      ok: { tasks: [{ ref: { _tag: "task", id: "t1" }, input: 0 }] },
    });
    open[1]!.say({ piece: 1, text: text.slice(0, 20) });
    open[1]!.say({ piece: 1, text: text.slice(20), last: true });
    expect(await taken).toEqual({ tasks: ["t1"], skipped: 0 });
  } finally {
    vi.useRealTimers();
  }
});

it("a press that opened an Arroxy which never comes up is told so, and the next press opens it again", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { open, connect } = lines();
  const places = { of: async () => undefined, here: async () => undefined };
  const desk = makeDesk(
    openChannel(connect, "1"),
    openSession(memory()),
    places,
    () => {},
    () => {},
  );
  const thing = { link: "https://kites.example/watch/1", title: "A kite", kind: "video" as const };
  const starts = () => open[0]!.sent.flatMap((m) => ("start" in m ? [m.id] : []));
  const first = desk.take([thing], { from: { whose: undefined } });
  await vi.advanceTimersByTimeAsync(0);
  open[0]!.say(greets("closed"));
  await vi.advanceTimersByTimeAsync(0);
  open[0]!.say({ id: starts()[0]!, ok: {} });
  await vi.advanceTimersByTimeAsync(LATE_MS);
  expect(await first).toEqual({ no: "late" });
  void desk.take([thing], { from: { whose: undefined } });
  await vi.advanceTimersByTimeAsync(0);
  expect(starts()).toHaveLength(2);
  open[0]!.say({ id: starts()[1]!, ok: {} });
  open[0]!.say({ state: { is: "ready" } });
  await vi.advanceTimersByTimeAsync(0);
  expect(adds(open[0]!.sent)).toHaveLength(1);
});

it("with browsers kept away in Arroxy, the extension says so also once the browser finds no host any more, until Arroxy lets it in again", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { open, connect } = lines();
  let isOff = false;
  const off = { get: () => isOff, set: (x: boolean) => void (isOff = x) };
  const channel = openChannel(connect, "1", undefined, off);
  channel.hold();
  open[0]!.say(greets("off"));
  for (const n of [0, 1]) {
    open[n]!.breaks();
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
  }
  expect(channel.standing()).toEqual({ is: "off" });
  open[2]!.say(greets("ready"));
  open[2]!.breaks();
  await vi.advanceTimersByTimeAsync(AGAIN_MS);
  open[3]!.breaks();
  expect(channel.standing()).toEqual({ is: "missing" });
});

it("a download's share never goes back: not for its file's second part, nor once all of it is here and the file is being made", async () => {
  const { open, connect } = lines();
  const link = "https://kites.example/watch/1";
  const ends: Array<string> = [];
  const desk = makeDesk(
    openChannel(connect, "1"),
    openSession(memory()),
    { of: async () => undefined, here: async () => undefined },
    () => {},
    () => {},
    (id) => ends.push(id),
  );
  desk.took(link, "t1", undefined);
  open[0]!.say(hello);
  const sent = () => open[0]!.sent.find((m) => "watch" in m);
  await vi.waitFor(() => expect(sent()).toBeDefined());
  const step = (kind: string, state: string, done?: number) => ({
    kind,
    state,
    ...(done === undefined ? {} : { progress: { done, total: 100 } }),
  });
  const stands = (steps: ReadonlyArray<object>, _tag = "active") => {
    const ref = { _tag: "task", id: "t1" };
    const record = { ref, revision: "1", steps, actions: [], state: { _tag } };
    open[0]!.say({ id: (sent() as { id: number }).id, event: { _tag: "record", record } } as never);
    return desk.mark(link, undefined);
  };
  expect(stands([step("fetch", "running", 87), step("fetch", "planned")])).toMatchObject({
    share: 0.87,
  });
  expect(stands([step("fetch", "done", 100), step("fetch", "running", 3)])).toMatchObject({
    is: "running",
    share: 0.87,
  });
  expect(stands([step("fetch", "done", 100), step("pass", "running")])).toMatchObject({
    finishing: true,
  });
  expect(ends).toEqual([]);
  expect(stands([], "done")).toEqual({ is: "done" });
  expect(ends).toEqual(["t1"]);
});
