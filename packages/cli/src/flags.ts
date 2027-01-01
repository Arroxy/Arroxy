// The flags a command gets from the core's schema: one per typeable field
// (a choice, filter, spec field or action param), named by its key in
// kebab-case, as the commands are, and one per part of a field that
// is an object of typeable fields, named `<field>-<part>`, such as a span's
// `--ended-after` and `--ended-before`.  A field whose flag would be one
// of the command's fixed flags, a global one or an earlier field's, is
// reached with `--set`, and so is one that differs from such a flag only by
// case, `-` or `_`, which a user can't tell apart.

import { bytesOf } from "@arroxy/client/bytes";
import { Option } from "effect";
import { Flag } from "effect/cli";
import { lengthText, lengthTyped } from "@arroxy/client/length";
import { folderTyped } from "@arroxy/contract/base";
import type { Field } from "@arroxy/client/schema";
import { jsonTyped, jsonWord, pathTyped } from "@arroxy/os/commandLine";
import { say } from "./say.ts";

type Obj = { readonly [k: string]: unknown };

const globals = ["json", "no-input", "help", "version"];

// A field's flag name, and the contract key a name typed under `--set`
// stands for: the contract's keys are camelCase and never hold a `-`, so a
// name without one, a contract key included, passes through.  `*`, whose
// flag is `--all`, is typed as `*` under `--set`.
// The contract's `add` is a request on the command line, where `add` is the
// verb (report.ts, `nounOf`), so its flag is `--request`.
export const flagName = (key: string) =>
  key === "add"
    ? "request"
    : key.replaceAll("*", "all").replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
export const keyOf = (name: string) =>
  name === "request" ? "add" : name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
// A description in the command line's words: an add is a request there.
const inWords = (f: Field): Field =>
  f.key !== "add" || f.description === undefined
    ? f
    : { ...f, description: f.description.replace(/\badd(s?)\b/g, (_, s: string) => `request${s}`) };
const folded = (name: string) => name.toLowerCase().replace(/[-_]/g, "");
// A filter of what some lists hold, whose flag takes each as its item's key is
// typed, `<site>/<id>`, or as its link; the caller makes keys of them.
const ofLists = (f: Field) => f.key === "list" && f.takes.includes("json") && f.parts === undefined;
const listWord = (v: unknown) =>
  plain(v) && typeof v["site"] === "string" && typeof v["id"] === "string"
    ? `${v["site"]}/${v["id"]}`
    : undefined;

// A date typed where an instant goes is a day on this computer, by its
// clock.  It sends that day's first moment, and for a span's `before`,
// whose instant is not included, the next day's, so that the day is
// included; a span's `after` is included.  Anything but a real date goes
// as typed, for the core to judge.
const day = /^(\d{4})-(\d{2})-(\d{2})$/;
const instantOfDay = (text: string, upTo: boolean): string => {
  const m = day.exec(text);
  if (m === null) return text;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const start = new Date(y, mo - 1, d);
  if (start.getFullYear() !== y || start.getMonth() !== mo - 1 || start.getDate() !== d)
    return text;
  const at = upTo ? new Date(y, mo - 1, d + 1) : start;
  const two = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const off = -at.getTimezoneOffset();
  return (
    `${String(at.getFullYear()).padStart(4, "0")}-${two(at.getMonth() + 1)}-${two(at.getDate())}` +
    `T${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}` +
    `${off < 0 ? "-" : "+"}${two(Math.trunc(off / 60))}:${two(off % 60)}`
  );
};

// A time typed where a place in the media goes, as the question's prompt
// and the window's fields read it (`90`, `1:30`, `1:02:05`), in
// milliseconds.  A flag refuses any other text (`timeTyped`) but `null`.
const lengthOf = (text: string): unknown => {
  const read = lengthTyped(text);
  return read.ok && read.value !== undefined ? read.value : text;
};
// A value as its field's flag reads it back: a length as a time, since a
// bare number there is seconds, a choice's key as flags are spelled.
const typedAs = (f: Field, x: unknown): string =>
  f.length === true && typeof x === "number"
    ? lengthText(x)
    : f.choice === true && typeof x === "string"
      ? flagName(x)
      : String(x);
