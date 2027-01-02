// The choices editor as data: which rows it holds, where each stands, and all
// a row says and offers. Every rule about a row is here, whatever it edits (a
// download, a profile, your defaults, or the answer to a download's question);
// `screens/choices` draws what this returns and decides nothing.
import { type Fit, findIn } from "@arroxy/client/find";
import { offChoice, type OffParts } from "@arroxy/contract/areas";
import { nothingToPick } from "@arroxy/client/choices";
import { type Pins, pinnedFor } from "@arroxy/client/pins";
import { codeKey } from "@arroxy/client/text";
import type { useText } from "../i18n";
import {
  type Below,
  type ChoiceRow,
  type Draft,
  type Here,
  type Key,
  type Kind,
  choiceGroups,
  exactTracks,
  kindOf,
  layerPatch,
  perInput as aboutOneInput,
  shownFor,
  leftOutOfPlans,
  shownWherePlanned,
  subtitleModes,
  withSubtitles,
} from "./choices";
import {
  insideSwitch,
  subtitlesUnder,
  textSwitch,
  whereIn,
  whereRow,
  wheresOf,
  whereSwitches,
  withWhere,
} from "./subtitlesWhere";
import type { EditTarget } from "./editLayer";
import type { RowDefault } from "./makeDefault";
import { sourceText, sourceWord } from "./source";
import { bareWords, buttonWords, choiceName, makesText, valueText } from "./value";

