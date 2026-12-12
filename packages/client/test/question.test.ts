// When a choice prompt acts under a draft, as the contract's `actsWhile`
// promises (questions.ts): while the draft meets any one term, each met
// when all its conditions are; `values` compared as JSON, a choice not set
// reading as `null`; absent `values`, any answer that sets it; a
// condition on a choice not in the question met.

import { expect, it } from "vitest";
import { actsUnder } from "../src/question.ts";

// Hand-written, modeled on a question asking whether to embed subtitles
// and, only when they are, in which languages, beside a prompt without
// `actsWhile` and an entries prompt.
const embed = { _tag: "choice", choice: "embed.subtitles", preselected: false };
const container = { _tag: "choice", choice: "container", preselected: { ext: "mkv" } };
const section = { _tag: "choice", choice: "extras.subtitles" };
const languages = (actsWhile: unknown) => ({ _tag: "choice", choice: "languages", actsWhile });
const entries = { _tag: "entries" };

it("acts a choice prompt while the draft meets one of its terms, an unpicked choice read as preselected or else null, a choice the question doesn't ask as met", () => {
  const prompts = [embed, container, section, entries];
  const none = () => undefined;
  const picks =
    (by: Record<string, unknown>) =>
    (choice: string): { readonly value: unknown } | undefined =>
      Object.hasOwn(by, choice) ? { value: by[choice] } : undefined;
  const embedded = languages([[{ choice: "embed.subtitles", values: [true] }]]);
  for (const [name, prompt, picked, acts] of [
    ["no actsWhile", languages(undefined), none, true],
    ["not a choice prompt", { ...entries, actsWhile: [] }, none, true],
    ["unpicked, read as preselected", embedded, none, false],
    ["picked", embedded, picks({ "embed.subtitles": true }), true],
    [
      "picked unset, read as null",
      languages([[{ choice: "container", values: [null] }]]),
      picks({ container: null }),
      true,
    ],
    [
      "unpicked and not preselected, read as null: a section not taken",
      languages([[{ choice: "extras.subtitles", values: [null] }]]),
      none,
      true,
    ],
    ["any answer that sets it", languages([[{ choice: "container" }]]), none, true],
    [
      "any answer, unset",
      languages([[{ choice: "container" }]]),
      picks({ container: undefined }),
      false,
    ],
    [
      "compared as JSON",
      languages([[{ choice: "container", values: [{ ext: "mkv" }] }]]),
      none,
      true,
    ],
    ["a choice not asked", languages([[{ choice: "kind", values: ["audio"] }]]), none, true],
    [
      "every condition of a term",
      languages([
        [
          { choice: "embed.subtitles", values: [true] },
          { choice: "container", values: [{ ext: "mp4" }] },
        ],
      ]),
      picks({ "embed.subtitles": true }),
      false,
    ],
    [
      "any one term",
      languages([[{ choice: "embed.subtitles", values: [true] }], [{ choice: "container" }]]),
      none,
      true,
    ],
  ] as const)
    expect([name, actsUnder(prompt, prompts, picked)]).toEqual([name, acts]);
});
