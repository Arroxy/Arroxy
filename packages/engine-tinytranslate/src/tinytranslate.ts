// Translation by tinytranslate (https://github.com/dkaraush/tinytranslate),
// whose WebAssembly file program.ts runs.  It is far better at whole sentences
// than at pieces of them, so lines are joined before it and parted after it (sentences.ts).

import * as path from "node:path";
import { Effect } from "effect";
import { type Model, type ModelNeeds, needsOf, servedBy } from "@arroxy/engine/modelFiles";
import { failed, runProgram, type TextTools } from "@arroxy/engine/textProgram";
import type { Translator } from "@arroxy/engine/translator";
import type { Job, Told } from "./program.ts";
import { sentencesOf, shareOut } from "./sentences.ts";

// The ways it can write a language beside its usual one, by its own numbers.
const VARIANTS: { readonly [tag: string]: number } = {
  "pt-PT": 1,
  "sr-Latn": 1,
  "uz-Cyrl": 1,
  "ar-EG": 1,
  "ar-JO": 2,
  "ar-LB": 2,
  "ar-PS": 2,
  "ar-SY": 2,
  "ar-AE": 3,
  "ar-BH": 3,
  "ar-KW": 3,
  "ar-OM": 3,
  "ar-QA": 3,
  "ar-SA": 3,
  "zh-Hant": 1,
  "zh-TW": 1,
  "zh-HK": 2,
  "zh-Hant-HK": 2,
  "es-ES": 1,
  "es-AR": 2,
  "en-GB": 1,
  "en-AU": 2,
  "en-CA": 3,
  "de-AT": 1,
  "de-CH": 2,
  "fr-CA": 1,
};
const variantOf = (to: string): number => VARIANTS[servedBy(to, Object.keys(VARIANTS)) ?? ""] ?? 0;

const partsOf = (needs: ModelNeeds, from: string, to: string) => {
  const any = needsOf(needs, "any");
  const source = needsOf(needs, "from", from);
  const target = needsOf(needs, "to", to);
  return any && source && target && { ...any.files, ...source.files, ...target.files };
};

/** `Translator.files` of a model by its list alone, before it or the program is there. */
export const tinytranslateFiles = (
  needs: ModelNeeds,
  from: string,
  to: string,
): ReadonlyArray<string> | undefined => {
  const files = partsOf(needs, from, to);
  return files && Object.values(files);
};

export const tinytranslate = (tools: TextTools, model: Model): Translator => {
  return {
    files: (from, to) => tinytranslateFiles(model.needs, from, to),
    translate: (o) =>
      Effect.suspend(() => {
        const files = partsOf(model.needs, o.from, o.to);
        if (files === undefined) return failed("language", `${o.from} to ${o.to}`);
        const sentences = sentencesOf(o.lines, o.from);
        let next = 0;
        let done = 0;
        return runProgram<Job, Told>({
          tools,
          job: {
            texts: sentences.map((s) => s.text),
            variant: variantOf(o.to),
            files: Object.fromEntries(
              Object.entries(files).map(([p, f]) => [p, path.join(model.folder, f)]),
            ),
          },
          told: (t) => {
            const { text, shares } = sentences[next++]!;
            const none = t.text === "" && text !== "";
            const lines = none ? shares.map(() => undefined) : shareOut(t.text, shares, o.to);
            done += lines.length;
            return o.report({ lines, done, total: o.lines.length });
          },
        });
      }),
  };
};
