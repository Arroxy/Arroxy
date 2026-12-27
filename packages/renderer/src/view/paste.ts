// The paste as the bar shows it: this device's look-up adds,
// each link's task while it is still a quiet look-up, the links repeating
// one, what Download, Add without starting and Clear send, and the
// options it takes. The core decides which adds and tasks belong; this
// orders and gathers them, and writes the bar's options to them.
import { lists } from "../lib/direction";
import { rowChoice } from "@arroxy/client/status";
import { isPlace } from "@arroxy/contract/base";
import type { Action, Add, Plan, Store, Task } from "@/store";
import { useEffect, useRef, useState } from "react";
import { AddGone } from "../live/addGone";
import { useLayerWrites } from "./layer";
import { inputText, questionOf, titleOf } from "./task";
import {
  givenOf,
  isAccepted,
  type Key,
  laidOver,
  layerPatch,
  withoutAccepted,
  withoutHanded,
} from "./choices";
import { refusedBy, unsavedToast } from "./refused";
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

/**
 * Whether the core found that the person has the link's item, or has it in Downloads, and so left
 * it unticked, its task marked to download again once ticked.
 */
export const marksCopy = (t: Task) =>
  (t.spec.choices as { readonly duplicates?: unknown } | undefined)?.duplicates === "again";

/** The folder a paste's link resolved, as its row says it. */
export const folderOf = (t: Task | undefined): unknown => t && rowChoice(t, "folder")?.value;

/** For a paste's rows, by id, the row whose resolved choices are read for each. */
export type Stands = ReadonlyMap<Task["ref"]["id"], Task["ref"]["id"]>;

/**
 * For each row whose link is looked up, by id, the row whose resolved choices
 * tell its own as the paste's settings compare them: one for all links of an
 * add, a site, a profile, a library type, a kind and a folder; a row with
 * choices of its own stands for itself. So a paste of thousands asks for a few
 * whole. One that stood in `last` goes on standing.
 */
