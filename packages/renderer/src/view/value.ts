// How a choice's value reads, in the window's language: the words a row,
// a source line or Why this pick? show for it.
import type { TFunction } from "i18next";
import { formatBytes } from "@arroxy/client/bytes";
import { languageWords } from "@arroxy/client/names";
import { lengthText } from "@arroxy/client/length";
import { leadWords } from "@arroxy/client/formats";
import { choiceValueText, codeKey } from "@arroxy/client/text";
import { parsePlace } from "@arroxy/contract/base";
import { choiceOptions, takesNone } from "@arroxy/contract/choices";
import { isNamesKey, parseTemplate } from "@arroxy/contract/values";
import type { Key } from "./choices";
import { type RangeUnit, ranges } from "./range";
import {
  type Exact,
  fileTypeWords,
  type Marks,
  type OfferFormat,
  type Seen,
  seenOf,
} from "./formats";

/** What the words need of the window's text: its translator, language and numbers. */
export type ValueWords = {
  readonly t: TFunction;
  readonly lang: string;
  readonly number: (n: number) => string;
  /** The core's names, which give a place its folder here; none before the core answers. */
  readonly name?: { readonly placeFolder: (place: string) => string | undefined };
};

/**
 * `x` without the core's names: a place reads as its words alone, as a field
 * holds them to edit and a row cuts them, its folder left to a hint.
 */
export const bareWords = (x: ValueWords): ValueWords => ({
  t: x.t,
  lang: x.lang,
  number: x.number,
});

export const valueText = (x: ValueWords, key: Key, v: unknown): string => {
  const names = (ls: ReadonlyArray<string>) => {
    const of = languageWords(x.t, x.lang);
    return new Intl.ListFormat(x.lang).format(ls.map(of));
  };
  if (v === "ask") return x.t("code.choice.ask");
  // A download's none: the choice is off for it, whatever the layers below
  // set; a section off is the whole item.
  if (v === "none" && takesNone(key))
    return x.t(key === "section.range" ? "code.choice.section.whole" : "code.choice.off");
  if (key === "section.range") {
    const { from, to } = (v ?? {}) as { from?: number; to?: number };
    if (from === undefined && to === undefined) return x.t("code.choice.section.whole");
    return x.t(
      `code.choice.section.${from === undefined ? "to" : to === undefined ? "from" : "both"}`,
      {
        from: from === undefined ? "" : lengthText(from),
        to: to === undefined ? "" : lengthText(to),
      },
    );
  }
  if (v === "inherit") return x.t("code.choice.inherit");
  if (typeof v === "boolean") return x.t(v ? "code.choice.on" : "code.choice.off");
  if (key === "quality.height" || key === "quality.frameRate")
    return v === "any"
      ? x.t("code.choice.any")
      : x.t(key === "quality.height" ? "code.choice.height" : "code.choice.fps", {
          n: v,
        });
  if (key === "howMany") return v === "all" ? x.t("code.choice.all") : x.number(v as number);
  if (key === "subtitles.languages") {
    if (v === "auto") return x.t("code.choice.subtitles.languages.auto");
    if (!(v as ReadonlyArray<string>).length) return x.t("code.choice.none");
    return names(v as ReadonlyArray<string>);
  }
  if (key === "quality.formats") return exactText(x, v as Exact);
  const range = ranges[key];
  if (range && v !== null && typeof v === "object") {
    const r = v as { readonly [end: string]: number | string | undefined };
    const [lo, hi] = range.ends.map((e) => r[e]);
    if (lo === undefined && hi === undefined) return x.t("code.choice.any");
    const at = lo === undefined ? "max" : hi === undefined ? "min" : "both";
    const own = range.unit === "day" || range.unit === "place" ? range.unit : "any";
    return x.t([`code.choice.range.${own}.${at}`, `code.choice.range.any.${at}`], {
      min: lo === undefined ? "" : endWords(x, range.unit, lo),
      max: hi === undefined ? "" : endWords(x, range.unit, hi),
    });
  }
  if (key === "filter.language" && Array.isArray(v))
    return v.length ? names(v as ReadonlyArray<string>) : x.t("code.choice.none");
  if (key === "filter.title")
    return ((v as { matches?: ReadonlyArray<string> }).matches ?? []).join(", ");
  if (key === "fileName") return (v as { text?: string }).text ?? "";
  if (typeof v === "string" && key === "folder") {
    // A place by its words, true on every OS, with the folder the core has
    // for it as served (never joined with the folders under it here: the
    // core decides that), and the folders under it as typed.  The
    // folder reads left to right inside a right-to-left line, isolated by
    // U+2066 and U+2069.
    const place = parsePlace(v);
    const word = place && x.t(`code.choice.place.${place.place}`, { defaultValue: "" });
    if (!place || !word) return v;
    const at = x.name?.placeFolder(place.place);
    return [at === undefined ? word : `${word} (\u2066${at}\u2069)`, ...place.under].join(" / ");
  }
  if (typeof v === "string" && isNamesKey(key)) return templateText(x, v);
  // A tagged value, such as which sound tracks: its tag's words, or the languages it names.
  if (v !== null && typeof v === "object" && "_tag" in v) {
    const tagged = v as {
      readonly _tag: string;
      readonly languages?: ReadonlyArray<string>;
      readonly ratio?: number;
      readonly seeded?: number;
    };
    if (tagged.languages?.length) return names(tagged.languages);
    // A seeding time of whole days reads in days.
    if (key === "seedLimit" && tagged.seeded !== undefined && tagged.seeded % day === 0)
      return x.t("code.choice.seedLimit.days", { days: tagged.seeded / day });
    // Its own numbers go into its words: a seed ratio, a seeding time in hours.
    return x.t(`code.choice.${key}.${tagged._tag}`, {
      defaultValue: tagged._tag,
      ratio: tagged.ratio,
      hours: tagged.seeded === undefined ? undefined : tagged.seeded / 3_600_000,
    });
  }
  // A list of values, such as which segment types: each one's words, or its code.
  if (Array.isArray(v)) {
    if (!v.length) return x.t("code.choice.none");
    return new Intl.ListFormat(x.lang).format(
      v.map((e) => x.t(`code.choice.${key}.${String(e)}`, { defaultValue: String(e) })),
    );
  }
  // A value the catalog lacks reads as the contract's message, else as its code.
  const message = choiceOptions[key]?.find((o) => o.value === v)?.message ?? String(v);
  return choiceValueText(x.t, key, v, message);
};

