// The actions on a downloaded file as the window offers them: what a row's
// menu groups, and the add an action's pane plans and sends, with each pass a
// layer beneath adds turned off or on again (contract `Slot` `choices`,
// `Planned.also`).  Hand-written actions, shaped as the core lists them on a
// result's record.
import { expect, it } from "vitest";
import type { Action } from "../src/store.ts";
import i18next from "i18next";
import ICU from "i18next-icu";
import { nothingOff, offInRelease, type OffParts, partsOff } from "@arroxy/contract/areas";
import { catalogs } from "@arroxy/client/catalogs";
import en from "../src/locales/en.json" with { type: "json" };
import { editorOf } from "../src/view/choiceEditor.ts";
import type { Beneath } from "../src/view/choices.ts";
import {
  actionBeneath,
  actionDraft,
  actionNow,
  type Also,
  alsoShown,
  fileActions,
  ownChoices,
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

it("a menu lists a result's copies, then its changes to the file, in the core's order, while the file is away the state that disables them, and the core's ways to say where the file is", () => {
  const plain = (code: string) =>
    ({ ...act(code), call: { _tag: "edit", batch: [] }, slots: [] }) as unknown as Action;
  const listed = [
    plain("open_file"),
    act("trim", "copy"),
    act("loudness", "in_place"),
    act("convert", "copy"),
    act("embed", "in_place"),
    plain("remove"),
  ];
  const grouped = fileActions(listed, "present");
  expect(grouped.copies.map((a) => a.code)).toEqual(["trim", "convert"]);
  expect(grouped.remakes.map((a) => a.code)).toEqual(["loudness", "embed"]);
  expect([grouped.away, grouped.find]).toEqual([undefined, []]);
  const away = fileActions(
    [plain("find_it"), ...listed].map((a) =>
      a.outcome ? { ...a, unavailable: "not_found" } : a,
    ) as never,
    "not_found",
  );
  expect(away.away).toBe("not_found");
  expect(away.find.map((a) => a.code)).toEqual(["find_it"]);
  // A plain file, such as an archive, has no copies or changes to say so.
  const archive = fileActions([plain("find_it"), plain("remove")], "not_found");
  expect([archive.away, archive.find.map((a) => a.code)]).toEqual(["not_found", ["find_it"]]);
  // One Arroxy found again by itself may be the wrong one: it is there, and can be put right.
  const moved = fileActions([...listed, plain("pick_result_file")], "present");
  expect([moved.away, moved.find.map((a) => a.code)]).toEqual([undefined, ["pick_result_file"]]);
  // A remake of the file under way holds its remakes alone, and the file isn't away.
  const making = fileActions(
    listed.map((a) =>
      a.outcome === "in_place" ? { ...a, unavailable: "being_made" } : a,
    ) as never,
    "present",
  );
  expect([making.away, making.find]).toEqual([undefined, []]);
  expect(making.remakes.map((a) => a.unavailable)).toEqual(["being_made", "being_made"]);
  expect(making.copies.map((a) => a.unavailable)).toEqual([undefined, undefined]);
});

it("an action's pane plans and sends the same add, the action's call with the person's choices over its own", () => {
  const audio = act("extract_audio", "copy", {
    call: { _tag: "add", inputs: [result], choices: { kind: "audio", loudness: "off" } },
  });
  const mine = { "container.audio": "mp3", loudness: "tags" };
  const merged = { kind: "audio", loudness: "tags", "container.audio": "mp3" };
  const { fills, plan } = actionDraft(audio, mine);
  expect(plan).toEqual({ of: { _tag: "add", inputs: [result], choices: merged } });
  expect(fills).toEqual([{ at: ["choices"], value: merged }]);
  // Nothing chosen: the call as the core wrote it.
  expect(actionDraft(audio, {}).plan.of).toEqual({ ...audio.call });
});

it("an action's pane shows the action's own choices as the action's, with nothing changed until the person changes one, and Undo goes back to the action's", () => {
  const i18n = i18next.createInstance();
  void i18n.use(ICU).init({
    lng: "en",
    resources: { en: { translation: { ...en, code: catalogs.en } } },
    initAsync: false,
  });
  const x = { t: i18n.t.bind(i18n), lang: "en", number: String } as never;
  const container = act("change_container", "in_place", {
    call: {
      _tag: "add",
      inputs: [result],
      choices: { kind: "as_served", loudness: "off" },
    },
  });
  // The person's defaults adjust the loudness: what the plan says lies beneath the add.
  const planned: Beneath = {
    _tag: "known",
    below: { loudness: { value: "adjust", source: "set", name: "Your defaults" } },
  };
  let draft: object = {};
  const pane = () => {
    const beneath = actionBeneath(planned, ownChoices(container), "Change container");
    const { sections } = editorOf(x, {
      values: actionDraft(container, draft as never).shown as never,
      onChange: (v) => void (draft = v),
      below: "below" in beneath ? beneath.below : {},
      off: nothingOff,
      edit: () => {},
      lead: ["container.video"],
      perInput: true,
    });
    const loudness = sections.flatMap((s) => s.lines).find((l) => l.key === "loudness")!;
    return {
      reads: [loudness.text, loudness.from],
      undo: loudness.acts.find((a) => a.code === "undo"),
      set: loudness.set,
      named: sections.flatMap((s) => s.telling).map((l) => l.label),
    };
  };
  const opened = { reads: ["Off", "From Change container"], undo: undefined, named: [] };
  expect(pane()).toMatchObject(opened);
  pane().set("tags");
  const changed = pane();
  expect(changed.named).toEqual(["Even loudness"]);
  expect(changed.reads[0]).not.toBe("Off");
  // The action's own value, picked by hand, is the action's again.
  pane().set("off");
  expect(pane()).toMatchObject(opened);
  pane().set("tags");
  pane().undo!.run();
  expect(pane()).toMatchObject(opened);
});

it("a waiting download's choices show the row of its exact formats before anyone picks some, and search finds it, while Convert's pane on a file has no row for them nor for a resolution", () => {
  const i18n = i18next.createInstance();
  void i18n.use(ICU).init({
    lng: "en",
    resources: { en: { translation: { ...en, code: catalogs.en } } },
    initAsync: false,
  });
  const x = { t: i18n.t.bind(i18n), lang: "en", number: String } as never;
  const automatic = (value: unknown) => ({ value, source: "automatic" as const });
  // Shaped as the core's plans: each holds the codec; a file's holds no other quality.
  const file = { kind: automatic("video"), "quality.codec": automatic("any") };
  const download = { ...file, "quality.height": automatic(1080) };
  const qualities = (below: object, query?: string) => {
    const e = editorOf(x, {
      values: {},
      onChange: () => {},
      below: below as never,
      off: nothingOff,
      edit: () => {},
      perInput: true,
      ...(query === undefined ? {} : { query }),
    });
    const lines =
      query === undefined
        ? [...e.lead, ...e.sections.flatMap((s) => s.lines)]
        : (e.found?.lines ?? []);
    return lines.map((l) => l.key).filter((k) => /^quality\.(formats|height|codec)$/.test(k));
  };
  expect(qualities(download).toSorted()).toEqual([
    "quality.codec",
    "quality.formats",
    "quality.height",
  ]);
  expect(qualities(download, "formats")).toContain("quality.formats");
  expect(qualities(file)).toEqual(["quality.codec"]);
  expect(qualities(file, "formats")).not.toContain("quality.formats");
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
  // The person may pick the action's own value again.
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

it("with transcripts off, no choice of one has a row or is found by search, and the kinds offered hold none, which with them on have all three", () => {
  const i18n = i18next.createInstance();
  void i18n.use(ICU).init({
    lng: "en",
    resources: { en: { translation: { ...en, code: catalogs.en } } },
    initAsync: false,
  });
  const x = { t: i18n.t.bind(i18n), lang: "en", number: String } as never;
  const said = (off: OffParts) => {
    const editor = (query?: string) =>
      editorOf(x, {
        values: {},
        onChange: () => {},
        below: {},
        off,
        edit: () => {},
        ...(query === undefined ? {} : { query }),
      });
    const { lead, sections } = editor();
    const lines = [...lead, ...sections.flatMap((s) => s.lines)];
    return {
      rows: lines.map((l) => l.key).filter((k) => /transcript/.test(k)),
      kinds: lines
        .find((l) => l.key === "kind")!
        .options.map((o) => o.value)
        .filter((v) => v === "transcript"),
      found: editor("transcript").found?.lines.map((l) => l.key) ?? [],
    };
  };
  expect(said(nothingOff)).toEqual({
    rows: ["extras.transcript", "transcript.keep"],
    kinds: ["transcript"],
    found: expect.arrayContaining(["kind", "extras.transcript", "transcript.keep"]),
  });
  expect(said(partsOff(offInRelease))).toEqual({ rows: [], kinds: [], found: [] });
});
