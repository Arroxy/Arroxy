// The paste as the bar shows it: this device's look-up adds,
// each link's task while it is still a quiet look-up, the links repeating
// one, what Download, Add without starting and Clear send, and the
// options it takes. The core decides which adds and tasks belong; this
// orders and gathers them, and writes the bar's options to them.
import { isPlace } from "@arroxy/contract/base";
import type { Action, Add, Plan, Store, Task } from "@/store";
import { useEffect, useRef, useState } from "react";
import { useLayerWrites } from "./layer";
import { inputText, titleOf } from "./task";
import {
  givenOf,
  isAccepted,
  type Key,
  layerPatch,
  withoutAccepted,
  withoutHanded,
} from "./choices";
import { profileActions } from "./slots";
import { type ValueWords, valueText } from "./value";

/**
 * The paste's rows: each add's own tasks (never a list's entries) while
 * the core marks them a quiet look-up, oldest add first, in the order
 * their links were pasted (`inputIndex`: the core stores a link
 * cleaned, so its text may not match what was pasted).
 */
export const pasteRows = (paste: ReadonlyArray<Add>, tasks: ReadonlyArray<Task>) =>
  paste.flatMap((a) =>
    tasks
      .filter((t) => t.add === a.ref.key && t.origin.length === 0 && t.quietLookUp)
      .toSorted((p, q) => (p.inputIndex ?? 0) - (q.inputIndex ?? 0)),
  );

/** Whether the paste is one link, whose buttons its row holds, not several, whose buttons the paste holds. */
export const pasteIsOne = (paste: ReadonlyArray<Add>) =>
  paste.length === 1 && paste[0]!.spec.inputs.length === 1;

/**
 * The number of the pasted link a task is the look-up of, where the paste
 * holds several links (a playlist's chooser says where it came from);
 * undefined for any other task.
 */
export const pasteLinkOf = (paste: ReadonlyArray<Add>, t: Task): number | undefined => {
  const several = paste.length > 1 || (paste[0]?.spec.inputs.length ?? 0) > 1;
  return several && pasteRows(paste, [t]).length > 0 ? (t.inputIndex ?? 0) + 1 : undefined;
};

/**
 * The links of the paste that lead to the same download as one of its
 * rows, as each add's `repeats` records them, by the id of the row whose
 * task makes that download, in the order they were pasted: a link repeated
 * in one paste. A repeat has no task of its own, so it shows only beside
 * its row and goes with it.
 */
export const pasteRepeats = (
  paste: ReadonlyArray<Add>,
  rows: ReadonlyArray<Task>,
): ReadonlyMap<string, ReadonlyArray<string>> => {
  const by = new Map<string, Array<string>>();
  for (const a of paste)
    for (const r of a.repeats.toSorted((p, q) => p.input - q.input)) {
      const link = a.spec.inputs[r.input] as Task["input"] | undefined;
      const row = rows.find((t) => t.ref.id === r.task);
      if (row && link) by.set(row.ref.id, [...(by.get(row.ref.id) ?? []), inputText(link)]);
    }
  return by;
};

/** Each add's action under `code`, as its record offers it now, with the add it writes. */
export const pasteActions = (
  paste: ReadonlyArray<Add>,
  code: string,
): ReadonlyArray<{ readonly add: Add; readonly action: Action }> =>
  paste.flatMap((add) =>
    (add.actions as ReadonlyArray<Action>).flatMap((action) =>
      action.code === code ? [{ add, action }] : [],
    ),
  );

// Whether two option values are the same, whatever order their keys were written in.
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const p = a as { readonly [k: string]: unknown };
  const q = b as { readonly [k: string]: unknown };
  const keys = Object.keys(p);
  return (
    keys.length === Object.keys(q).length &&
    keys.every((k) => Object.hasOwn(q, k) && same(p[k], q[k]))
  );
};

/**
 * Where the paste's adds disagree on the bar's options: by choice, and by
 * `profile` for the profile each add resolves, each add whose own value
 * (`undefined`, none) isn't its oldest add's, which the bar shows. The bar
 * writes a change to every add, and one may refuse what the others take.
 * A link's item or list is its own answer, never a difference.
 */