const timeHint = "a time such as 90, 1:30 or 1:02:05";
const sizeHint = "such as 5M, 500K or 1.5G";
const timeTyped = (text: string): Option.Option<string> => {
  const read = lengthTyped(text);
  return text === "null" || (read.ok && read.value !== undefined)
    ? Option.some(text)
    : Option.none();
};

// A trouble as typed, `<code>[:<about>]`, such as `sign_in:vimeo` or
// `folder_full:/Volumes/Media`: its code, whose `of` the field's schema
// gives, and what it is about, everything after the first colon.
const troubleHint =
  "typed as its code, then a colon and the site (its key or name), tool or folder it is about, such as sign_in:vimeo";
const troubleTyped = (f: Field, text: string): unknown => {
  const at = text.indexOf(":");
  const code = at < 0 ? text : text.slice(0, at);
  const of = f.troubleOf?.[code];
  return {
    ...(of === undefined ? {} : { of }),
    code,
    ...(at < 0 ? {} : { about: text.slice(at + 1) }),
  };
};
// A trouble as `troubleTyped` reads it back, or none where that would read
// it otherwise, as one whose `of` its code doesn't give.
const troubleWords = (f: Field, v: unknown): string | undefined => {
  if (!plain(v) || typeof v["code"] !== "string") return undefined;
  const { of, code, about, ...rest } = v;
  if (Object.keys(rest).length > 0 || f.troubleOf?.[code] !== of) return undefined;
  if (about === undefined) return code;
  return typeof about === "string" ? `${code}:${about}` : undefined;
};

// What a typed value sends: a number or a boolean where the field takes
// one, `null` to unset, a trouble as `troubleTyped` reads it, a choice's
// key as its flag spells it or as the contract does, else the text.  The
// core judges it.
export const valueOf = (f: Field, text: string): unknown => {
  if (text === "null") return null;
  if (f.choice === true) return keyOf(text);
  if (f.troubleOf !== undefined) return troubleTyped(f, text);
  if (f.instant === true) return instantOfDay(text, f.key === "before");
  if (f.length === true) return lengthOf(text);
  if (f.bytes !== undefined) return bytesOf(text) ?? text;
  // The folder choice's text is a person's: a place goes as the core stores it.
  if (f.key === "folder" && f.takes.includes("string")) return folderTyped(pathTyped(text));
  if (f.takes.includes("integer") && /^-?\d+$/.test(text)) return Number(text);
  if (f.takes.includes("number") && text.trim() !== "" && Number.isFinite(Number(text)))
    return Number(text);
  if (f.takes.includes("boolean") && (text === "true" || text === "false")) return text === "true";
  // A path under any other key, such as a setting's folder.
  return /^(?:[A-Za-z]:|~?[\\/])/.test(text) ? pathTyped(text) : text;
};

// One flag a field gives, the input key it is read back under, and what it
// types: the field's whole value; one part of it, read back as
// `<key>:<part>`, since no contract key holds a `:`; or a tagged field's
// word, which names a member by its tag, read back as its `_tag` part.
type Flagged = {
  readonly field: Field;
  readonly key: string;
  readonly name: string;
  // What is typed is the value as it stands, `null` included (`soleText`).
  readonly asText?: boolean;
} & (
  | { readonly kind: "whole" }
  | {
      readonly kind: "part" | "tag";
      readonly of: { readonly whole: string; readonly part: string };
    }
);
// The one part of a field that is no more than a text in an object, such as
// a file's name: the field's own flag types it, always as text, so a file
// may be called `null`.
const soleText = (f: Field): Field | undefined =>
  f.tagged === undefined &&
  f.parts?.length === 1 &&
  !f.parts[0]!.list &&
  f.parts[0]!.takes.every((t) => t === "string")
    ? f.parts[0]
    : undefined;
// Whether the flag gives the field's whole value, its own or a tagged one's
// word, which `ask` and `null` are.
const typesWhole = (x: Flagged) => x.kind !== "part";
// Whether the flag takes true and false and nothing else, or true alone: not a
// list, not a closed set of words, not `null` (which unsets) and not `ask` (a
// choice's).
const isBare = (x: Flagged, ask: boolean) =>
  x.field.takes.length === 1 &&
  x.field.takes[0] === "boolean" &&
  x.field.words.every((w) => w === "true") &&
  !x.field.list &&
  x.field.unsets !== true &&
  !(ask && typesWhole(x));