type Text = ReturnType<typeof useText>;
type Inactive = NonNullable<Below["inactive"]>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A choice the download's open question asks, as its row in the editor
 * answers it. `value` is the answer's pick, or the core's suggestion (the
 * prompt's preselection, `suggested`) while none is made; `changed`, whether
 * the pick differs from it. `set` writes the answer, held until Download,
 * never the editor's layer; `undefined` puts the suggestion back. `options`:
 * the values the question offers, where it names more than one. `own`: a
 * profile or your defaults ask it themselves, so it stands on top.
 */
export type Asked = {
  readonly value: unknown;
  readonly suggested: unknown;
  readonly changed: boolean;
  readonly options?: ReadonlyArray<unknown> | undefined;
  readonly own: boolean;
  readonly set: (v: unknown) => void;
};

/** What the editor edits, and what holds around it. */
export type EditorInput = {
  /** The layer's own values. */
  readonly values: Draft;
  /** What the core's off areas own, none of which has a row or stands in a menu. */
  readonly off: OffParts;
  readonly onChange: (v: Draft) => void;
  /** What the layers beneath give each choice (`beneathFrom`). */
  readonly below: Readonly<Record<string, Below>>;
  /**
   * Which layer the rows write: a download's own (the default), a profile's or
   * your defaults'. A value set here takes this layer's colour.
   */
  readonly here?: Here | undefined;
  /** Leads with these in place of the pinned choices, each shown whatever it does; no row then has a pin. */
  readonly lead?: ReadonlyArray<Key> | undefined;
  /**
   * The rows are what an action is about to ask, of the choices it takes: none
   * can ask first or be turned off, and none offers what it takes no choice for.
   */
  readonly acts?: ReadonlySet<Key> | undefined;
  /** The person's pins, and what pins or unpins a choice for good. */
  readonly pins?:
    | {
        readonly pins: Pins;
        readonly pin: (change: {
          readonly choice: Key;
          readonly on: boolean;
          readonly kind: unknown;
        }) => void;
      }
    | undefined;
  /** A pinned choice stands in its section too, where the pinned ones are a page of their own. */
  readonly pinnedStay?: boolean | undefined;
  /** Show the choices about one input, which a profile can't hold. */
  readonly perInput?: boolean | undefined;
  /**
   * The download is one item, so a choice about a list's entries has a row only
   * where someone set one, which says it does nothing here; one that judges an
   * item's parts too has one there, where it is pinned, or where the search finds it.
   */
  readonly oneItem?: boolean | undefined;
  /** Choices that can't change any more, or that another part of the pane holds: no row, found nowhere. */
  readonly skip?: ReadonlySet<Key> | undefined;
  /** The sections the rows stand in, where a place has its own, as Settings' pages do; the editor's otherwise. */
  readonly groups?:
    | ReadonlyArray<{
        readonly id: string;
        readonly name: string;
        /** What the section itself stands under, whose words find its rows with one of their own. */
        readonly under?: string;
        readonly rows: ReadonlyArray<ChoiceRow>;
      }>
    | undefined;
  /** What a person typed to find a choice (`Editor.found`). */
  readonly query?: string | undefined;
  /** The choice a link leads to, whose row shows even where it does nothing now. */
  readonly led?: string | undefined;
  /**
   * The layer as it was last applied, where changes wait for an Apply: the
   * rows `layerPatch(applied, values)` would send say they aren't applied yet,
   * and stay shown while they aren't.
   */
  readonly applied?: Draft | undefined;
  /** A line under a row, by choice, such as which records the layer writes hold another value. */
  readonly notes?: { readonly [K in Key]?: string } | undefined;
  /** The profile beneath, which a row whose value it gives opens. */
  readonly profile?: { readonly key: string; readonly name: string } | undefined;
  /** Opens the editor of another layer at a choice. */
  readonly edit: (target: EditTarget, choice: Key) => void;
  /** A row's Make this your default, where it has one. */
  readonly makeDefault?: ((key: Key) => RowDefault | undefined) | undefined;
  /** A built-in profile's editor: a row whose value is the built-in's offers Follow your defaults. */
  readonly givesWay?: boolean | undefined;
  /** How many downloads the layer reaches, where it isn't one (`"list"`: a list not counted yet). */
  readonly downloads?: number | "list" | undefined;
  /** The choices the download's open question asks that have a row now, each answering it. */
  readonly asked?: { readonly [K in Key]?: Asked } | undefined;
  /** Choices the question asks that have no row now: their layer's row is hidden too, so none shows twice. */
  readonly unasked?: ReadonlySet<Key> | undefined;
  /**
   * Why each choice doesn't act, as the core planned the question's answer so
   * far, in place of what the layer's own plan says.
   */
  readonly inactive?: { readonly [K in Key]?: Inactive } | undefined;
};

/** One value of a row's menu. */
export type Option = {
  readonly value: unknown;
  readonly text: string;
  /** What it makes, or when to pick it. */
  readonly hint?: string | undefined;
  readonly suggested?: boolean | undefined;
};

/** What a row's "…" does. `leaves`: it opens another editor, which takes the focus. */
export type RowAct = {
  readonly code: "undo" | "follow" | "built_in" | "make_default" | "edit";
  readonly text: string;
  readonly hint?: string | undefined;
  readonly leaves?: true;
  readonly run: () => void;
};

/** One choice's row: what it says and what it offers. */
export type Line = {
  readonly key: Key;
  readonly def: ChoiceRow;
  readonly label: string;
  /** What the row reads now, and its words. */
  readonly value: unknown;
  readonly text: string;
  /** The value its control holds as this layer's own (or the answer's); undefined while it reads what lies beneath. */
  readonly picked: unknown;
  /** Nothing picks its value yet: it is to be asked, or differs from link to link. */
  readonly open: boolean;
  /** What applies while this layer sets none: a field's placeholder, a list's ticks. */
  readonly inherited: unknown;
  /** Its colour: the layer its value comes from, or the question's. */
  readonly tone: Kind | "asked";
  /** Where its value comes from: a word or two after its name, none for Automatic, and the whole sentence. */
  readonly tag: string | undefined;
  readonly from: string;
  /** The sentence says more than the row does, so its "…" shows even with nothing to do. */
  readonly says: boolean;
  /** More about its source, said with the sentence. */
  readonly asides: ReadonlyArray<string>;
  readonly acts: ReadonlyArray<RowAct>;
  /** The values of its menu. */
  readonly options: ReadonlyArray<Option>;
  /** The menu's first item, which unsets it here: whose value that gives, and the value. */
  readonly unset:
    | { readonly label: string; readonly tag: string; readonly text?: string; readonly tone: Kind }
    | undefined;
  /** What a person should see without opening anything, under its name. */
  readonly hint: string | undefined;
  /** Set while it does nothing now: why, `inactiveText` in words. */
  readonly inactive: Inactive["code"] | "not_a_list" | undefined;
  readonly inactiveText: string | undefined;
  readonly unapplied: string | undefined;
  readonly note: string | undefined;
  /** Found by a search: its section, and the value it was found by. */
  readonly foundAs: string | undefined;
  /** Found only by forgiving a slip. */
  readonly guessed: Fit["guessed"];
  /** Found by a search: how well it fits. */
  readonly score: number | undefined;
  readonly invalid: Below["invalid"];
  readonly asked: boolean;
  /** Whether it is pinned, and what turns that round; undefined where rows have no pins. */
  readonly pin: { readonly on: boolean; readonly turn: () => void } | undefined;
  /** Writes `v` as this layer's value, or the answer's; `undefined` unsets it. */
  readonly set: (v: unknown) => void;
};

type Asker = "profile" | "defaults" | "other";
const askerOf = (layer: string | undefined): Asker =>
  layer === "defaults" || layer === "type_defaults"
    ? "defaults"
    : layer === "profile"
      ? "profile"
      : "other";

/** The whole editor. */
export type Editor = {
  /**
   * The choices a question asks for their own sake, which stand above all
   * else, and who asks: `both` is a profile and the defaults, each at least
   * one; empty where it asks everything, as one the person opened to choose
   * for themselves does.
   */
  readonly asks: ReadonlyArray<Line>;
  readonly asker: Asker | "both";
  /** The pinned choices, or those the place leads with. */
  readonly lead: ReadonlyArray<Line>;
  /** Every other choice (with `pinnedStay`, every one), by section, in the editor's order. */
  readonly sections: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly lines: ReadonlyArray<Line>;
    /**
     * The rows its heading names while closed: those someone set or whose change waits to be
     * applied, never one that only holds what the file action edited carries.
     */
    readonly telling: ReadonlyArray<Line>;
  }>;
  /** The choices a profile holds values of for other kinds of download, which stand in no section. */
  readonly kept: ReadonlyArray<Line>;
  /**
   * What `query` finds, best first, among every choice here, one that does
   * nothing now included, saying why; undefined while nothing is typed.
   * `guessed`: nothing fits as typed, and these are the closest.
   */
  readonly found: { readonly lines: ReadonlyArray<Line>; readonly guessed: boolean } | undefined;
};