export const pasteDiffers = (
  paste: ReadonlyArray<Add>,
): ReadonlyMap<string, ReadonlyArray<{ readonly add: Add; readonly value: unknown }>> => {
  // An option left as preselected gives way to the layers below, as none does.
  const own = paste.map((a) => ({
    ...withoutAccepted((a.spec.choices ?? {}) as { readonly [k: string]: unknown }),
    profile: a.spec.profile,
  }));
  const first: { readonly [k: string]: unknown } = own[0] ?? {};
  const by = new Map<string, Array<{ add: Add; value: unknown }>>();
  own.forEach((o: { readonly [k: string]: unknown }, i) => {
    for (const k of new Set([...Object.keys(first), ...Object.keys(o)]))
      if (k !== "itemOrList" && !same(o[k], first[k]))
        by.set(k, [...(by.get(k) ?? []), { add: paste[i]!, value: o[k] }]);
  });
  return by;
};

/**
 * What the bar says under each option of `differs`: for each value an add
 * holds, which links hold it, by their rows' titles (an add with no row
 * yet by its links), and that value in words, Automatic where it holds
 * none. `profile` names a profile by its key.
 */
export const pasteNotes = (
  x: ValueWords,
  differs: ReturnType<typeof pasteDiffers>,
  rows: ReadonlyArray<Task>,
  profile: (key: string) => string,
): { readonly [option: string]: string } =>
  Object.fromEntries(
    [...differs].map(([key, adds]) => {
      const byValue: Array<Array<{ readonly add: Add; readonly value: unknown }>> = [];
      for (const d of adds) {
        const group = byValue.find((g) => same(g[0]!.value, d.value));
        if (group) group.push(d);
        else byValue.push([d]);
      }
      const lines = byValue.map((group) => {
        const links = group.flatMap(({ add }) => {
          const own = rows.filter((t) => t.add === add.ref.key).map(titleOf);
          return own.length ? own : add.spec.inputs.map((i) => inputText(i as Task["input"]));
        });
        const value = group[0]!.value;
        return x.t("add.differs", {
          links: new Intl.ListFormat(x.lang).format(links),
          value:
            value === undefined
              ? x.t("choices.automatic")
              : key === "profile"
                ? profile(value as string)
                : valueText(x, key as Key, value),
        });
      });
      return [key, lines.join(" ")];
    }),
  );

/**
 * A look-up run with the options it sends and the profile it names, if
 * any, saying which tasks it added, none when it added nothing.
 */
type LookUp = (
  choices: { readonly [k: string]: unknown },
  profile: string | undefined,
) => Promise<ReadonlyArray<string>>;

/**
 * The bar's options: before a paste, the draft the next look-up takes,
 * which the bar keeps and a look-up then holds; with one, its oldest add's
 * own, so a reload or a second window shows them too, and a change is
 * written to every add of the paste (`useLayerWrites`). `profile` writes
 * the adds' profile, which then covers every link of the paste; before a
 * paste it is held as `picked`, which the next look-up names, and the
 * paste then holds it, a pick made while the look-up was on its way
 * included. `remember` keeps, for each link's site, the profile its
 * download reads once the writes before it land. `named`: the profile the bar's plan and look-up
 * name, the paste's own where its add named one, else `picked`, else none,
 * so each link gets its site's or the device's. `saving` and `settled`
 * are `useLayerWrites`'; `differs`, once
 * settled, `pasteDiffers`. `lookUp` runs a look-up, `run`, with the
 * options it sends, `run` saying which tasks it added; a change made
 * to the draft while it was on its way is written to the paste once that
 * shows, rather than lost with the draft. `coming`: an add went out whose
 * paste hasn't shown yet; it ends when the paste shows, or when the core
 * says the add is no paste (answered or dropped meanwhile), so it never
 * outlives what it waits for.
 */
