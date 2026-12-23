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
const beyond: NotKilled = { _tag: "not_killed", reason: "no_discovery" };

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

// Bug: the box about a core that doesn't answer stayed on screen after the
// core answered again.
it("a question asked until its core answers again closes its dialog once it does, also when it already did, as no user's answer; a Force stop under way decides, Restart once it ended the core; one already answered keeps its answer", async () => {
  const { q, boxes, kills, killAsked, heard } = app();
  const back = later<void>();
  const asked = q.ask("hung", hung, back.promise);
  back.settle();
  expect(await asked).toBe("again");
  expect(boxes[0]?.signal.aborted).toBe(true);
  expect(heard.at(-1)).toBeUndefined();
  expect(await q.ask("hung", hung, Promise.resolve())).toBe("again");
  // The window's Force stop under way when the core answers: its end decides.
  const late = later<void>();
  let settled = false;
  const killing = q.ask("hung", hung, late.promise).then((r) => ((settled = true), r));
  void q.forceStop();
  await killAsked();
  late.settle();
  await late.promise;
  expect(settled).toBe(false);
  kills[0]?.(killed);
  expect(await killing).toBe("restart");
  // A kill that fails as the core answers asks nothing again.
  const failing = later<void>();
  const notKilled = q.ask("hung", hung, failing.promise);
  boxes[3]?.click("Force stop");
  await killAsked();
  failing.settle();
  kills[1]?.(refused);
  expect(await notKilled).toBe("again");
  expect(boxes).toHaveLength(4);
  // Answered before the core answers: Quit stands, and the next question stays open.
  const gone = later<void>();
  const quitting = q.ask("hung", hung, gone.promise);
  boxes[4]?.click("Quit");
  expect(await quitting).toBe("quit");
  gone.settle();
  void q.ask("died", crashed);
  await gone.promise;
  expect(boxes[5]?.signal.aborted).toBe(false);
  expect(q.open()).toBeDefined();
});
