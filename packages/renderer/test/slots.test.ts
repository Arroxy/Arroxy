// Filling an action's slots (contract `Slot`): a profile save's review
// writes the rows the person unticked and the name they gave, and an
// action sent as it stands writes each name the core suggests.
import { Result } from "effect";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { Action as ActionDef } from "@arroxy/contract/outcomes";
import { describe, expect, it } from "vitest";
import type { Action } from "../src/store.ts";
import { sizeYes } from "../src/view/size.ts";
import {
  changedChoices,
  leftOutOf,
  openPicks,
  saveFills,
  standingFills,
} from "../src/view/slots.ts";

// A choice the user changed and one they left out of the save, as a profile
// save's offers list them: hand-written, on the contract's `Action` with
// `changes` and `slots`.
const frameRateRow = {
  choice: "quality.frameRate",
  before: { value: "any", source: "automatic" },
  after: 30,
};
const folderRow = {
  choice: "folder",
  before: { value: "~/Downloads/Arroxy", source: "set" },
  after: "~/Videos/Trains",
};
// Each record must be one the contract accepts as the core would send it.
const action = (raw: object): Action => {
  if (!Result.isSuccess(decodeStrict(ActionDef, raw)))
    throw new Error(`Not an action the contract accepts: ${JSON.stringify(raw)}`);
  return read(ActionDef, raw) as Action;
};
const omitSlot = (at: ReadonlyArray<string | number>) => ({ at, need: "omit" });
const [update, saveAsNew, back] = [
  {
    code: "update_profile",
    message: "Update Best quality",
    params: { profile: "builtin.best" },
    changes: [frameRateRow, { ...folderRow, leftOut: true }],
    slots: [omitSlot(["batch", 0, "patch", "copyOf", "omit"])],
  },
  {
    code: "save_as_profile",
    params: { profile: "builtin.best" },
    message: "Save as new profile",
    changes: [frameRateRow, { ...folderRow, leftOut: true }],
    slots: [
      omitSlot(["batch", 0, "patch", "copyOf", "omit"]),
      {
        at: ["batch", 0, "patch", "name"],
        need: "name",
        suggested: {
          code: "profile_edited",
          message: "Best quality (edited)",
          params: { profile: "builtin.best" },
        },
      },
    ],
  },
  {
    code: "back_to_profile",
    message: "Back to Best quality",
    params: { profile: "builtin.best" },
    changes: [frameRateRow, folderRow],
    slots: [omitSlot(["batch", 0, "patch", "back", "omit"])],
  },
].map(action);
// A profile's Duplicate, named at a slot the client words.
const duplicateAction = (key: string, name: string) =>
  action({
    code: "duplicate_profile",
    message: "Duplicate",
    slots: [
      {
        at: ["batch", 0, "patch", "name"],
        need: "name",
        suggested: { code: "profile_copy", message: `${name} (copy)`, params: { profile: key } },
      },
    ],
  });
const omitAt = ["batch", 0, "patch", "copyOf", "omit"];
const nameAt = ["batch", 0, "patch", "name"];

describe("a profile save's review", () => {
  it("starts with the rows the core left out unticked", () => {
    expect([...leftOutOf(saveAsNew!)]).toEqual(["folder"]);
  });

  it("writes the unticked rows at the omit slot and the name at the name slot", () => {
    expect(saveFills(saveAsNew!, { omit: ["folder"], name: "Trains" })).toEqual([
      { at: omitAt, value: ["folder"] },
      { at: nameAt, value: "Trains" },
    ]);
  });

  it("writes an empty omit when every row is ticked, so the rows left out are saved too, and no name where no slot asks", () => {
    expect(saveFills(update!, { omit: [], name: "Trains" })).toEqual([{ at: omitAt, value: [] }]);
  });
});

describe("the Changed from bar", () => {
  it("names each choice the profile actions list once, the rows left out included", () => {
    expect(changedChoices([update!, saveAsNew!, back!])).toEqual(["quality.frameRate", "folder"]);
  });
});

describe("an action sent as it stands", () => {
  const word = (s: { code: string; params?: unknown }) =>
    `${s.code} of ${(s.params as { profile: string }).profile}`;

  it("writes each suggested name in the window's words", () => {
    const duplicate = duplicateAction("builtin.best", "Best quality");
    expect(standingFills(duplicate, word)).toEqual([
      { at: nameAt, value: "profile_copy of builtin.best" },
    ]);
  });

  it("leaves every other slot as the core pre-wrote it", () => {
    expect(standingFills(update!, word)).toEqual([]);
  });
});

// A locked browser's notice offers a cookies.txt file, which the
// person picks into the `cookies_file` setting as the site turns to it.
// Hand-written on the action `signins.ts` composes while no file is set.
describe("an action that asks for a file", () => {
  const at = ["batch", 0, "patch", "value"];
  const pickCookies = action({
    code: "pick_cookies_file",
    message: "Use a cookies.txt file",
    call: {
      _tag: "edit",
      batch: [
        { ref: { _tag: "setting", key: "cookies_file" }, patch: {} },
        { ref: { _tag: "signin", site: "youtube" }, patch: { mode: "file" } },
      ],
    },
    slots: [{ at, need: "file" }],
  });
  it("leaves the file to pick at its slot until the caller fills it", () => {
    expect(openPicks(pickCookies, [])).toEqual([{ at, need: "file" }]);
    expect(openPicks(pickCookies, [{ at, value: "/tmp/typed.txt" }])).toEqual([]);
  });
});

// ARCHITECTURE.md, Contract and handshake: the yes to a write's size is the
// size its action showed, echoed, so the core can ask again past it.
describe("a yes to a download's size", () => {
  const at = ["accept", "sizeOk"];
  const big = (size: object) =>
    action({ code: "accept", message: "Download", size, slots: [{ at, need: "sizeOk" }] });
  it("fills its slot with the size the person was shown, counted or not", () => {
    const counted = { count: 1200, known: true, ask: true };
    expect(sizeYes(big(counted), counted)).toEqual([{ at, value: counted }]);
    const unknown = { known: false, ask: true };
    expect(sizeYes(big(unknown), unknown)).toEqual([{ at, value: unknown }]);
  });
});
