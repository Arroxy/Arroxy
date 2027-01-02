// Files that go to the trash, of things of the Library, of results or of torrents: which go
// is the person's to say, never the agent's.  Where the host shows forms, the
// adapter puts it to them, whatever yes the agent wrote.  Of the Library's
// things it asks the core afresh what would go and what stays (contract
// `TrashQuestion`), and sends the yes the core offered; of the others it names
// them, and removes just those.  Elsewhere the agent is told to ask, and its
// word has to be taken.

import { forgetsIn, forgetsText, forgetsWhat } from "@arroxy/client/forgets";
import { codeKey } from "@arroxy/client/text";
import { english } from "./core.ts";
import { pageWords } from "./pageWords.ts";
import type { Ask, Response } from "./wait.ts";

type Obj = { readonly [k: string]: unknown };
interface State {
  /** The removals a yes sends: `move`, and `all` with what is of unknown origin; and the reports of what the core refused before anyone was asked. */
  readonly trash: { readonly move: Obj; readonly all: Obj; readonly refused: ReadonlyArray<Obj> };
}
interface Going {
  readonly files: number;
  readonly notFound: number;
  readonly things: number;
}
interface Question extends Going {
  readonly unknown?: Going;
  readonly stays: ReadonlyArray<{ readonly title: string; readonly why: string }>;
  readonly staying: number;
}

/** How many of what stays the form names; the rest are counted. */
const SHOWN = 10;

const itemsOf = (payload: Obj) =>
  (Array.isArray(payload["batch"]) ? payload["batch"] : []) as ReadonlyArray<Obj>;
const refOf = (i: Obj) => (i?.["ref"] ?? {}) as Obj;
/** What loses its files as it is removed: a result always, a torrent where the removal says so. */
type Losing = "result" | "torrent";
const losing = (i: Obj): Losing | undefined => {
  const of = refOf(i)["_tag"];
  return of === "result" || (of === "torrent" && i["files"] === "trash") ? of : undefined;
};
const isThing = (i: Obj) => refOf(i)["_tag"] === "item";

/** What a form names of the records asked about: the first titles, and how many there are. */
interface Named {
  readonly titles: ReadonlyArray<string>;
  readonly count: number;
}
type Find = (payload: Obj) => Promise<Obj>;
interface Row {
  readonly ref: Obj;
  readonly revision: string;
  readonly fields: Obj;
}
const rowsOf = (page: Obj) => (page["projected"] ?? []) as ReadonlyArray<Row>;
const titleOf = (r: Row) => String(r.fields["message"] ?? "");

/** The Library's things `asking` is about, by title; undefined where the core won't say, since the form says all else without. */
export const thingsNamed = async (asking: Obj, find: Find): Promise<Named | undefined> => {
  const ids = itemsOf(asking).map((i) => ({ site: refOf(i)["site"], id: refOf(i)["id"] }));
  try {
    const page = await find({
      of: { _tag: "item", where: { ids } },
      fields: ["message"],
      page: { limit: SHOWN },
    });
    return { titles: rowsOf(page).map(titleOf), count: ids.length };
  } catch {
    return undefined;
  }
};

/** How many results or torrents one call may remove where the person is asked: the form's answer carries each. */
export const MOST = 500;
/**
 * The results `payload` removes, or the torrents whose files it does, read now, and the removal of just those, each
 * as it was read: a set picked by a filter may hold more by the time it is
 * sent, and a file put back since is no file they were asked about.  `named`:
 * those to ask about; undefined where none has files to lose.  Undefined for a
 * removal of other records; "mixed" for one of both; "many" past `MOST`.  A
 * `find` that fails is thrown, so nothing goes unsaid.
 */
export const resultsAsked = async (
  payload: Obj,
  find: Find,
): Promise<
  | { readonly of: Losing; readonly named: Named | undefined; readonly payload: Obj }
  | "mixed"
  | "many"
  | undefined
