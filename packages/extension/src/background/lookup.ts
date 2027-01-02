// The look-up of one link: Arroxy asks its site what it holds, and a window of
// ours picks from it, or the menu learns what each profile comes to.
//
// Callers can rely on:
// - **A look-up lasts until its `end` or its answer.**  `end` drops it in Arroxy
//   however far it got, also where Arroxy's answer to it is still on its way.
//   Each window and each menu has its own, and none ends another's.
// - **It says how it stands at every moment,** that it waits and why, or that
//   Arroxy has it no more (`left`), too.
// - **Each entry is read about once,** however long the list and however often
//   more of it is listed: reading goes on from where it was.

import type { Comes, Entry, Keeping, ProfileGroup, Several } from "../kinds.ts";
import { type Desk, type From, input, isNo, listOf, type No, type Obj } from "./desk.ts";
import { type Asking, type EntriesPrompt, markOf, type Task } from "./marks.ts";

/** The entries read at once. */
const PAGE = 200;
/** The most profiles one plan says the size of: the core's own bound. */
const MOST_PROFILES = 200;

/** Entries read since; `fresh`: in place of all before. */
export interface Read {
  readonly fresh?: true;
  readonly list: ReadonlyArray<Entry>;
}
interface Listed {
  readonly ref: { readonly entry: string };
  readonly position: number;
  readonly title?: string;
  readonly by?: string;
  readonly duration?: number;
  readonly had?: true;
  readonly out?: unknown;
  readonly preselected?: true;
}
const entryOf = (r: Listed): Entry => ({
  id: r.ref.entry,
  position: r.position,
  title: r.title ?? "",
  ...(r.by === undefined ? {} : { by: r.by }),
  ...(r.duration === undefined ? {} : { secs: Math.round(r.duration / 1000) }),
  ...(r.had === true ? { had: true as const } : {}),
  ...(r.out === undefined ? {} : { out: true as const }),
  ...(r.preselected === true ? { kept: true as const } : {}),
});
const entriesPrompt = (q: Asking | undefined) =>
  q?.prompts?.find((p): p is EntriesPrompt => p._tag === "entries");
const asksOf = (p: EntriesPrompt, title: string | undefined): Several => ({
  is: "asks",
  listed: p.listed.count,
  ...(title === undefined ? {} : { title }),
  ...(p.list.entryWord === undefined ? {} : { word: p.list.entryWord }),
  ...(p.total === undefined ? {} : { total: p.total }),
  ...(p.more ? { more: true } : {}),
  ...(p.listing ? { listing: true } : {}),
  ...(p.failed === undefined ? {} : { stopped: true }),
  ...(p.preselectsRest
    ? { rest: p.preselectsRestUpTo ?? Math.max(0, (p.total ?? 0) - p.listed.count) }
    : {}),
});

/** Reads a list's entries as they are listed, each page told as it comes. */
const makeReader = (desk: Desk, told: (r: Read) => void) => {
  /** The listing that is read: another one begins anew. */
  let listing = "";
  let of: unknown;
  /** Where the last page read began: it may have been short, so reading goes on with it. */
  let from: unknown;
  let [have, want] = [0, 0];
  let busy = false;
  let over = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    while (!over && have < want) {
      const [mine, upTo] = [listing, want];
      let fresh = have === 0;
      for (let after = from; ;) {
        const ok = await desk.find({
          of,
          page: { limit: PAGE, ...(after === undefined ? {} : { after }) },
        });
        if (over || mine !== listing) break;
        // The line broke or the listing went: its next record says so.
        if (!ok) return void (busy = false);
        const list = listOf<Listed>(ok["records"]).map(entryOf);
        told({ ...(fresh ? { fresh: true as const } : {}), list });
        [fresh, from, have] = [false, after, upTo];
        after = ok["next"];
        if (after === undefined) break;
      }
    }
    busy = false;
  };
  return {
    /** `count` of `set`'s entries are listed by now. */
    listed: (set: unknown, count: number) => {
      const key = JSON.stringify(set);
      if (key !== listing) [listing, of, from, have] = [key, set, undefined, 0];
      want = count;
      void run();
    },
    end: () => {
      over = true;
    },
  };
};