const subtitles: Key = "subtitles.languages";
/** Reasons that say no more than Automatic does. */
const plain: ReadonlySet<string> = new Set(["library_type", "planner_pick", "layer"]);
// The choices about a list's entries that judge an item's own parts too: they act on one item.
const ofParts: ReadonlySet<Key> = new Set<Key>(["filter.media", "filter.size"]);
const ofLists: ReadonlySet<Key> = new Set(
  choiceGroups.flatMap((g) => (g.id === "lists" ? g.rows.map((r) => r.key) : [])),
);
// Those that act on one item only where it is in a list, or its link names one, each with the
// choice the plan holds there alone: a list's folder is named wherever its playlist is made.
const besideList: { readonly [K in Key]?: Key } = {
  itemOrList: "itemOrList",
  "extras.playlist": "extras.playlist",
  "extras.listFiles": "extras.listFiles",
  "names.list": "extras.playlist",
};
const rows = new Map(choiceGroups.flatMap((g) => g.rows.map((r) => [r.key, r] as const)));
// The subtitle switches as one row, in place of the first's (`subtitlesWhere.ts`).
const where = (off: OffParts): ChoiceRow => ({
  key: whereRow,
  control: "select",
  values: wheresOf(off),
});
/** The key of the row that edits a choice: a choice's own, the subtitles' for exact tracks, or where subtitles go for any of their switches. */
export const rowOf = (choice: string): Key =>
  choice === "subtitles.tracks"
    ? subtitles
    : choice === insideSwitch || choice === textSwitch
      ? whereRow
      : (choice as Key);

/** What decides which choices have a row: the part of an editor's input that `rowRules` reads. */
type RowInput = Pick<
  EditorInput,
  | "values"
  | "off"
  | "below"
  | "here"
  | "perInput"
  | "oneItem"
  | "skip"
  | "lead"
  | "led"
  | "applied"
  | "asked"
  | "unasked"
  | "inactive"
> & { readonly pins?: { readonly pins: Pins } | undefined };

/**
 * Which choices have a row where a layer is edited, and why one that has does
 * nothing now: one rule for every place that shows them, so a pinned choice
 * never stands in one and is missing in another.
 */