> => {
  const items = itemsOf(payload);
  const results = items.filter((i) => losing(i) !== undefined);
  const of = results[0] && losing(results[0]);
  if (of === undefined) return undefined;
  if (results.length < items.length || results.some((i) => losing(i) !== of)) return "mixed";
  const how = of === "torrent" ? { files: "trash" } : {};
  const single = results.filter((i) => refOf(i)["where"] === undefined);
  const sets = [
    ...(single.length === 0 ? [] : [{ ids: single.map((i) => refOf(i)["id"]) }]),
    ...results.flatMap((i) => (refOf(i)["where"] === undefined ? [] : [refOf(i)["where"] as Obj])),
  ];
  const read = new Map(single.map((i) => [refOf(i)["id"], i["revision"]]));
  // Those with something to ask about: one removed already has no files left.
  const there = new Map<unknown, Row>();
  for (const where of sets) {
    let after: unknown;
    do {
      const page = await find({
        of: { _tag: of, where },
        fields: ["message", "state"],
        page: { limit: 100, ...(after === undefined ? {} : { after }) },
      });
      for (const r of rowsOf(page))
        if (r.fields["state"] !== "deleted") there.set(r.ref["id"], r);
        else if (read.has(r.ref["id"])) read.set(r.ref["id"], read.get(r.ref["id"]) ?? r.revision);
      after = page["next"];
      if (there.size > MOST) return "many";
    } while (after !== undefined);
  }
  const rows = [...there.values()];
  return {
    of,
    named:
      rows.length === 0
        ? undefined
        : { titles: rows.slice(0, SHOWN).map(titleOf), count: rows.length },
    payload: {
      ...payload,
      batch: [
        ...rows.map((r) => ({
          ref: r.ref,
          revision: read.get(r.ref["id"]) ?? r.revision,
          ...how,
        })),
        // One named that is removed already, or that the core doesn't know: it says so.
        ...single.flatMap((i) => {
          const id = refOf(i)["id"];
          const revision = read.get(id);
          if (there.has(id)) return [];
          return [{ ref: i["ref"], ...(revision === undefined ? {} : { revision }), ...how }];
        }),
      ],
    },
  };
};
const listed = ({ titles, count }: Named): ReadonlyArray<string> => [
  ...titles.map((t) => pageWords(t, "one without a title")),
  ...(titles.length > 0 && count > titles.length ? [`and ${count - titles.length} more`] : []),
];

/** The line that says what goes for good, as `report`, a removal's dry run, counts it; none for nothing. */
export const goesForGood = (report: Obj): ReadonlyArray<string> => {
  const line = forgetsText(english, "en", forgetsIn(report));
  return line === undefined ? [] : [line];
};

const called: { readonly [K in Losing]: readonly [one: string, many: string] } = {
  result: ["download", "downloads"],
  torrent: ["torrent", "torrents"],
};
/** The form that asks whether the files of `named`, what `payload` removes, go to the trash; `report` is its dry run's, where the core makes texts. */
export const resultsForm = ({
  of: kind,
  named: of,
  payload,
  report,
}: {
  readonly of: Losing;
  readonly named: Named;
  readonly payload: Obj;
  readonly report: Obj;
}): readonly [form: Ask["form"], state: State & Obj] => [
  {
    message: [
      of.count === 1
        ? `Move this ${called[kind][0]}'s files to the trash?`
        : `Move the files of these ${of.count} ${called[kind][1]} to the trash?`,
      ...listed(of),
      ...goesForGood(report),
    ].join("\n"),
    requestedSchema: choice([{ const: "move", title: "Move to the trash" }]),
  },
  { trash: { move: payload, all: payload, refused: [] } },
];

/**
 * The dry run that asks the core about what `payload`, a removal, moves to
 * the trash, without any yes of the agent's; undefined for one of other
 * records, or a dry run itself.  `mixed`: it removes other records too.
 */
export const trashAsked = (payload: Obj): Obj | "mixed" | undefined => {
  const items = itemsOf(payload);
  const things = items.filter(isThing);
  if (things.length === 0 || payload["dryRun"] === true) return undefined;
  if (things.length < items.length) return "mixed";
  return {
    batch: things.map(({ ref, revision }) => ({
      ref,
      ...(revision === undefined ? {} : { revision }),
    })),
    dryRun: true,
  };
};

