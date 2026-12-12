// What the page's debugger is told about the targets it finds, with a debugger
// that records its commands and a clock the test moves.

import { expect, it } from "vitest";
import { type Cdp, workersSpeak } from "../src/workerLanguage.ts";

const speech = { userAgent: "Mozilla/5.0 (X11; Linux x86_64)", acceptLanguage: "en-US" };

// A debugger whose replies the test decides: `answer` gets each command and
// says what it returns (a promise that never settles holds the reply).
const debuggerOf = (
  answer: (method: string, session: string | undefined) => Promise<unknown> = () =>
    Promise.resolve({}),
  state: { attached: boolean; attachFails?: boolean } = { attached: false },
) => {
  const sent: Array<{ method: string; params: object; session: string | undefined }> = [];
  let listener: Parameters<Cdp["on"]>[1] = () => {};
  const cdp: Cdp = {
    attach: () => {
      if (state.attachFails) throw new Error("Another debugger is already attached");
      state.attached = true;
    },
    isAttached: () => state.attached,
    sendCommand: (method, params = {}, session) => {
      sent.push({ method, params, session });
      return answer(method, session);
    },
    on: (_event, f) => void (listener = f),
  };
  const found = (type: string, session: string) =>
    listener({}, "Target.attachedToTarget", { sessionId: session, targetInfo: { type } }, "");
  return { cdp, sent, found };
};

// A clock whose one timer fires when the test says.
const clock = () => {
  const timers = new Set<() => void>();
  return {
    after: (_ms: number, f: () => void) => {
      timers.add(f);
      return () => void timers.delete(f);
    },
    fire: () => timers.forEach((f) => f()),
  };
};

// Lets the promises that are ready run.
const settled = () => new Promise<void>((r) => setImmediate(r));

it("tells each dedicated worker the one language, keeping its user agent, and resumes it", async () => {
  const d = debuggerOf();
  workersSpeak(d.cdp, speech);
  d.found("worker", "w1");
  await settled();
  expect(d.sent.slice(1).map((c) => [c.method, c.session])).toEqual([
    ["Network.setUserAgentOverride", "w1"],
    ["Target.setAutoAttach", "w1"],
    ["Runtime.runIfWaitingForDebugger", "w1"],
  ]);
  expect(d.sent[1]?.params).toEqual(speech);
});

it("follows a frame of another site to its workers, and resumes the frame", async () => {
  const d = debuggerOf();
  workersSpeak(d.cdp, speech);
  d.found("iframe", "f1");
  await settled();
  expect(d.sent.slice(1).map((c) => [c.method, c.session])).toEqual([
    ["Target.setAutoAttach", "f1"],
    ["Runtime.runIfWaitingForDebugger", "f1"],
  ]);
  expect(d.sent[1]?.params).toEqual({
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
  });
});

it("resumes a target of any other type, such as a service worker, as it found it", async () => {
  const d = debuggerOf();
  workersSpeak(d.cdp, speech);
  d.found("service_worker", "s1");
  await settled();
  expect(d.sent.slice(1).map((c) => c.method)).toEqual(["Runtime.runIfWaitingForDebugger"]);
});

it("resumes a worker whose language the debugger refused, and says so", async () => {
  const told: Array<string> = [];
  const d = debuggerOf((method) =>
    method === "Network.setUserAgentOverride"
      ? Promise.reject(new Error("no"))
      : Promise.resolve({}),
  );
  workersSpeak(d.cdp, speech, { failed: (what) => told.push(what) });
  d.found("worker", "w1");
  await settled();
  expect(d.sent.at(-1)).toMatchObject({ method: "Runtime.runIfWaitingForDebugger", session: "w1" });
  expect(told).toEqual(["worker language"]);
});

it("resumes a worker and a frame whose replies never come, once the time to wait is up", async () => {
  const time = clock();
  const d = debuggerOf((_method, session) =>
    session === undefined ? Promise.resolve({}) : new Promise(() => {}),
  );
  workersSpeak(d.cdp, speech, { after: time.after });
  d.found("worker", "w1");
  d.found("iframe", "f1");
  await settled();
  expect(d.sent.slice(1).map((c) => c.method)).toEqual([
    "Network.setUserAgentOverride",
    "Target.setAutoAttach",
  ]);
  // Each reply waited for is given up on in turn: the worker's two, the frame's one.
  time.fire();
  await settled();
  time.fire();
  await settled();
  const later = d.sent.slice(3).map((c) => `${c.session} ${c.method}`);
  expect(later.toSorted()).toEqual(
    [
      "f1 Runtime.runIfWaitingForDebugger",
      "w1 Runtime.runIfWaitingForDebugger",
      "w1 Target.setAutoAttach",
    ].toSorted(),
  );
  expect(later.at(-1)).toBe("w1 Runtime.runIfWaitingForDebugger");
});

it("does nothing, and says why, when the debugger can't be attached", async () => {
  const told: Array<string> = [];
  const d = debuggerOf(undefined, { attached: false, attachFails: true });
  workersSpeak(d.cdp, speech, { failed: (what) => told.push(what) });
  d.found("worker", "w1");
  await settled();
  expect(d.sent).toEqual([]);
  expect(told).toEqual(["debugger"]);
});

it("uses a debugger already attached rather than attaching again", async () => {
  const d = debuggerOf(undefined, { attached: true, attachFails: true });
  workersSpeak(d.cdp, speech);
  await settled();
  expect(d.sent.map((c) => c.method)).toEqual(["Target.setAutoAttach"]);
});