export const standIns = (rows: ReadonlyArray<Task>, last: Stands = new Map()): Stands => {
  const alike = new Map<string, Array<Task["ref"]["id"]>>();
  for (const t of rows) {
    if (t.summary === undefined) continue;
    const own =
      questionOf(t)?.savedAnswer !== undefined ||
      // The core itself marks a link it found the person has (`marksCopy`).
      Object.keys(t.spec.choices ?? {}).some((k) => k !== "duplicates");
    const key = own
      ? t.ref.id
      : [
          t.add,
          t.site,
          t.readsProfile,
          t.kind,
          rowChoice(t, "libraryType")?.value,
          folderOf(t),
        ].join("\n");
    const of = alike.get(key);
    if (of) of.push(t.ref.id);
    else alike.set(key, [t.ref.id]);
  }
  return new Map(
    [...alike.values()].flatMap((ids) => {
      const stood = ids.find((id) => last.get(id) === id) ?? ids[0]!;
      return ids.map((id) => [id, stood] as const);
    }),
  );
};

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
          return own.length ? own : add.spec.inputs.map((i) => inputText(i));
        });
        const value = group[0]!.value;
        return x.t("add.differs", {
          links: lists(x.lang).format(links),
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
 * any, saying which add it made, none when it added nothing. It calls `sends`
 * with the choices the core sends it with, before it goes out: the core
 * leaves out one it refuses.
 */
type LookUp = (
  choices: Options,
  profile: string | undefined,
  sends: (choices: Options) => void,
) => Promise<string | undefined>;

type Options = { readonly [k: string]: unknown };

/**
 * A look-up sent for the bar, until its paste shows: the draft and the
 * profile it was sent with, and the add it made, once the core answered.
 */
type Sent = {
  readonly draft: Options;
  readonly profile: string | undefined;
  /** The add of the paste that showed as it was sent. */
  readonly shown: string | undefined;
  /** Sent from elsewhere than the bar, which goes on showing that paste. */
  readonly aside: boolean;
  /** The look-up sent before it whose own paste was still to show. */
  readonly before: Sent | undefined;
  /** The choices it was sent without, as the core refuses them. */
  refused?: Options;
  add?: string | undefined;
  /** It made no add, or its add is gone. */
  failed?: true;
};

/**
 * The look-up whose paste the changes are for: `last`, or where it made no add, or its add is gone
 * (`failed`), the one before it that did or still may; else, as if one had made it, the paste
 * `showing` now, which holds nothing of the draft.
 */
const standing = (last: Sent | undefined, showing: string | undefined): Sent | undefined => {
  if (last?.failed !== true) return last;
  if (last.before !== undefined) return standing(last.before, showing);
  return showing === undefined
    ? undefined
    : {
        draft: {},
        profile: undefined,
        shown: undefined,
        aside: false,
        before: undefined,
        add: showing,
      };
};

/**
 * The bar's options: before a paste, a draft, which the next look-up takes;
 * with one, its oldest add's own, so a reload or a second window shows them
 * too, and a change is written to every add of the paste
 * (`useLayerWrites`). `profile` writes the adds' profile, which then covers
 * every link of the paste; before a paste it is held, and the next look-up
 * names it. `back` takes the picked one away, so each link gets what its line
 * gives.
 *
 * `lookUp` runs a look-up, `run`, with the options it sends; `aside`, one
 * from elsewhere than the bar, such as Several links. A change made while
 * a look-up is on its way is for the paste that look-up makes, whatever
 * paste shows meanwhile, and is written to it once it shows; where it
 * makes none, or another window's replaced it, the paste that shows takes
 * it. `coming`: an add went out whose paste hasn't shown yet; it ends
 * when the paste shows, or when the core says the add is no paste
 * (answered or dropped meanwhile), so it never outlives what it waits
 * for.
 *
 * `named`: the profile the bar's plan and look-up name: one picked, from the
 * pick on, else the paste's own where its add named one, else none, so each
 * link gets its site's or the device's; none too while the bar shows links
 * still being looked up, whose paste names none of its own yet. `saving` is
 * `useLayerWrites`'; `differs`, once nothing is on its way, `pasteDiffers`.
 *
 * A Download of the bar's takes what the paste's adds hold, so it goes out
 * only while they hold what the bar shows: `settled`, or once `saved` answers,
 * which waits for that and says whether every change got there. One that
 * answers a task of the paste, as a pasted list's own in the pane does, waits
 * for `tasksShown` too: the window then holds each task as the last change left
 * it, which with a thousand links takes seconds more. Where one didn't,
 * a toast has said so and the Download isn't to go. A value the core refuses
 * stays with the bar, whose plan says why (`refused`), and `saved` says it too:
 * the adds hold another. `lost` counts the changes that didn't get there, for a press
 * that waits for more than the options.
 *
 * `inCore`: the adds the core holds, where `paste` leaves out one being cleared.
 */
export function usePasteOptions(
  paste: ReadonlyArray<Add>,
  s: Pick<Store, "getAdd" | "connection" | "toast">,
  inCore: ReadonlyArray<Add> = paste,
) {
  const first = paste[0];
  // The paste and the draft now, for what reads them after an await.
  const showing = useRef<string>(undefined);
  showing.current = first?.ref.key;
  const layer = useLayerWrites(
    paste.map((a) => ({ ref: a.ref, revision: a.revision })),
    withoutHanded(withoutAccepted((first?.spec.choices ?? {}) as Options), first?.handed),
    { planned: true },
  );
  // What was changed and no add holds yet: the choices, null for one unset
  // since a look-up went out, and the profile.
  const [draft, setDraft] = useState<Options>({});
  const [picked, setPicked] = useState<string>();
  const draftNow = useRef(draft);
  draftNow.current = draft;
  // The last look-up whose paste is still to show, if any.
  const sent = useRef<Sent>(undefined);
  // Its add, once the core answered.
  const [awaited, setAwaited] = useState<string>();
  const last = sent.current;
  const holds = (key: string | undefined) => paste.some((a) => a.ref.key === key);
  // Whether the paste is the last look-up's, so its options are the bar's. One sent with no paste
  // to show or shown takes the first that shows; one sent over a paste, or while an earlier
  // look-up's was still to show, its own alone.
  const own =
    paste.length > 0 &&
    (last === undefined ||
      holds(last.add) ||
      (last.shown === undefined && last.before === undefined));
  // Whether the bar still shows the paste the last look-up was sent over.
  const over = !own && holds(last?.shown);
  // The changes made since the look-up was sent, which its paste is still to be handed, and the
  // values it was sent without, which are refused there too, so its Download is held.
  const since = last ? { ...last.refused, ...layerPatch(last.draft, draft) } : {};
  const sincePicked = last && picked !== undefined && picked !== last.profile ? picked : undefined;
  // The profile written last, shown until the paste holds it or the write is lost.
  const wrote = useRef<{ readonly at: string; readonly profile: string; readonly lost: number }>(
    undefined,
  );
  const writeProfile = (profile: string) => {
    if (first) wrote.current = { at: first.ref.key, profile, lost: layer.lost };
    layer.write({ profile });
  };
  const writing =
    layer.saving && wrote.current?.at === first?.ref.key && wrote.current?.lost === layer.lost
      ? wrote.current?.profile
      : undefined;
  const pasteNames = first?.profileNamed === true ? first.spec.profile : undefined;
  // Once a paste shows that takes them, it is handed the changes, and the draft goes.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- it sets only what isn't empty yet, so it ends once the draft is gone
  useEffect(() => {
    if (!own) return;
    sent.current = undefined;
    if (sincePicked !== undefined) writeProfile(sincePicked);
    if (Object.keys(since).length) layer.onChange(laidOver(layer.values, since));
    if (picked !== undefined) setPicked(undefined);
    if (Object.keys(draft).length) setDraft({});
  });
  const ready = s.connection._tag === "ready";
  useEffect(() => {
    if (awaited === undefined || !ready) return;
    if (holds(awaited) || (paste.length && sent.current === undefined))
      return void setAwaited(undefined);
    // The paste is the add's while the core still offers its Clear; else it is gone. A question
    // the connection lost says neither, and is asked again once it is back.
    let current = true;
    void s
      .getAdd(awaited)
      .then(
        (a) => (a.actions as ReadonlyArray<Action>).some((b) => b.code === "clear"),
        (e: unknown) => !(e instanceof AddGone || refusedBy(e)),
      )
      .then((pasted) => {
        if (!current || pasted) return;
        for (let look = sent.current; look; look = look.before)
          if (look.add === awaited) look.failed = true;
        sent.current = standing(sent.current, showing.current);
        setAwaited(sent.current?.add);
      });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `s` changes each render; only the add, which adds there are and the connection matter
  }, [awaited, inCore.map((a) => a.ref.key).join(), ready]);
  // Whether the paste's adds hold what the bar shows: not while it shows the options for links
  // still being looked up, or the paste may be theirs.
  const held = own
    ? sincePicked === undefined && !Object.keys(since).length
    : over && last!.aside && picked === undefined && !Object.keys(draft).length;
  const landed = !paste.length || (!layer.saving && held);
  const refused = own || over ? layer.refused : undefined;
  const settled = landed && refused === undefined;
  const sayRefused = () => refused !== undefined && s.toast(unsavedToast(refused.why));
  const waiting = useRef<Array<{ readonly lost: number; readonly done: (all: boolean) => void }>>(
    [],
  );
  useEffect(() => {
    if (!landed || !waiting.current.length) return;
    sayRefused();
    for (const w of waiting.current.splice(0)) w.done(settled && w.lost === layer.lost);
  });
  useEffect(
    () => () => {
      for (const w of waiting.current.splice(0)) w.done(false);
    },
    [],
  );
  const values = own ? laidOver(layer.values, since) : laidOver(over ? layer.values : {}, draft);
  return {
    values,
    coming: awaited !== undefined && !paste.length,
    // Read once the writes have landed, so one on its way never shows as a difference.
    differs: (own ? landed : over && !layer.saving) ? pasteDiffers(paste) : new Map<never, never>(),
    saving: (own || over) && layer.saving,
    settled,
    tasksShown: !paste.length || layer.settled,
    refused,
    lost: layer.lost,
    saved: () => {
      if (!landed)
        return new Promise<boolean>((done) => waiting.current.push({ lost: layer.lost, done }));
      sayRefused();
      return Promise.resolve(settled);
    },
    change: own
      ? layer.onChange
      : (next: Options) => setDraft(last ? { ...draft, ...layerPatch(values, next) } : next),
    profile: own ? writeProfile : (key: string) => setPicked(key),
    back: () => {
      if (!own) return setPicked(undefined);
      wrote.current = undefined;
      layer.write({ inheritProfile: true });
    },
    named: own
      ? (sincePicked ?? writing ?? pasteNames)
      : (picked ?? (over && last!.aside ? (writing ?? pasteNames) : undefined)),
    lookUp: async (run: LookUp, o: { readonly aside: boolean }) => {
      // What the paste left as preselected goes on to the next look-up: the core reads it
      // as an answer, which an unset choice is not.
      const left =
        own || over
          ? Object.fromEntries(
              Object.entries(
                withoutHanded((first?.spec.choices ?? {}) as Options, first?.handed),
              ).filter(([, v]) => isAccepted(v)),
            )
          : {};
      // A link's item or list is that link's own answer, never the next link's.
      const { itemOrList: _own, ...options } = { ...left, ...values };
      const mine: Sent = {
        // Handed to an earlier look-up's paste since these options were read, none is left.
        draft: own || !Object.keys(draftNow.current).length ? {} : draft,
        profile: own ? undefined : picked,
        shown: own || over ? first?.ref.key : undefined,
        aside: o.aside,
        before: sent.current,
      };
      sent.current = mine;
      try {
        const choices = own || over ? options : values;
        mine.add = await run(choices, mine.profile, (sends) => {
          mine.refused = Object.fromEntries(
            Object.entries(choices).filter(([k]) => !Object.hasOwn(sends, k)),
          );
        });
      } finally {
        if (mine.add === undefined) mine.failed = true;
        sent.current = standing(sent.current, showing.current);
        setAwaited(sent.current?.add);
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
    const full = typeof v === "string" ? words.full(v) : q.folder?.path;
    // Thousands of links share a few folders, and wording one takes long.
    if (full === undefined || seen.has(full)) continue;
    seen.set(
      full,
      typeof v === "string"
        ? { short: words.short(v), full, path: v !== "ask" && !isPlace(v) }
        : { short: full, full, path: true },
    );
  }
  return [...seen.values()];
};

type Row = {
  readonly value?: unknown;
  /** On the subtitle languages alone: what every choice about subtitles comes to. */
  readonly subtitles?: {
    readonly value?: unknown;
    readonly layer?: string;
    readonly beneath?: { readonly value?: unknown };
  };
  readonly layer?: string;
  readonly source?: string;
  readonly own?: object;
  readonly inactive?: { readonly code?: string };
  readonly beneath?: {
    readonly value?: unknown;
    readonly layer?: string;
    readonly source?: string;
  };
};
// What a row would give beneath the draft: its own beneath where the draft sets it.
const beneathRow = (r: Row | undefined) => (r?.own !== undefined ? r.beneath : r);

type Rows = { readonly [k: string]: Row | undefined };

// The link the paste's one reading of a choice comes from: the first it acts on, else the first
// that has a use for it, as one whose profile sets it, else the first that has it at all.
const speaks = (key: string, links: ReadonlyArray<Rows>): Rows | undefined =>
  links.find((c) => c[key] !== undefined && c[key].inactive === undefined) ??
  links.find((c) => c[key] !== undefined && !unused(key, c)) ??
  links.find((c) => c[key] !== undefined);

// The choices of each link that is taken, those with the same choices as one.
const rowsOf = (plans: ReadonlyArray<Planned>): ReadonlyArray<Rows> => [
  ...new Set(pastePlans(plans).map((q) => q.choices as Rows)),
];

/**
 * The choices the paste shows as one: each as the first of its links that it
 * acts on has it, as a video's height where a song comes first.
 */
export const pasteChoices = (plans: ReadonlyArray<Planned>): Planned["choices"] => {
  const links = rowsOf(plans);
  return Object.fromEntries(
    [...new Set(links.flatMap((c) => Object.keys(c)))].map((k) => [k, speaks(k, links)?.[k]]),
  ) as Planned["choices"];
};

/**
 * The choices whose source differs between the paste's links: where one
 * takes a value from your defaults and another from its library type's, the
 * one source `pasteChoices` names would be wrong for the rest.  As in
 * `pasteVaried`, a link that has no use for the choice doesn't count.
 */
export const pasteMixed = (plans: ReadonlyArray<Planned>): ReadonlySet<string> => {
  const links = rowsOf(plans);
  const mixed = new Set<string>();
  for (const k of new Set(links.flatMap((c) => Object.keys(c)))) {
    const a = beneathRow(givenOf(speaks(k, links)?.[k]));
    for (const c of links) {
      if (unused(k, c)) continue;
      const b = beneathRow(givenOf(c[k]));
      if (!same(a?.value, b?.value) || a?.source !== b?.source || a?.layer !== b?.layer)
        mixed.add(k);
    }
  }
  return mixed;
};

/**
 * What a link's profile gives a choice beneath the paste's own value: the
 * subtitle languages as every choice about subtitles leaves them, none where
 * they are off; undefined where the link's `choices` have no value for it.
 */
export const profileGives = (key: string, choices: object | undefined): unknown => {
  const row = (choices as { readonly [k: string]: Row | undefined } | undefined)?.[key];
  const r = (key === "subtitles.languages" ? row?.subtitles : undefined) ?? givenOf(row);
  const v = r?.layer === "add" ? r.beneath?.value : r?.value;
  return v === "off" ? [] : v;
};

// Whether a link has no use for the choice: whatever is picked, as a song for subtitles; or while
// it has Arroxy's own value alone, as on a site SponsorBlock doesn't cover. Subtitles that are off
// are a value like any other.
const unused = (key: string, choices: object | undefined) => {
  const row = (choices as { readonly [k: string]: Row | undefined } | undefined)?.[key];
  return (
    row?.inactive?.code === "not_for_kind" ||
    (row?.inactive !== undefined && row.subtitles === undefined && givenOf(row) === undefined)
  );
};
// Why a link has no use for a choice where every link it stands for (`standIns`) has none either:
// they share its kind and its site. Any other reason, as no chapters, is its own item's.
const sharedWhy: ReadonlySet<string | undefined> = new Set(["not_for_kind", "not_covered"]);
const whyUnused = (key: string, choices: object | undefined) =>
  (choices as { readonly [k: string]: Row | undefined } | undefined)?.[key]?.inactive?.code;

// The choices read for the links, each once, with a plan's own where they stand for several links.
const readOnce = (
  plans: ReadonlyArray<Planned>,
  resolved: (plan: Planned) => object | undefined,
): ReadonlyMap<object | undefined, object | undefined> => {
  const read = new Map<object | undefined, object | undefined>();
  for (const q of pastePlans(plans)) {
    const c = resolved(q) ?? q.choices;
    read.set(c, read.has(c) ? q.choices : undefined);
  }
  return read;
};

/**
 * Whether the profiles of the paste's links give a choice different values
 * (`profileGives`), as where their sites have profiles of their own: a pick
 * equal to the first link's is then a change for another. A link that has no
 * use for the choice doesn't count. `resolved` is what
 * a link's task resolved, once its look-up told its library type; else its
 * plan's own choices are read. Links given the same object are told of by one
 * of them: where that one alone has no use for the choice, a plan of theirs says it.
 */
export const pasteVaried = (
  plans: ReadonlyArray<Planned>,
  resolved: (plan: Planned) => object | undefined,
): ((key: string) => boolean) => {
  // Thousands of links are read at the first question, those with the same choices as one, and each
  // choice is judged once: a bar with nothing changed asks none, while Just this once asks several
  // times of every row it draws.
  let links: ReadonlyMap<object | undefined, object | undefined> | undefined;
  const told = new Map<string, boolean>();
  return (key) => {
    const known = told.get(key);
    if (known !== undefined) return known;
    links ??= readOnce(plans, resolved);
    const read = [...links].map(([c, plan]) =>
      plan !== undefined && unused(key, c) && !sharedWhy.has(whyUnused(key, c)) ? plan : c,
    );
    const first = profileGives(key, read[0]);
    const varies = read.some((c) => !unused(key, c) && !same(first, profileGives(key, c)));
    told.set(key, varies);
    return varies;
  };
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
  // Links that share a plan hold the same actions, compared once.
  const groupOf = new Map<Planned["actions"], (typeof groups)[number]>();
  for (const q of taken) {
    let g = groupOf.get(q.actions);
    if (g === undefined) {
      const key = offersOf(q);
      g = groups.find((r) => same(r.key, key));
      if (g === undefined) groups.push((g = { key, plans: [] }));
      groupOf.set(q.actions, g);
    }
    g.plans.push(q);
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
 * A paste's figures, as the core counts them on its look-up add
 * (`AddRecord.paste`), but which links were left out: those are each add's
 * own inputs, which `pasteNotAdded` reads.
 */
export type Figures = Omit<NonNullable<Add["paste"]>, "notAddedInputs">;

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
    ...(fs.every((f) => f.keeps !== undefined && f.keeps === fs[0]!.keeps)
      ? { keeps: fs[0]!.keeps }
      : {}),
  } as Figures;
};

/** How many links the paste holds, those its adds left out too, whether or not the core has sent its figures. */
export const linksOf = (paste: ReadonlyArray<Add>): number =>
  pasteFigures(paste)?.links ?? paste.reduce((n, a) => n + a.spec.inputs.length, 0);

/** How many of the paste's links its adds took, each a row until it is removed; undefined until the core has sent its figures. */
export const linksTaken = (paste: ReadonlyArray<Add>): number | undefined => {
  const f = paste.every((a) => a.paste !== undefined) ? pasteFigures(paste) : undefined;
  return f && f.links - f.notAdded;
};

/** A pasted link the add left out: its number, its link, and the row it repeats, if it does. */
export type NotAdded = {
  readonly n: number;
  readonly link: string;
  /** It leads to the same download as another link: the number of that link's row, when it is this paste's. */
  readonly repeat?: { readonly of?: number };
};

/**
 * The links of the paste its adds left out, as each add's figures name them
 * (`notAddedInputs`), in the order pasted: a repeat (`repeats`) saying which
 * of the paste's links makes its download, when one does, any other one a
 * link no downloader takes. A link is numbered by its place in its add's
 * inputs, as its row is.
 */
export const pasteNotAdded = (paste: ReadonlyArray<Add>): ReadonlyArray<NotAdded> =>
  paste.flatMap((a) =>
    (a.paste?.notAddedInputs ?? []).map((i) => {
      const r = a.repeats.find((p) => p.input === i);
      return {
        n: i + 1,
        link: inputText(a.spec.inputs[i]!),
        ...(r ? { repeat: r.of === undefined ? {} : { of: r.of + 1 } } : {}),
      };
    }),
  );
