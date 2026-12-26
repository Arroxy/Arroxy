// A question as a flat MCP form, and the form's answer as the fills of the
// answer the core composed (ARCHITECTURE.md, Agents; Questions).  This is
// the presentation every client does for its own screen: which prompt
// becomes which form field is read from the contract's prompt types alone,
// and the answer goes back as values in the slots the core named, so a
// choice a newer core asks is answered the same way.  An MCP form is flat
// (strings, numbers, booleans, one-of and many-of lists of strings), so a
// prompt that needs more, such as a formats picker, a folder or an entries
// list past `ENTRIES_LIMIT`, doesn't fit, and the question stays the
// agent's.

import { actsUnder, wholeOver } from "@arroxy/client/question";
import { lengthText, lengthTyped } from "@arroxy/client/length";
import { answerSlot, type Fill, type SlotAt } from "@arroxy/client/slots";
import { namer, noNames } from "@arroxy/client/names";
import { choiceValueText, codeKey, type Coded, skipText, text } from "@arroxy/client/text";
import { english } from "./core.ts";
import { type PageWords, pageWords } from "./pageWords.ts";

type Obj = { readonly [k: string]: unknown };

/** A which-entries prompt fits a form while it lists at most this many entries. */
export const ENTRIES_LIMIT = 100;

/**
 * How one form field goes back into the answer: `one`, an option of a
 * choice or of a `missing` prompt, by its index; `many`, several options of
 * a choice whose options are each a list, joined; `range`, a part's start
 * and end as a person types a time; `howMany`, a number or `all`; `entries`,
 * the listed entries kept; `sizeOk`, the person's yes to the answer's size.
 */
export type Field =
  | {
      readonly kind: "one" | "many";
      readonly name: string;
      readonly prompt: number;
      readonly at: SlotAt;
      readonly choice?: string;
      readonly values: ReadonlyArray<unknown>;
      readonly preselected?: unknown;
    }
  | {
      readonly kind: "range";
      readonly name: string;
      readonly at: SlotAt;
      readonly choice: string;
      /** What the whole item is answered with, where no answer gives a clip's part. */
      readonly over?: "none";
      /** The end an earlier form read, when only the other is asked again. */
      readonly given?: { readonly [end: string]: number };
    }
  | { readonly kind: "howMany"; readonly name: string; readonly at: SlotAt }
  | {
      readonly kind: "entries";
      readonly name: string;
      readonly at: SlotAt;
      readonly ids: ReadonlyArray<string>;
      readonly preselected: ReadonlyArray<string>;
      readonly rest: boolean;
      /** A how many caps what the preselection takes of the rest. */
      readonly capped: boolean;
    }
  | { readonly kind: "sizeOk"; readonly name: string; readonly at: SlotAt; readonly size: Obj };

/** Why a prompt doesn't fit a flat form. */
export type Unfit = {
  readonly prompt: number;
  readonly choice?: string;
  readonly why: "formats" | "free_value" | "too_many_entries";
};

/** A form for the host to show: its JSON Schema and how each field is read back. */
export interface Form {
  readonly message: string;
  readonly requestedSchema: Obj;
  readonly fields: ReadonlyArray<Field>;
}

/** A choice's picks so far, by its key, as `actsUnder` reads a draft. */
export type Picks = ReadonlyArray<readonly [string, unknown]>;

/**
 * A prompt's field title in the names the window gives what it asks: a
 * choice's name, which/how many by the choice they answer, a kind the
 * link lacks by its reason, and on a list's question how many entries
 * lack it, as the window and the CLI say it, all in the client catalog's
 * English.  The
 * prompt's `message` is the contract's description of its choice, read
 * only for a choice a newer core asks that the catalog has no name for.
 */
