// The bot's menu: what its buttons send back.

import { expect, it } from "@effect/vitest";
import { commandOf, menuOf, nearly } from "../src/menu.ts";
import type { Wording } from "../src/wording.ts";

const w = { say: (key: string) => ({ text: `Слово ${key}` }) } as unknown as Wording;

it("each button of the menu is known by what it sends, in another language too, and another's message with such an icon pauses or resumes nothing", () => {
  const sent = [...menuOf(w, false).flat(), ...menuOf(w, true).flat().slice(-1)];
  expect(sent.map((s) => commandOf(s, w))).toEqual([
    "status",
    "profile",
    "settings",
    "pause",
    "resume",
  ]);
  const others = [sent[3]!, sent[4]!].map((s) => `${s} and more`);
  expect(others.map((s) => commandOf(s, w))).toEqual([undefined, undefined]);
  expect(["/pause@sams_bot", "/unpause"].map((s) => commandOf(s, w))).toEqual(["pause", "resume"]);
});

it("a command mistyped is asked about, and other words aren't taken for one", () => {
  expect(["/pasue", "/setings", "/statsu"].map(nearly)).toEqual(["pause", "settings", "status"]);
  expect(["/start", "hello", "/x"].map(nearly)).toEqual([undefined, undefined, undefined]);
});
