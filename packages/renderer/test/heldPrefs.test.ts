// A preference changed before the window has its device record, as the
// first screen can while the core's first snapshot is on its way.
import { expect, it } from "vitest";
import { type DeviceAt, heldPrefs } from "../src/live/heldPrefs.ts";

it("a preference changed before the device record arrives is sent once it does, merged with later changes, never lost or sent twice", () => {
  const sent: Array<[string, Record<string, unknown>, boolean]> = [];
  let device: DeviceAt | undefined;
  const prefs = heldPrefs(
    () => device,
    async (d, patch, o) => void sent.push([String(d.ref), { ...patch }, o !== undefined]),
    [],
  );
  const own = { refused: () => true };
  prefs.change({ language: "de" });
  prefs.change({ theme: "dark", language: "uk" });
  prefs.arrived();
  expect(sent).toEqual([]);
  device = { ref: "3", revision: "1" };
  prefs.arrived();
  expect(sent).toEqual([["3", { theme: "dark", language: "uk" }, false]]);
  prefs.arrived();
  prefs.change({ zoom: 125 }, own);
  expect(sent.slice(1)).toEqual([["3", { zoom: 125 }, true]]);
  // A change made once the record is there, before `arrived` ran, carries what was held, whose
  // refusal it doesn't take as its own.
  device = undefined;
  prefs.change({ theme: "light" });
  device = { ref: "5", revision: "1" };
  prefs.change({ zoom: 110 }, own);
  expect(sent.slice(2)).toEqual([["5", { theme: "light", zoom: 110 }, false]]);
  prefs.arrived();
  expect(sent).toHaveLength(3);
});

it("changes the core has yet to answer show in the order made, until the record holds them, be its list an earlier one again, or they weren't saved", async () => {
  const answers: Array<(revision: number | undefined) => void> = [];
  let device: DeviceAt | undefined;
  const prefs = heldPrefs(
    () => device,
    () => new Promise((answer) => answers.push(answer)),
    ["hidden"],
  );
  const shown = () => prefs.pending.get();
  const answered = async (at: number, revision?: number) => {
    answers[at]!(revision);
    await Promise.resolve();
  };
  // Made before the record is there, and not saved once it is.
  prefs.change({ hidden: ["agents"] });
  expect(shown()).toEqual({ hidden: ["agents"] });
  device = { ref: "3", revision: "1" };
  prefs.arrived();
  await answered(0);
  expect(shown()).toEqual({});
  // One that shows once the record holds it draws nothing sooner.
  const before = shown();
  prefs.change({ theme: "dark" });
  expect(shown()).toBe(before);
  // Hidden and reset at once: the record comes once, with the list it had.
  prefs.change({ hidden: ["library"] });
  prefs.change({ hidden: null });
  expect(shown()).toEqual({ hidden: null });
  await answered(2, 2);
  await answered(3, 3);
  expect(shown()).toEqual({ hidden: null });
  device = { ref: "3", revision: "3" };
  prefs.arrived();
  expect(shown()).toEqual({});
  // The first of two not saved, the second still shows.
  prefs.change({ hidden: ["library"] });
  prefs.change({ hidden: ["library", "agents"] });
  await answered(4);
  expect(shown()).toEqual({ hidden: ["library", "agents"] });
  await answered(5, 4);
  device = { ref: "3", revision: "4" };
  prefs.arrived();
  expect(shown()).toEqual({});
});
