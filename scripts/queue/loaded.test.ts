import { describe, expect, it } from "vitest";
import { LOADED_WAIT_MS, loadedWait } from "./loaded.ts";
import { type Entry, emptyState, type State } from "./store.ts";
import { TOOLS_WAIT_MS } from "./tools-check.ts";

const MIN = 60_000;
const LATEST = 200 * MIN;

const entry = (id: number, branch: string, more: Partial<Entry> = {}): Entry => ({
  id,
  branch,
  base: "base",
  vetted: `${branch}-1`,
  caller: { pid: 100 + id, start: null },
  joined: 0,
  ...more,
});

const queue = (entries: ReadonlyArray<Entry>, stacked: ReadonlyArray<number> = []): State => ({
  ...emptyState,
  seq: entries.length,
  entries,
  stacks:
    stacked.length === 0 ? [] : [{ sha: "s", ids: stacked, tips: stacked.map((id) => `t${id}`) }],
});

const four = [1, 2, 3, 4].map((id) => entry(id, `b${id}`));

describe("loadedWait", () => {
  it.each([
    ["four other entries wait for a stack", four, false],
    [
      "one of four carries an older land's mark of a Windows check, which no stack heeds now",
      [...four.slice(0, 3), entry(4, "b4", { checking: { until: 1 } })],
      false,
    ],
    ["one of four is only in a red stack, which can't land it", four, true],
  ])("holds a branch's Linux check up to an hour when %s", (_, entries, red) => {
    const s = queue(entries, red ? [4] : []);
    const st = s.stacks.map((x) => ({ ...x, failed: { link: "red", failures: [] } }));
    const w = loadedWait(() => (red ? { ...s, stacks: st } : s), "mine", 0, LATEST);
    expect(w?.until).toBe(LOADED_WAIT_MS);
    expect(w?.holds()).toBe(true);
  });

  it.each([
    ["three wait", [1, 2, 3].map((id) => entry(id, `b${id}`)), []],
    [
      "one of four landed",
      [...four.slice(0, 3), entry(4, "b4", { outcome: { kind: "on-next", at: 0 } })],
      [],
    ],
    ["one of four is in a stack's run", four, [4]],
    ["one of four is the branch's own older entry", [...four.slice(0, 3), entry(4, "mine")], []],
  ])("doesn't hold it when %s", (_, entries, stacked) => {
    expect(loadedWait(() => queue(entries, stacked), "mine", 0, LATEST)).toBeUndefined();
  });

  it("stops holding once the queue drains or can't be read", () => {
    let s = queue(four);
    let broken = false;
    const w = loadedWait(
      () => {
        if (broken) throw new Error("state unreadable");
        return s;
      },
      "mine",
      0,
      LATEST,
    );
    s = queue(four.slice(1));
    expect(w?.holds()).toBe(false);
    s = queue(four);
    broken = true;
    expect(w?.holds()).toBe(false);
  });

  it("never waits past the landing's own last moment for it, and not at all when that leaves nothing past 25 minutes", () => {
    expect(loadedWait(() => queue(four), "mine", 0, 40 * MIN)?.until).toBe(40 * MIN);
    expect(loadedWait(() => queue(four), "mine", 0, TOOLS_WAIT_MS)).toBeUndefined();
  });
});
