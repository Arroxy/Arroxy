// The profiles a person can pick in the chat, and the picker itself: the
// groups of the window's list as tabs, the person's own first, and under them
// that group's profiles.  It opens on the few picked most, with the rest a tap
// away.  Hidden ones are left out, as in every picker.

import { Effect } from "effect";
import { profileName } from "@arroxy/client/names";
import { inGroups } from "@arroxy/client/profiles";
import { codeKey, type Translate } from "@arroxy/client/text";
import { type Button, inRows, type Rows, shortOf, ticked } from "./buttons.ts";
import { everyRecord } from "./pages.ts";
import type { Session } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };
interface ProfileRow {
  readonly ref: { readonly key: string };
  readonly order: string;
  readonly group: string;
}
interface GroupRow {
  readonly ref: { readonly key: string };
  readonly order: string;
  readonly message: string;
  readonly starting?: string;
  readonly spec: { readonly name?: string };
}

export interface PickGroup {
  /** The few picked most, each in its own group too: what the picker opens on, and no tab. */
  readonly front?: true;
  readonly key: string;
  readonly name: string;
  readonly profiles: ReadonlyArray<{ readonly key: string; readonly name: string }>;
}

const YOURS = "yours";
// The few picked most: this many, of the last downloads sent to the bot, then
// the shipped ones most people take.
const FRONT = 3;
const LAST = 30;
const BASICS = ["builtin.1080p", "builtin.audio", "builtin.everything"];
/** The profiles to pick from, in their groups, the person's own first; none empty. */
export const readPickGroups = (session: Session, t: Translate) =>
  Effect.gen(function* () {
    const profiles = yield* everyRecord(session, { _tag: "profile", where: { state: ["active"] } });
    const groups = yield* everyRecord(session, { _tag: "profile_group", where: {} });
    const all = inGroups(
      groups as unknown as ReadonlyArray<GroupRow>,
      profiles as unknown as ReadonlyArray<ProfileRow>,
    )
      .filter((g) => g.profiles.length > 0)
      .map(({ key, group, profiles }): PickGroup & { readonly own: boolean } => ({
        own: group !== undefined && (group.starting === undefined || group.starting === YOURS),
        key,
        name:
          group?.spec.name ??
          (group?.starting === undefined
            ? (group?.message ?? key)
            : t(codeKey("value", `StartingGroupCode.${group.starting}`), {
                defaultValue: group.message,
              })),
        profiles: profiles.map((p) => ({
          key: p.ref.key,
          name: profileName(p as unknown as Obj, t),
        })),
      }));
    const groupsHere: ReadonlyArray<PickGroup> = [
      ...all.filter((g) => g.own),
      ...all.filter((g) => !g.own),
    ];
    const known = new Map(groupsHere.flatMap((g) => g.profiles).map((p) => [p.key, p]));
    if (known.size <= FRONT + 1) return groupsHere;
    const last = (yield* Effect.orDie(
      session.call("find", {
        of: { _tag: "task", where: { client: ["telegram"] } },
        fields: ["readsProfile"],
        page: { limit: LAST },
      }),
    )) as unknown as {
      readonly projected?: ReadonlyArray<{ readonly fields: { readonly readsProfile?: string } }>;
    };
    const times = new Map<string, number>();
    for (const { fields } of last.projected ?? [])
      if (fields.readsProfile !== undefined)
        times.set(fields.readsProfile, (times.get(fields.readsProfile) ?? 0) + 1);
    const most = [...times].sort((a, b) => b[1] - a[1]).map(([key]) => key);
    const few = [...new Set([...most, ...BASICS])]
      .flatMap((key) => known.get(key) ?? [])
      .slice(0, FRONT);
    return [{ front: true as const, key: "front", name: "", profiles: few }, ...groupsHere];
  });

/** The key `short` stands for among them; undefined for a profile gone or hidden since. */
export const profileOf = (groups: ReadonlyArray<PickGroup>, short: string): string | undefined =>
  groups.flatMap((g) => g.profiles).find((p) => shortOf(p.key) === short)?.key;

/** What `shown` is where the tabs are open and none was pressed yet. */
const ALL = "all";
/**
 * The picker's buttons.  `shown`: the group whose tab is open, by its short
 * name; with none, the few picked most, where there are more; the one that
 * holds `now` else.  `now`: the profile in use, which has a
 * tick.  `data` makes what a tab and a profile give back.
 */
export const pickerRows = (
  every: ReadonlyArray<PickGroup>,
  at: { readonly shown?: string | undefined; readonly now?: string | undefined },
  data: { readonly tab: (short: string) => string; readonly use: (short: string) => string },
  last: Button,
  /** The words of the way from the few to all. */
  all: string,
): Rows => {
  const front = every.find((g) => g.front === true);
  const use = (p: PickGroup["profiles"][number]): Button => ({
    label: ticked(p.key === at.now, p.name),
    data: data.use(shortOf(p.key)),
  });
  if (front !== undefined && at.shown === undefined) {
    const now = every.flatMap((g) => g.profiles).find((p) => p.key === at.now);
    const few = front.profiles.filter((p) => p.key !== at.now);
    return [
      ...(now === undefined ? few : [now, ...few.slice(0, FRONT - 1)]).map((p) => [use(p)]),
      [{ label: all, data: data.tab(ALL) }, last],
    ];
  }
  const groups = every.filter((g) => g !== front);
  const open =
    groups.find((g) => shortOf(g.key) === at.shown) ??
    groups.find((g) => g.profiles.some((p) => p.key === at.now)) ??
    groups[0];
  return [
    ...inRows(
      groups.map((g) => ({
        label: g === open ? `· ${g.name} ·` : g.name,
        data: data.tab(shortOf(g.key)),
      })),
      4,
    ),
    ...inRows((open?.profiles ?? []).map(use), 2),
    [last],
  ];
};
