import { Effect, Option } from "effect";
import * as path from "node:path";
import { jsonTyped, pathTyped } from "@arroxy/os/commandLine";
import { keyOf } from "./flags.ts";
import { emit, Exit, exitCodes } from "./out.ts";
import { inEnglish, say } from "./say.ts";

// A length of time as a person types it, in milliseconds, more than none:
// hours, minutes and seconds in that order, each a whole number with its
// unit (`1h30m`, `10m`, `30s`), or a bare number of seconds.  No fractions
// and no days.
export const lengthOf = (typed: string): Option.Option<number> => {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$|^(\d+)$/.exec(typed);
  if (m === null) return Option.none();
  const [h, min, s, bare] = m.slice(1).map((n) => Number(n ?? 0));
  const ms = ((h! * 60 + min!) * 60 + s! + bare!) * 1000;
  return ms > 0 && Number.isSafeInteger(ms) ? Option.some(ms) : Option.none();
};

type Obj = { readonly [k: string]: unknown };

// A record's state as the wire has it: a word on most records; on a task,
// an object its `_tag` names, carrying that state's own fields, such as a
// failure or a question.
export const stateOf = (r: Obj): { readonly name?: string; readonly fields: Obj } => {
  const s = r["state"];
  if (typeof s === "string") return { name: s, fields: {} };
  if (typeof s !== "object" || s === null) return { fields: {} };
  const o = s as Obj;
  return typeof o["_tag"] === "string" ? { name: o["_tag"], fields: o } : { fields: o };
};

// Prints a usage error and ends with exit 2.  A message made from the
// catalog is passed as a function: in the person's language on a terminal,
// in English in `--json`, whose output never changes with the language.
export const usage = (message: string | (() => string)) =>
  Effect.andThen(
    emit(
      "error",
      { code: "usage", message: typeof message === "string" ? message : inEnglish(message) },
      () => (typeof message === "string" ? message : message()),
    ),
    Effect.fail(new Exit({ code: exitCodes.usage })),
  );

/** `usage` of one catalog sentence. */
export const usageSay = (
  key: string,
  values?: Readonly<Record<string, unknown>> | (() => Readonly<Record<string, unknown>>),
) => usage(() => say(key, typeof values === "function" ? values() : values));

// `--set key=<JSON>`, every value a flag can't type, its key as the flag
// names it or as the contract does; a bare `none`, the contract's word for
// a choice off on a task, as it is.
export const setPairs = (pairs: ReadonlyArray<string>) =>
  Effect.forEach(pairs, (p) => {
    const i = p.indexOf("=");
    if (i <= 0) return usageSay("values.setTakes", { form: "key=<JSON>", given: p });
    const text = p.slice(i + 1);
    return Effect.try({
      try: () =>
        [keyOf(p.slice(0, i)), text === "none" ? text : JSON.parse(jsonTyped(text))] as const,
      catch: () => p,
    }).pipe(Effect.catch(() => usageSay("values.setNotJson", { key: p.slice(0, i) })));
  });

// Entries as typed: ids, positions such as `3`, or position ranges such
// as `3-7`, comma- or space-separated.  An entry's id never is a number.
export const entriesValue = (text: string): ReadonlyArray<unknown> =>
  text
    .split(/[\s,]+/)
    .filter((x) => x !== "")
    .map((x) => {
      const m = /^(\d+)(?:-(\d+))?$/.exec(x);
      return m === null ? x : { from: Number(m[1]), to: Number(m[2] ?? m[1]) };
    });
// An entries prompt's answer as typed: which shown entries (their ids or
// ranges, or `none`), or how many (a number, or a word the question takes).
export const keepValue = (text: string): unknown => (text === "none" ? text : entriesValue(text));
export const howManyValue = (text: string): unknown => (/^\d+$/.test(text) ? Number(text) : text);

// A path as the core takes it: one under `~` as typed, since the core reads it
// under its own home, which may not be this command's; any other made whole
// against the folder this command runs in.
export const onCore = (typed: string) => {
  const p = pathTyped(typed);
  return /^~(?:[\\/]|$)/.test(p) ? p : path.resolve(p);
};
