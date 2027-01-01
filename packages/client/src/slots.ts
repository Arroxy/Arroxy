// What a client puts in an action's slots (ARCHITECTURE.md, Contract and
// handshake, "An action is a code and one call"): the core composes each
// action's call with slots naming where a value goes, and a client fills
// them and sends the call unread (`forward`, contract `decode.ts`).  Reading
// the slots is the same for every client, so it lives here: the CLI's flags
// and an agent's tool arguments both come to the same `SlotValues`, and a
// client words what went wrong from the structured result.

import { Effect, Schema } from "effect";
import { Folder, folderTyped, type Place, placeNames } from "@arroxy/contract/base";

type Obj = { readonly [k: string]: unknown };
export type SlotAt = ReadonlyArray<string | number>;
export type Fill = { readonly at: SlotAt; readonly value: unknown };

/**
 * The values a person or agent gave for an action's slots, by what the slot
 * needs.  `omit` and `include` name the choices (their keys) whose rows of a
 * change list move out of, or back into, the choices the call leaves out.
 * `sizeOk` is the person's yes to the size the action carries (contract
 * `SizeOk`): that size, or `true` for any size; it fills a `textsOk` too.  `howMany`: how many entries
 * each list an add's Download takes keeps, its first, or all.  `choices` are the choices a
 * result's action is given beside its own, by key; they go over the ones the
 * core wrote in the call.  `link`: a new link to the file a download holds
 * part of (`new_link`).  `byteRate` is a speed, such as Limit speed's limit,
 * in bytes per second, or `null` for none.  `startAt` is when an add's
 * downloads start, as an RFC 3339 time, or `null` for at once.  `format` is
 * the format a transcript is saved in.  `language`: a BCP 47 tag.  `message`, `contact`, `diagnostics` and `images`
 * are a feedback send's (the feedback record's `send_report`): `diagnostics`
 * `false` sends none, and a contact of only spaces clears the kept one.
 * `links` (`send_report_with_links`): the tasks whose link goes, which the
 * person was shown and said yes to: giving them is that yes.  `reset`: Reset
 * Arroxy's parts and the yes to them (reset.ts, `resetYes`).
 */
export interface SlotValues {
  readonly to?: string | number;
  readonly folder?: string;
  readonly file?: string;
  readonly name?: string;
  readonly link?: string;
  readonly omit?: ReadonlyArray<string>;
  readonly include?: ReadonlyArray<string>;
  readonly sizeOk?: true | Obj;
  readonly howMany?: number | "all";
  readonly choices?: Obj;
  readonly message?: string;
  readonly contact?: string;
  readonly diagnostics?: boolean;
  readonly images?: ReadonlyArray<string>;
  readonly links?: ReadonlyArray<Obj>;
  readonly reset?: Obj;
  readonly byteRate?: number | null;
  readonly startAt?: string | null;
  readonly format?: string;
  readonly language?: string;
}

/**
 * Why a value can't fill its slot: `position`, a `to` that is no position;
 * `row`, an `omit` or `include` naming a choice that is no row of the change
 * list (`rows` are the ones it has); `takes_no`, a value given for a slot the
 * action has none for.
 */
export type SlotBad =
  | { readonly kind: "position"; readonly given: string }
  | { readonly kind: "row"; readonly row: string; readonly rows: ReadonlyArray<string> }
  | {
      readonly kind: "takes_no";
      readonly need:
        | "folder"
        | "file"
        | "name"
        | "to"
        | "omit"
        | "choices"
        | "howMany"
        | "byteRate"
        | "startAt"
        | "format"
        | "language";
    };

/**
 * `missing`: the first slot this client has nothing for, such as a kind a
 * newer core added, or the `folder`, `file` or `link` it was given none of.
 */
export type Filled =
  | { readonly fills: ReadonlyArray<Fill> }
  | { readonly missing: string }
  | { readonly bad: SlotBad };

