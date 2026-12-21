// The actions on a downloaded file as the window offers them: what a row's
// menu groups, and the add an action's pane plans and sends, with each pass a
// layer beneath adds turned off or on again (contract `Slot` `choices`,
// `Planned.also`).  Hand-written actions, shaped as the core lists them on a
// result's record.
import { expect, it } from "vitest";
import type { Action } from "../src/store.ts";
import {
  actionDraft,
  actionNow,
  type Also,
  alsoShown,
  fileActions,
} from "../src/view/fileActions.ts";
import type { Result } from "../src/store.ts";

const result = { _tag: "result", id: "r1" };
const act = (code: string, outcome?: "copy" | "in_place", more: object = {}) =>
  ({
    code,
    message: code,
    call: { _tag: "add", inputs: [result], choices: {} },
    slots: [{ at: ["choices"], need: "choices" }],
    ...(outcome === undefined ? {} : { outcome }),
    ...more,
  }) as unknown as Action;

it("a menu lists a result's copies, then its changes to the file, in the core's order, and while the file is away the state that disables them and the record's way to find it", () => {
  const plain = (code: string) =>
    ({ ...act(code), call: { _tag: "edit", batch: [] }, slots: [] }) as unknown as Action;
  const listed = [
    plain("open_file"),
    plain("find_it"),
    act("trim", "copy"),
    act("loudness", "in_place"),
    act("convert", "copy"),
    act("embed", "in_place"),
    plain("remove"),
  ];
  const grouped = fileActions(listed);
  expect(grouped.copies.map((a) => a.code)).toEqual(["trim", "convert"]);
  expect(grouped.remakes.map((a) => a.code)).toEqual(["loudness", "embed"]);
  expect([grouped.away, grouped.find]).toEqual([undefined, []]);
  const away = fileActions(
    listed.map((a) => (a.outcome ? { ...a, unavailable: "not_found" } : a)) as never,
  );
  expect(away.away).toBe("not_found");
  expect(away.find.map((a) => a.code)).toEqual(["find_it"]);
  // A remake of the file under way holds its remakes alone, and the file isn't away.
  const making = fileActions(
    listed.map((a) =>
      a.outcome === "in_place" ? { ...a, unavailable: "being_made" } : a,
    ) as never,
  );
  expect([making.away, making.find]).toEqual([undefined, []]);
  expect(making.remakes.map((a) => a.unavailable)).toEqual(["being_made", "being_made"]);
  expect(making.copies.map((a) => a.unavailable)).toEqual([undefined, undefined]);
});

it("an action's pane plans and sends the same add, the action's call with the person's choices over its own, and its rows show the call's own beneath the person's", () => {
  const audio = act("extract_audio", "copy", {
    call: { _tag: "add", inputs: [result], choices: { kind: "audio", loudness: "off" } },
  });
  const mine = { "container.audio": "mp3", loudness: "tags" };
  const merged = { kind: "audio", loudness: "tags", "container.audio": "mp3" };
  const { fills, plan, shown } = actionDraft(audio, mine);
  expect(plan).toEqual({ of: { _tag: "add", inputs: [result], choices: merged } });
  expect(fills).toEqual([{ at: ["choices"], value: merged }]);
  expect(shown).toEqual(merged);
  // Nothing chosen: the call as the core wrote it, and its rows show its own choices.
  const none = actionDraft(audio, {});
  expect(none.plan.of).toEqual({ ...audio.call });
  expect(none.shown).toEqual({ kind: "audio", loudness: "off" });
});

// The core can't tell an action's own choice from the same one turned on again
// in its pane, so it names both as the layer's: the pane knows which is which.
it("the pane leaves out a layer's pass that only repeats its action's own choice, even as the draft holds that choice, and keeps it once the person turned it on", () => {
  const sound = {
    pass: "audio",
    from: "defaults",
    choices: ["kind"],
    off: { kind: "as_served" },
  } as Also;
  expect(alsoShown([sound], [], { kind: "audio" }, {})).toEqual([]);
  // The editor writes the call's own values into the draft with each change.
  expect(
    alsoShown([sound], [], { kind: "audio" }, { kind: "audio", "container.audio": "mp3" }),
  ).toEqual([]);
  expect(alsoShown([sound], [], {}, { kind: "audio" })).toEqual([{ row: sound, off: false }]);
  expect(alsoShown([sound], [], { kind: "as_served" }, { kind: "audio" })).toEqual([
    { row: sound, off: false },
  ]);
});

// The pane opens on the record the menu read; the core may change the result
// while it is open (removed, moved, offline, remade).
it("an open pane's action, read again from its result as it is now: at the result's new revision, or held, saying why, while the file is away, being made, trashed, removed, or no longer offers it", () => {
  const at = (revision: number, more: object = {}) =>
    ({
      ...act("change_container", "in_place", more),
      call: { _tag: "add", inputs: [{ ...result, revision }], choices: {} },
    }) as unknown as Action;
  const record = (actions: ReadonlyArray<Action>, state = "present") =>
    ({ ref: result, state, files: [], actions }) as unknown as Result;
  const read = { action: at(1), result: record([at(1)]) };
  const code = "change_container";

  expect(actionNow(code, read, undefined)).toEqual({ ...read, why: undefined });
  const remade = record([at(2)]);
  expect(actionNow(code, read, remade)).toEqual({ action: at(2), result: remade, why: undefined });
  for (const state of ["being_made", "offline", "not_found"] as const) {
    const held = record([at(2, { unavailable: state })]);
    expect(actionNow(code, read, held)).toEqual({
      action: at(2, { unavailable: state }),
      result: held,
      why: state,
    });
  }
  const other = record([act("trim", "copy")]);
  expect(actionNow(code, read, other)).toEqual({ ...read, result: other, why: "not_offered" });
  // A file sent to the trash lists no actions on it: its state says why.
  const trashed = record([], "deleted");
  expect(actionNow(code, read, trashed)).toEqual({ ...read, result: trashed, why: "deleted" });
  expect(actionNow(code, read, null)).toEqual({ ...read, why: "removed" });
});