const choice = (yeses: ReadonlyArray<{ readonly const: string; readonly title: string }>) => ({
  type: "object",
  properties: {
    trash: {
      type: "string",
      title: "The files",
      oneOf: [{ const: "keep", title: "Keep them" }, ...yeses],
    },
  },
  required: ["trash"],
});
const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);
/** Why a thing stays, in the command line's words. */
const whyOf = (code: string) =>
  english(codeKey("cli", `tree.trashWhy.${code}`), { defaultValue: code });

/**
 * The form that puts what the dry run `report` found to the person, and what
 * comes back with their answer; undefined where nothing of it can go.
 */
export const trashForm = (
  report: Obj,
  of: Named | undefined,
): readonly [form: Ask["form"], state: State & Obj] | undefined => {
  const all = report["results"] as ReadonlyArray<Obj>;
  const results = all.filter((r) => r["trash"] !== undefined);
  const refused = all.filter((r) => r["trash"] === undefined);
  const asked = results.map((r) => r["trash"] as Question);
  const sum = (of: (q: Question) => number | undefined) =>
    asked.reduce((n, q) => n + (of(q) ?? 0), 0);
  const gone = sum((q) => q.notFound);
  const go = sum((q) => q.files) - gone;
  const older = sum((q) => q.unknown && q.unknown.files - q.unknown.notFound);
  const unknown = sum((q) => q.unknown?.things);
  // Also with none it counts: those then have files that go only for good, which its yes has the core offer.
  const hasOlder = asked.some((q) => q.unknown !== undefined);
  if (go + gone === 0 && !hasOlder) return undefined;
  const stays = asked.flatMap((q) => q.stays);
  const olderTake = forgetsWhat(english, "en", forgetsIn(report, "unknownToo"));
  const left = sum((q) => q.staying) - Math.min(SHOWN, stays.length);
  const batch = (code: string) =>
    results.flatMap((r) => {
      const by = (c: string) =>
        (r["actions"] as ReadonlyArray<Obj> | undefined)?.find((a) => a["code"] === c);
      const a = by(code) ?? by("trash_listed");
      return a === undefined ? [] : itemsOf(a["call"] as Obj);
    });
  return [
    {
      message: [
        go + gone > 0
          ? `Move ${files(go)} to the trash? What goes leaves the Library too.`
          : "Move to the trash what Arroxy can't tell whether you added yourself?",
        ...(of === undefined ? [] : listed(of).map((t) => `Asked for: ${t}`)),
        ...(refused.length > 0
          ? [`${refused.length} of what was asked for changed meanwhile or isn't there, and stays.`]
          : []),
        ...(gone > 0 ? [`${files(gone)} can't be found any more.`] : []),
        ...goesForGood(report),
        ...stays
          .slice(0, SHOWN)
          .map((s) => `Stays: ${pageWords(s.title, "one without a title")} (${whyOf(s.why)})`),
        ...(left > 0 ? [`and ${left} more that stay`] : []),
        ...(hasOlder
          ? [
              unknown === 0
                ? "Some older things were here before Arroxy kept track of what you added yourself. They stay unless you say so."
                : `${unknown === 1 ? "1 older thing was" : `${unknown} older things were`} here before Arroxy kept track of what you added yourself, with ${files(older)}. They stay unless you say so.`,
            ]
          : []),
        ...(olderTake === undefined
          ? []
          : [`Also deleted for good if the older ones go: ${olderTake}.`]),
      ].join("\n"),
      requestedSchema: choice([
        ...(go + gone > 0 ? [{ const: "move", title: "Move to the trash" }] : []),
        ...(hasOlder ? [{ const: "all", title: "Move to the trash, the older ones too" }] : []),
      ]),
    },
    {
      trash: {
        move: { batch: batch("trash_listed") },
        all: { batch: batch("trash_unknown_too") },
        refused,
      },
    },
  ];
};

/** The removal the person's answer to either form sends, and the reports to say beside its own; "kept" for anything but a yes, undefined when `state` is another form's. */
export const answeredTrash = (
  state: unknown,
  r: Response,
): { readonly payload: Obj; readonly refused: ReadonlyArray<Obj> } | "kept" | undefined => {
  const s = (state as Partial<State> | undefined)?.trash;
  if (s === undefined) return undefined;
  const said = r.action === "accept" ? r.content?.["trash"] : undefined;
  return said === "move" || said === "all" ? { payload: s[said], refused: s.refused } : "kept";
};