const rowRules = (x: Text, input: RowInput) => {
  const { values, below, here = "download", asked, unasked, skip } = input;
  const pending = input.applied && layerPatch(input.applied, values);
  // The switches stand for themselves where the plan or the question has one of them alone.
  const apart =
    input.lead?.includes(insideSwitch) === true ||
    below[insideSwitch] !== undefined ||
    asked?.[insideSwitch] !== undefined ||
    typeof asked?.[whereRow]?.value === "boolean";
  const isWhereRow = (k: Key) => k === whereRow && !apart;
  // The choices a row writes.
  const writes = (k: Key): ReadonlyArray<Key> => (isWhereRow(k) ? whereSwitches : [k]);
  const rowDef = (k: Key): ChoiceRow | undefined =>
    isWhereRow(k) ? where(input.off) : rows.get(k);
  const waits = (k: Key) => pending !== undefined && writes(k).some((w) => w in pending);
  const inactiveOf = (k: Key) => (input.inactive ? input.inactive[k] : below[k]?.inactive);

  // What lies beneath a row: for the subtitles, what every choice about them comes to there.
  const beneath = (k: Key): Below | undefined => {
    const b = below[k];
    const s = k === subtitles && !b?.mixed ? b?.subtitles : undefined;
    return s === undefined ? b : { ...b, ...(s.here ? (s.beneath ?? s) : s) };
  };
  const own = (k: Key): unknown => {
    if (isWhereRow(k)) {
      const w = whereIn(values, below[k]?.where);
      return w === "inherit" ? undefined : w;
    }
    const v =
      values[k] ?? (k === subtitles && values["subtitles.tracks"] ? exactTracks : undefined);
    return v === "inherit" ? undefined : v;
  };
  const gaveWay = (k: Key) => writes(k).some((w) => values[w] === "inherit");
  // What the row reads as this layer's: for the subtitles, what the core says comes of the pick,
  // or the pick itself until the core has read it.
  const ownNow = (k: Key): unknown => {
    const v = own(k);
    if (k !== subtitles || v === undefined || v === "ask") return v;
    const s = below[k]?.subtitles;
    const read = s !== undefined && s.here && (v === exactTracks || same(v, s.read));
    return read ? s.value : same(v, []) ? "off" : v;
  };
  const valueOf = (k: Key) => (asked?.[k] ? asked[k].value : (ownNow(k) ?? beneath(k)?.value));
  const kind =
    below["kind"]?.mixed && own("kind") === undefined ? undefined : (valueOf("kind") ?? "video");

  const pinned = [...new Set(pinnedFor(kind, input.pins?.pins).map((k) => (apart ? k : rowOf(k))))];
  // Whether a layer beneath sets it, rather than Arroxy.
  const someones = (k: Key) => {
    const b = below[k];
    return b !== undefined && b.source !== "automatic" && !b.mixed;
  };
  const setHere = (k: Key) =>
    writes(k).some((w) => values[w] !== undefined) || own(k) !== undefined;
  // The Subtitles row alone says that none come, and turns them on.
  const noSubtitles =
    !below[subtitles]?.mixed &&
    below[whereRow]?.inactive?.code !== "not_for_kind" &&
    (ownNow(subtitles) === "off" || below[subtitles]?.subtitles?.value === "off");
  // Your defaults, and a profile of no one kind, reach downloads of every kind, while the core
  // plans them over a sample of one: none of their choices is for another kind.
  const makes = own("kind") ?? (below["kind"]?.source === "built_in" ? valueOf("kind") : undefined);
  const everyKind =
    here === "defaults" ||
    (here === "profile" && (makes === undefined || makes === "ask" || makes === "as_served"));
  // The subtitles' row is how they are turned on, so off is no reason against it: only a kind without them is.
  const idle = (k: Key) => {
    const why = inactiveOf(k);
    return why?.code === "not_for_kind"
      ? everyKind
        ? undefined
        : why
      : k === subtitles
        ? undefined
        : why;
  };
  // A profile's values for other kinds of download, which act once it makes one of those.
  const keeps = (k: Key) => here === "profile" && idle(k)?.code === "not_for_kind";
  // Nothing here is a list, so it does nothing. A plan the core refused holds nothing to tell by.
  const planned = Object.keys(below).length > 0;
  const aboutLists = (k: Key) => {
    if (input.oneItem !== true) return false;
    const tells = besideList[k];
    return tells === undefined
      ? ofLists.has(k) && !ofParts.has(k)
      : planned && below[tells] === undefined;
  };
  // What only picks among what a site serves, which the plan of an action on a
  // file leaves out.  Any other plan holds a resolution, and leaves out exact
  // formats nobody picked, whose row still shows there.
  const onAFile = planned && below["quality.height"] === undefined;
  const picksNothing = (k: Key) =>
    onAFile && k.startsWith("quality.") && below[k] === undefined && !setHere(k);
  const canShow = (d: ChoiceRow) =>
    !(d.key === insideSwitch && !apart) &&
    d.key !== textSwitch &&
    !(isWhereRow(d.key) && noSubtitles && !asked?.[d.key]) &&
    !input.off.choices.has(d.key) &&
    !(
      nothingToPick(input.off, d.key) &&
      !setHere(d.key) &&
      !waits(d.key) &&
      !someones(d.key) &&
      below[d.key]?.askedBy === undefined &&
      asked?.[d.key]?.own !== true
    ) &&
    // A choice of a feature this core doesn't ship has no row: the core says it isn't offered.
    below[d.key]?.reason?.code !== "not_built" &&
    !skip?.has(d.key) &&
    (input.perInput === true || !aboutOneInput(d.key));
  // A row shows where the question asks it now or a link leads to it; else where this layer sets it or waits to; else
  // where it acts, or someone set a value that doesn't, which acts again for another download;
  // never under a choice that leaves it nothing to do (`shownWhen`).
  const shows = (d: ChoiceRow) => {
    const k = d.key;
    if (!canShow(d)) return false;
    if (asked?.[k]) return true;
    if (unasked?.has(k)) return false;
    if (input.led !== undefined && rowOf(input.led) === k) return true;
    if (keeps(k)) return false;
    if (setHere(k) || waits(k)) return true;
    if (isWhereRow(k) && planned && below[k] === undefined) return false;
    if (
      idle(k) !== undefined ||
      aboutLists(k) ||
      (input.oneItem && ofParts.has(k) && !pinned.includes(k))
    )
      return someones(k) && shownFor(d, valueOf);
    if (picksNothing(k)) return false;
    return shownWherePlanned(k) ? below[k] !== undefined : shownFor(d, valueOf);
  };
  const inactiveText = (k: Key) => {
    const why = idle(k);
    const needs = (why?.params as { readonly choice?: string } | undefined)?.choice as Key;
    // A place subtitles go is a value of the one row, by whose words the reason names it.
    if (why?.code === "needs_choice" && !apart && whereSwitches.includes(needs))
      return x.t(codeKey("inactive", "needs_choice"), {
        choice: valueText(bareWords(x), whereRow, needs === insideSwitch ? "inside" : "files"),
      });
    return why ? x.code("inactive", why) : aboutLists(k) ? x.t("choices.listsOnly") : undefined;
  };
  return {
    rowDef,
    isWhereRow,
    // Subtitles are off, so nothing but the Subtitles row speaks of where they go.
    unplaced: noSubtitles && !apart,
    apart,
    waits,
    beneath,
    own,
    gaveWay,
    ownNow,
    kind,
    pinned,
    idle,
    keeps,
    aboutLists,
    picksNothing,
    canShow,
    shows,
    inactiveText,
  };
};

