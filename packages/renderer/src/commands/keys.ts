// Keys as the command table writes them, such as `Mod+Shift+Enter`, where
// Mod is Cmd on macOS and Ctrl elsewhere: matching a key press, whether
// typing could make it, how a hint shows it, and a press as the global
// hotkey it records. The one module that reads
// TanStack Hotkeys, and only its pure functions; none of its types
// leave it. It matches Latin letters by the key typed and others, such as
// Ukrainian ones, by the key's place.
import {
  ALL_KEYS,
  areHotkeysEqual,
  formatForDisplay,
  matchesKeyboardEvent,
  parseHotkey,
} from "@tanstack/hotkeys";
import type { Read } from "@arroxy/contract/codec";
import { Schema } from "effect";
import {
  Hotkey as HotkeyDef,
  HotkeyKey,
  type HotkeyOs,
  hotkeyRefusal,
} from "@arroxy/contract/writes";
import type { HotkeyRefusal } from "@arroxy/contract/values";

/** The contract's global hotkey: a key with Cmd/Ctrl (`primary`), Alt and Shift. */
export type Hotkey = Read<typeof HotkeyDef>;

/** Modifiers joined by `+` before one key: `Mod`, `Alt`, `Shift`, then a key such as `A`, `Enter`, `Escape` or `F5`. */
export type Keys = string;

/** The platforms whose modifiers differ. */
export type Platform = "mac" | "other";

/** This window's OS, as the global shortcut's rules tell them apart. */
export const hotkeyOs: HotkeyOs =
  typeof navigator === "undefined"
    ? "other"
    : /Mac|iPhone|iPad/.test(navigator.platform)
      ? "mac"
      : navigator.platform.startsWith("Win")
        ? "windows"
        : "other";

/** This window's platform. */
export const platform: Platform = hotkeyOs === "mac" ? "mac" : "other";

const tanstack = (p: Platform) => (p === "mac" ? "mac" : "windows");

/** Whether a key press is these keys, on this platform's layout rules. */
export const matches = (e: KeyboardEvent, k: Keys, p: Platform = platform) =>
  matchesKeyboardEvent(e, k as never, tanstack(p));

/** Whether two keys are the same press on this platform. */
export const same = (a: Keys, b: Keys, p: Platform) =>
  areHotkeysEqual(a as never, b as never, tanstack(p));

/** Whether its key is one a keyboard has, so a misspelt name can't sit in the table unmatched. */
export const known = (k: Keys) => {
  const c = parseHotkey(k as never, "windows");
  return c.key !== undefined && (ALL_KEYS as Set<string>).has(c.key);
};

/**
 * Whether typing in a text field can never make these keys: they hold Cmd
 * or Ctrl, or Alt outside macOS, where Option types characters.
 */
export const untypable = (k: Keys, p: Platform = platform) => {
  const c = parseHotkey(k as never, tanstack(p));
  return c.ctrl || c.meta || (c.alt && p !== "mac");
};

/** The keys as a hint shows them, in the platform's order and names, such as ⌥ ⇧ ⌘ ↵ on macOS. */
export const parts = (k: Keys, p: Platform = platform): ReadonlyArray<string> =>
  // Any one chord; the cast only picks the overload for a chord over a sequence.
  formatForDisplay(k as "A", { platform: tanstack(p), parts: true }).map((part) =>
    // No keyboard but a Mac's prints that sign.
    p === "other" && part === "⌦" ? "Del" : part,
  );

/** The keys as `aria-keyshortcuts` names them on this platform, such as `Meta+O` on macOS. */
export const ariaKeys = (k: Keys, p: Platform = platform) =>
  k.replace(/\bMod\b/, p === "mac" ? "Meta" : "Control");

/**
 * Whether this window can use a shortcut's keys whole: a newer core may
 * allow a key or modifier this one doesn't know, which `ofHotkey` would
 * drop, so such keys are never shown.
 */
export const usableHotkey = Schema.is(HotkeyDef.strict);

/** The contract's global hotkey as the table's keys, so a command can be checked against it. */
export const ofHotkey = (h: Hotkey): Keys =>
  [
    ...(h.modifiers.includes("primary") ? ["Mod"] : []),
    ...(h.modifiers.includes("alt") ? ["Alt"] : []),
    ...(h.modifiers.includes("shift") ? ["Shift"] : []),
    arrows[h.key] ?? h.key,
  ].join("+");
const arrows: Record<string, string> = {
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
};

/**
 * A key press as the global hotkey it would record, by the key's place, so
 * any layout records the same keys. Undefined while only modifiers are
 * down. Otherwise one of:
 * - `keys`: a hotkey the contract takes, for the core to store.
 * - `refused` `key`: the contract has no name for the key pressed.
 * - `refused` `modifier`: it has none for a modifier held, Control on
 *   macOS or the Windows key elsewhere.
 * - `refused` `typing`: keys typing makes, a key with Shift or nothing.
 * - `refused` `primaryAlone`: Cmd or Ctrl alone with a key, as other
 *   apps' own shortcuts are, such as copy and paste.
 * - `refused` `altAlone`: Alt or Option without Cmd or Ctrl, which types
 *   characters on macOS and opens menus elsewhere.
 * - `refused` with another of `hotkeyRefusal`'s reasons on the window's
 *   OS: keys the system or other apps use, such as redo.
 * `keys` names the press either way.
 */
export const recorded = (
  e: Pick<KeyboardEvent, "code" | "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  os: HotkeyOs = hotkeyOs,
):
  | { readonly _tag: "keys"; readonly hotkey: Hotkey; readonly keys: Keys }
  | {
      readonly _tag: "refused";
      readonly why: "key" | "modifier" | HotkeyRefusal;
      readonly keys: Keys;
    }
  | undefined => {
  const p: Platform = os === "mac" ? "mac" : "other";
  if (["Meta", "Control", "Alt", "Shift", "OS"].includes(e.key)) return undefined;
  const key = keyOfCode(e.code);
  const primary = p === "mac" ? e.metaKey : e.ctrlKey;
  const other = p === "mac" ? e.ctrlKey : e.metaKey;
  const modifiers = [
    ...(primary ? (["primary"] as const) : []),
    ...(e.altKey ? (["alt"] as const) : []),
    ...(e.shiftKey ? (["shift"] as const) : []),
  ];
  const keys = [
    ...(primary ? ["Mod"] : []),
    ...(other ? [p === "mac" ? "Control" : "Meta"] : []),
    ...(e.altKey ? ["Alt"] : []),
    ...(e.shiftKey ? ["Shift"] : []),
    key !== undefined
      ? (arrows[key] ?? key)
      : e.code.startsWith("Numpad")
        ? `Num ${e.code.slice(6)}`
        : e.key.toUpperCase(),
  ].join("+");
  if (key === undefined) return { _tag: "refused", why: "key", keys };
  if (other) return { _tag: "refused", why: "modifier", keys };
  const hotkey = { key, modifiers };
  const why = hotkeyRefusal(hotkey, os);
  return why === undefined ? { _tag: "keys", hotkey, keys } : { _tag: "refused", why, keys };
};

// A key's place as the contract names the hotkey's key, such as `KeyA` as
// A and `ArrowUp` as Up; undefined for one it has no name for.
const keyOfCode = (code: string): string | undefined => {
  const name = /^(?:Key|Digit|Arrow)(.+)$/.exec(code)?.[1] ?? code;
  return isKey(name) ? name : undefined;
};
const isKey = Schema.is(HotkeyKey);
