// Speech to text by tinyasr (https://github.com/dkaraush/tinyasr), whose
// WebAssembly file program.ts runs.  It cuts the sound itself, where nobody
// speaks, into pieces of 20 seconds at most.

import * as path from "node:path";
import { Effect } from "effect";
import { linesOf, type Word } from "@arroxy/engine/lines";
import { type Model, type ModelNeeds, needsOf } from "@arroxy/engine/modelFiles";
import type { Guess, Hearer } from "@arroxy/engine/speech";
import { failed, runProgram, type TextTools } from "@arroxy/engine/textProgram";
import type { Job, Told } from "./program.ts";

// Its own codes, where they aren't BCP 47's.
const OWN: { readonly [tag: string]: string } = {
  ckb: "ku-Sorani",
  ku: "ku-Kurmanji",
  nn: "no-Nynorsk",
  no: "no-Bokmål",
  "sr-Latn": "sr_latn",
  uz: "uz-Latn",
  zh: "zh-Hans",
};
const ownCode = (tag: string): string => OWN[tag] ?? tag;

const partsOf = (needs: ModelNeeds, language?: string) =>
  needsOf(needs, language === undefined ? "guess" : "hear", language);

/** `Hearer.files` of a model by its list alone, before it or the program is there. */
export const tinyasrFiles = (
  needs: ModelNeeds,
  language?: string,
): ReadonlyArray<string> | undefined => {
  const n = partsOf(needs, language);
  return n && Object.values(n.files);
};

export const tinyasr = (tools: TextTools, model: Model): Hearer => {
  const paths = (files: { readonly [part: string]: string }) =>
    Object.fromEntries(Object.entries(files).map(([p, f]) => [p, path.join(model.folder, f)]));
  return {
    files: (language) => tinyasrFiles(model.needs, language),
    hear: (o) => {
      const n = partsOf(model.needs, o.language);
      if (n === undefined) return failed("language", o.language);
      return runProgram<Job, Told>({
        tools,
        job: {
          hear: { sound: o.sound, language: ownCode(n.language), from: o.from ?? 0 },
          files: paths(n.files),
        },
        told: (t) => {
          if (!("words" in t)) return Effect.void;
          const words: ReadonlyArray<Word> = t.words;
          return o.report({
            lines: linesOf(words, n.language, t.until),
            until: t.until,
            length: t.length,
          });
        },
      });
    },
    guess: (o) =>
      Effect.suspend(() => {
        let guess: Guess | undefined;
        const codes = new Map(o.among.map((tag) => [ownCode(tag), tag]));
        return runProgram<Job, Told>({
          tools,
          job: {
            guess: { sound: o.sound, among: [...codes.keys()] },
            files: paths(partsOf(model.needs)?.files ?? {}),
          },
          told: (t) =>
            Effect.sync(() => {
              const language = "guess" in t ? codes.get(t.guess) : undefined;
              if ("guess" in t && language !== undefined) guess = { language, sure: t.sure };
            }),
        }).pipe(Effect.map(() => guess));
      }),
  };
};
