import { expect, it } from "vitest";
import { makeSleeper, sleepNow } from "../src/sleepWhenDone.ts";

// A sleeper on timers the test runs by hand, and a core whose answer to
// `sleep` the test gives: taken, or skipped as the contract's
// `not_sleeping` says (QueueW's `sleep`).
const harness = () => {
  const timers: Array<{ readonly f: () => void; on: boolean }> = [];
  const log: Array<string> = [];
  const answers: Array<ReadonlyArray<unknown>> = [];
  const sleeper = makeSleeper({
    now: () => Date.parse("2026-12-13T10:00:00Z"),
    after: (_ms, f) => {
      const t = { f, on: true };
      timers.push(t);
      return () => void (t.on = false);
    },
    awake: (on) => void log.push(on ? "awake" : "may sleep"),
    sleep: async () => void log.push("slept"),
    failed: (why) => void log.push(`failed: ${why}`),
    soon: () => void log.push("soon"),
    wentOff: () => void log.push("went off"),
  });
  const core = {
    call: async (_method: string, payload: unknown) => {
      const { batch } = payload as { readonly batch: ReadonlyArray<{ readonly patch: object }> };
      log.push(JSON.stringify(batch[0]!.patch));
      return { results: [{ skipped: answers.shift() ?? [] }] };
    },
  };
  sleeper.connect(core);
  // Runs the timer that is set, if any, and lets what it sent be answered.
  const fire = () => {
    const t = timers.find((x) => x.on);
    if (t !== undefined) {
      t.on = false;
      t.f();
    }
    return new Promise<void>((resolve) => setImmediate(resolve));
  };
  return { sleeper, core, log, answers, fire };
};
const refusedFor = (why: string) => [{ code: "not_sleeping", params: { why } }];
const SEND = '{"sleep":true}';

it("when the countdown ends, the app puts the computer to sleep only once the core took its word, sending it again when the core's clock is a moment behind", async () => {
  const h = harness();
  h.sleeper.queue({ whenDone: "sleep", sleepAt: "2026-12-13T10:01:00Z" });
  h.answers.push(refusedFor("off"));
  await h.fire();
  await h.fire();
  expect(h.log).toEqual(["soon", SEND]);

  h.sleeper.queue({ whenDone: "sleep", sleepAt: "2026-12-13T10:02:00Z" });
  h.answers.push(refusedFor("too_soon"));
  await h.fire();
  expect(h.log).toEqual(["soon", SEND, "soon", SEND]);
  await h.fire();
  expect(h.log.slice(-2)).toEqual([SEND, "slept"]);
});

it("a computer that slept or woke by itself during the countdown stays awake, Sleep when done turned off, and one cancelled in time is never sent", async () => {
  const h = harness();
  const counting = { whenDone: "sleep", sleepAt: "2026-12-13T10:01:00Z" };
  h.sleeper.queue(counting);
  h.sleeper.interrupted();
  h.sleeper.queue(counting);
  await h.fire();
  expect(h.log).toEqual(["soon", '{"whenDone":null}']);

  h.sleeper.queue({ whenDone: "sleep", sleepAt: "2026-12-13T10:03:00Z" });
  h.sleeper.queue({});
  await h.fire();
  expect(h.log.at(-1)).toBe("soon");
});

it("the core hears that a video plays in the app until none does, a core reached meanwhile too, and the person hears when Sleep when done went off while the app had no core", () => {
  const h = harness();
  h.sleeper.playing("window", true);
  h.sleeper.playing("page", true);
  h.sleeper.playing("window", false);
  expect(h.log).toEqual(['{"playing":true}']);
  h.sleeper.queue({ whenDone: "sleep", keepAwake: true });
  h.sleeper.connect(undefined);
  expect(h.log.slice(1)).toEqual(["awake", "may sleep"]);
  h.sleeper.connect(h.core);
  expect(h.log.at(-1)).toBe('{"playing":true}');
  h.sleeper.queue({});
  expect(h.log.at(-1)).toBe("went off");
  h.sleeper.playing("page", false);
  expect(h.log.at(-1)).toBe('{"playing":null}');
});

it("a computer that couldn't be put to sleep gives its own reason, never the command", async () => {
  const failing = (e: object) => () => Promise.reject(Object.assign(new Error("the command"), e));
  await expect(
    sleepNow(
      "win32",
      failing({ code: 50, stdout: "Not supported.\r\n", stderr: "#< CLIXML <Objs/>" }),
    ),
  ).rejects.toThrow(/^Not supported\.$/);
  const blocked =
    "Error: GDBus.Error:org.freedesktop.login1.BlockedByInhibitorLock: Operation denied due to active block inhibitor\n";
  await expect(
    sleepNow("linux", failing({ code: 1, stdout: "", stderr: blocked })),
  ).rejects.toThrow(/^Operation denied due to active block inhibitor$/);
  await expect(sleepNow("linux", failing({ code: 1, stdout: "", stderr: "" }))).rejects.toThrow(
    /^\/usr\/bin\/gdbus: 1$/,
  );
});
