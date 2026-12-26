// A layer of choices an editor writes as each change is made, a profile's,
// the user's defaults' or a paste's adds', with no Apply.
import { useEffect, useRef, useState } from "react";
import { type EditItem, type Toast, useStore } from "@/store";
import { inDownloadsToast } from "./again";
import { useGo } from "./nav";
import { layerPatch } from "./choices";
import { usePlanWait } from "./plan";
import { problemsOf, skipsOf, type Unsaved, unsavedBy, unsavedToast } from "./refused";

/** A value the core refused that its editor goes on showing: which choice's, and why. */
export type Refused = { readonly choice: string; readonly why: Unsaved };
type Values = { readonly [k: string]: unknown };
/** A record the layer writes, as last shown. */
export type Target = { readonly ref: EditItem["ref"]; readonly revision: string };
/** What one write sets: choices, and for an add its profile, or no profile of its own (`inheritProfile`). */
type Patch = {
  readonly choices?: Values;
  readonly profile?: string;
  readonly inheritProfile?: true;
};
// `targets`: the records as shown when the change was made, written unless
// the layer still shows the same first record, whose records now are written.
type Write = {
  readonly at: string;
  readonly targets: ReadonlyArray<Target>;
  readonly patch: Patch;
};

// The choice a write's path names: a refusal's problems name it in the call
// (`batch`, `i`, `patch`, `choices`, the choice), a write's skips in its item.
const choiceOf = (path: ReadonlyArray<unknown> | undefined, inCall: boolean) => {
  const p = inCall ? path?.slice(2) : path;
  return p && p.length > 2 && p[0] === "patch" && p[1] === "choices" ? String(p[2]) : undefined;
};
const keyOf = (ref: EditItem["ref"]) => JSON.stringify(ref);
/** The ids a write's reach names, when it names its tasks by id. */
const reachedIds = (of: unknown): ReadonlyArray<string> => {
  const ids = (of as { readonly where?: { readonly ids?: unknown } } | undefined)?.where?.ids;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
};

/**
 * The layer the records `targets` share, as its editor shows it: the first
 * one's own values `own` as the core holds them, with each change still on
 * its way, or refused, laid over them. Each change writes only the choices
 * it changed to every target, so a refused one never holds back the next,
 * and one write is on its way at a time, the changes made meanwhile
 * following it as one, so no keystroke is skipped as changed since the one
 * before. With `planned`, where the editor's plan says why, a refused value
 * stays in its field until the person changes it; without, it goes back
 * with a toast, as a choice the core skipped, or that never reached it,
 * does. `refused`: such a value, while it is the one shown: the records hold
 * another, though nothing is on its way.
 * `write` sends any other patch, such as an add's profile, in the same
 * line. `saving`: a change is on its way, or a target doesn't show it yet.
 * `settled`: nothing is on its way, every target shows the last write, and the
 * window holds every task a write reached as the core holds it, so an action
 * read from any of them now, such as a pasted list's own Download, isn't
 * refused as changed since. `lost`: how many times a toast said a write, or
 * part of one, wasn't saved.
 */
