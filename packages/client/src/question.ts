// When a question's choice prompt acts under the answer a client drafts
// (contract `actsWhile`, questions.ts).  Only clients read the terms: the
// core writes them from its own rule (planner.ts, `actsWhileOf`) and never
// evaluates them, so every client reads them here, the same way.

import { takesNone } from "@arroxy/contract/choices";

type Condition = { readonly choice: string; readonly values?: ReadonlyArray<unknown> };
// A prompt as a client holds it, a decoded record's or plain JSON.
interface PromptLike {
  readonly _tag?: unknown;
  readonly choice?: unknown;
  readonly preselected?: unknown;
  readonly actsWhile?: unknown;
}

/**
 * Whether `prompt` acts under the draft: under every one unless it is a
 * choice prompt with an `actsWhile`, which acts while the draft meets one
 * of its terms, each met when all its conditions are.  A condition on a
 * choice `prompts` asks reads that choice as `picked(choice)` gives it, the
 * client's pick so far, else as its prompt preselects it, `null` when
 * neither, and `none` on a choice that takes it as `null`, since both are no
 * value; `values` compared as JSON, and absent meaning any but `null`.
 * A condition on a choice the question doesn't ask is met.
 */
export const actsUnder = (
  prompt: PromptLike,
  prompts: ReadonlyArray<PromptLike>,
  picked: (choice: string) => { readonly value: unknown } | undefined,
): boolean => {
  const terms = prompt.actsWhile as ReadonlyArray<ReadonlyArray<Condition>> | undefined;
  if (prompt._tag !== "choice" || terms === undefined) return true;
  const met = (c: Condition) => {
    const asked = prompts.find((x) => x._tag === "choice" && x.choice === c.choice);
    if (asked === undefined) return true;
    const answered = (picked(c.choice) ?? { value: asked.preselected }).value ?? null;
    const v = answered === "none" && takesNone(c.choice) ? null : answered;
    if (c.values === undefined) return v !== null;
    return c.values.some((x) => JSON.stringify(x) === JSON.stringify(v));
  };
  return terms.some((t) => t.every(met));
};

/**
 * What a question answers for the whole item, given the part the layers
 * beneath the answer give: no answer where they give none, else `none`, the
 * part turned off, since no answer gives theirs, as a clip's stretch, which
 * Arroxy picks for a clip's link beneath every layer.
 */
export const wholeOver = (beneath: unknown): "none" | undefined =>
  beneath == null ? undefined : "none";

/**
 * Whether `choice`, which the question doesn't ask, acts under the draft:
 * by the question's `unasked` terms, read as a prompt's `actsWhile` is by
 * `actsUnder`; under every draft when they don't name it.
 */
export const unaskedActsUnder = (
  unasked: unknown,
  choice: string,
  prompts: ReadonlyArray<PromptLike>,
  picked: (choice: string) => { readonly value: unknown } | undefined,
): boolean => {
  const named = (
    unasked as ReadonlyArray<{ choice?: unknown; actsWhile?: unknown }> | undefined
  )?.find((u) => u.choice === choice);
  return (
    named === undefined ||
    actsUnder({ _tag: "choice", actsWhile: named.actsWhile }, prompts, picked)
  );
};
