// What a field takes, as a code with params: the table behind a refusal's
// `expected` (calls.ts, `Problem`) and a resolved choice's `invalid`.  A
// filter or a type names what it takes here, and a client words the code from
// its catalog like every other (ARCHITECTURE.md, Contract and handshake,
// "Everything the core names is a code with parameters"); the English
// message stays for a client that doesn't know the code.  Schema-only, so the
// modules that declare fields can import it without a cycle with codes.ts.

import { Schema } from "effect";
import { fill, OwnText } from "./codec.ts";
import type { Entry } from "./codes.ts";

const e = <const Q extends Schema.Struct.Fields = {}>(
  message: string,
  params: Q = {} as Q,
): Entry<Q> => ({ message, params });

export const takes = {
  // A kind of value, when nothing says more than its kind.
  number: e("a number"),
  text: e("text"),
  true_or_false: e("true or false"),
  null: e("null"),
  object: e("an object"),
  list: e("a list"),
  // A kind this table has no word for.
  value: e("a value"),
  // Two fields of one value: `low` at most `high`, named as the contract names them.
  ordered: e("{low} at most {high}", { low: OwnText, high: OwnText }),
  rfc3339_time: e("an RFC 3339 time"),
  rfc3339_date: e("an RFC 3339 date"),
  positive_milliseconds: e("a positive number of milliseconds"),
  milliseconds: e("milliseconds, not negative"),
  pause_up_to_a_day: e("milliseconds, from none to a day"),
  bytes: e("bytes, not negative"),
  bytes_per_second: e("bytes per second, above 0"),
  count_one_or_more: e("a count of one or more"),
  count: e("a count, not negative"),
  sequence_number: e("a version sequence number, not negative"),
  number_above_zero: e("a number above 0"),
  number_one_or_more: e("a number of 1 or more"),
  list_not_empty: e("a list with at least one entry"),
  port: e("a port, 1 to 65535"),
  connection_name: e("a network connection's name, without a comma"),
  network_address: e("an IP address"),
  network_addresses: e(
    "an IP address, a block such as 203.0.113.0/24, or a range such as 203.0.113.1-203.0.113.9",
  ),
  path: e("an absolute path, or one under ~/"),
  folder: e(
    "one of the usual folders downloads, music, videos, pictures, documents or desktop, alone or with folders under it like videos/Channels; or a path, absolute or under ~/",
  ),
  // `fields`: the name fields a template may hold, in one list.
  name_template: e(
    "a name template of literal text, / between folders, and fields: {field}, {field:02}, {a|b}; the fields: {fields}",
    { fields: OwnText },
  ),
  item_name_template: e(
    "a name template whose file name holds {title} or {id}, of literal text, / between folders, and fields: {field}, {field:02}, {a|b}; the fields: {fields}",
    { fields: OwnText },
  ),
  part_end_after_start: e("a part whose end comes after its start"),
  profile_folder: e("a profile's folder name, or an absolute folder"),
  cause_of_code: e("the cause of the code it reports"),
  // `keys`: the named keys, in one list.
  hotkey_key: e("A–Z, 0–9, F1–F24 or one of {keys}", { keys: OwnText }),
  hotkey: e(
    "a letter, digit or named key with primary and shift or alt, but not keys other apps use, such as redo; F1–F24 may stand alone; the core refuses more on its own OS",
  ),
  zoom_percent: e("a zoom in percent, {min} to {max}", { min: Schema.Int, max: Schema.Int }),
  text_size: e("a text size in pixels, {min} to {max}", { min: Schema.Int, max: Schema.Int }),
  // Degrees on OKLCH's wheel.
  accent_hue: e("a colour's hue in degrees, {min} (teal) to {max} (rose)", {
    min: Schema.Int,
    max: Schema.Int,
  }),
  name_with_text: e("a name with some text in it"),
  saved_layer: e("profile:<key> or defaults"),
  base64_picture: e("a base64 image"),
  picture_at_most_bytes: e("an image of at most {max} bytes", { max: Schema.Int }),
  message_with_text: e("a message with some text in it"),
  message_at_most_characters: e("a message of at most {max} characters", { max: Schema.Int }),
  search_words: e("words separated by single spaces, with none at either end"),
  search_words_at_most_characters: e("words of at most {max} characters", { max: Schema.Int }),
  note_at_most_characters: e("a note of at most {max} characters", { max: Schema.Int }),
  contact_at_most_characters: e("a contact of at most {max} characters", { max: Schema.Int }),
  quick_profiles: e("a list of at most {most} profiles", { most: Schema.Int }),
  at_most_screenshots: e("at most {max} screenshots", { max: Schema.Int }),
  // `names`: the fields, in one list.
  at_most_one_of: e("at most one of {names}", { names: OwnText }),
  // `fields`: the record type's own fields, in one list.
  field_or_part: e("one of {fields}, or a part of one by a dotted path, such as {example}", {
    fields: OwnText,
    example: OwnText,
  }),
  // `names`: the fields, in one list; the value has none of them.
  exactly_one_of: e("exactly one of {names}", { names: OwnText }),
} as const;