/**
 * The fills for `action`'s slots from `values`.  A slot with no value keeps
 * what the core wrote there.  `resolve` turns a `file`, or a `folder` the core
 * doesn't take as typed, into the path the core takes, as a person's working
 * directory decides it; a place such as `videos/Talks` goes as typed.
 * `action` is the action as the core sent it.
 */
export const fillSlots = (
  action: Obj,
  values: SlotValues,
  resolve: (path: string) => string,
): Filled => {
  const fills: Array<Fill> = [];
  const rows = (action["changes"] as ReadonlyArray<Obj> | undefined) ?? [];
  const slots = (action["slots"] as ReadonlyArray<Obj> | undefined) ?? [];
  for (const slot of slots) {
    const need = String(slot["need"]);
    const at = slot["at"] as SlotAt;
    if (need === "to") {
      if (values.to === undefined) continue;
      const n = Number(values.to);
      if (!Number.isInteger(n) || n < 1)
        return { bad: { kind: "position", given: String(values.to) } };
      fills.push({ at, value: n });
    } else if (need === "folder" || need === "file") {
      const value = need === "folder" ? values.folder : values.file;
      if (value === undefined) return { missing: need };
      // A place goes as the core stores it (`Videos\Talks` is `videos/Talks`),
      // a path the core takes as typed, and so does a value that starts as a
      // place but isn't a folder the core takes (`videos/Talks:2024`), which
      // the core refuses with its reason rather than the shell delivering
      // into the folder the command runs in; any other path is the shell's,
      // from that folder.
      const asTyped =
        need === "folder" &&
        (Schema.is(Folder)(folderTyped(value)) ||
          placeNames.includes(value.split(/[\\/]/)[0]!.toLowerCase() as Place));
      fills.push({ at, value: need === "folder" && asTyped ? folderTyped(value) : resolve(value) });
    } else if (need === "sizeOk") {
      if (values.sizeOk !== undefined) fills.push({ at, value: values.sizeOk });
    } else if (need === "textsOk") {
      if (values.sizeOk !== undefined) fills.push({ at, value: values.sizeOk });
    } else if (need === "language") {
      if (values.language !== undefined) fills.push({ at, value: values.language });
    } else if (need === "howMany") {
      if (values.howMany !== undefined) fills.push({ at, value: values.howMany });
    } else if (need === "byteRate") {
      if (values.byteRate !== undefined) fills.push({ at, value: values.byteRate });
    } else if (need === "startAt") {
      if (values.startAt !== undefined) fills.push({ at, value: values.startAt });
    } else if (need === "format") {
      if (values.format !== undefined) fills.push({ at, value: values.format });
    } else if (need === "name") {
      if (values.name !== undefined) fills.push({ at, value: values.name });
    } else if (need === "link") {
      if (values.link === undefined) return { missing: need };
      fills.push({ at, value: values.link });
    } else if (need === "message" || need === "contact") {
      // No words: the core refuses the send, naming the slot.
      const value = values[need];
      if (value !== undefined) fills.push({ at, value });
    } else if (need === "diagnostics") {
      if (values.diagnostics === false) fills.push({ at, value: false });
    } else if (need === "images") {
      if (values.images !== undefined && values.images.length > 0)
        fills.push({ at, value: values.images });
    } else if (need === "links") {
      if (values.links !== undefined && values.links.length > 0)
        fills.push(
          { at, value: values.links },
          { at: [...at.slice(0, -1), "linksOk"], value: values.links },
        );
    } else if (need === "reset") {
      if (values.reset !== undefined) fills.push({ at, value: values.reset });
    } else if (need === "choices") {
      // The call's own choices stay, a person's or agent's over them.
      if (values.choices === undefined) continue;
      let node: unknown = action["call"];
      for (const step of at) node = (node as Obj | undefined)?.[step];
      fills.push({ at, value: { ...(node as Obj | undefined), ...values.choices } });
    } else if (need === "omit") {
      if (values.omit === undefined && values.include === undefined) continue;
      const known = rows.map((r) => String(r["choice"]));
      const named = [...(values.omit ?? []), ...(values.include ?? [])];
      const stray = named.find((k) => !known.includes(k));
      if (stray !== undefined) return { bad: { kind: "row", row: stray, rows: known } };
      // Start from what the core wrote at the slot.
      let node: unknown = action["call"];
      for (const step of at) node = (node as Obj | undefined)?.[step];
      const left = new Set<string>(
        Array.isArray(node)
          ? node.map(String)
          : rows.filter((r) => r["leftOut"] === true).map((r) => String(r["choice"])),
      );
      for (const k of values.omit ?? []) left.add(k);
      for (const k of values.include ?? []) left.delete(k);
      fills.push({ at, value: [...left] });
    } else return { missing: need };
  }
  const needs = slots.map((x) => x["need"]);
  if (values.folder !== undefined && !needs.includes("folder"))
    return { bad: { kind: "takes_no", need: "folder" } };
  if (values.file !== undefined && !needs.includes("file"))
    return { bad: { kind: "takes_no", need: "file" } };
  if (values.name !== undefined && !needs.includes("name"))
    return { bad: { kind: "takes_no", need: "name" } };
  if (values.to !== undefined && !needs.includes("to"))
    return { bad: { kind: "takes_no", need: "to" } };
  if ((values.omit !== undefined || values.include !== undefined) && !needs.includes("omit"))
    return { bad: { kind: "takes_no", need: "omit" } };
  if (values.choices !== undefined && !needs.includes("choices"))
    return { bad: { kind: "takes_no", need: "choices" } };
  if (values.howMany !== undefined && !needs.includes("howMany"))
    return { bad: { kind: "takes_no", need: "howMany" } };
  if (values.byteRate !== undefined && !needs.includes("byteRate"))
    return { bad: { kind: "takes_no", need: "byteRate" } };
  if (values.startAt !== undefined && !needs.includes("startAt"))
    return { bad: { kind: "takes_no", need: "startAt" } };
  if (values.format !== undefined && !needs.includes("format"))
    return { bad: { kind: "takes_no", need: "format" } };
  if (values.language !== undefined && !needs.includes("language"))
    return { bad: { kind: "takes_no", need: "language" } };
  return { fills };
};

