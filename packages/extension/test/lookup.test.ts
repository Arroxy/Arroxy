// How a list's entries are read as Arroxy lists them: a made-up core in place
// of the desk, as no fixture lists thousands a hundred at a time.

import { expect, it, vi } from "vitest";
import type { Desk } from "../src/background/desk.ts";
import { lookUp } from "../src/background/lookup.ts";
import type { Task } from "../src/background/marks.ts";
import type { Several } from "../src/kinds.ts";

/** A channel whose entries are listed a hundred at a time, and how often it is read. */
const channel = () => {
  let listed = 0;
  let hear: (t: Task | undefined) => void = () => {};
  const finds: Array<number> = [];
  const of = { _tag: "listed", where: { walk: { task: "t1", epoch: 1 } } };
  const desk = {
    ready: () => true,
    add: async () => ({ tasks: [{ ref: { id: "t1" } }] }),
    listen: (_: string, f: typeof hear) => {
      hear = f;
      return () => {};
    },
    find: async ({
      page,
    }: {
      readonly page: { readonly limit: number; readonly after?: string };
    }) => {
      const from = Number(page.after ?? 0);
      const to = Math.min(listed, from + page.limit);
      finds.push(to - from);
      return {
        records: Array.from({ length: to - from }, (_, n) => ({
          ref: { entry: `e${from + n}` },
          position: from + n + 1,
          title: `Kite ${from + n}`,
        })),
        ...(to < listed ? { next: String(to) } : {}),
      };
    },
  } as unknown as Desk;
  return {
    desk,
    finds,
    ends: () => hear({ ref: { id: "t1" }, revision: "1", state: { _tag: "done" } }),
    lists: (count: number) => {
      listed = count;
      hear({
        ref: { id: "t1" },
        revision: String(count),
        state: {
          _tag: "active",
          question: {
            prompts: [{ _tag: "entries", list: {}, listed: { count, of }, had: 0, more: true }],
          },
        },
      });
    },
  };
};

it("a list of 5,000 listed a hundred at a time is read on from where it was, and never falls back to its first rows", async () => {
  const { desk, finds, lists } = channel();
  const seen = new Set<string>();
  let fresh = 0;
  const states: Array<Several["is"]> = [];
  lookUp(
    desk,
    { link: "https://kites.example/", from: { whose: undefined }, opens: true },
    (s, read) => {
      states.push(s.is);
      if (read?.fresh) fresh++;
      for (const e of read?.list ?? []) seen.add(e.id);
    },
  );
  await vi.waitFor(() => expect(states).toContain("looking"));
  for (let n = 100; n <= 5_000; n += 100) {
    lists(n);
    await vi.waitFor(() => expect(seen.size).toBe(n));
  }
  expect(fresh).toBe(1);
  // Each time the last page is read again with what came since: at most one page more.
  expect(finds.length).toBeLessThanOrEqual(100);
  expect(finds.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3 * 5_000);
});

it("a page whose every entry leads nowhere is said to hold nothing, rather than looked at for ever", async () => {
  const { desk, ends } = channel();
  let now: Several | undefined;
  lookUp(
    desk,
    { link: "https://kites.example/", from: { whose: undefined }, opens: true },
    (s) => (now = s),
  );
  await vi.waitFor(() => expect(now?.is).toBe("looking"));
  ends();
  expect(now).toMatchObject({ is: "no", code: "no_files" });
});