export function usePasteOptions(
  paste: ReadonlyArray<Add>,
  draft: { readonly [k: string]: unknown },
  setDraft: (d: Record<string, unknown>) => void,
  s: Pick<Store, "getAdd" | "getTask">,
) {
  const layer = useLayerWrites(
    paste.map((a) => ({ ref: a.ref, revision: a.revision })),
    withoutHanded(
      withoutAccepted((paste[0]?.spec.choices ?? {}) as { readonly [k: string]: unknown }),
      paste[0]?.handed,
    ),
  );
  // What the last look-up sent, the draft and the profile it named, and
  // the tasks and add it made once known, until its paste shows. One sent
  // while an earlier one's paste was still to show (`after`) replaces that
  // add, so only its own paste takes the changes made meanwhile, and until
  // its add is known the bar stays on the draft; any other hands them to
  // the first paste that shows, at once, before a Download can race them.
  const sent = useRef<{
    readonly draft: { readonly [k: string]: unknown };
    readonly profile: string | undefined;
    readonly after?: true;
    tasks?: ReadonlyArray<string>;
    add?: string;
  }>(undefined);
  // The tasks the last look-up added, until its paste shows or is gone.
  const [added, setAdded] = useState<ReadonlyArray<string>>();
  // A profile picked before any paste, until the paste holds it.
  const [picked, setPicked] = useState<string>();
  const waiting = added !== undefined && !paste.length;
  useEffect(() => {
    if (added === undefined) return;
    const handoff = sent.current?.tasks === added ? sent.current : undefined;
    if (paste.length && handoff?.add !== undefined) return void setAdded(undefined);
    if (paste.length && handoff === undefined) return void setAdded(undefined);
    // The paste is the add's while the core still offers its Clear; else it is gone.
    let current = true;
    s.getTask(added[0]!)
      .then((t) =>
        s.getAdd(t.add).then((a) => ({
          add: t.add as string | undefined,
          pasted: (a.actions as ReadonlyArray<Action>).some((b) => b.code === "clear"),
        })),
      )
      .catch(() => ({ add: undefined, pasted: false }))
      .then(({ add, pasted }) => {
        if (!current) return;
        if (handoff && add !== undefined) handoff.add = add;
        if (pasted && !paste.length) return;
        if (!pasted && sent.current === handoff) sent.current = undefined;
        setAdded(undefined);
      });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `s` changes each render; only the add and the paste's events matter
  }, [added, paste]);
  // A paste that isn't yet known to be the last look-up's, such as an
  // earlier look-up's that the last one's replaces, takes nothing yet.
  const matching = (q: ReadonlyArray<Add>) =>
    sent.current?.after !== true || q.some((a) => a.ref.key === sent.current!.add);
  // Once the last look-up's paste shows, it holds the options: the draft
  // goes, and what changed in it since the look-up was sent is written to
  // the paste.
  useEffect(() => {
    const handoff = sent.current;
    if (paste.length && !matching(paste)) return;
    if (paste.length && handoff && picked !== undefined && picked !== handoff.profile)
      layer.write({ profile: picked });
    if (paste.length && picked !== undefined) setPicked(undefined);
    if (!paste.length || (!handoff && !Object.keys(draft).length)) return;
    const since = handoff ? layerPatch(handoff.draft, draft) : {};
    sent.current = undefined;
    setDraft({});
    if (!Object.keys(since).length) return;
    const next: Record<string, unknown> = { ...layer.values, ...since };
    for (const [k, v] of Object.entries(since)) if (v === null) delete next[k];
    layer.onChange(next);
  });
  return paste.length && matching(paste)
    ? {
        values: layer.values,
        coming: false,
        // Read once the writes have landed, so one on its way never shows as a difference.
        differs: layer.settled ? pasteDiffers(paste) : new Map<never, never>(),
        saving: layer.saving,
        settled: layer.settled,
        change: layer.onChange,
        profile: (key: string) => layer.write({ profile: key }),
        remember: () => layer.write({ remember: true }),
        named: paste[0]?.profileNamed === true ? paste[0].spec.profile : undefined,
        // A link's item or list is that link's own answer, never the next link's.
        lookUp: async (run: LookUp) => {
          // What the paste left as preselected goes on to the next look-up: the core reads it
          // as an answer, which an unset choice is not.
          const left = Object.fromEntries(
            Object.entries(
              withoutHanded(
                (paste[0]?.spec.choices ?? {}) as { readonly [k: string]: unknown },
                paste[0]?.handed,
              ),
            ).filter(([, v]) => isAccepted(v)),
          );
          const { itemOrList: _own, ...options } = { ...left, ...layer.values };
          await run(options, undefined);
        },
      }
    : {
        values: draft,
        coming: waiting,
        differs: new Map<never, never>(),
        saving: false,
        settled: true,
        change: setDraft,
        profile: (key: string) => setPicked(key),
        remember: () => {},
        named: picked,
        lookUp: async (run: LookUp) => {
          const before = sent.current;
          const mine: NonNullable<typeof sent.current> = {
            draft,
            profile: picked,
            ...(before === undefined ? {} : { after: true as const }),
          };
          sent.current = mine;
          let tasks: ReadonlyArray<string> = [];
          try {
            tasks = await run(draft, picked);
            mine.tasks = tasks;
          } finally {
            // Nothing will show to hand this draft to; an earlier look-up's
            // paste still takes what it was handed.
            if (tasks.length) setAdded(tasks);
            else if (sent.current === mine) {
              sent.current = before;
              // Read for again, so a paste already shown takes its changes now.
              if (before?.tasks?.length) setAdded(before.tasks);
            }
          }
        },
      };
}