// "From this day" reads on after the whole's words; "RFC …" keeps its capitals.
const readOn = (text: string) => text.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
const partFlag = (f: Field, p: Field, as: (key: string) => string, about?: string): Flagged => {
  const asText = soleText(f) === p;
  const own = p.description ?? about;
  const joined =
    f.description !== undefined && own !== undefined
      ? `${f.description}: ${readOn(own)}`
      : (own ?? f.description);
  // A part the object can't do without is named by its optional parts, which
  // are no use alone: the core would refuse them as "Required" and no more.
  const needs = p.required
    ? []
    : (f.parts ?? [])
        .filter((q) => q.required)
        .map((q) => `--${flagName(f.key)}-${flagName(q.key)}`);
  const description =
    needs.length === 0 || joined === undefined ? joined : `${joined}; needs ${needs.join(", ")}`;
  return {
    field: { ...p, ...(description === undefined ? {} : { description }) },
    key: `${as(f.key)}:${p.key}`,
    name: asText ? flagName(f.key) : `${flagName(f.key)}-${flagName(p.key)}`,
    asText,
    kind: "part",
    of: { whole: f.key, part: p.key },
  };
};
// A tagged field's flags: its word, then each member's own fields, once per
// name, each described by its member where it has no description of its own.
const taggedFlags = (f: Field, as: (key: string) => string): Array<Flagged> => [
  {
    field: { ...inWords(f), takes: ["word"] },
    key: `${as(f.key)}:_tag`,
    name: flagName(f.key),
    kind: "tag",
    of: { whole: f.key, part: "_tag" },
  },
  ...f
    .tagged!.flatMap((m) => m.parts.map((p) => ({ p, m })))
    .filter((x, i, all) => all.findIndex((y) => y.p.key === x.p.key) === i)
    .map(({ p, m }) => partFlag(f, p, as, m.description)),
];
const flagged = (fields: ReadonlyArray<Field>, as: (key: string) => string): Array<Flagged> =>
  fields.flatMap((f): Array<Flagged> =>
    !f.takes.includes("json") || f.troubleOf !== undefined || ofLists(f)
      ? [
          {
            field:
              f.troubleOf === undefined && !ofLists(f)
                ? inWords(f)
                : { ...f, takes: ["string"], list: true },
            key: as(f.key),
            name: flagName(f.key),
            kind: "whole",
          },
        ]
      : f.tagged !== undefined
        ? taggedFlags(f, as)
        : (f.parts ?? []).map((p) => partFlag(f, p, as)),
  );

// A tagged field's value from its flags: a word alone; else the tagged
// member its word names, or the one member every given field belongs to,
// with those fields.  What names no member goes as given, for the core to
// judge.
const taggedValue = (f: Field, given: Obj): unknown => {
  const { _tag: word, ...own } = given;
  const keys = Object.keys(own);
  if (keys.length === 0) {
    const m = f.tagged!.find((x) => x.tag === word);
    return m === undefined ? word : { _tag: m.tag };
  }
  const named = f.tagged!.filter((x) =>
    word === undefined ? keys.every((k) => x.parts.some((p) => p.key === k)) : x.tag === word,
  );
  return named.length === 1 ? { _tag: named[0]!.tag, ...own } : given;
};

const plain = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const scalar = (x: unknown) =>
  typeof x === "string" || typeof x === "number" || typeof x === "boolean";

// A field's value `--set` gives over the one its flags gave: an object
// keeps the parts it doesn't name.
export const overFlags = (given: unknown, set: unknown) =>
  plain(given) && plain(set) ? { ...given, ...set } : set;

export interface FieldFlags {
  // The command's flags, by input key.
  readonly flags: { readonly [key: string]: Flag.Flag<unknown> };
  // Their names, for the next call's `fixed`.
  readonly names: ReadonlyArray<string>;
  // The values they were given, by field key: a field typed part by part
  // is the object of the parts given.
  readonly values: (input: Obj) => { [key: string]: unknown };
  // The flags that give these values back, each with its value: a value no
  // flag types goes as `--set key=<JSON>`.
  readonly words: (values: Obj) => ReadonlyArray<readonly [flag: string, value: string]>;
}