const day = 86_400_000;

/** One end of a range in words: a length as `1:30`, a day by its date, a size with its unit. */
const endWords = (x: ValueWords, unit: RangeUnit, v: number | string): string => {
  if (typeof v === "string")
    // A day as the contract holds it, read in no time zone so it stays that day.
    return /^\d{4}-\d{2}-\d{2}$/u.test(v)
      ? new Intl.DateTimeFormat(x.lang, { dateStyle: "medium", timeZone: "UTC" }).format(
          new Date(`${v}T00:00:00Z`),
        )
      : v;
  if (unit === "length") return lengthText(v);
  if (unit === "size") return formatBytes(x.lang, v);
  return x.number(v);
};

/**
 * The line under a value's name in a menu, saying what it makes: a kind's,
 * in the words every client gives it, and Ask's; none for another choice.
 */
export const makesText = (x: ValueWords, key: Key, v: unknown): string | undefined => {
  if (key !== "kind") return undefined;
  if (v === "ask") return x.t("choices.kindAsk");
  return x.t(codeKey("kind", `${String(v)}.makes`), { defaultValue: "" }) || undefined;
};

/**
 * A name template as words: each field by its name in ‹ ›, `{uploader|title}`
 * as "‹uploader or title›", the text between as written. One the contract refuses
 * reads as written, for the editor to say why.
 */
