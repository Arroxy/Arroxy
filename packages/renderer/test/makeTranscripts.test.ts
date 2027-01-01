import { beforeEach, expect, test, vi } from "vitest";
import { asking, sendAsked } from "../src/screens/transcripts/make/askFirst.ts";
import type { Action, Store } from "../src/store.ts";

// Hand-written, as the core words them (contract, `make_text`, `texts_unconfirmed`, `TextModel`).
const size = { videos: 40, length: 45 * 3_600_000 };
const action = {
  code: "make_text",
  message: "Make a transcript",
  call: { _tag: "edit", batch: [{ ref: { _tag: "item" }, patch: { makeText: {} } }] },
  slots: [{ at: ["batch", 0, "patch", "makeText", "textsOk"], need: "textsOk" }],
} as unknown as Action;
const speech = (here: number) => ({
  does: "speech",
  message: "tinyasr",
  size: here,
  languages: [
    { language: "en", mark: "good", state: "not_here", size: 39_000_000 },
    { language: "ca", mark: "none", state: "not_here", size: 90_000_000 },
  ],
});

/** A core that asks for a yes to `big` hours and has `here` bytes of a speech model; what it was asked to really do is `did`. */
const core = (o: { big: boolean; here: number }) => {
  const did: Array<unknown> = [];
  const store = {
    textModels: () => Promise.resolve([speech(o.here)]),
    send: (_: Action, fills: ReadonlyArray<{ value: unknown }>, how?: { dryRun?: boolean }) => {
      const refused = o.big && fills.length === 0;
      if (!refused && how?.dryRun !== true) did.push(fills.map((f) => f.value));
      const skipped = refused ? [{ code: "texts_unconfirmed", params: { size } }] : [];
      return Promise.resolve({
        results: [{ outcome: refused ? "refused" : "changed", skipped, notices: [] }],
      });
    },
  } as unknown as Pick<Store, "send" | "textModels">;
  return { store, did };
};
const asked = async () => {
  await expect.poll(() => asking.get()[0]).toBeDefined();
};

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  return () => vi.unstubAllGlobals();
});

test.each([
  ["many hours of sound", { big: true, here: 1 }, { size, model: undefined }, [size]],
  [
    "a first speech model",
    { big: false, here: 0 },
    { size: undefined, model: { name: "tinyasr", most: 39_000_000 } },
    [],
  ],
  ["both", { big: true, here: 0 }, { size, model: { name: "tinyasr", most: 39_000_000 } }, [size]],
])("nothing is heard or got for %s before the person's yes", async (_, has, says, yes) => {
  const no = core(has);
  const refused = sendAsked(no.store, action, []);
  await asked();
  expect(asking.get()[0]).toMatchObject(says);
  expect(no.did).toEqual([]);
  asking.get()[0]!.answer(false);
  expect(await refused).toBeUndefined();
  expect(no.did).toEqual([]);

  const go = core(has);
  const sent = sendAsked(go.store, action, []);
  await asked();
  asking.get()[0]!.answer(true);
  await sent;
  expect(go.did).toEqual([yes]);
  expect(asking.get()).toEqual([]);
});

test("a yes to the speech model holds for the videos after it", async () => {
  const { store, did } = core({ big: false, here: 0 });
  const first = sendAsked(store, action, []);
  await asked();
  asking.get()[0]!.answer(true);
  await first;
  await sendAsked(store, action, []);
  expect(did).toHaveLength(2);
});
