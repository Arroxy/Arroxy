import type { AppAnswer, AppQuestion, NotKilled } from "@arroxy/client/bridge";
import type { ForceStopped } from "@arroxy/client/node/connect";
import { expect, it } from "vitest";
import { explained, questions } from "../src/question.ts";

const later = <T>() => {
  let settle!: (v: T) => void;
  const promise = new Promise<T>((r) => (settle = r));
  return { promise, settle };
};

// A native dialog the test answers, and a Force stop it ends; each counts
// how often it was asked.  `heard` is each question the window was told
// of, `undefined` for one closing.
const app = () => {
  const boxes: Array<{
    readonly box: string;
    readonly buttons: ReadonlyArray<string>;
    readonly signal: AbortSignal;
    readonly click: (label: string) => void;
    readonly dismiss: () => void;
  }> = [];
  const kills: Array<(r: ForceStopped) => void> = [];
  const heard: Array<AppQuestion | undefined> = [];
  let shown = later<void>();
  // The `n`th dialog shown, once it is.
  const nthBox = async (n: number) => {
    while (boxes.length < n) await shown.promise;
    return boxes[n - 1]!;
  };
  let asked = later<void>();
  // Resolves once a Force stop not yet seen is asked for, with the number asked so far.
  const killAsked = async () => {
    await asked.promise;
    asked = later<void>();
    return kills.length;
  };
  const q = questions<string>({
    show: (box, buttons, cancel, signal) =>
      new Promise((resolve) => {
        boxes.push({
          box,
          buttons,
          signal,
          click: (label) => resolve(buttons.indexOf(label)),
          // Esc, or the box's own close.
          dismiss: () => resolve(cancel),
        });
        shown.settle();
        shown = later<void>();
        // Electron's box answers its cancel once closed.
        signal.addEventListener("abort", () => resolve(cancel));
      }),
    explain: (box, why) => `${box}: ${why.reason}`,
    forceStop: () => {
      const k = later<ForceStopped>();
      kills.push(k.settle);
      asked.settle();
      return k.promise;
    },
    changed: (question) => void heard.push(question),
  });
  return { q, boxes, kills, heard, killAsked, nthBox };
};
const crashed: ReadonlyArray<AppAnswer> = ["restart", "quit"];
const hung: ReadonlyArray<AppAnswer> = ["force_stop", "quit"];
const killed: ForceStopped = { _tag: "killed", pid: 7 };
const refused: NotKilled = { _tag: "not_killed", reason: "kill_refused", pid: 7 };
const stillHeld: NotKilled = { _tag: "not_killed", reason: "still_held", pid: 7 };
const beyond: NotKilled = { _tag: "not_killed", reason: "no_discovery" };

it("each question is numbered above the last and the window hears it open, with its answers, and close; none is open between them; the window's Restart or Force stop of one no longer open does nothing, and its Quit answers the one open", async () => {
  const { q, boxes, kills, heard } = app();
  expect(q.open()).toBeUndefined();
  const died = q.ask("died", crashed);
  const first = q.open()!;
  expect(first).toMatchObject({ answers: crashed });
  boxes[0]?.click("Restart");
  expect(await died).toBe("restart");
  expect(q.open()).toBeUndefined();
  const stuck = q.ask("hung", hung);
  const second = q.open()!;
  expect(second.id).toBeGreaterThan(first.id);
  expect(heard).toEqual([first, undefined, second]);
  // Clicks on the first question's buttons, come late.
  expect(q.restart(first.id)).toEqual({ _tag: "restarting" });
  expect(await q.forceStop(first.id)).toEqual({ _tag: "restarting" });
  expect(kills).toEqual([]);
  expect(q.open()).toBe(second);
  expect(boxes[1]?.signal.aborted).toBe(false);
  expect(q.quit()).toBe(true);
  expect(boxes[1]?.signal.aborted).toBe(true);
  expect(await stuck).toBe("quit");
  expect(heard.at(-1)).toBeUndefined();
});

it("the dialog asked again after a Force stop that couldn't end the core says why in the window's words, then what it said before", () => {
  expect(
    explained({ message: "Arroxy's core doesn't answer.", detail: "not_answering" }, refused),
  ).toEqual({
    message: "Arroxy's core doesn't answer.",
    detail:
      "Your computer didn't let Force stop end Arroxy, process 7. End that process yourself in your system's task manager, then choose Force stop again.\n\nnot_answering",
  });
  expect(explained({ message: "Arroxy couldn't start." }, beyond)).toEqual({
    message: "Arroxy couldn't start.",
    detail:
      "A program is using Arroxy's data folder, but Force stop can't tell which, so it ended nothing. Restart your computer, then open Arroxy.",
  });
});

