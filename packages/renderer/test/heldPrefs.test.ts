// A preference changed before the window has its device record, as the
// first screen can while the core's first snapshot is on its way.
import { expect, it } from "vitest";
import { type DeviceAt, heldPrefs } from "../src/live/heldPrefs.ts";

it("a preference changed before the device record arrives is sent once it does, merged with later changes, never lost or sent twice", () => {
  const sent: Array<[string, Record<string, unknown>, boolean]> = [];
  let device: DeviceAt | undefined;
  const prefs = heldPrefs(
    () => device,
    (d, patch, o) => sent.push([d.revision, patch, o !== undefined]),
  );
  const own = { refused: () => true };
  prefs.change({ language: "de" });
  prefs.change({ theme: "dark", language: "uk" });
  prefs.arrived();
  expect(sent).toEqual([]);
  device = { ref: "device", revision: "3" };
  prefs.arrived();
  expect(sent).toEqual([["3", { theme: "dark", language: "uk" }, false]]);
  prefs.arrived();
  prefs.change({ zoom: 125 }, own);
  expect(sent.slice(1)).toEqual([["3", { zoom: 125 }, true]]);
  // A change made once the record is there, before `arrived` ran, carries what was held, whose
  // refusal it doesn't take as its own.
  device = undefined;
  prefs.change({ theme: "light" });
  device = { ref: "device", revision: "5" };
  prefs.change({ zoom: 110 }, own);
  expect(sent.slice(2)).toEqual([["5", { theme: "light", zoom: 110 }, false]]);
  prefs.arrived();
  expect(sent).toHaveLength(3);
});