// `fixed`: the command's own flags, and the fields an earlier call gave it.
// `as`: the input key each flag is read back under, the field's key unless
// that would collide with a fixed input's key.
export const fieldFlags = (
  fields: ReadonlyArray<Field>,
  fixed: ReadonlyArray<string>,
  o: { readonly as?: (key: string) => string; readonly ask?: boolean } = {},
): FieldFlags => {
  const taken = new Set([...globals, ...fixed].map(folded));
  const kept = flagged(fields, o.as ?? ((k) => k)).filter((x) => {
    if (taken.has(folded(x.name))) return false;
    taken.add(folded(x.name));
    return true;
  });
  // A lone `none`, on a choice that takes it, is the choice off, whatever
  // kind of value the choice holds.
  const read = (f: Field, v: unknown, asText: boolean) =>
    Array.isArray(v)
      ? v.length === 1 && v[0] === "none" && f.off === true
        ? "none"
        : v.length > 0
          ? v.map((x: string) => valueOf(f, x))
          : undefined
      : Option.isOption(v) && Option.isSome(v)
        ? typeof v.value === "boolean"
          ? v.value
          : v.value === "none" && f.off === true
            ? "none"
            : asText
              ? v.value
              : valueOf(f, v.value as string)
        : undefined;
  return {
    flags: Object.fromEntries(
      kept.map((x) => {
        const { field: f, key, name } = x;
        // A choice's key is spelled as its flag is.
        const said =
          f.takes.includes("boolean") && f.words.length === 0
            ? ["true", "false"]
            : f.words.every((w) => w === "true")
              ? []
              : f.choice === true
                ? f.words.map(flagName)
                : f.words;
        const words = [
          ...said,
          ...(o.ask === true && typesWhole(x) ? ["ask"] : []),
          ...(f.off === true ? ["none"] : []),
        ];
        const hint =
          f.instant === true
            ? f.key === "before"
              ? "or a date, through the end of that day on this computer"
              : "or a date, from the start of that day on this computer"
            : f.length === true
              ? timeHint
              : f.key === "list"
                ? "as arroxy item list shows it, or its link"
                : f.bytes !== undefined
                  ? sizeHint
                  : f.troubleOf !== undefined
                    ? troubleHint
                    : undefined;
        const description = [
          hint === undefined || f.description === undefined
            ? f.description
            : `${f.description}, ${hint}`,
          words.length > 0 ? `(${words.join(", ")})` : undefined,
        ]
          .filter((x) => x !== undefined)
          .join(" ");
        // A flag that takes nothing but true and false may stand bare, for
        // true; one that also takes `null` or `ask` needs its value.
        if (isBare(x, o.ask === true))
          return [
            key,
            Flag.optional(
              Flag.Boolean(name).pipe(Flag.withoutNegation, Flag.withDescription(description)),
            ),
          ];
        const typed = Flag.String(name).pipe(Flag.withDescription(description));
        const base =
          f.length === true
            ? typed.pipe(Flag.filterMap(timeTyped, () => say("flags.timeExpected")))
            : f.troubleOf !== undefined
              ? typed.pipe(
                  Flag.filterMap(
                    (text) =>
                      f.troubleOf![text.split(":")[0]!] === undefined
                        ? Option.none()
                        : Option.some(text),
                    () => say("flags.troubleExpected"),
                  ),
                )
              : typed;
        return [key, f.list ? Flag.atLeast(base, 0) : Flag.optional(base)];
      }),
    ),
    names: kept.map((x) => x.name),
    values: (input) => {
      const out: { [key: string]: unknown } = {};
      for (const x of kept) {
        const v = read(x.field, input[x.key], x.asText === true);
        if (v === undefined) continue;
        if (x.kind === "whole") out[x.field.key] = v;
        else out[x.of.whole] = { ...(out[x.of.whole] as Obj | undefined), [x.of.part]: v };
      }
      for (const x of kept)
        if (x.kind === "tag" && plain(out[x.of.whole]))
          out[x.of.whole] = taggedValue(x.field, out[x.of.whole] as Obj);
      return out;
    },
    words: (values) =>
      Object.entries(values).flatMap(([k, v]) => {
        const all = Array.isArray(v) ? v : [v];
        const whole = kept.find((x) => typesWhole(x) && x.field.key === k);
        if (whole !== undefined && all.every((x) => scalar(x) || x === null))
          return all.map((x) => [`--${whole.name}`, typedAs(whole.field, x)] as const);
        const lists = whole?.field.key === "list" ? all.map(listWord) : [];
        if (lists.length > 0 && lists.every((x) => x !== undefined))
          return lists.map((x) => [`--${whole!.name}`, x] as const);
        const troubles = whole?.field.troubleOf ? all.map((x) => troubleWords(whole.field, x)) : [];
        if (whole !== undefined && troubles.length > 0 && troubles.every((x) => x !== undefined))
          return troubles.map((x) => [`--${whole.name}`, x] as const);
        const parts = plain(v) ? Object.entries(v) : [];
        // A list part's flag is given once per value.
        const named = parts.map(([p, x]) => {
          const flag = kept.find((f) => f.kind !== "whole" && f.of.whole === k && f.of.part === p);
          const xs = flag?.field.list === true && Array.isArray(x) ? x : [x];
          return { flag, xs };
        });
        if (
          parts.length > 0 &&
          named.every((n) => n.flag !== undefined && n.xs.length > 0 && n.xs.every(scalar))
        )
          return named.flatMap(({ flag, xs }) =>
            xs.map((x) => [`--${flag!.name}`, typedAs(flag!.field, x)] as const),
          );
        return [["--set", `${k}=${jsonWord(v)}`] as const];
      }),
  };
};