type Planned = Plan["planned"][number];

/**
 * The plans of the links the paste would make, one per link that is taken
 * and doesn't repeat another: what the bar reads its folder, offers and
 * sources from, where it once read the first alone.
 */
export const pastePlans = (plans: ReadonlyArray<Planned>): ReadonlyArray<Planned> =>
  plans.filter((q) => q.input?.taken && q.input.repeatOf === undefined);

/**
 * A folder as the bar says it: `short` is the place and the folders under it,
 * `full` adds the folder the core has for the place; `path` says the folder
 * is a path, which both give as it is.
 */
export type Saved = { readonly short: string; readonly full: string; readonly path: boolean };

/**
 * Where the paste's links save, each folder once, in the order the links
 * came. `resolved` is the folder a link's task resolved, once its look-up
 * has told its library type, which the plan of the bare link can't know;
 * else the plan's own path.
 */
export const pasteFolders = (
  plans: ReadonlyArray<Planned>,
  resolved: (plan: Planned) => unknown,
  words: { readonly short: (v: string) => string; readonly full: (v: string) => string },
): ReadonlyArray<Saved> => {
  const seen = new Map<string, Saved>();
  for (const q of pastePlans(plans)) {
    const v = resolved(q);
    const one: Saved | undefined =
      typeof v === "string"
        ? { short: words.short(v), full: words.full(v), path: v !== "ask" && !isPlace(v) }
        : q.folder
          ? { short: q.folder.path, full: q.folder.path, path: true }
          : undefined;
    if (one && !seen.has(one.full)) seen.set(one.full, one);
  }
  return [...seen.values()];
};

type Row = {
  readonly value?: unknown;
  readonly layer?: string;
  readonly source?: string;
  readonly own?: object;
  readonly inactive?: unknown;
  readonly beneath?: {
    readonly value?: unknown;
    readonly layer?: string;
    readonly source?: string;
  };
};
// What a row would give beneath the draft: its own beneath where the draft sets it.
const beneathRow = (r: Row | undefined) => (r?.own !== undefined ? r.beneath : r);

/**
 * The choices whose source differs between the paste's links: where one
 * takes a value from your defaults and another from its library type's, the
 * one source the first link names would be wrong for the rest.
 */
export const pasteMixed = (plans: ReadonlyArray<Planned>): ReadonlySet<string> => {
  const taken = pastePlans(plans).map(
    (q) => q.choices as { readonly [k: string]: Row | undefined },
  );
  const mixed = new Set<string>();
  for (const k of new Set(taken.flatMap((c) => Object.keys(c))))
    for (const c of taken) {
      const a = beneathRow(givenOf(taken[0]![k]));
      const b = beneathRow(givenOf(c[k]));
      if (!same(a?.value, b?.value) || a?.source !== b?.source || a?.layer !== b?.layer)
        mixed.add(k);
    }
  return mixed;
};

// What a link's plan offers to save: each profile action and Make this your default, by what it changes.
const offersOf = (q: Planned) =>
  ((q.actions ?? []) as ReadonlyArray<Action>)
    .filter((a) => profileActions.has(a.code) || a.code === "make_default")
    .map((a) => [
      a.code,
      (a.params as { choice?: string } | undefined)?.choice,
      (a.changes ?? []).map((c) => [c.choice, c.after]),
    ]);

/**
 * What the paste's links would save as a profile or your defaults: the
 * first link's offers where every link's are the same, so one Save stands
 * for all; else none, and the groups of links that would save the same, each
 * by the choices it changes, for the bar to say.
 */
export const pasteOffers = (
  plans: ReadonlyArray<Planned>,
): {
  readonly plan: Planned | undefined;
  readonly groups: ReadonlyArray<{
    readonly plans: ReadonlyArray<Planned>;
    readonly changes: ReadonlyArray<string>;
  }>;
} => {
  const taken = pastePlans(plans);
  const groups: Array<{ key: unknown; plans: Array<Planned> }> = [];
  for (const q of taken) {
    const key = offersOf(q);
    const g = groups.find((r) => same(r.key, key));
    if (g) g.plans.push(q);
    else groups.push({ key, plans: [q] });
  }
  return groups.length > 1
    ? {
        plan: undefined,
        groups: groups.map((g) => ({
          plans: g.plans,
          changes: [
            ...new Set(
              ((g.plans[0]!.actions ?? []) as ReadonlyArray<Action>)
                .filter((a) => profileActions.has(a.code))
                .flatMap((a) => (a.changes ?? []).map((c) => c.choice)),
            ),
          ],
        })),
      }
    : { plan: taken[0], groups: [] };
};