const templateText = (x: ValueWords, t: string): string => {
  const parsed = parseTemplate(t, false);
  if (parsed._tag === "invalid") return t;
  const or = new Intl.ListFormat(x.lang, { type: "disjunction" });
  return parsed.pieces
    .map((p) =>
      "text" in p ? p.text : `‹${or.format(p.fields.map((f) => x.t(`nameField.${f}`)))}›`,
    )
    .join("");
};

/**
 * A number the user typed into a field whose unit is shown beside it, such
 * as MB/s: one of `units` (the unit as the field shows it, and as written
 * in English) after it, in any case and with or without "/s", and a
 * decimal comma are fine. Empty is no value; anything
 * else, a sign or another unit included, is refused, for the field to say so
 * rather than drop it. Which values the setting takes is the core's.
 */
export function numberTyped(
  text: string,
  units: ReadonlyArray<string>,
): { ok: true; value: number | undefined } | { ok: false } {
  const t = text.trim();
  if (t === "") return { ok: true, value: undefined };
  const m = /^(\d+(?:[.,]\d+)?)\s*(\S.*)?$/u.exec(t);
  if (!m) return { ok: false };
  const bare = (u: string) => u.toLowerCase().replace(/\/s$/u, "");
  if (m[2] !== undefined && !units.some((u) => bare(u) === bare(m[2]!))) return { ok: false };
  return { ok: true, value: Number(m[1]!.replace(",", ".")) };
}

/** What the site marks on a format, in words. */
export const marksWords = (x: ValueWords, f: Marks): ReadonlyArray<string> =>
  [
    f.segmented ? x.t("formats.segmented") : undefined,
    f.noPart ? x.t("formats.noPart") : undefined,
    f.enhancedBitrate ? x.t("formats.enhancedBitrate") : undefined,
    // A flaw a newer core names that this client has no words for shows its code.
    f.flaw ? x.t(`formats.flaw.${f.flaw}`, { defaultValue: f.flaw }) : undefined,
    f.spatialAudio ? x.t("formats.spatialAudio") : undefined,
  ].filter((m): m is string => m !== undefined);

/**
 * A format in a few words, as the format grid and a download's Choices say
 * it: a picture's height and codec, or a sound's codec and bitrate, then
 * what the site marks on it, so two copies of one picture read apart. Words
 * `s` can't give are left out; with none, it is `otherwise`.
 */
export const formatWords = (x: ValueWords, s: Seen | undefined, otherwise: string): string => {
  const what = leadWords(x.t, s, otherwise);
  const marks = s === undefined ? [] : marksWords(x, s);
  return marks.length
    ? x.t("formats.marked", {
        what,
        marks: new Intl.ListFormat(x.lang, { type: "unit" }).format(marks),
      })
    : what;
};

/**
 * An offered format as `formatWords` says what the grid shows of it; one
 * the offer says no more of than its file type, such as a document's, is
 * that type, and only one without even that is its id.
 */
export const offeredWords = (x: ValueWords, f: OfferFormat): string =>
  formatWords(x, seenOf(f), fileTypeWords(f.container) ?? f.id);

/**
 * Exact formats in a few words each: a format `formats`, the task's offer,
 * still has as the grid words it; else from what was seen of it when
 * picked; else its id, all a value without an offer has.
 */
export const exactText = (
  x: ValueWords,
  fs: Exact,
  formats: ReadonlyArray<OfferFormat> = [],
): string => {
  if (!fs.length) return x.t("code.choice.none");
  return new Intl.ListFormat(x.lang, { type: "unit" }).format(
    fs.map((f) => {
      const offered = formats.find((g) => g.id === f.format);
      return offered ? offeredWords(x, offered) : formatWords(x, f.seen, f.format);
    }),
  );
};

/**
 * A choice's value as a button says it, short, and the hint the button
 * gives on hover: the catalog's words for a button of that choice, else the
 * value's words.
 */
export const buttonWords = (x: ValueWords, key: Key, v: unknown) => ({
  short: x.t(`choices.buttons.${key}.short.${String(v)}`, {
    defaultValue: valueText(x, key, v),
  }),
  hint: x.t(`choices.buttons.${key}.hint.${String(v)}`, { defaultValue: "" }),
});
