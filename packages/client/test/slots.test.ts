// What a client puts in an action's slots, whichever client it is.

import { Effect } from "effect";
import { expect, test } from "vitest";
import { answerSlot, fillSlots, listedEntries, slotNeeding } from "../src/slots.ts";

const action = (slots: ReadonlyArray<object>, extra: object = {}) => ({
  call: { method: "edit", payload: { left: ["c"] } },
  slots,
  ...extra,
});
const same = (p: string) => p;

test("a folder the core takes as a place goes as typed, and any other path is resolved", () => {
  const a = action([{ need: "folder", at: ["payload", "folder"] }]);
  expect(fillSlots(a, { folder: "Videos\\Talks" }, (p) => `/cwd/${p}`)).toEqual({
    fills: [{ at: ["payload", "folder"], value: "videos/Talks" }],
  });
  expect(fillSlots(a, { folder: "talks" }, (p) => `/cwd/${p}`)).toEqual({
    fills: [{ at: ["payload", "folder"], value: "/cwd/talks" }],
  });
  expect(fillSlots(a, {}, same)).toEqual({ missing: "folder" });
  // Starting as a place makes it the core's to judge, not the shell's folder.
  const odd = fillSlots(a, { folder: "videos/Talks:2024" }, (p) => `/cwd/${p}`);
  expect(JSON.stringify(odd)).not.toContain("/cwd/");
  // A file is always the shell's, even when it looks like a place.
  const f = action([{ need: "file", at: ["payload", "file"] }]);
  expect(fillSlots(f, { file: "videos" }, (p) => `/cwd/${p}`)).toEqual({
    fills: [{ at: ["payload", "file"], value: "/cwd/videos" }],
  });
});

test("a slot no value fills is named, a value no slot takes is refused, and a position is read", () => {
  expect(fillSlots(action([{ need: "kind_added_later", at: ["x"] }]), {}, same)).toEqual({
    missing: "kind_added_later",
  });
  expect(fillSlots(action([]), { name: "x" }, same)).toEqual({
    bad: { kind: "takes_no", need: "name" },
  });
  expect(fillSlots(action([]), { to: 2 }, same)).toEqual({
    bad: { kind: "takes_no", need: "to" },
  });
  expect(fillSlots(action([]), { omit: ["a"] }, same)).toEqual({
    bad: { kind: "takes_no", need: "omit" },
  });
  expect(fillSlots(action([{ need: "to", at: ["to"] }]), { to: "first" }, same)).toEqual({
    bad: { kind: "position", given: "first" },
  });
  expect(fillSlots(action([{ need: "to", at: ["to"] }]), { to: "3" }, same)).toEqual({
    fills: [{ at: ["to"], value: 3 }],
  });
});

test("omit and include move rows of the change list from what the core left out", () => {
  const rows = [{ choice: "a" }, { choice: "b", leftOut: true }, { choice: "c" }];
  const a = action([{ need: "omit", at: ["payload", "left"] }], { changes: rows });
  expect(fillSlots(a, { omit: ["a"], include: ["b"] }, same)).toEqual({
    fills: [{ at: ["payload", "left"], value: ["c", "a"] }],
  });
  // With nothing at the slot, the rows the core marked left out are the start.
  const bare = { ...a, call: {} };
  expect(fillSlots(bare, { omit: ["a"] }, same)).toEqual({
    fills: [{ at: ["payload", "left"], value: ["b", "a"] }],
  });
  expect(fillSlots(a, { omit: ["z"] }, same)).toEqual({
    bad: { kind: "row", row: "z", rows: ["a", "b", "c"] },
  });
});

test("an answer slot is found by its prompt's place, other slots by what they need", () => {
  const a = action([
    { need: "answer", prompt: 0, at: ["p0"] },
    { need: "answer", prompt: 1, at: ["p1"] },
    { need: "sizeOk", at: ["size"] },
  ]);
  expect(answerSlot(a, 1)?.["at"]).toEqual(["p1"]);
  expect(answerSlot(a, 2)).toBeUndefined();
  expect(slotNeeding(a, "sizeOk")?.["at"]).toEqual(["size"]);
});

test("a question's listed entries come from every page its prompt names", async () => {
  const pages: Record<string, object> = {
    first: { records: [{ n: 1 }, { n: 2 }], next: "p2" },
    p2: { records: [{ n: 3 }] },
  };
  const question = { prompts: [{ _tag: "entries", listed: { of: { _tag: "entry" } } }] };
  const asked: Array<unknown> = [];
  const entries = await Effect.runPromise(
    listedEntries(question, (_m, payload) => {
      asked.push(payload["of"]);
      return Effect.succeed(
        pages[String((payload["page"] as { after?: string } | undefined)?.after ?? "first")],
      );
    }),
  );
  expect(entries).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
  expect(asked).toEqual([{ _tag: "entry" }, { _tag: "entry" }]);
  expect(await Effect.runPromise(listedEntries({ prompts: [] }, () => Effect.succeed({})))).toEqual(
    [],
  );
});
