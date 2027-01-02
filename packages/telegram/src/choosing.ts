// Which of a list's entries a download takes, picked in its card: the entries a
// page at a time, each a button that is turned on or off.  None is on at first,
// since whoever wants nearly all of them has a button for all.

import { Effect } from "effect";
import { questionOf, type Task } from "@arroxy/client/status";
import { type Button, dataOf, type Rows, shortOf, ticked } from "./buttons.ts";
import { type Only, roundOf } from "./question.ts";
import type { Text } from "./words.ts";
import type { Session, Wording } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };
export interface Entry {
  readonly id: string;
  readonly title: string;
  /** Its place in the list, from 1. */
  readonly place: number;
  /** The person has it already. */
  readonly had: boolean;
  /** Taken where the person picks none themselves. */
  readonly preselected: boolean;
}
export interface Choosing {
  /** The round of the question it answers. */
  readonly round: string;
  readonly entries: ReadonlyArray<Entry>;
  /** The page shown, from 0. */
  readonly page: number;
  readonly on: ReadonlySet<string>;
}

/** The most entries a chat is asked to go through; a longer list says where its others are. */
const MOST = 200;
const PAGE = 8;
// What a button has room for on a phone.
const WIDE = 34;

interface Listed {
  readonly ref: { readonly entry: string };
  readonly message: string;
  readonly title?: string;
  readonly position: number;
  readonly had?: boolean;
  readonly out?: unknown;
  readonly preselected?: boolean;
}
const promptOf = (t: Task) =>
  (
    (questionOf(t) as unknown as { readonly prompts?: ReadonlyArray<Obj> } | undefined)?.prompts ??
    []
  ).find((p) => p["_tag"] === "entries");
// The list's entries from its first, as far as it is listed, without those its
// filters leave out, a page at a time until `enough` of them.
const walked = (
  session: Session,
  t: Task,
  enough: (read: number, all: ReadonlyArray<Entry>) => boolean,
) =>
  Effect.gen(function* () {
    const of = (promptOf(t)?.["listed"] as Obj | undefined)?.["of"];
    const all: Array<Entry> = [];
    let read = 0;
    for (let after: unknown; of !== undefined && !enough(read, all);) {
      const page = (yield* session.call("find", {
        of,
        page: { limit: MOST, ...(after === undefined ? {} : { after }) },
      })) as unknown as { readonly records: ReadonlyArray<Listed>; readonly next?: unknown };
      read += page.records.length;
      for (const e of page.records)
        if (e.out === undefined)
          all.push({
            id: e.ref.entry,
            title: e.title ?? e.message,
            place: e.position,
            had: e.had === true,
            preselected: e.preselected === true,
          });
      after = page.next;
      if (after === undefined) break;
    }
    return all;
  }).pipe(Effect.orDie);
/** The entries a chat shows to pick from. */
export const entriesOf = (session: Session, t: Task) => walked(session, t, (read) => read >= MOST);
/** The first `count` entries the person hasn't got, of those the list would take. */
export const firstNew = (session: Session, t: Task, count: number) => {
  const fresh = (all: ReadonlyArray<Entry>) => all.filter((e) => e.preselected && !e.had);
  return Effect.map(
    walked(session, t, (_, all) => fresh(all).length >= count),
    (all) => fresh(all).slice(0, count),
  );
};

/** With the entry of this short name turned on or off; undefined where there is none. */
export const withEntry = (c: Choosing, short: string): Choosing | undefined => {
  const entry = c.entries.find((e) => shortOf(e.id) === short);
  if (entry === undefined) return undefined;
  const on = new Set(c.on);
  if (!on.delete(entry.id)) on.add(entry.id);
  return { ...c, on };
};
/** What the answer keeps: those that are on, the ones the person has made again. */
export const keptOf = ({ entries, on }: Choosing): Only => {
  const kept = entries.filter((e) => on.has(e.id));
  return { keep: kept.map((e) => e.id), again: kept.filter((e) => e.had).map((e) => e.id) };
};

const cut = (words: string, room: number) => {
  const all = [...words];
  return all.length <= room ? words : `${all.slice(0, room - 1).join("")}…`;
};
/** Its words and buttons, under the list's title. */
export const choosingAs = (
  t: Task,
  c: Choosing,
  w: Wording,
): { readonly texts: ReadonlyArray<Text | undefined>; readonly rows: Rows } => {
  const { say } = w;
  const does = (verb: string, label: string, ...rest: ReadonlyArray<string | number>): Button => ({
    label,
    data: dataOf(verb, t.ref.id, c.round, ...rest),
  });
  // Telegram cuts a long label at its end, where it would take the mark with it.
  const labelOf = (e: Entry) => {
    const have = ` · ${say("have_it").text}`;
    const title = e.had ? `${cut(e.title, WIDE - have.length)}${have}` : e.title;
    return ticked(c.on.has(e.id), `${e.place}. ${title}`);
  };
  const on = (page: number) => c.entries.slice(page * PAGE, (page + 1) * PAGE);
  // The way to another page says which entries are there.
  const way = (page: number, label: (range: string) => string): ReadonlyArray<Button> => {
    const there = on(page);
    return page < 0 || there.length === 0
      ? []
      : [does("which", label(`${there[0]!.place}–${there.at(-1)!.place}`), page)];
  };
  const total = (promptOf(t)?.["total"] ?? t.summary?.list?.total) as number | undefined;
  const last = c.entries.at(-1)?.place ?? 0;
  const more = promptOf(t)?.["more"] === true || (total !== undefined && total > last);
  return {
    texts: [say("choose_how"), more && last > 0 ? say("choose_rest", { count: last }) : undefined],
    rows: [
      ...on(c.page).map((e) => [does("entry", labelOf(e), shortOf(e.id))]),
      [...way(c.page - 1, (range) => `‹ ${range}`), ...way(c.page + 1, (range) => `${range} ›`)],
      c.on.size === 0 ? [] : [does("took", say("download_chosen", { count: c.on.size }).text)],
      [does("unchosen", say("back").text)],
    ],
  };
};

/** Whether what is open still answers the question the download asks. */
export const isOpen = (t: Task, c: Choosing | undefined): c is Choosing =>
  c !== undefined && c.round === roundOf(t);
