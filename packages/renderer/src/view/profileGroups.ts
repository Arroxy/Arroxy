// Profiles by group, as every list of profiles shows them. Which group a
// profile is in, and the groups' names and order, are the core's
// (ARCHITECTURE.md, Choices, profiles and settings, "Profile groups are records the core keeps"); which groups show closed is the
// screen's own, never sent to the core.
import type { TFunction } from "i18next";
import { codeKey } from "@arroxy/client/text";
import type { Profile, ProfileGroup } from "@/store";
import { byOrder } from "./profile";

/** One group as a list shows it. */
export type GroupShown = {
  /** The group's key, which each of its profiles names as its `group`. */
  readonly key: string;
  /** Its record; undefined for a group its profiles name that the core hasn't sent yet. */
  readonly group: ProfileGroup | undefined;
  /** Its profiles, in the core's one order, a closed group's too. */
  readonly profiles: ReadonlyArray<Profile>;
  /** Whether its profiles show, or its header alone. */
  readonly open: boolean;
};

/**
 * `profiles` sorted into `groups`: the groups in the core's order, each with
 * its profiles in the core's order, then any group a profile names that
 * `groups` lacks. `closed`: the keys of the groups shown closed; none, as a
 * picker shows them, keeps every group open. `hideEmpty` leaves out the
 * groups with none of `profiles`, as a picker does; Profiles shows them,
 * so a group just made can take its first profile.
 */
export const profilesByGroup = (
  groups: ReadonlyArray<ProfileGroup>,
  profiles: ReadonlyArray<Profile>,
  { closed, hideEmpty = false }: { closed?: ReadonlySet<string>; hideEmpty?: boolean } = {},
): ReadonlyArray<GroupShown> => {
  const ordered = [...profiles].sort(byOrder);
  const known = [...groups].sort(byOrder);
  const keys = [
    ...known.map((g) => g.ref.key),
    ...new Set(ordered.map((p) => p.group).filter((k) => !known.some((g) => g.ref.key === k))),
  ];
  return keys
    .map((key) => ({
      key,
      group: known.find((g) => g.ref.key === key),
      profiles: ordered.filter((p) => p.group === key),
      open: !closed?.has(key),
    }))
    .filter((g) => !hideEmpty || g.profiles.length > 0);
};

/** A group's name: the user's, else the catalog's name for its starting code. */
export const groupName = (t: TFunction, g: ProfileGroup): string =>
  g.spec.name ?? startingName(t, g) ?? g.ref.key;

/** A starting group's name as Arroxy ships it, whatever the user renamed it; none for the user's own. */
export const startingName = (t: TFunction, g: ProfileGroup): string | undefined =>
  g.starting
    ? t(codeKey("value", `StartingGroupCode.${g.starting}`), { defaultValue: g.message })
    : undefined;
