// The queue by site: no download that still goes on is lost from it, and a
// file's progress changes nothing of it.
import { expect, it } from "vitest";
import type { Task } from "../src/store.ts";
import {
  type Gate,
  heldBy,
  HERE,
  placesIn,
  queuedOf,
  queueSites,
  sameQueued,
} from "../src/view/queueSites.ts";

type Step = { kind: string; state: string; progress?: object };
// Hand-written, with the fields of a task's record that place it.
const task = (id: string, section: string, site: string | undefined, steps: Step[]) =>
  ({
    ref: { _tag: "task", id },
    section,
    ...(site === undefined ? {} : { site }),
    added: { at: "2026-12-31T10:00:00Z" },
    state: { _tag: "active" },
    steps,
  }) as unknown as Task;

it("a conversion that waits for the processor stands under This computer, whether its file came from a site or was here", () => {
  const converts: Step = { kind: "pass", state: "waiting" };
  const all = [
    task("own", "inLine", undefined, [converts]),
    task("fetched", "inLine", "tube", [
      { kind: "probe", state: "done" },
      { kind: "fetch", state: "done" },
      converts,
    ]),
    task("next", "inLine", "tube", [
      { kind: "probe", state: "done" },
      { kind: "fetch", state: "waiting" },
      { kind: "pass", state: "planned" },
    ]),
  ].flatMap((t) => queuedOf(t) ?? []);
  expect(queueSites(all, []).map((s) => [s.site, s.waiting.map((q) => q.id)])).toEqual([
    ["tube", ["next"]],
    [HERE, ["own", "fetched"]],
  ]);
});

it("with all downloads paused each keeps its place in its site's line, but one paused by itself does not", () => {
  const paused = (id: string, by: string) =>
    queuedOf({
      ...task(id, "paused", "tube", [{ kind: "probe", state: "done" }]),
      state: { _tag: "active", wait: { _tag: "paused", by } },
    } as unknown as Task)!;
  const [site] = queueSites([paused("all", "queue"), paused("own", "task")], []);
  expect([site!.waiting, site!.paused].map((l) => l.map((q) => q.id))).toEqual([["all"], ["own"]]);
});

it("a file's progress changes nothing of what the queue is drawn from", () => {
  const at = (done: number) =>
    queuedOf(
      task("a", "downloading", "tube", [
        { kind: "probe", state: "done" },
        { kind: "fetch", state: "running", progress: { done, total: 100 } },
      ]),
    )!;
  expect(sameQueued(at(10), at(60))).toBe(true);
});

it("the downloads at a site stand in the order and at the places the core gives, and those it doesn't name have no place", () => {
  const waits = ["a", "b", "c"].map((id) =>
    queuedOf(task(id, "inLine", "tube", [{ kind: "probe", state: "waiting" }]))!,
  );
  const gate = {
    ref: { _tag: "gate", site: "tube" },
    accounts: [],
    connections: [],
    inLine: { count: 4, first: ["elsewhere", "c", "a"] },
  } as unknown as Gate;
  const [site] = queueSites(waits, [gate]);
  expect(site!.waiting.map((q) => q.id)).toEqual(["c", "a", "b"]);
  expect(site!.waiting.map((q) => placesIn(site!.gate).get(q.id))).toEqual([1, 2, undefined]);
});

it("a download that waits for a free slot isn't said to wait for a pause between requests, but for a closed site it is", () => {
  const said = (code: string, by: string) => {
    const q = queuedOf({
      ...task("a", "inLine", "tube", [{ kind: "probe", state: "waiting" }]),
      state: { _tag: "active", wait: { _tag: "held", hold: { code } } },
    } as unknown as Task)!;
    const held = { by, since: "2026-12-31T10:00:00Z" };
    const lines = ["look_up", "download"].map((kind) => ({
      kind,
      account: "anonymous",
      waiting: 1,
      held,
    }));
    return heldBy({ connections: [{ current: true, lines }] } as unknown as Gate, q)?.by;
  };
  expect([said("slot", "pause"), said("pacing", "pause"), said("slot", "closed")]).toEqual([
    undefined,
    "pause",
    "closed",
  ]);
});
