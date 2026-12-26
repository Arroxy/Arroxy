// The app's copy of old Arroxy's sign-ins: made once the core's record says
// they wait, told to the core, and made again where it couldn't finish.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { oldSignIns, type TakesOld } from "../src/oldSignIns.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// A core whose sign-ins wait until it is told how the copy ended, and the
// queue's record it sends while they do.
const core = (state: "offered" | "waiting" | "done" = "offered") => {
  const edits: Array<unknown> = [];
  const keep = ["youtube.com"];
  return {
    edits,
    keep,
    answered: () => void (state = "waiting"),
    queue: () => ({
      notices: [{ code: "updated", params: { imported: { signIns: { state } } } }],
    }),
    call: async (method: string, payload: unknown) => {
      if (method === "edit") {
        edits.push((payload as { batch: ReadonlyArray<{ patch: unknown }> }).batch[0]!.patch);
        state = "done";
        return {};
      }
      return {
        _tag: "import",
        ref: { _tag: "import" },
        revision: "1",
        message: "",
        notices: [],
        actions: [],
        groups: [
          {
            group: "explore_sign_ins",
            changes: [],
            left: [],
            signIns: { state, sites: [], from: "/old", keep: [...keep] },
          },
        ],
        profiles: [],
        left: [],
        answered: true,
      };
    },
  };
};
// Explore, whose spared hosts outlive a session.
const explores = (over: Partial<TakesOld> = {}): TakesOld => {
  let hosts: ReadonlyArray<string> | undefined;
  return {
    copying: (copy) => copy(),
    push: async () => {},
    take: async () => undefined,
    spared: () => hosts,
    spare: async (h) => void (hosts = h),
    ...over,
  };
};
const settle = () => vi.advanceTimersByTimeAsync(0);

it("a copy is one turn of Explore's, from reading which sites to leave alone to telling the core, so a clear of Explore's data never falls into the middle of it", async () => {
  const c = core();
  const did: Array<string> = [];
  const explore = explores({
    copying: async (copy) => {
      did.push("begins");
      const again = await copy();
      did.push("ends");
      return again;
    },
    push: async () => void did.push("push"),
    take: async () => void did.push("take"),
  });
  const s = oldSignIns({
    call: async (method, payload) => {
      if (method === "edit") did.push("edit");
      return c.call(method, payload);
    },
    explore,
  });
  c.answered();
  s.queue(c.queue());
  await settle();
  expect(did).toEqual(["begins", "push", "take", "edit", "ends"]);
  s.stop();
});

it("copies what waits, less what the core keeps, after Explore's own jar went, and tells the core once", async () => {
  const c = core();
  const did: Array<unknown> = [];
  const explore = explores({
    push: async () => void did.push("push"),
    take: async (from, keep) => void did.push([from, keep]),
  });
  const s = oldSignIns({ call: c.call, explore });
  s.queue(c.queue());
  await settle();
  expect(did).toEqual([]);
  c.answered();
  s.queue(c.queue());
  s.queue(c.queue());
  await settle();
  s.queue(c.queue());
  await settle();
  expect(did).toEqual(["push", ["/old", ["youtube.com"]]]);
  expect(c.edits).toEqual([{ signIns: { copied: true, spared: ["youtube.com"] } }]);
});

it.each([
  ["old Arroxy still holds them locked", async () => "locked" as const],
  ["the copy didn't reach the core", async () => Promise.reject(new Error("closed"))],
])("tries again later, telling the core nothing yet, while %s", async (_, first) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const c = core("waiting");
  const take = vi.fn<TakesOld["take"]>().mockImplementationOnce(first).mockResolvedValue(undefined);
  const s = oldSignIns({ call: c.call, explore: explores({ take }) });
  s.queue(c.queue());
  await settle();
  // The queue's record changes all the time; none of it hurries a retry.
  s.queue(c.queue());
  await settle();
  expect(take).toHaveBeenCalledTimes(1);
  expect(c.edits).toEqual([]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(take).toHaveBeenCalledTimes(2);
  expect(c.edits).toEqual([{ signIns: { copied: true, spared: ["youtube.com"] } }]);
});

it("looks as a session opens, whatever the queue shows, and ends the wait with why when they can't be read", async () => {
  const c = core("waiting");
  oldSignIns({
    call: c.call,
    explore: explores({ take: async () => "unparsable" }),
  });
  await settle();
  expect(c.edits).toEqual([{ signIns: { failed: "unparsable" } }]);
});

it("finishes a copy cut short by the hosts it began with, though the core now takes a site it copied half of for one signed in here", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const c = core("waiting");
  const kept: Array<ReadonlyArray<string>> = [];
  let cut = true;
  const explore = explores({
    take: async (_, keep) => {
      kept.push(keep);
      if (!cut) return undefined;
      c.keep.push("instagram.com");
      throw new Error("quit");
    },
  });
  oldSignIns({ call: c.call, explore }).stop();
  await settle();
  // The next start's session, on what Explore kept.
  cut = false;
  oldSignIns({ call: c.call, explore });
  await settle();
  expect(kept).toEqual([["youtube.com"], ["youtube.com"]]);
  expect(c.edits).toEqual([{ signIns: { copied: true, spared: ["youtube.com"] } }]);
  expect(explore.spared()).toBeUndefined();
});

it("copies after a yes that came while a look was still reading the record from before it", async () => {
  const c = core();
  let slow: (() => void) | undefined;
  const call = async (method: string, payload: unknown) => {
    const answer = await c.call(method, payload);
    if (slow === undefined) await new Promise<void>((r) => (slow = r));
    return answer;
  };
  const s = oldSignIns({ call, explore: explores() });
  await settle();
  c.answered();
  s.queue(c.queue());
  slow!();
  await settle();
  expect(c.edits).toEqual([{ signIns: { copied: true, spared: ["youtube.com"] } }]);
});

it("spares what is signed in to here by then, once a copy after one cut short finds nothing to read", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const c = core("waiting");
  const kept: Array<ReadonlyArray<string>> = [];
  const ends = [
    () => Promise.reject(new Error("cut short")),
    async () => {
      // Signed in to from here on.
      c.keep.push("instagram.com");
      return "locked" as const;
    },
    async () => undefined,
  ];
  const explore = explores({
    take: (_, keep) => {
      kept.push(keep);
      return ends.shift()!();
    },
  });
  oldSignIns({ call: c.call, explore });
  await vi.advanceTimersByTimeAsync(90_000);
  expect(kept).toHaveLength(3);
  expect(kept.at(-1)).toEqual(["youtube.com", "instagram.com"]);
});

it("looks once more a while after a session opens, for a failed copy the core sets waiting after its start, and never after the session closed", async () => {
  for (const [closed, copies] of [
    [false, 1],
    [true, 0],
  ] as const) {
    const c = core();
    const s = oldSignIns({ call: c.call, explore: explores() });
    await settle();
    // No notice shows it: the person dismissed the one of the failure.
    c.answered();
    if (closed) s.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c.edits).toHaveLength(copies);
  }
});