export function useLayerWrites<V extends Values>(
  targets: ReadonlyArray<Target>,
  own: V,
  o?: { readonly planned?: boolean },
) {
  const s = useStore();
  const go = useGo();
  // The overlay belongs to the record whose values show.
  const at = targets[0] ? keyOf(targets[0].ref) : "";
  // Laid over `own`, by choice: a value, or null for one unset.
  const [over, setOver] = useState<{ at: string; values: Values }>({ at, values: {} });
  const mine = over.at === at ? over.values : {};
  // The records and the tasks as last shown, for a write sent from a callback.
  const latest = useRef(targets);
  const tasks = useRef(s.tasks);
  useEffect(() => {
    latest.current = targets;
    tasks.current = s.tasks;
  });
  // By record: the newest revision this window's writes answered, and every
  // revision they sent or answered: while the record shows one of those,
  // nothing else changed it, and the next write sends the newest.
  const wrote = useRef(new Map<string, { revision: string; seen: Set<string> }>());
  // The write on its way, and the one waiting behind it.
  const line = useRef<{ now?: Write | undefined; next: Write[] }>({ next: [] });
  // By task id: a task a write reached (an add's change moves its tasks on),
  // until the window shows it as the last write left it. After one write that
  // is any revision but `was`, the one the window held when it was sent. After
  // one sent before the window showed the last, a newer revision may be either
  // write's, and an answer names no task's: it is then the one the core holds
  // (`now`), asked for once no write is on its way. `held`: what the window
  // showed then; once it shows another that isn't `now`, the core is asked again.
  const moved = useRef(
    new Map<string, { was?: string; held?: string; now?: string; asking?: true }>(),
  );
  const lost = useRef(0);
  // The last value of each choice the core refused, where such a value stays.
  const refusals = useRef(new Map<string, { at: string; value: string; refused: Refused }>());
  const tell = (told: Omit<Toast, "id">) => {
    lost.current += 1;
    s.toast(told);
  };
  // Bumped as each write starts and ends, so `settled` and held values are read again.
  const [, setTurn] = useState(0);
  const shown: Record<string, unknown> = { ...own, ...mine };
  for (const [k, v] of Object.entries(mine)) if (v === null) delete shown[k];
  // A value the core now holds is its own again, once no write of it is on
  // its way, which could still change the core's.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- `line` is a ref, which no list of dependencies follows, and it sets only while a value is held
  useEffect(() => {
    const busy = new Set(
      [line.current.now, ...line.current.next]
        .filter((w) => w?.at === at)
        .flatMap((w) => Object.keys(w!.patch.choices ?? {})),
    );
    const held = Object.keys(mine).filter(
      (k) =>
        !busy.has(k) &&
        (mine[k] === null ? !(k in own) : JSON.stringify(own[k]) === JSON.stringify(mine[k])),
    );
    if (held.length)
      setOver((o) =>
        o.at !== at
          ? o
          : {
              at,
              values: Object.fromEntries(
                Object.entries(o.values).filter(([k]) => !held.includes(k)),
              ),
            },
      );
  });
  const drop = (w: Write, keys: ReadonlyArray<string>, told: Omit<Toast, "id">) => {
    if (!keys.length) return;
    const sent = w.patch.choices ?? {};
    setOver((o) =>
      o.at !== w.at
        ? o
        : {
            at: o.at,
            values: Object.fromEntries(
              Object.entries(o.values).filter(
                ([k, v]) => !keys.includes(k) || JSON.stringify(v) !== JSON.stringify(sent[k]),
              ),
            ),
          },
    );
    tell(told);
  };
  const send = (w: Write) => {
    const l = line.current;
    if (l.now) {
      const last = l.next.at(-1);
      // Going back to no profile of its own never folds with a write that
      // names one, which the core refuses beside it.
      const back = last?.patch.inheritProfile === true || w.patch.inheritProfile === true;
      if (last?.at === w.at && !back)
        l.next[l.next.length - 1] = {
          ...w,
          patch: {
            ...last.patch,
            ...w.patch,
            ...(last.patch.choices || w.patch.choices
              ? { choices: { ...last.patch.choices, ...w.patch.choices } }
              : {}),
          },
        };
      else l.next.push(w);
      return;
    }
    const now =
      latest.current[0] && keyOf(latest.current[0].ref) === w.at ? latest.current : w.targets;
    const items = now.map((t) => {
      const was = wrote.current.get(keyOf(t.ref));
      return { t, revision: was?.seen.has(t.revision) ? was.revision : t.revision };
    });
    if (!items.length) return;
    // The tasks as the window holds them now, but those it doesn't yet show as
    // the write before left them.
    const before = new Map<string, string>(
      tasks.current.filter((t) => !moved.current.has(t.ref.id)).map((t) => [t.ref.id, t.revision]),
    );
    l.now = w;
    setTurn((n) => n + 1);
    const keys = Object.keys(w.patch.choices ?? {});
    void s
      .edit(items.map(({ t, revision }) => ({ ref: t.ref, patch: w.patch, revision }) as EditItem))
      .then((r) => {
        for (const one of r.results)
          for (const id of reachedIds(one.reach.tasks.of)) {
            const was = before.get(id);
            moved.current.set(id, was === undefined ? {} : { was });
          }
        r.results.forEach((one, i) => {
          const { t, revision } = items[i]!;
          if (one.revision === undefined) return;
          const was = wrote.current.get(keyOf(t.ref));
          wrote.current.set(keyOf(t.ref), {
            revision: one.revision,
            seen: new Set([...(was?.seen ?? []), revision, one.revision]),
          });
        });
        const skips = r.results.flatMap((one) => one.skipped);
        const named = skips.map((k) => choiceOf(k.path, false));
        // One that would download again a video in Downloads names that copy and offers the core's Download again.
        const told =
          inDownloadsToast(r, (task) => go("queue", { task })) ??
          unsavedToast({ lines: skipsOf(skips) });
        drop(w, named.includes(undefined) ? keys : keys.filter((k) => named.includes(k)), told);
        if (!keys.length && skips.length) tell(told);
      })
      .catch((e: unknown) => {
        // A value the core refuses stays where its editor's plan says why,
        // else goes back; the rest of the write goes again without it,
        // ahead of later ones.
        const named = new Set(
          (problemsOf(e) ?? []).map((p) => choiceOf(p.path, true)).filter((k) => k !== undefined),
        );
        const rest = keys.filter((k) => !named.has(k));
        const why = unsavedBy(e);
        if (named.size && rest.length)
          l.next.unshift({
            ...w,
            patch: {
              ...w.patch,
              choices: Object.fromEntries(rest.map((k) => [k, w.patch.choices![k]])),
            },
          });
        if (named.size) {
          if (!o?.planned) drop(w, [...named], unsavedToast(why));
          else
            for (const k of named)
              refusals.current.set(k, {
                at: w.at,
                value: JSON.stringify(w.patch.choices?.[k]),
                refused: { choice: k, why },
              });
        } else if (keys.length) drop(w, keys, unsavedToast(why));
        else tell(unsavedToast(why));
      })
      .finally(() => {
        l.now = undefined;
        setTurn((n) => n + 1);
        const next = l.next.shift();
        if (next) send(next);
      });
  };
  const shows = new Map<string, string>(
    moved.current.size ? s.tasks.map((t) => [t.ref.id, t.revision]) : [],
  );
  for (const [id, m] of moved.current)
    if (
      !shows.has(id)
        ? !s.downloadsComing
        : m.was === undefined
          ? shows.get(id) === m.now
          : shows.get(id) !== m.was
    )
      moved.current.delete(id);
  useEffect(() => {
    if (line.current.now) return;
    const ask = [...moved.current].filter(
      ([id, m]) =>
        m.was === undefined && !m.asking && (m.now === undefined || m.held !== shows.get(id)),
    );
    if (!ask.length) return;
    for (const [id, m] of ask) Object.assign(m, { asking: true, held: shows.get(id) });
    const gone = (id: string, m: object) => moved.current.get(id) === m && moved.current.delete(id);
    void s
      .taskRevisions(ask.map(([id]) => id))
      .then(
        (now) => {
          for (const [id, m] of ask) {
            delete m.asking;
            const revision = now.get(id);
            if (revision === undefined) gone(id, m);
            else m.now = revision;
          }
        },
        // With no answer, what the window shows is all it has to go by.
        () => ask.forEach(([id, m]) => gone(id, m)),
      )
      .finally(() => setTurn((n) => n + 1));
  });
  // A change on its way, or not yet shown by every target.
  const saving = !(
    line.current.now === undefined &&
    line.current.next.length === 0 &&
    targets.every((t) => {
      const was = wrote.current.get(keyOf(t.ref));
      return !was || t.revision === was.revision || !was.seen.has(t.revision);
    })
  );
  const settled = !saving && moved.current.size === 0;
  const onChange = (next: V) => {
    const patch = layerPatch(shown, next);
    if (!Object.keys(patch).length || !targets.length) return;
    setOver({ at, values: { ...mine, ...patch } });
    send({ at, targets, patch: { choices: patch } });
  };
  return {
    values: shown as V,
    onChange,
    write: (patch: Patch) => send({ at, targets, patch }),
    saving,
    settled,
    refused: Object.entries(mine)
      .map(([k, v]) => {
        const no = refusals.current.get(k);
        return no?.at === at && no.value === JSON.stringify(v) ? no.refused : undefined;
      })
      .find((no) => no !== undefined),
    lost: lost.current,
  };
}

/**
 * The layer `ref` as its editor shows it (`useLayerWrites`), with `plan`,
 * the core's plan of what shows, whose rows say why a value is refused, and
 * `answer`, how that plan stands (`PlanWait`).
 */
export function useLiveLayer<V extends Values>(ref: EditItem["ref"], revision: string, own: V) {
  const { values, onChange } = useLayerWrites([{ ref, revision }], own, { planned: true });
  const answer = usePlanWait(
    {
      of: {
        _tag: "edit",
        batch: [{ ref, patch: { choices: layerPatch(own, values) }, revision }],
      },
    } as never,
    undefined,
    keyOf(ref),
  );
  return { values, onChange, plan: answer.plan?.planned[0], answer };
}