/** A row's name: the one over the three switches of where subtitles go has its own. */
export const rowName = (x: Text, k: Key) =>
  k === whereRow ? x.t("choices.whereSubtitlesGo") : choiceName(x, k);

/**
 * The pinned choices as an editor of the same layer leads with them, then
 * those of `also` that aren't among them and have a row there at all; each
 * with why it does nothing now, if it does.
 */
export const pinnedRows = (
  x: Text,
  input: RowInput,
  also: ReadonlyArray<Key> = [],
): ReadonlyArray<{ readonly def: ChoiceRow; readonly inactiveText: string | undefined }> => {
  const { rowDef, pinned, canShow, shows, inactiveText } = rowRules(x, input);
  return [...new Set([...pinned, ...also])].flatMap((k) => {
    const def = rowDef(k);
    return def !== undefined && (also.includes(k) ? canShow(def) : shows(def))
      ? [{ def, inactiveText: inactiveText(k) }]
      : [];
  });
};

/** The rows an editor holds, and all each says. */
export const editorOf = (x: Text, input: EditorInput): Editor => {
  const { values, below, here = "download", asked, unasked } = input;
  const {
    rowDef,
    isWhereRow,
    unplaced,
    apart,
    waits,
    beneath,
    own,
    gaveWay,
    ownNow,
    kind,
    pinned,
    idle,
    keeps,
    aboutLists,
    picksNothing,
    canShow,
    shows,
    inactiveText,
  } = rowRules(x, input);
  const label = (k: Key) => (isWhereRow(k) ? rowName(x, k) : choiceName(x, k));
  const pinOf = (k: Key): Line["pin"] => {
    const { pins } = input;
    if (pins === undefined || input.lead !== undefined) return undefined;
    const on = pinned.includes(k);
    return { on, turn: () => pins.pin({ choice: k, on: !on, kind }) };
  };

  const write = (patch: Readonly<Record<string, unknown>>) =>
    input.onChange(
      Object.fromEntries(
        Object.entries({ ...values, ...patch }).filter(([, v]) => v !== undefined),
      ) as Draft,
    );
  const wordsOf = (k: Key, v: unknown): string => {
    if (k === subtitles && (v === "off" || same(v, []))) return x.t("code.choice.off");
    if (k === subtitles && v === exactTracks) return x.t("choices.exactTracks");
    if (k === "filter.tab" && same(v, ["videos"])) return x.t("choices.videosOnly");
    return valueText(bareWords(x), k, v);
  };
  // A filter with no value keeps everything; any other choice is Arroxy's to pick.
  const unsetText = (d: ChoiceRow) =>
    d.key.startsWith("filter.") ? x.t("choices.any") : x.t("choices.automatic");
  const option = (d: ChoiceRow, v: unknown, suggested?: unknown): Option => ({
    value: v,
    text: v === "ask" ? valueText(x, d.key, "ask") : wordsOf(d.key, v),
    hint:
      makesText(x, d.key, v) ??
      // The catalog has no hint for either, and `exactTracks` is no value `valueText` can word.
      (v === "ask" || v === exactTracks || isWhereRow(d.key)
        ? undefined
        : buttonWords(x, d.key, v).hint || undefined),
    suggested: suggested !== undefined && same(v, suggested),
  });
  const optionsOf = (
    d: ChoiceRow,
    offered: ReadonlyArray<unknown>,
    ...more: ReadonlyArray<unknown>
  ) => [
    ...offered,
    ...more.filter(
      (v, i) =>
        v !== undefined &&
        v !== "ask" &&
        !offered.some((o) => same(o, v)) &&
        more.findIndex((w) => same(w, v)) === i,
    ),
  ];
  const valuesOf = (d: ChoiceRow) => d.values.filter((v) => !offChoice(input.off, d.key, v));
  const offeredOf = (d: ChoiceRow): ReadonlyArray<unknown> =>
    d.key === subtitles
      ? subtitleModes(input.acts ? "subtitles" : kind)
      : input.acts?.has(insideSwitch) === false && isWhereRow(d.key)
        ? valuesOf(d).filter((v) => v === "files" || v === "transcripts")
        : valuesOf(d);
  // What every row says, whatever it writes.
  const common = (d: ChoiceRow) => {
    const inactive = idle(d.key);
    return {
      key: d.key,
      def: d,
      label: label(d.key),
      hint: x.t(`choices.rowHint.${d.key}`, { defaultValue: "" }) || undefined,
      inactive: inactive?.code ?? (aboutLists(d.key) ? ("not_a_list" as const) : undefined),
      inactiveText: inactiveText(d.key),
      note: input.notes?.[d.key],
      invalid: below[d.key]?.invalid,
      foundAs: undefined,
      guessed: undefined,
      score: undefined,
      pin: pinOf(d.key),
    };
  };

  // The word or two after a row's name: for a value set here, and for one that comes from `b`.
  const hereTag =
    here === "defaults"
      ? x.t("choices.source.defaults")
      : here === "profile"
        ? x.t("choices.tag.profile")
        : x.t((input.downloads ?? 1) === 1 ? "choices.tag.download" : "choices.tag.downloads");
  const tagOf = (tone: Kind, b: Below | undefined) =>
    tone === "automatic" || b === undefined
      ? undefined
      : tone === "profile"
        ? x.t("choices.legend.profile")
        : sourceWord(x, b);

  const layerLine = (d: ChoiceRow): Line => {
    const k = d.key;
    const b = beneath(k);
    const mine = ownNow(k);
    const isSet = own(k) !== undefined;
    const follows = gaveWay(k);
    // Subtitles this layer's own switches turn on or off, with no languages of its own to unset.
    const bySwitch = k === subtitles && !isSet && below[k]?.subtitles?.here === true && !b?.mixed;
    const tone: Kind = kindOf(isSet || bySwitch, here, b);
    const now = isSet ? mine : b?.mixed ? undefined : b?.value;
    const given = b === undefined || b.mixed ? undefined : b.value;
    const set = (v: unknown) =>
      k === subtitles
        ? input.onChange(
            withSubtitles(values, v, {
              where: apart ? undefined : own(whereRow),
              under: below[k]?.subtitles?.here ? subtitlesUnder(below) : undefined,
            }),
          )
        : isWhereRow(k)
          ? input.onChange(withWhere(values, v))
          : write({ [k]: v });

    const beneathTone = kindOf(false, here, b);
    const from = bySwitch
      ? x.t("choices.bySwitches")
      : follows
        ? given !== undefined && b?.source !== "automatic"
          ? x.t("choices.followsDefaultsValue", { value: wordsOf(k, given) })
          : x.t("choices.followsDefaults")
        : k === subtitles && isSet && given !== undefined
          ? x.t("choices.overrides", { source: sourceWord(x, b!), value: wordsOf(k, given) })
          : sourceText(x, k, isSet, b);
    const tag = follows
      ? x.t("choices.source.defaults")
      : isSet || bySwitch
        ? hereTag
        : tagOf(tone, b);

    // Where subtitles go, saved alone, would turn them on in defaults that have them off.
    const makes = isWhereRow(k) ? undefined : input.makeDefault?.(k);
    // The value Make this your default writes, named where it is short and says something
    // without the row's name: not a list, a switch, or "any".
    const after = makes?.after;
    const named =
      typeof after === "number" ||
      (typeof after === "string" && !["accepted", "any", "all"].includes(after))
        ? wordsOf(k, after)
        : "";
    // The download's profile sets this row too, so your defaults can't change what it reads.
    const profileSets =
      here === "download" && isSet && b?.layer === "profile" && input.profile !== undefined;
    const acts: ReadonlyArray<RowAct> = [
      ...(isSet
        ? [
            {
              code: "undo" as const,
              text: x.t(b?.source === "built_in" ? "choices.backToBuiltIn" : "choices.undoThis"),
              run: () => set(undefined),
            },
          ]
        : // Off by this layer's switches, which have no row of their own to take it back.
          bySwitch && unplaced
          ? [
              {
                code: "undo" as const,
                text: x.t("choices.undoThis"),
                run: () => input.onChange(withWhere(values, undefined)),
              },
            ]
          : []),
      ...(follows
        ? [
            {
              code: "built_in" as const,
              text: x.t("choices.backToBuiltIn"),
              hint: x.t("choices.backToBuiltInHint"),
              run: () => set(undefined),
            },
          ]
        : []),
      ...(input.givesWay && !follows && b?.source === "built_in" && !b.mixed
        ? [
            {
              code: "follow" as const,
              text: x.t("choices.useMyDefault"),
              hint: x.t("choices.useMyDefaultHint"),
              run: () => set("inherit"),
            },
          ]
        : []),
      ...(makes
        ? [
            {
              code: "make_default" as const,
              text:
                named !== "" && named.length <= 16
                  ? x.t("choices.makeValueDefault", { value: named })
                  : x.t("choices.makeDefault"),
              hint: x.t("choices.makeDefaultHint"),
              run: makes.run,
            },
          ]
        : []),
      ...(isSet || follows || bySwitch || b === undefined || b.mixed
        ? []
        : b.layer === "defaults" || b.layer === "type_defaults"
          ? [
              {
                code: "edit" as const,
                text: x.t("choices.editDefaults"),
                leaves: true as const,
                run: () => input.edit("defaults", k),
              },
            ]
          : b.layer === "profile" && input.profile
            ? [
                {
                  code: "edit" as const,
                  text: x.t("choices.editProfile", { name: b.name }),
                  leaves: true as const,
                  run: () => input.edit({ profile: input.profile!.key }, k),
                },
              ]
            : []),
    ];
    const canUnset = b === undefined || b.mixed || given === undefined;
    return {
      ...common(d),
      value: now,
      text:
        !isSet && b?.mixed
          ? x.t("choices.mixed")
          : now === undefined
            ? unsetText(d)
            : wordsOf(k, now),
      picked: isSet ? mine : undefined,
      open: now === "ask" || (!isSet && b?.mixed === true),
      inherited: given,
      tone: follows ? "defaults" : tone,
      tag,
      from,
      says:
        bySwitch ||
        (tone === "automatic" && !follows && b?.reason !== undefined && !plain.has(b.reason.code)),
      asides: [
        ...(makes?.stays ? [x.t(`choices.stays.${makes.stays}`, { defaultValue: "" })] : []),
        ...(profileSets ? [x.t("choices.profileSetsRow", { profile: input.profile!.name })] : []),
      ].filter(Boolean),
      acts,
      options: [...optionsOf(d, offeredOf(d), own(k)), ...(input.acts ? [] : ["ask"])].map((v) =>
        option(d, v),
      ),
      unset: {
        label: canUnset
          ? b?.mixed
            ? x.t("choices.mixed")
            : x.t("choices.automatic")
          : x.t("choices.use", { source: sourceWord(x, b), value: wordsOf(k, given) }),
        tag:
          b?.mixed || b === undefined
            ? x.t(b?.mixed ? "choices.mixed" : "choices.automatic")
            : sourceWord(x, b),
        ...(canUnset ? {} : { text: wordsOf(k, given) }),
        tone: beneathTone,
      },
      unapplied: waits(k) ? x.t("choices.unapplied", { source: from }) : undefined,
      asked: false,
      set,
    };
  };

  // An answer gives a value and writes no layer, so it has no Automatic, no Ask and nothing to
  // save. It reads as any row does: whose value the suggestion is, or this download's once the
  // person picks another.
  const askedLine = (d: ChoiceRow, a: Asked): Line => {
    const k = d.key;
    const b = beneath(k);
    const theirs = b !== undefined && !b.mixed && same(b.value, a.suggested) ? b : undefined;
    const tone = kindOf(a.changed, here, theirs);
    return {
      ...common(d),
      value: a.value,
      text: a.value === undefined ? unsetText(d) : wordsOf(k, a.value),
      picked: a.value,
      open: false,
      inherited: a.suggested,
      tone: a.own && !a.changed ? "asked" : tone,
      tag: a.changed ? hereTag : tagOf(tone, theirs),
      from: a.changed
        ? x.t("choices.asked.changed", { value: wordsOf(k, a.suggested) })
        : theirs === undefined
          ? ""
          : sourceText(x, k, false, theirs),
      says: false,
      asides: [x.t("choices.asked.hint")],
      acts: a.changed
        ? [{ code: "undo", text: x.t("choices.backToSuggestion"), run: () => a.set(undefined) }]
        : [],
      options: optionsOf(
        d,
        k === subtitles ? offeredOf(d) : (a.options ?? valuesOf(d)),
        a.value,
        a.suggested,
      )
        .filter((v) => v !== "ask")
        .map((v) => option(d, v, a.suggested)),
      unset: undefined,
      unapplied: undefined,
      asked: true,
      set: a.set,
    };
  };
  // Holds only what the file action edited carries itself.
  const carried = (l: Line) => below[l.key]?.layer === "action" && l.picked === undefined;
  const line = (d: ChoiceRow): Line =>
    asked?.[d.key] ? askedLine(d, asked[d.key]!) : layerLine(d);

  const defs = [...rows.keys()].map((k) => rowDef(k)!);
  const asks = defs.filter((d) => asked?.[d.key]?.own && shows(d)).map(line);
  const onTop = new Set(asks.map((l) => l.key));
  const lead = (input.lead ?? pinned).flatMap((k) => {
    const d = rowDef(k);
    return d !== undefined && !onTop.has(k) && (input.lead ? canShow(d) : shows(d))
      ? [line(d)]
      : [];
  });
  const askers = new Set(asks.map((l) => askerOf(below[l.key]?.askedBy)));
  const leads = new Set([...onTop, ...lead.map((l) => l.key)]);
  const groups: NonNullable<EditorInput["groups"]> = (
    input.groups ?? choiceGroups.map((g) => ({ ...g, name: x.t(`choices.group.${g.id}`) }))
  ).map((g) => ({ ...g, rows: g.rows.map((r) => rowDef(r.key) ?? r) }));
  const sections = groups.flatMap((g) => {
    const lines = g.rows
      .filter((d) => (input.pinnedStay === true || !leads.has(d.key)) && shows(d))
      .map(line);
    if (!lines.length) return [];
    const telling = lines.filter(
      (l) =>
        // The Subtitles row above says what its switches come to.
        !(whereSwitches.includes(l.key) && leads.has(subtitles)) &&
        (l.unapplied !== undefined || (l.tone !== "automatic" && !carried(l))),
    );
    return [
      {
        id: g.id,
        name: g.name,
        lines,
        telling,
      },
    ];
  });
  // The words a row is found by beside its name: the subtitles' too where, off, they have no
  // row that says where they go, and that row's by the names of the switches it stands for.
  const alsoOf = (k: Key): string =>
    [
      k,
      ...(isWhereRow(k) || (k === subtitles && unplaced)
        ? whereSwitches.filter((w) => !input.off.choices.has(w))
        : []),
    ]
      .flatMap((w) => [
        x.t(codeKey("value", `ChoiceAlso.${w}`), { defaultValue: "" }),
        ...(w === k && !isWhereRow(k) ? [] : [choiceName(x, w)]),
      ])
      .join(" ");
  const query = input.query?.trim() ?? "";
  const hits =
    query === ""
      ? undefined
      : findIn(
          query,
          groups.flatMap((g) =>
            g.rows
              // A choice the question asks and that has no row now isn't this layer's to set.
              .filter(
                (d) =>
                  shows(d) ||
                  (canShow(d) &&
                    !unasked?.has(d.key) &&
                    !leftOutOfPlans(d.key) &&
                    !picksNothing(d.key)),
              )
              .map((d) => ({ d, section: g.name, under: g.under })),
          ),
          ({ d, section, under }) => ({
            name: label(d.key),
            section: under === undefined ? section : `${under} ${section}`,
            also: alsoOf(d.key),
            values: valuesOf(d).map((v) =>
              valueText(bareWords(x), d.key, d.control === "several" ? [v] : v),
            ),
          }),
        );
  return {
    asks,
    asker:
      askers.size === 0 || askers.has("other")
        ? "other"
        : askers.size === 2
          ? "both"
          : [...askers][0]!,
    lead,
    sections,
    kept: defs
      .filter((d) => keeps(d.key) && own(d.key) !== undefined && canShow(d) && !shows(d))
      .map(line),
    found: hits && {
      guessed: hits[0]?.guessed !== undefined,
      lines: hits.map(({ row: { d, section }, value, guessed, score }) => ({
        ...line(d),
        guessed,
        score,
        foundAs:
          value !== undefined
            ? x.t("choices.search.foundBy", { section, value })
            : section === label(d.key)
              ? undefined
              : section,
      })),
    },
  };
};