/**
 * A pasted list's Download, its ▾'s name and its Add without starting, in
 * words. `howMany`: the list task's How many as the core resolved it, absent
 * while Automatic leaves the core to bound it; `kept`: how many entries its
 * `accept` keeps, had ones included, as its size counts them, undefined when
 * that count is unknown; `starts`: the downloads that makes, less those the
 * duplicates choice skips; `total`: the entries its site says the list has;
 * `word`: what it calls them. They say "all" under How many All, never under
 * a number, and under Automatic only while the count is unknown or reaches
 * `total`; otherwise the downloads it starts, as a link's Download says them.
 */
export const listDownloadWords = (
  t: ValueWords["t"],
  {
    howMany,
    kept,
    starts,
    total,
    word,
  }: {
    readonly howMany: number | "all" | undefined;
    readonly kept: number | undefined;
    readonly starts: number | undefined;
    readonly total: number | undefined;
    readonly word: string;
  },
): { readonly download: string; readonly more: string; readonly paused: string } => {
  const all =
    howMany === undefined
      ? kept === undefined || (total !== undefined && kept >= total)
      : howMany === "all";
  if (all) {
    const counted = { known: starts === undefined ? "no" : "yes", count: starts ?? 0 };
    return {
      download: t("add.downloadAll", counted),
      more: t("add.moreWaysAll", { word }),
      paused: t("add.pausedAll", counted),
    };
  }
  return {
    download: t("add.download", { count: starts ?? 0, changes: 0 }),
    more: t("question.moreWays"),
    paused: t("add.paused"),
  };
};

/** A paste's figures, as the core counts them on its look-up add (`AddRecord.paste`). */
export type Figures = NonNullable<Add["paste"]>;

/**
 * The paste's figures: its one add's, or, where a paste still holds several
 * adds, theirs together. Undefined until the core sends any.
 */
export const pasteFigures = (paste: ReadonlyArray<Add>): Figures | undefined => {
  const fs = paste.flatMap((a) => (a.paste ? [a.paste] : []));
  if (fs.length <= 1) return fs[0];
  const sum = (k: "links" | "ticked" | "lookingUp" | "signIn" | "notAdded") =>
    fs.reduce((n, f) => n + f[k], 0);
  const counts = fs.map((f) => f.downloads.count);
  const biggest = fs
    .flatMap((f) => (f.biggest ? [f.biggest] : []))
    .reduce<Figures["biggest"]>((b, c) => (b && b.count >= c.count ? b : c), undefined);
  return {
    links: sum("links"),
    ticked: sum("ticked"),
    lookingUp: sum("lookingUp"),
    signIn: sum("signIn"),
    notAdded: sum("notAdded"),
    downloads: counts.every((c) => c !== undefined)
      ? {
          count: counts.reduce((n, c) => n + c!, 0),
          skipped: fs.reduce((n, f) => n + (f.downloads.skipped ?? 0), 0),
          known: fs.every((f) => f.downloads.known),
        }
      : { known: false },
    ...(biggest ? { biggest } : {}),
    word: fs.every((f) => f.word === fs[0]!.word) ? fs[0]!.word : "downloads",
    lists: fs.flatMap((f) => f.lists),
  } as Figures;
};

/** A pasted link the add left out: its number, its link, and the row it repeats, if it does. */
export type NotAdded = {
  readonly n: number;
  readonly link: string;
  /** It leads to the same download as another link: the number of that link's row, when it is this paste's. */
  readonly repeat?: { readonly of?: number };
};

/**
 * The links of the paste its adds left out, in the order pasted: each input
 * with no row of its own, a repeat (`repeats`) saying which row makes its
 * download, any other one a link no downloader takes. A link is numbered
 * by its place in its add's inputs, as its row is.
 */
export const pasteNotAdded = (
  paste: ReadonlyArray<Add>,
  rows: ReadonlyArray<Task>,
): ReadonlyArray<NotAdded> =>
  paste.flatMap((a) =>
    a.spec.inputs.flatMap((input, i) => {
      if (rows.some((t) => t.add === a.ref.key && t.inputIndex === i)) return [];
      const r = a.repeats.find((p) => p.input === i);
      const of = r ? rows.find((t) => t.ref.id === r.task)?.inputIndex : undefined;
      return [
        {
          n: i + 1,
          link: inputText(input as Task["input"]),
          ...(r ? { repeat: of === undefined ? {} : { of: of + 1 } } : {}),
        },
      ];
    }),
  );