const titleOf = (p: Obj): string => {
  const message = String(p["message"] ?? "");
  if (p["_tag"] === "missing" && typeof p["entries"] === "number")
    return english(codeKey("cli", "follow.missingEntriesTitle"), {
      count: p["entries"],
      // What they lack, as the core's reason names it.
      kind: english(codeKey("cli", "follow.missingKind"), {
        kind: String(
          ((p["why"] as Obj | undefined)?.["params"] as Obj | undefined)?.["kind"] ?? p["kind"],
        ),
        defaultValue: String(p["kind"]),
      }),
      defaultValue: message,
    });
  if (p["_tag"] === "missing" && typeof p["why"] === "object" && p["why"] !== null)
    return text(english, "reason", p["why"] as Coded);
  const choice =
    p["_tag"] === "entries" ? (p["howMany"] === true ? "howMany" : "entries") : p["choice"];
  return typeof choice === "string"
    ? english(codeKey("value", `ChoiceKey.${choice}`), { defaultValue: message })
    : message;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const titled = (values: ReadonlyArray<{ readonly title: string }>) =>
  values.map((v, i) => ({ const: String(i), title: v.title }));

// A site's language that is no language's tag is its own words.
const tagShown = (tag: string): string => {
  try {
    Intl.getCanonicalLocales(tag);
    return tag;
  } catch {
    return pageWords(tag, "a language");
  }
};
// A value that picks tracks names them by their languages: a list of them, or
// one in a value of its own.
const tagsShown = (choice: string, value: unknown): unknown => {
  if (choice === "subtitles.languages" || choice === "filter.language")
    return Array.isArray(value) ? value.map((l) => tagShown(String(l))) : value;
  const languages = (value as { readonly languages?: unknown } | null | undefined)?.languages;
  return Array.isArray(languages)
    ? { ...(value as Obj), languages: languages.map((l) => tagShown(String(l))) }
    : value;
};
// One option of a prompt in the words every client shares: a subtitle track
// by its language and whether it is automatic, any other value of a choice
// by its value; the core's message for a prompt of no choice.
const optionTitle = (choice: string | undefined, o: Obj): string => {
  const message = String(o["message"] ?? "");
  const detail = o["detail"] as Obj | undefined;
  if (choice === undefined) return message;
  return choice === "subtitles.tracks" && detail !== undefined
    ? namer(english, noNames).track({
        ...(typeof detail["language"] === "string"
          ? { language: tagShown(detail["language"]) }
          : {}),
        automatic: detail["automatic"] === true,
      })
    : choiceValueText(english, choice, tagsShown(choice, o["value"]), message, "en");
};

/**
 * The fields for the question's prompts at `indices`.  `entries` are the
 * records the which-entries prompt lists, in listing order.  Every prompt
 * must fit (`unfit` says first).  The yes to the answer's size is never
 * among them: it is asked once the core says the size the person's picks
 * give (`sizeForm`), so a no never costs the picks.
 */
const fieldsOf = (
  question: Obj,
  indices: ReadonlyArray<number>,
  entries: ReadonlyArray<Obj>,
): {
  readonly fields: ReadonlyArray<Field>;
  readonly properties: Obj;
  readonly required: Array<string>;
} => {
  const prompts = (question["prompts"] as ReadonlyArray<Obj>) ?? [];
  const action = question["answer"] as Obj;
  const fields: Array<Field> = [];
  const properties: { [k: string]: unknown } = {};
  const required: Array<string> = [];
  for (const index of indices) {
    const p = prompts[index]!;
    const at = answerSlot(action, index)!["at"] as SlotAt;
    const name = `p${index}`;
    const title = titleOf(p);
    if (p["_tag"] === "entries") {
      if (p["howMany"] === true) {
        fields.push({ kind: "howMany", name, at });
        properties[name] = { type: "string", title, description: "A number, or all" };
        continue;
      }
      const ids = entries.map((e) => String((e["ref"] as Obj)["entry"]));
      const preselected = entries
        .filter((e) => e["preselected"] === true)
        .map((e) => String((e["ref"] as Obj)["entry"]));
      fields.push({
        kind: "entries",
        name,
        at,
        ids,
        preselected,
        rest: p["preselectsRest"] === true,
        capped: p["preselectsRest"] === true && typeof p["preselectsRestUpTo"] === "number",
      });
      properties[name] = {
        type: "array",
        title,
        items: {
          anyOf: entries.map((e, i) => ({
            const: ids[i],
            title: pageWords(e["title"], `#${String(e["position"])}`),
          })),
        },
        default: preselected,
      };
      continue;
    }
    const choice = typeof p["choice"] === "string" ? p["choice"] : undefined;
    if (p["_tag"] === "choice" && p["options"] === undefined) {
      // A part of the item: its start and end, each a time a person types.
      const over = wholeOver(p["preselected"]);
      const clips = over === undefined ? "" : ", 0 with no end for the whole video";
      fields.push({
        kind: "range",
        name,
        at,
        choice: choice!,
        ...(over === undefined ? {} : { over }),
      });
      for (const end of ["from", "to"] as const)
        properties[`${name}_${end}`] = {
          type: "string",
          title: `${title}: ${end === "from" ? "start" : "end"}`,
          description: `A time such as 1:30; empty for the item's own${end === "from" ? clips : ""}`,
        };
      continue;
    }
    const options = (p["options"] as ReadonlyArray<Obj>) ?? [];
    const values = options.map((o) => o["value"]);
    const shown = titled(options.map((o) => ({ title: optionTitle(choice, o) })));
    const many = p["_tag"] === "choice" && values.length > 0 && values.every(Array.isArray);
    const pre = p["_tag"] === "choice" ? p["preselected"] : undefined;
    fields.push({
      kind: many ? "many" : "one",
      name,
      prompt: index,
      at,
      ...(choice === undefined ? {} : { choice }),
      values,
      ...(pre === undefined ? {} : { preselected: pre }),
    });
    if (many) {
      const held = Array.isArray(pre) ? pre : [];
      properties[name] = {
        type: "array",
        title,
        items: { anyOf: shown },
        default: values.flatMap((v, i) =>
          (v as ReadonlyArray<unknown>).every((x) => held.some((h) => same(h, x)))
            ? [String(i)]
            : [],
        ),
      };
    } else {
      const d = values.findIndex((v) => pre !== undefined && same(v, pre));
      properties[name] = {
        type: "string",
        title,
        oneOf: shown,
        ...(d < 0 ? {} : { default: String(d) }),
      };
      // A kind or profile the link lacks has no Accept: it is answered, or skipped where it may be.
      if (p["_tag"] === "missing" && p["skip"] !== true) required.push(name);
    }
  }
  return { fields, properties, required };
};

/** The yes a list's answer needs past 1,000 downloads, in words: starting them, or adding them paused (`Size.paused`). */
export const sizeWords = (size: Obj): string => {
  const [does, how] = size["paused"] === true ? ["adds", " paused"] : ["starts", ""];
  return typeof size["count"] === "number"
    ? `This ${does} up to ${String(size["count"])} downloads${how}. Go ahead?`
    : `This ${does} an unknown number of downloads${how}. Go ahead?`;
};

type Skipped = { readonly results?: ReadonlyArray<{ readonly skipped?: ReadonlyArray<Obj> }> };
const skipsOf = (report: Obj): ReadonlyArray<Obj> =>
  ((report as Skipped).results ?? []).flatMap((r) => r.skipped ?? []);

/** The size the core skipped a write for, until the person says yes (`size_unconfirmed`). */
export const sizeSkip = (report: Obj): Obj | undefined =>
  skipsOf(report).find((s) => s["code"] === "size_unconfirmed")?.["params"] as Obj | undefined;

/**
 * `report` with each `size_unconfirmed` skip's message in the client
 * catalog's English, worded from its own size, paused included
 * (`Size.paused`), which the core's English leaves out.
 */
export const sizeWorded = (report: Obj): Obj =>
  sizeSkip(report) === undefined
    ? report
    : {
        ...report,
        results: ((report as Skipped).results ?? []).map((r) =>
          r.skipped === undefined
            ? r
            : {
                ...r,
                skipped: r.skipped.map((s) =>
                  s["code"] === "size_unconfirmed"
                    ? { ...s, message: skipText(english, s as { code: string }) }
                    : s,
                ),
              },
        ),
      };

/** Whether a form of `question` lists its entries, so they are worth reading first. */
export const needsEntries = (question: Obj): boolean =>
  ((question["prompts"] as ReadonlyArray<Obj> | undefined) ?? []).some(
    (p) => p["_tag"] === "entries" && p["howMany"] !== true && unfitOf(p, 0) === undefined,
  );

/** Why the prompt at `index` doesn't fit a flat form, if it doesn't. */
const unfitOf = (p: Obj, index: number): Unfit | undefined => {
  const choice = typeof p["choice"] === "string" ? { choice: p["choice"] } : {};
  if (p["_tag"] === "entries") {
    const listed = Number((p["listed"] as Obj | undefined)?.["count"] ?? 0);
    return p["howMany"] !== true && listed > ENTRIES_LIMIT
      ? { prompt: index, why: "too_many_entries" }
      : undefined;
  }
  if (p["_tag"] !== "choice") return undefined;
  // A formats picker pairs formats by what each carries; a form lists strings.
  if (p["choice"] === "quality.formats") return { prompt: index, ...choice, why: "formats" };
  // A part of the item is two times; any other value without options (a
  // folder, a name) is the agent's to compose.
  if (p["options"] === undefined && p["choice"] !== "section.range")
    return { prompt: index, ...choice, why: "free_value" };
  return undefined;
};

/** What a round asks: a form, or why the question stays the agent's. */
export type Round =
  | { readonly form: Form; readonly asked: ReadonlyArray<number> }
  | { readonly unfit: ReadonlyArray<Unfit> }
  | { readonly done: true };

/**
 * The next round of a question: the prompts that act under the picks so far
 * (under the preselection in the first round, `asked` empty) and weren't
 * asked yet; `done` when none is left, and in the first round `unfit` with
 * no reason, since a question that asks nothing isn't the person's to
 * accept unseen.  `title` names the download for the person.
 */
export const roundOf = (
  question: Obj,
  entries: ReadonlyArray<Obj>,
  title: PageWords,
  asked: ReadonlyArray<number>,
  picks: Picks,
): Round => {
  const prompts = (question["prompts"] as ReadonlyArray<Obj>) ?? [];
  const action = question["answer"] as Obj;
  const picked = new Map(picks);
  const pickOf = (c: string) => (picked.has(c) ? { value: picked.get(c) } : undefined);
  const indices = prompts.flatMap((p, i) =>
    !asked.includes(i) && answerSlot(action, i) !== undefined && actsUnder(p, prompts, pickOf)
      ? [i]
      : [],
  );
  const first = asked.length === 0;
  if (indices.length === 0) return first ? { unfit: [] } : { done: true };
  const unfit = indices.flatMap((i) => unfitOf(prompts[i]!, i) ?? []);
  if (unfit.length > 0) return { unfit };
  const { fields, properties, required } = fieldsOf(question, indices, entries);
  return {
    asked: indices,
    form: {
      message: first ? `Arroxy asks about ${title}.` : `Arroxy asks more about ${title}.`,
      requestedSchema: {
        type: "object",
        properties,
        ...(required.length === 0 ? {} : { required }),
      },
      fields,
    },
  };
};

/**
 * A slot's fill from a form.  `offered`: its value is one the question
 * offered, so a site's text, where any other is what the person typed.
 */
export type FormFill = Fill & { readonly offered?: true };

/**
 * The form's accepted `content` read back: a fill for each field the person
 * set, the picks of the choices it set, and `sizeOk`, the person's answer
 * to the size, when the form asked it.  `bad` names the fields whose text
 * reads as no value, such as a time that is none, to ask again.  A field
 * left as its default writes nothing, so its slot keeps what the core wrote.
 */
export const readForm = (
  fields: ReadonlyArray<Field>,
  content: Obj,
): {
  readonly fills: ReadonlyArray<FormFill>;
  readonly picks: Picks;
  readonly sizeOk?: boolean;
  readonly bad: ReadonlyArray<string>;
} => {
  const fills: Array<FormFill> = [];
  const picks: Array<readonly [string, unknown]> = [];
  const bad: Array<string> = [];
  let sizeOk: boolean | undefined;
  for (const f of fields) {
    if (f.kind === "range") {
      const ends: { [k: string]: number } = { ...f.given };
      for (const end of ["from", "to"] as const) {
        const typed = content[`${f.name}_${end}`];
        if (typeof typed !== "string") continue;
        const read = lengthTyped(typed);
        if (!read.ok) bad.push(`${f.name}_${end}`);
        else if (read.value !== undefined) ends[end] = read.value;
      }
      if (Object.keys(ends).length > 0) {
        // An end that reads as no time leaves the part unsaid: the ask again takes the rest.
        const unread = bad.includes(`${f.name}_from`) || bad.includes(`${f.name}_to`);
        const whole =
          !unread && ends["from"] === 0 && ends["to"] === undefined ? f.over : undefined;
        fills.push({ at: f.at, value: whole ?? ends });
        picks.push([f.choice, whole ?? ends]);
      }
      continue;
    }
    const v = content[f.name];
    if (f.kind === "sizeOk") {
      sizeOk = v === true;
      if (sizeOk) fills.push({ at: f.at, value: f.size });
      continue;
    }
    if (v === undefined) continue;
    if (f.kind === "howMany") {
      const t = String(v).trim().toLowerCase();
      if (/^\d+$/.test(t) && Number(t) >= 1) fills.push({ at: f.at, value: Number(t) });
      else if (t === "all") fills.push({ at: f.at, value: "all" });
      else if (t !== "") bad.push(f.name);
      continue;
    }
    if (f.kind === "entries") {
      const kept = new Set(
        Array.isArray(v) ? v.map(String).filter((id) => f.ids.includes(id)) : [],
      );
      // Ticked as preselected: the preselection stands, entries not listed yet included.
      if (kept.size === f.preselected.length && f.preselected.every((id) => kept.has(id))) continue;
      // Under a preselection that takes the entries not listed yet, all but
      // the unticked; one a how many caps, that preselection less the
      // unticked and with the ticked it left out, so the how many holds.
      const pre = new Set(f.preselected);
      const but = f.preselected.filter((id) => !kept.has(id));
      const also = [...kept].filter((id) => !pre.has(id));
      const value =
        kept.size === 0
          ? "none"
          : f.capped
            ? {
                preselected: {
                  ...(but.length ? { but } : {}),
                  ...(also.length ? { also } : {}),
                },
              }
            : f.rest
              ? { allBut: f.ids.filter((id) => !kept.has(id)) }
              : f.ids.filter((id) => kept.has(id));
      fills.push({ at: f.at, value });
      continue;
    }
    const indices = (Array.isArray(v) ? v : [v])
      .map(Number)
      .filter((i) => Number.isInteger(i) && i >= 0 && i < f.values.length);
    const value =
      f.kind === "many"
        ? indices.flatMap((i) => f.values[i] as ReadonlyArray<unknown>)
        : indices.length === 1
          ? f.values[indices[0]!]
          : undefined;
    if (value === undefined) continue;
    if (f.choice !== undefined) picks.push([f.choice, value]);
    // The preselection kept: the slot keeps what the core wrote, `accepted` included.
    const kept =
      f.kind === "many" && Array.isArray(f.preselected)
        ? same(
            [...(value as ReadonlyArray<unknown>)].map((x) => JSON.stringify(x)).sort(),
            f.preselected.map((x) => JSON.stringify(x)).sort(),
          )
        : same(value, f.preselected);
    if (!kept) fills.push({ at: f.at, value, offered: true });
  }
  return { fills, picks, ...(sizeOk === undefined ? {} : { sizeOk }), bad };
};

/** A form asking only the person's yes to `size`, which the core said the answer needs. */
export const sizeForm = (size: Obj, at: SlotAt, title: PageWords): Form => ({
  message: `Arroxy asks about ${title}.`,
  requestedSchema: {
    type: "object",
    properties: { sizeOk: { type: "boolean", title: sizeWords(size), default: false } },
  },
  fields: [{ kind: "sizeOk", name: "sizeOk", at, size }],
});

/**
 * The inputs of `form` that `bad` names (as `readForm` gives them), asked
 * again as the round asked them, saying which couldn't be read.  A range of
 * which one end was read, as `fills` has it, asks the other alone and keeps
 * the one read, which the message says: a host needn't show a default for
 * the person to keep it.
 */
export const askAgain = (
  form: Form,
  bad: ReadonlyArray<string>,
  fills: ReadonlyArray<Fill>,
  title: PageWords,
): Form => {
  const owns = (f: Field, key: string) => key === f.name || key.startsWith(`${f.name}_`);
  const fields = form.fields
    .filter((f) => bad.some((b) => owns(f, b)))
    .map((f) => {
      const read = fills.find((x) => same(x.at, f.at))?.value;
      return f.kind === "range" && read !== undefined
        ? { ...f, given: read as { readonly [end: string]: number } }
        : f;
    });
  const all = (form.requestedSchema["properties"] as Obj | undefined) ?? {};
  const properties = Object.fromEntries(Object.entries(all).filter(([k]) => bad.includes(k)));
  const named = bad.map((b) => String((all[b] as Obj | undefined)?.["title"] ?? b));
  const kept = fields.flatMap((f) =>
    f.kind !== "range"
      ? []
      : Object.entries(f.given ?? {}).map(
          ([end, ms]) => ` The ${end === "from" ? "start" : "end"} stays ${lengthText(ms)}.`,
        ),
  );
  return {
    message: `Arroxy couldn't read ${named.join(", ")}: asked again about ${title}.${kept.join("")}`,
    requestedSchema: { type: "object", properties },
    fields,
  };
};
