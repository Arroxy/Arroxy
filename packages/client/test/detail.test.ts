// One task's details: what the watch keeps current and what only `get`
// carries, and how often the details read `get` while the watch changes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rereader, withDetail } from "../src/detail.ts";

// Two reads of a task, hand-written, modeled on the contract's TaskRecord:
// the watch's, with progress the read hasn't seen, and `get`'s, older, with
// the offer and picks the watch never sends.
const watched = { revision: "4", state: { _tag: "active" }, steps: [{ done: 900 }] };
const got = {
  revision: "4",
  state: { _tag: "queued" },
  steps: [{ done: 100 }],
  offer: { link: "https://example.test/v" },
  picks: [{ part: "picture", format: "f1" }],
  profileActions: [{ code: "save_as_new" }],
};

it("the details show the watch's state and progress, never an older read's, with the offer, picks and profile actions only a read carries", () => {
  expect(withDetail(watched, got)).toEqual({
    ...watched,
    offer: got.offer,
    picks: got.picks,
    profileActions: got.profileActions,
  });
  expect(withDetail(watched, undefined)).toBe(watched);
});

/** Reads the test answers or refuses by hand, counting how many started. */
const reads = () => {
  const pending: Array<{ ok: (v: number) => void; no: (e: Error) => void }> = [];
  let started = 0;
  return {
    read: () =>
      new Promise<number>((ok, no) => {
        started++;
        pending.push({ ok, no });
      }),
    answer: (v: number) => pending.shift()!.ok(v),
    refuse: () => pending.shift()!.no(new Error("refused")),
    started: () => started,
  };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("changes while a read is in flight cost one more read, a second after the last began, and a stopped reader starts none and drops the answer in flight", async () => {
  const r = reads();
  const answers: Array<number> = [];
  const reader = rereader(r.read, (v) => answers.push(v));
  reader.changed();
  reader.changed();
  reader.changed();
  expect(r.started()).toBe(1);
  r.answer(1);
  await vi.advanceTimersByTimeAsync(999);
  expect(answers).toEqual([1]);
  expect(r.started()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(r.started()).toBe(2);
  r.answer(2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(r.started()).toBe(2);

  reader.changed();
  reader.stop();
  reader.changed();
  r.answer(3);
  await vi.advanceTimersByTimeAsync(1000);
  expect(answers).toEqual([1, 2]);
  expect(r.started()).toBe(3);
});

it("a refused read shows nothing, and the next change reads again", async () => {
  const r = reads();
  const answers: Array<number> = [];
  const reader = rereader(r.read, (v) => answers.push(v));
  reader.changed();
  r.refuse();
  await vi.advanceTimersByTimeAsync(1000);
  expect(answers).toEqual([]);
  reader.changed();
  expect(r.started()).toBe(2);
  r.answer(7);
  await vi.advanceTimersByTimeAsync(0);
  expect(answers).toEqual([7]);
});