// What a value typed as the answer about a field sends: an object or a list
// as JSON, else as its flag reads it (`valueOf`), so a question takes what
// `add` takes.  A field this core's schema lacks takes JSON, else the text.
export const answerTyped = (fields: ReadonlyArray<Field>, key: string, text: string): unknown => {
  const f = fields.find((x) => x.key === key);
  let json: unknown;
  try {
    // Text in single quotes of its own, such as a names pattern, is no JSON.
    json = JSON.parse(/^\s*[[{]/.test(text) ? jsonTyped(text) : text);
  } catch {
    return f === undefined ? text : valueOf(f, text);
  }
  return f === undefined || (typeof json === "object" && json !== null) ? json : valueOf(f, text);
};

// How a person types a field, for a hint: its flag, its parts' flags, or
// `--set` where none types it.  A key the fields lack, as a newer core may
// send, by the flag its name would have.
export const flagHint = (fields: ReadonlyArray<Field>, key: string) => {
  const f = fields.find((x) => x.key === key);
  if (
    f === undefined ||
    !f.takes.includes("json") ||
    f.tagged !== undefined ||
    f.troubleOf !== undefined ||
    ofLists(f)
  )
    return `--${flagName(key)}`;
  if (f.parts === undefined) return `--set ${flagName(key)}=<JSON>`;
  if (soleText(f) !== undefined) return `--${flagName(key)}`;
  return f.parts.map((p) => `--${flagName(key)}-${flagName(p.key)}`).join(", ");
};

// The keys of a call that hold fields, past which a refused value's path
// names its field, and a part of it.
const holders = new Set(["where", "patch", "choices", "params"]);
// The flag a refused value's path names: its last key, or every key past
// the last one that holds fields, a part joined to its field as its flag is.
// `renames` maps a call's key to the flag one command names it by, such as
// `list`'s --count-by for `groupBy`.
export type Renames = { readonly [key: string]: string };
const namedBy = (path: ReadonlyArray<unknown>, renames: Renames) => {
  const keys = path.filter((x): x is string => typeof x === "string").map((k) => renames[k] ?? k);
  const holder = keys.findLastIndex((k) => holders.has(k));
  return holder >= 0 ? keys.slice(holder + 1) : keys.slice(-1);
};
export const flagOfPath = (path: ReadonlyArray<unknown>, renames: Renames = {}) => {
  const named = namedBy(path, renames);
  return named.length > 0 ? named.map(flagName).join("-") : undefined;
};
// Whether a refused value's path names a field the command's flags type,
// one past a key that holds fields, rather than a value of the call itself,
// such as a ref.
export const namesField = (path: ReadonlyArray<unknown>) => {
  const keys = path.filter((x): x is string => typeof x === "string");
  const holder = keys.findLastIndex((k) => holders.has(k));
  return holder >= 0 && holder < keys.length - 1;
};
// Whether a refused value's path names a part of a field, whose flag is typed
// beside its field's others, rather than a field of its own.
export const isPartPath = (path: ReadonlyArray<unknown>, renames: Renames = {}) =>
  namedBy(path, renames).length > 1;
