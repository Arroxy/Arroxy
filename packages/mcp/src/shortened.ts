// The answer of a call that has taken effect, or was refused, made to fit one
// result.  Such an answer can't be asked for again, and thousands of records
// make it hundreds of thousands of characters, so it is told short rather
// than refused as too big, which would have the agent send the write again.
//
// What an agent acts on is there whole or not at all: a part of an action's
// call or of a set named by its ids would read as the whole one, and an Undo
// sent from it would undo that part alone.

import { RESULT_LIMIT } from "./limits.ts";

type Obj = { readonly [k: string]: unknown };
type Parent = { [k: string]: unknown };

const size = (v: unknown) => JSON.stringify(v).length;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const idsOf = (v: unknown) => {
  const ids = isObj(v) && isObj(v["where"]) ? v["where"]["ids"] : undefined;
  return Array.isArray(ids) ? (ids as ReadonlyArray<unknown>) : undefined;
};
// Told whole or not at all: what holds a call, and a set named by its ids.
const isWhole = (v: unknown) => isObj(v) && (isObj(v["call"]) || idsOf(v) !== undefined);

const kindOf = (x: unknown) => {
  const kind = isObj(x) ? (x["code"] ?? x["outcome"]) : undefined;
  return typeof kind === "string" ? kind : undefined;
};
// How many of `list` there are of each code or, in a write's report, outcome.
const kindsOf = (list: ReadonlyArray<unknown>) => {
  const counts = new Map<string, number>();
  for (const x of list) {
    const kind = kindOf(x);
    if (kind !== undefined) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return counts;
};

// The places in `list` of the `held` entries that stay, in order: one of each
// kind in turn, the rarest first, since the one that was refused among
// thousands that weren't is what the agent has to act on.
const staying = (list: ReadonlyArray<unknown>, held: number): ReadonlyArray<number> => {
  const by = new Map<string | undefined, Array<number>>();
  for (const [i, x] of list.entries()) {
    const kind = kindOf(x);
    const at = by.get(kind);
    if (at === undefined) by.set(kind, [i]);
    else at.push(i);
  }
  const groups = [...by.values()].sort((a, b) => a.length - b.length);
  const stay: Array<number> = [];
  for (let n = 0; stay.length < held; n++)
    for (const g of groups) if (n < g.length && stay.length < held) stay.push(g[n]!);
  return stay.sort((a, b) => a - b);
};

// How many entries a list may have to be cut one entry, or one part, at a time.
const FEW = 20;

/** A list, or a part told whole or not at all, that can be told short. */
interface Long {
  readonly parent: Parent;
  readonly key: string;
  readonly path: string;
  readonly value: unknown;
  readonly n: number;
}
// The longest part of `v` that can be told short: a list, or a part inside it
// that makes most of it, or in a list of few is long by itself, so a result of
// thousands doesn't take those beside it along.  Only of few, since
// each cut measures the whole answer again.
const longest = (v: unknown, at = ""): Long | undefined => {
  const [top] = longs(v, at).sort((a, b) => b.n - a.n);
  if (top === undefined || isWhole(top.value)) return top;
  const inner = longest(top.value, top.path);
  const few = !Array.isArray(top.value) || top.value.length <= FEW;
  const long = Math.min(top.n / 2, few ? RESULT_LIMIT / 4 : Infinity);
  return inner !== undefined && inner.n > long ? inner : top;
};
// Every such part of `v`, by its dotted path: not what is the person's to
// answer (`askPerson`), which they must see whole.
const longs = (v: unknown, at: string): Array<Long> =>
  typeof v !== "object" || v === null || at === "askPerson"
    ? []
    : Object.entries(v).flatMap(([key, x]) => {
        const path = at === "" ? key : `${at}.${key}`;
        const part = { parent: v as Parent, key, path, value: x, n: size(x) };
        // One in a list goes with its list's entries.
        if (isWhole(x)) return Array.isArray(v) ? [] : [part];
        const inside = longs(x, path);
        return Array.isArray(x) && (x.length > 1 || x.some(isWhole)) ? [part, ...inside] : inside;
      });

interface Part {
  readonly part: string;
  readonly held: number;
  readonly of: number;
  readonly kinds?: { readonly [kind: string]: number };
}

const SHORT = "Only this answer is shortened, to fit one result: parts names what it leaves out.";
const DONE = " What it says is done is done, so don't send the call again for the rest.";
const DRY = " It was a dry run: nothing was done.";
const REFUSED = " Nothing was done: correct what it names, then send the call again.";
const NOT_ADDED =
  " Nothing was added: skipped says why, and the same call would add nothing again.";

/**
 * `whole` in one result's characters: as it is when it fits, or when nothing
 * in it can be told short, else with its longest lists cut, the longest first,
 * and calls and sets that are too long left out, until it does.  `shortened`
 * then names each part by its path, with how many are held of how many, and
 * how many there are of each kind.  A cut list keeps some of each kind, in
 * their order.  Still over when what is no list passes the limit.
 * `refused`: the core took none of the call.
 */
export const shortened = (whole: Obj, refused = false): Obj => {
  if (size(whole) <= RESULT_LIMIT) return whole;
  const kept = structuredClone(whole) as Parent;
  const cut = new Map<string, Part>();
  // An add's tasks can be listed again; nothing else here can.
  const add = isObj(whole["add"]) ? whole["add"]["key"] : undefined;
  const tasks =
    typeof add === "string"
      ? { tool: "find", arguments: { of: { _tag: "task", where: { add: [add] } } } }
      : undefined;
  const said = () => ({
    ...kept,
    shortened: {
      message:
        SHORT +
        (refused
          ? REFUSED
          : whole["outcome"] === "refused"
            ? NOT_ADDED
            : whole["dryRun"] === true
              ? DRY
              : DONE) +
        (cut.has("tasks") && tasks !== undefined ? " next lists all of the add's tasks." : ""),
      parts: [...cut.values()],
      ...(cut.has("tasks") && tasks !== undefined ? { next: tasks } : {}),
    },
  });
  const note = (path: string, held: number, of: number, list: ReadonlyArray<unknown> = []) => {
    const had = cut.get(path);
    const kinds = kindsOf(list);
    cut.set(
      path,
      had !== undefined
        ? { ...had, held }
        : { part: path, held, of, ...(kinds.size > 0 ? { kinds: Object.fromEntries(kinds) } : {}) },
    );
  };
  while (size(said()) > RESULT_LIMIT) {
    const top = longest(kept);
    if (top === undefined) break;
    if (!Array.isArray(top.value)) {
      delete top.parent[top.key];
      note(top.path, 0, idsOf(top.value)?.length ?? 1);
      continue;
    }
    const list = top.value as ReadonlyArray<unknown>;
    // Few of what holds calls, so the biggest goes alone; half of many.
    const goes = list.length > FEW ? list.length - (list.length >> 1) : 1;
    const biggest = list.map((x, i) => [i, size(x)] as const).sort((a, b) => b[1] - a[1]);
    const gone = new Set(biggest.slice(0, goes).map(([i]) => i));
    const stay = list.some(isWhole)
      ? [...list.keys()].filter((i) => !gone.has(i))
      : staying(list, list.length >> 1);
    top.parent[top.key] = stay.map((i) => list[i]);
    note(top.path, stay.length, list.length, list);
    // What was cut inside an entry goes by the entry's new place, or with it.
    const inside = [...cut].filter(([path]) => path.startsWith(`${top.path}.`));
    for (const [path] of inside) cut.delete(path);
    for (const [path, part] of inside) {
      const [i, ...rest] = path.slice(top.path.length + 1).split(".");
      const now = stay.indexOf(Number(i));
      if (now < 0) continue;
      const moved = [top.path, now, ...rest].join(".");
      cut.set(moved, { ...part, part: moved });
    }
  }
  return cut.size === 0 ? whole : said();
};
