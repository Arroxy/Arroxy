// How a choice's value reads, in the window's language: the words a row,
// a source line or Why this pick? show for it.
import type { TFunction } from "i18next";
import { formatBytes } from "@arroxy/client/bytes";
import { lengthText } from "@arroxy/client/length";
import { leadWords } from "@arroxy/client/formats";
import { choiceValueText, codeKey } from "@arroxy/client/text";
import { parsePlace } from "@arroxy/contract/base";
import { choiceOptions, takesNone } from "@arroxy/contract/choices";
import { isNamesKey, parseTemplate } from "@arroxy/contract/values";
import { lists } from "../lib/direction";
import type { Key } from "./choices";
import { type RangeUnit, ranges } from "./range";
import { isWhere, whereRow, whereSwitches } from "./subtitlesWhere";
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
  /** The core's names: a place's folder here, and how a path is shown (`homeShort`). */
  readonly name?: {
    readonly placeFolder?: (place: string) => string | undefined;
    readonly homeShort?: (path: string) => string;
  };
};

/**
 * `x` without the places' folders: a place reads as its words alone, as a field
 * holds them to edit and a row cuts them, its folder left to a hint.
 */
export const bareWords = (x: ValueWords): ValueWords => ({
  t: x.t,
  lang: x.lang,
  number: x.number,
  ...(x.name?.homeShort ? { name: { homeShort: x.name.homeShort } } : {}),
});

/** A folder within a sentence that already says it is one: a place by its own name ("Downloads"), any other as every path is shown. */
export const folderName = (x: ValueWords, folder: string): string => {
  const place = parsePlace(folder);
  const word = place && x.t(`code.place.${place.place}`, { defaultValue: "" });
  return place && word
    ? [word, ...place.under].join(" / ")
    : (x.name?.homeShort?.(folder) ?? folder);
};

/** A choice's name, as its row and every sentence about it has it. */
export const choiceName = (x: Pick<ValueWords, "t">, key: string): string =>
  x.t(codeKey("value", `ChoiceKey.${key}`), { defaultValue: key });

/**
 * The names of the choices a list says were set or changed: the two that say
 * where subtitles go once, by the name of their one row.
 */
export const choiceNames = (
  x: Pick<ValueWords, "t">,
  keys: ReadonlyArray<string>,
): ReadonlyArray<string> => [
  ...new Set(
    keys.map((k) =>
      (whereSwitches as ReadonlyArray<string>).includes(k)
        ? x.t("choices.whereSubtitlesGo")
        : choiceName(x, k),
    ),
  ),
];

export const valueText = (x: ValueWords, key: Key, v: unknown): string => {
  if (key === whereRow && v === "off") return x.t("code.choice.off");
  if (key === whereRow && isWhere(v)) return x.t(codeKey("value", `SubtitlesWhere.${v}`));
  // As every client words it; a value the catalog lacks reads as the
  // contract's message, else as its code, or a tagged value's tag.
  const shared = () =>
    choiceValueText(
      x.t,
      key,
      v,
      choiceOptions[key]?.find((o) => o.value === v)?.message ??
        String((v as { readonly _tag?: unknown } | null)?._tag ?? v),
      x.lang,
    );
  if (v === "ask" || v === "inherit" || typeof v === "boolean") return shared();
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
  if (key === "howMany") return v === "all" ? x.t("code.choice.all") : x.number(v as number);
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
  if (key === "filter.title")
    return ((v as { matches?: ReadonlyArray<string> }).matches ?? []).join(", ");
  if (key === "fileName") return (v as { text?: string }).text ?? "";
  if (typeof v === "string" && key === "folder") {
    // A place by its words, true on every OS, with the folder the core has
    // for it as served (never joined with the folders under it here: the
    // core decides that), and the folders under it as typed.  With the
    // core's folder in it, the whole line reads left to right inside a
    // right-to-left line, as a path does, isolated by U+2066 and U+2069:
    // else, wrapped, the line's direction reorders the path's pieces and
    // the parentheses.
    const place = parsePlace(v);
    const word = place && x.t(`code.choice.place.${place.place}`, { defaultValue: "" });
    const short = (path: string) => x.name?.homeShort?.(path) ?? path;
    if (!place || !word) return short(v);
    const at = x.name?.placeFolder?.(place.place);
    if (at === undefined) return [word, ...place.under].join(" / ");
    return `\u2066${[`${word} (${short(at)})`, ...place.under].join(" / ")}\u2069`;
  }
  if (typeof v === "string" && isNamesKey(key)) return templateText(x, v);
  if (key === "seedLimit" && v !== null && typeof v === "object") {
    const limit = v as {
      readonly _tag: string;
      readonly ratio?: number;
      readonly seeded?: number;
    };
    // A seeding time of whole days reads in days.
    if (limit.seeded !== undefined && limit.seeded % day === 0)
      return x.t("code.choice.seedLimit.days", { days: limit.seeded / day });
    // Its own numbers go into its words: a seed ratio, a seeding time in hours.
    return x.t(`code.choice.seedLimit.${limit._tag}`, {
      defaultValue: limit._tag,
      ratio: limit.ratio,
      hours: limit.seeded === undefined ? undefined : limit.seeded / 3_600_000,
    });
  }
  // A list of values, such as which segment types: each one's words, or its
  // code; a list of languages is `shared`'s.
  if (Array.isArray(v) && key !== "subtitles.languages" && key !== "filter.language") {
    if (!v.length) return x.t("code.choice.none");
    return lists(x.lang).format(
      v.map((e) => x.t(`code.choice.${key}.${String(e)}`, { defaultValue: String(e) })),
    );
  }
  return shared();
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
  const or = lists(x.lang, { type: "disjunction" });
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
 * it: a picture's size and codec, or a sound's codec and bitrate, then
 * what the site marks on it, so two copies of one picture read apart. Words
 * `s` can't give are left out; with none, it is `otherwise`.
 */
export const formatWords = (x: ValueWords, s: Seen | undefined, otherwise: string): string => {
  const what = leadWords(x.t, s, otherwise);
  const marks = s === undefined ? [] : marksWords(x, s);
  return marks.length
    ? x.t("formats.marked", {
        what,
        marks: lists(x.lang, { type: "unit" }).format(marks),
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
  return lists(x.lang, { type: "unit" }).format(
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

/** A folder choice as a path: a place by its folder on the core's computer, where the core serves one. */
export const placePath = (
  names: { readonly placeFolder: (place: string) => string | undefined },
  choice: string,
): string => {
  const place = parsePlace(choice);
  const at = place && names.placeFolder(place.place);
  return at === undefined ? choice : [at, ...place!.under].join(at.includes("\\") ? "\\" : "/");
};
