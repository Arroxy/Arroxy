// The command table's keys (DESIGN.md "Every shortcut is a row of the
// one command table"): no two commands answer one key press, none takes a
// text field's editing keys where text is typed, none takes the global
// hotkey Arroxy ships, each key is one a keyboard has, letters match on
// every layout, and a hint shows the platform's own names.
import { describe, expect, it } from "vitest";
import {
  type Keys,
  type Platform,
  known,
  matches,
  ofHotkey,
  parts,
  recorded,
  same,
} from "../src/commands/keys.ts";
import { commands, scopes } from "../src/commands/table.ts";

type Row = { readonly keys: Keys; readonly scope: keyof typeof scopes };
type Table = Readonly<Record<string, Row>>;

// The native editing keys and the shipped global hotkey, as DESIGN.md states them.
const editing = ["Mod+A", "Mod+C", "Mod+V", "Mod+X", "Mod+Z", "Mod+Shift+Z", "Mod+Y"];
const shippedHotkey = "Mod+Shift+D";

// The paste bar and the side pane are separate areas, never one inside the
// other, so one key may do each its own thing there (Download).
const apart = (c: Row, d: Row) =>
  c.scope !== d.scope && ["paste", "pane"].includes(c.scope) && ["paste", "pane"].includes(d.scope);
const shared = (t: Table, p: Platform) => {
  const all = Object.entries(t);
  return all.flatMap(([a, c], i) =>
    all
      .slice(i + 1)
      .flatMap(([b, d]) => (same(c.keys, d.keys, p) && !apart(c, d) ? [`${a} and ${b}`] : [])),
  );
};
const onEditing = (t: Table, p: Platform) =>
  Object.entries(t).flatMap(([id, c]) =>
    scopes[c.scope].text && editing.some((k) => same(c.keys, k, p)) ? [id] : [],
  );
const onHotkey = (t: Table, p: Platform) =>
  Object.entries(t).flatMap(([id, c]) => (same(c.keys, shippedHotkey, p) ? [id] : []));

describe.each(["mac", "other"] as const)("the command table on %s", (p) => {
  it("gives each key press to one command", () => {
    expect(shared(commands, p)).toEqual([]);
    // The check sees a conflict however the row spells it.
    expect(shared({ ...commands, x: { keys: "Mod+b", scope: "list" } }, p)).toEqual([
      "sidebar.toggle and x",
    ]);
    // The paste bar and the side pane may each take Mod+Enter, being apart; any other place, or a
    // second command of either, may not.
    expect(shared({ ...commands, x: { keys: "Mod+Enter", scope: "pane" } }, p)).toEqual([
      "pane.download and x",
    ]);
    expect(shared({ ...commands, x: { keys: "Mod+Enter", scope: "list" } }, p)).toEqual([
      "add.now and x",
      "pane.download and x",
    ]);
  });

  it("leaves the editing keys to text fields wherever text is typed", () => {
    expect(onEditing(commands, p)).toEqual([]);
    expect(onEditing({ ...commands, x: { keys: "Mod+C", scope: "paste" } }, p)).toEqual(["x"]);
    expect(onEditing({ ...commands, x: { keys: "Mod+C", scope: "list" } }, p)).toEqual([]);
  });

  it("leaves Arroxy's shipped global hotkey, Ctrl or Cmd with Shift and D, to the shell", () => {
    expect(onHotkey(commands, p)).toEqual([]);
    expect(onHotkey({ x: { keys: "Mod+Shift+d", scope: "window" } }, p)).toEqual(["x"]);
  });
});

it("names only keys a keyboard has, so a misspelt key can't sit in the table matching nothing", () => {
  const unknown = Object.entries(commands).flatMap(([id, c]) => (known(c.keys) ? [] : [id]));
  expect(unknown).toEqual([]);
  expect(known("Mod+Entr")).toBe(false);
});

// A key press as the browser reports it: the character typed and the key's place.
const press = (key: string, code: string, o: Partial<KeyboardEvent> = {}) =>
  ({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...o,
  }) as KeyboardEvent;

describe("a shortcut's letter", () => {
  it.each([
    ["Ukrainian ф on the A key, with Ctrl", press("ф", "KeyA", { ctrlKey: true }), "other", true],
    ["AZERTY's a, on the Q key, with Ctrl", press("a", "KeyQ", { ctrlKey: true }), "other", true],
    ["AZERTY's q, on the A key, with Ctrl", press("q", "KeyA", { ctrlKey: true }), "other", false],
    ["Ctrl+A on macOS, where Mod is Cmd", press("a", "KeyA", { ctrlKey: true }), "mac", false],
    [
      "Cmd+Shift+A, a different shortcut",
      press("A", "KeyA", { metaKey: true, shiftKey: true }),
      "mac",
      false,
    ],
  ] as const)("%s is Mod+A: %s", (_, e, p, is) => {
    expect(matches(e, "Mod+A", p)).toBe(is);
  });
});