export type TakesName = keyof typeof takes;

type ParamsOf<C extends TakesName> = Schema.Struct<(typeof takes)[C]["params"]>["Type"];

/** One coded `expected`, as the core sends it. */
export interface Taken {
  readonly code: TakesName;
  readonly message: string;
  readonly params?: { readonly [param: string]: string | number };
}

/** What a field takes, in a code's own English. */
export const taken = <const C extends TakesName>(
  code: C,
  ...params: keyof ParamsOf<C> extends never ? [] : [ParamsOf<C>]
): Taken => {
  const p = params[0] as { readonly [param: string]: string | number } | undefined;
  return { code, message: fill(takes[code].message, p), ...(p === undefined ? {} : { params: p }) };
};

/**
 * A filter's annotations saying what it takes: Effect's own `expected`, in
 * English, for its formatter, and `x-takes`, the code the front sends in a
 * refusal (decode.ts).
 */
export const takesNote = <const C extends TakesName>(
  code: C,
  ...params: keyof ParamsOf<C> extends never ? [] : [ParamsOf<C>]
): { readonly expected: string } => {
  const t = taken(code, ...(params as never));
  return { expected: t.message, "x-takes": t } as { readonly expected: string };
};

// Why a name template was refused (values.ts, `parseTemplate`): problem
// codes the schema itself decides, which codes.ts's `problems` holds with
// the rest.
export const whys = {
  template_unmatched_close: e("An unmatched }"),
  template_unmatched_open: e("An unmatched {"),
  template_illegal_character: e("{character}, which no file name holds", {
    character: OwnText,
  }),
  template_padding: e("{part}: padding is written :02", { part: OwnText }),
  template_no_field: e("{part}: no field {field}", { part: OwnText, field: OwnText }),
  template_empty_folder: e("An empty folder, or one of dots alone"),
  template_no_title_or_id: e("The file name names neither {title} nor {id}"),
} as const;

export type WhyName = keyof typeof whys;

/** One coded reason a filter gives, as the core sends it in a problem. */
export interface Why {
  readonly code: WhyName;
  readonly message: string;
  readonly params?: { readonly [param: string]: string | number };
}

/** A reason, in a code's own English. */
export const why = <const C extends WhyName>(
  code: C,
  ...params: keyof Schema.Struct<(typeof whys)[C]["params"]>["Type"] extends never
    ? []
    : [Schema.Struct<(typeof whys)[C]["params"]>["Type"]]
): Why => {
  const p = params[0] as { readonly [param: string]: string | number } | undefined;
  return { code, message: fill(whys[code].message, p), ...(p === undefined ? {} : { params: p }) };
};