/** Looks `link` up and tells how it stands and what it holds, until `end`; on a press (`opens`) Arroxy is opened for it. */
export const lookUp = (
  desk: Desk,
  what: {
    readonly link: string;
    readonly from: From;
    readonly opens: boolean;
  },
  told: (s: Several, read?: Read) => void,
) => {
  let id: string | undefined;
  let over = false;
  let now: Task | undefined;
  let state: Several = { is: desk.ready() ? "looking" : "opening", listed: 0 };
  let stop = () => {};
  const tell = (s: Several) => {
    state = s;
    if (!over) told(s);
  };
  const reader = makeReader(desk, (read) => told(state, read));
  const hear = (t: Task | undefined) => {
    if (state.is === "taken") return;
    now = t;
    if (!t) return tell({ ...state, is: "left" });
    if (t.state._tag === "failed")
      return tell({ ...state, is: "no", code: t.state.failure?.code ?? "" });
    // A list whose every entry leads nowhere ends by itself, with nothing to ask.
    const wasAsked = state.is === "asks" || state.is === "one";
    if (t.state._tag === "done" && !wasAsked) return tell({ ...state, is: "no", code: "no_files" });
    if (t.state._tag === "done" || t.state._tag === "cancelled")
      return tell({ ...state, is: "left" });
    const q = t.state.question;
    if (!q || q.pending === true) {
      // Its entries are asked about already: what it waits for now is none of the person's.
      if (state.is === "asks") return;
      const m = markOf(t);
      if (m.is !== "waits" && m.is !== "person") return tell({ is: "looking", listed: 0 });
      const signIn = m.is === "person" ? m.signIn : undefined;
      return tell({
        is: "waits",
        listed: 0,
        code: m.code ?? "",
        ...(signIn === undefined ? {} : { signIn: { ...signIn, task: t.ref.id } }),
      });
    }
    const p = entriesPrompt(q);
    const title = p?.list.title ?? t.summary?.title ?? t.name;
    if (!p) return tell({ is: "one", listed: 0, ...(title === undefined ? {} : { title }) });
    tell(asksOf(p, title));
    reader.listed(p.listed.of, p.listed.count);
  };
  void (async () => {
    told(state);
    const r = await desk.add(
      {
        inputs: [input(what.link)],
        choices: { "*": "ask" },
        facts: { lookUp: true },
      },
      what.from,
      what.opens,
    );
    if (isNo(r))
      // With no press there is none to open Arroxy by: the person looks again.
      return tell(
        r.no === "closed" && !what.opens
          ? { is: "left", listed: 0 }
          : { is: "no", listed: 0, code: r.no, refused: true },
      );
    const first = listOf<{ readonly ref: { readonly id: string } }>(r["tasks"])[0];
    if (!first) {
      const skip = listOf<Obj>(r["skipped"])[0];
      const code = String(skip?.["code"] ?? "refused");
      return tell({ is: "no", listed: 0, code, refused: true });
    }
    id = first.ref.id;
    if (over) return void desk.send(id, "discard");
    tell({ is: "looking", listed: 0 });
    stop = desk.listen(id, hear);
  })();
  return {
    /** The looked-up download, as it stands. */
    task: () => now,
    /** Downloads what the person keeps of it, or the one thing it holds. */
    answer: async (
      keep: Keeping | undefined,
      profile: string | undefined,
    ): Promise<No | undefined> => {
      if (id === undefined || !now) return { no: "stale" };
      const q = now.state.question;
      const size = q?.answer?.size;
      const no = entriesPrompt(q)
        ? await desk.send(id, "answer", {
            slots: {
              ...(keep === undefined ? {} : { keep }),
              ...(profile === undefined ? {} : { profile }),
              // The press itself is the yes to the number the window shows.
              ...(size?.ask === true ? { sizeOk: size } : {}),
            },
          })
        : await desk.send(id, "accept");
      if (no) return no;
      tell({ ...state, is: "taken" });
      reader.end();
      stop();
      desk.took(what.link, id, what.from.whose);
      return undefined;
    },
    /** Lists more of it; one that is listed on already, as by a press before this one, needs nothing. */
    more: async (): Promise<No | undefined> => {
      const codes = (now?.state.question?.actions ?? []).map((a) => a.code);
      const code = ["list_again", "list_more", "list_all"].find((c) => codes.includes(c));
      if (id === undefined || code === undefined) return undefined;
      const no = await desk.send(id, code);
      return no?.no === "stale" ? undefined : no;
    },
    end: () => {
      if (over) return;
      over = true;
      reader.end();
      stop();
      if (id !== undefined && state.is !== "taken") void desk.send(id, "discard");
    },
  };
};
export type LookUp = ReturnType<typeof lookUp>;

/**
 * Tells what each profile comes to for the video at `link`: its look-up is
 * what the site is asked, and one plan of it says all the sizes.  Ends with
 * what it answers.
 */
export const sizes = (
  desk: Desk,
  what: { readonly link: string; readonly from: From },
  groups: ReadonlyArray<ProfileGroup>,
  told: (c: { readonly [profile: string]: Comes }) => void,
): (() => void) => {
  type Planned = {
    readonly offer?: string;
    readonly lacks?: string;
    readonly size?: {
      readonly bytes: number;
      readonly estimate?: true;
      readonly partial?: true;
      readonly another?: true;
    };
  };
  const keys = groups.flatMap((g) => g.profiles.map((p) => p.key)).slice(0, MOST_PROFILES);
  let asked = false;
  const plan = async (t: Task) => {
    const ok = await desk.plan({
      of: {
        _tag: "edit",
        batch: keys.map((profile) => ({
          ref: { _tag: "task", id: t.ref.id },
          revision: t.revision,
          patch: { profile },
        })),
      },
    });
    const planned = listOf<Planned>(ok?.["planned"]);
    told(
      Object.fromEntries(
        keys.flatMap((k, n): ReadonlyArray<readonly [string, Comes]> => {
          const p = planned[n];
          if (p?.offer === "task" && p.lacks !== undefined) return [[k, { lacks: p.lacks }]];
          // Of a file that is fetched in place of the one the profile names, or to make it
          // from, the size says nothing of that one.
          if (p?.size === undefined || p.offer !== "task" || p.size.another) return [];
          // The site told the size of nothing it picks.
          if (p.size.partial === true && p.size.bytes === 0) return [];
          const about = p.size.estimate === true || p.size.partial === true;
          return [[k, { bytes: p.size.bytes, ...(about ? { about: true as const } : {}) }]];
        }),
      ),
    );
  };
  const its: LookUp = lookUp(desk, { ...what, opens: false }, (s) => {
    if (s.is !== "one" || asked) return;
    asked = true;
    void plan(its.task()!);
  });
  return its.end;
};