describe("a shortcut's hint", () => {
  it("shows macOS's symbols in its order, Option, Shift then Cmd, and Ctrl, Alt, Shift elsewhere", () => {
    expect(parts("Mod+Alt+Enter", "mac")).toEqual(["⌥", "⌘", "↵"]);
    expect(parts("Mod+Shift+D", "mac")).toEqual(["⇧", "⌘", "D"]);
    expect(parts("Mod+Alt+Shift+Enter", "other")).toEqual(["Ctrl", "Alt", "Shift", "↵"]);
  });

  it("names keys that aren't letters, such as a global hotkey on F5 or an arrow", () => {
    expect(parts(ofHotkey({ key: "Up", modifiers: ["primary"] }), "other")).toEqual(["Ctrl", "↑"]);
    expect(parts("F5", "mac")).toEqual(["F5"]);
    expect(parts("Escape", "other")).toEqual(["Esc"]);
  });
});

describe("the download shortcut's recorded keys", () => {
  it.each([
    [
      "Ukrainian к on the K key, with Ctrl and Alt",
      press("к", "KeyK", { ctrlKey: true, altKey: true }),
      "other",
      { _tag: "keys", hotkey: { key: "K", modifiers: ["primary", "alt"] } },
    ],
    [
      "⌘⇧ and the up arrow on macOS",
      press("ArrowUp", "ArrowUp", { metaKey: true, shiftKey: true }),
      "mac",
      { _tag: "keys", hotkey: { key: "Up", modifiers: ["primary", "shift"] } },
    ],
    [
      "F5 alone",
      press("F5", "F5"),
      "other",
      { _tag: "keys", hotkey: { key: "F5", modifiers: [] } },
    ],
    [
      "Ctrl, Shift and Space",
      press(" ", "Space", { ctrlKey: true, shiftKey: true }),
      "other",
      { _tag: "keys", hotkey: { key: "Space", modifiers: ["primary", "shift"] } },
    ],
    [
      "⌘C on macOS, which other apps copy with",
      press("c", "KeyC", { metaKey: true }),
      "mac",
      { _tag: "refused", why: "primaryAlone" },
    ],
    [
      "Option and K on macOS, which types a character",
      press("˚", "KeyK", { altKey: true }),
      "mac",
      { _tag: "refused", why: "altAlone" },
    ],
    [
      "Alt, Shift and K elsewhere, which other apps open menus with",
      press("K", "KeyK", { altKey: true, shiftKey: true }),
      "other",
      { _tag: "refused", why: "altAlone" },
    ],
    [
      "Shift and K, which typing makes",
      press("K", "KeyK", { shiftKey: true }),
      "other",
      { _tag: "refused", why: "typing" },
    ],
    [
      "Control and K on macOS, where the shortcut has no Control",
      press("k", "KeyK", { ctrlKey: true }),
      "mac",
      { _tag: "refused", why: "modifier" },
    ],
    [
      "the Windows key and K elsewhere",
      press("k", "KeyK", { metaKey: true }),
      "other",
      { _tag: "refused", why: "modifier" },
    ],
    [
      "Ctrl and a number pad key, which the shortcut can't hold",
      press("1", "Numpad1", { ctrlKey: true }),
      "other",
      { _tag: "refused", why: "key" },
    ],
    [
      "⌘⇧Z on macOS, which redoes in other apps",
      press("z", "KeyZ", { metaKey: true, shiftKey: true }),
      "mac",
      { _tag: "refused", why: "redo" },
    ],
    [
      "Ctrl+Shift+T, which reopens a browser's closed tab",
      press("T", "KeyT", { ctrlKey: true, shiftKey: true }),
      "other",
      { _tag: "refused", why: "reopenTab" },
    ],
    [
      "Ctrl+Shift+V on Windows, which pastes as plain text",
      press("V", "KeyV", { ctrlKey: true, shiftKey: true }),
      "windows",
      { _tag: "refused", why: "plainPaste" },
    ],
    [
      "⌘⇧4 on macOS, which takes a screenshot",
      press("$", "Digit4", { metaKey: true, shiftKey: true }),
      "mac",
      { _tag: "refused", why: "screenshot" },
    ],
    [
      "Ctrl+Shift+4 on Windows, which takes no screenshot there",
      press("$", "Digit4", { ctrlKey: true, shiftKey: true }),
      "windows",
      { _tag: "keys", hotkey: { key: "4", modifiers: ["primary", "shift"] } },
    ],
    [
      "Ctrl+Alt+K on Windows, where Ctrl and Alt type characters as AltGr",
      press("k", "KeyK", { ctrlKey: true, altKey: true }),
      "windows",
      { _tag: "refused", why: "altGr" },
    ],
    [
      "Ctrl alone, still waiting for a key",
      press("Control", "ControlLeft", { ctrlKey: true }),
      "other",
      undefined,
    ],
  ] as const)("%s", (_, e, p, want) => {
    const got = recorded(e, p);
    expect(got === undefined ? undefined : { ...got, keys: undefined }).toEqual(
      want === undefined ? undefined : { ...want, keys: undefined },
    );
  });
});
