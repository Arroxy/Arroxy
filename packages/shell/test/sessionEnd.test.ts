// The OS ending the session holds on for the daemon's drain, once, and no
// longer than the bound (sessionEnd.ts).

import { expect, it } from "vitest";
import { SESSION_END_BOUND_MS, sessionEnd } from "../src/sessionEnd.ts";

const host = () => {
  const calls = { drain: 0, exit: 0, block: 0 };
  const timers: Array<{ ms: number; f: () => void }> = [];
  return {
    calls,
    timers,
    host: {
      drain: () => void calls.drain++,
      exit: () => void calls.exit++,
      later: (ms: number, f: () => void) => void timers.push({ ms, f }),
      block: () => void calls.block++,
    },
  };
};
const event = () => {
  const e = { prevented: 0, preventDefault: () => void e.prevented++ };
  return e;
};

it("holds the OS's shutdown for the drain however often it says so, giving its reason once, and lets the app exit once the bound passes", () => {
  const h = host();
  const end = sessionEnd(h.host);
  const says = [event(), event()];
  for (const e of says) end.hold(e);
  expect(says.map((e) => e.prevented)).toEqual([1, 1]);
  expect(h.calls).toEqual({ drain: 1, exit: 0, block: 1 });
  expect(h.timers.map((t) => t.ms)).toEqual([SESSION_END_BOUND_MS]);
  h.timers[0]!.f();
  expect(h.calls.exit).toBe(1);
});

it("holds the app's own quit for the drain only once the OS said the session ends, and never the quit of an update's installer", () => {
  const end = sessionEnd(host().host);
  expect([end.holdsQuit(false), end.holdsQuit(true)]).toEqual([false, false]);
  end.hold(event());
  expect([end.holdsQuit(false), end.holdsQuit(true)]).toEqual([true, false]);
});