/** The slot a question's prompt at `index` is answered in. */
export const answerSlot = (action: Obj, index: number): Obj | undefined =>
  ((action["slots"] as ReadonlyArray<Obj> | undefined) ?? []).find(
    (s) => s["need"] === "answer" && s["prompt"] === index,
  );

/** The first slot of `action` that needs `need`, such as `again` or `sizeOk`. */
export const slotNeeding = (action: Obj, need: string): Obj | undefined =>
  ((action["slots"] as ReadonlyArray<Obj> | undefined) ?? []).find((s) => s["need"] === need);

/**
 * Every record of a question's list of entries, every page of what its
 * `entries` prompt names, in listing order; none when it lists none.
 * `call` sends one call of the contract and answers its JSON.
 */
export const listedEntries = <E, R>(
  question: Obj | undefined,
  call: (method: "find", payload: Obj) => Effect.Effect<unknown, E, R>,
) =>
  Effect.gen(function* () {
    const prompt = ((question?.["prompts"] as ReadonlyArray<Obj> | undefined) ?? []).find(
      (x) => x["_tag"] === "entries",
    );
    const of = (prompt?.["listed"] as Obj | undefined)?.["of"];
    const out: Array<Obj> = [];
    if (of === undefined) return out;
    for (let after: unknown = undefined; ;) {
      const page = (yield* call("find", {
        of,
        ...(after === undefined ? {} : { page: { after } }),
      })) as Obj;
      out.push(...((page["records"] as ReadonlyArray<Obj> | undefined) ?? []));
      after = page["next"];
      if (after === undefined) return out;
    }
  });