it("the window's Restart or Quit answers the question open now, closing its dialog; dismissing the dialog is Quit; with no question open, Restart and Force stop end nothing, saying the core runs while a session is open", async () => {
  const { q, boxes, kills } = app();
  q.opened();
  expect(q.restart()).toEqual({ _tag: "running" });
  expect(await q.forceStop()).toEqual({ _tag: "running" });
  expect(q.quit()).toBe(false);
  q.closed();
  expect(q.restart()).toEqual({ _tag: "restarting" });
  expect(await q.forceStop()).toEqual({ _tag: "restarting" });
  const restarted = q.ask("died", crashed);
  expect(boxes[0]?.buttons).toEqual(["Restart", "Quit"]);
  expect(q.restart()).toEqual({ _tag: "restarting" });
  expect(boxes[0]?.signal.aborted).toBe(true);
  expect(await restarted).toBe("restart");
  // The window's Restart counts on a question that offers only Quit too: it tries again.
  const again = q.ask("couldn't start", ["quit"]);
  expect(q.restart()).toEqual({ _tag: "restarting" });
  expect(boxes[1]?.signal.aborted).toBe(true);
  expect(await again).toBe("restart");
  const quit = q.ask("couldn't start", ["quit"]);
  expect(q.quit()).toBe(true);
  expect(boxes[2]?.signal.aborted).toBe(true);
  expect(await quit).toBe("quit");
  for (const answers of [hung, crashed]) {
    const dismissed = q.ask("asked", answers);
    boxes.at(-1)?.dismiss();
    expect(await dismissed).toBe("quit");
  }
  expect(kills).toEqual([]);
});

it("the dialog's and the window's Force stop at once end the core once, both answering its result, and leave nothing for the next question; while one runs, the window's Quit answers at once and its Restart waits for its result", async () => {
  const { q, boxes, kills, killAsked, nthBox } = app();
  const asked = q.ask("hung", hung);
  boxes[0]?.click("Force stop");
  expect(await killAsked()).toBe(1);
  const fromWindow = q.forceStop();
  kills[0]?.(killed);
  expect(await asked).toBe("restart");
  expect(await fromWindow).toEqual({ _tag: "restarting" });
  expect(kills).toHaveLength(1);
  // While the dialog's Force stop runs, the window's Quit answers at once,
  // and its Restart waits for the kill's result, which failed.
  const quitting = q.ask("hung", hung);
  boxes[1]?.click("Force stop");
  expect(await killAsked()).toBe(2);
  expect(q.quit()).toBe(true);
  expect(await quitting).toBe("quit");
  kills[1]?.(killed);
  const restarted = q.ask("hung", hung);
  boxes[2]?.click("Force stop");
  expect(await killAsked()).toBe(3);
  expect(q.restart()).toEqual({ _tag: "restarting" });
  kills[2]?.(refused);
  expect((await nthBox(4)).box).toBe("hung: kill_refused");
  boxes[3]?.click("Quit");
  expect(await restarted).toBe("quit");
  // The same while the window's own Force stop runs.
  const died = q.ask("died", crashed);
  const windowKill = q.forceStop();
  expect(await killAsked()).toBe(4);
  expect(q.restart()).toEqual({ _tag: "restarting" });
  kills[3]?.(refused);
  expect(await windowKill).toEqual(refused);
  expect((await nthBox(6)).box).toBe("died: kill_refused");
  boxes[5]?.click("Quit");
  expect(await died).toBe("quit");
  void q.ask("died", crashed);
  expect(boxes).toHaveLength(7);
});

it("a Force stop that can't end the core, from the window or the dialog, closes the question and asks it again, saying why, with Quit first when Force stop can't get past why", async () => {
  const { q, boxes, kills, killAsked, nthBox } = app();
  const asked = q.ask("hung", hung);
  const fromWindow = q.forceStop();
  expect(await killAsked()).toBe(1);
  kills[0]?.(refused);
  expect(await fromWindow).toEqual(refused);
  expect(boxes[0]?.signal.aborted).toBe(true);
  expect((await nthBox(2)).box).toBe("hung: kill_refused");
  expect(q.open()).toMatchObject({ answers: hung, notKilled: refused });
  boxes[1]?.click("Force stop");
  expect(await killAsked()).toBe(2);
  kills[1]?.(stillHeld);
  expect((await nthBox(3)).box).toBe("hung: still_held");
  expect(q.open()).toMatchObject({ answers: hung, notKilled: stillHeld });
  boxes[2]?.click("Quit");
  expect(await asked).toBe("quit");
  // One it can't get past asks again with Quit first.
  const next = q.ask("hung", hung);
  boxes[3]?.click("Force stop");
  expect(await killAsked()).toBe(3);
  kills[2]?.(beyond);
  expect((await nthBox(5)).buttons).toEqual(["Quit", "Force stop"]);
  expect(q.open()).toMatchObject({ answers: ["quit", "force_stop"], notKilled: beyond });
  boxes[4]?.click("Quit");
  expect(await next).toBe("quit");
});

it("a Force stop from the window that ends after the user answered the question leaves nothing for the next one", async () => {
  const { q, boxes, kills } = app();
  const asked = q.ask("died", crashed);
  const fromWindow = q.forceStop();
  boxes[0]?.click("Restart");
  expect(await asked).toBe("restart");
  const next = q.ask("couldn't start", ["quit"]);
  kills[0]?.(killed);
  expect(await fromWindow).toEqual({ _tag: "restarting" });
  expect(q.open()).toMatchObject({ answers: ["quit"] });
  expect(boxes[1]?.signal.aborted).toBe(false);
  expect(q.quit()).toBe(true);
  expect(await next).toBe("quit");
});
