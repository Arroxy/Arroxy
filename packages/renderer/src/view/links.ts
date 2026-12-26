// The list of which profile a link gets, as Settings' page Profiles for
// links, the paste's card and the pages that point to them read and change
// it.  The core holds each line where it belongs: a site's in the site's
// record, a kind of link's and a link's with one thing in a setting, and
// Everything else in this device's; it alone reads them for a link
// (ARCHITECTURE.md, Adds and subscriptions, "Which profile a link gets").
import { kindLines, lineSettings, onlyLines } from "@arroxy/contract/values";
import { type EditItem, type Store, useStore } from "@/store";
import { useText } from "@/i18n";
import { useGo } from "./nav";
import { useEdit } from "./edit";
import { activeProfileOf, profileNameOf, shownProfilesOf } from "./profile";
import type { LineId } from "./siteProfile";

type Automatic = (typeof kindLines)[number] | (typeof onlyLines)[number];
/** One line of the list. `on`: it gives its profile, which is one the pickers show. */
export type Line = {
  readonly id: LineId;
  readonly name: string;
  readonly profile: string;
  readonly on: boolean;
  /** Its profile is hidden or deleted: it can't be on until it has another. */
  readonly gone: boolean;
};

const settingOf = (id: Automatic) => lineSettings[id];
type Value = { readonly profile: string; readonly on: boolean };

/** Whether the core serves the list. */
export const servesLinks = (s: Pick<Store, "settings">) =>
  s.settings.some((r) => r.ref.key === settingOf("music"));

/** What a link's profile depends on, but its own pick, as one value a plan is asked again for when it changes. */
export const linesNow = (s: Pick<Store, "settings" | "sites" | "prefs" | "device">) =>
  JSON.stringify([
    s.prefs.activeProfile ?? null,
    s.device?.spec.oneProfile === true,
    s.sites.map((r) => [r.ref.site, r.spec.profile ?? null, r.spec.off === true]),
    [...kindLines, ...onlyLines].map((id) => {
      const r = s.settings.find((q) => q.ref.key === settingOf(id));
      return r?.spec.value ?? r?.shipped ?? null;
    }),
  ]);

/** The list as it stands, and each way to change it; a change the core refuses says why in a toast. */
export function useLinks() {
  const s = useStore();
  const x = useText();
  const edit = useEdit();
  const shown = new Set<string>(shownProfilesOf(s.profiles).map((p) => p.ref.key));
  const valueOf = (id: Automatic): Value => {
    const r = s.settings.find((q) => q.ref.key === settingOf(id));
    return (r?.spec.value ?? r?.shipped ?? { profile: "builtin.audio", on: false }) as Value;
  };
  const automatic = (id: Automatic): Line => {
    const v = valueOf(id);
    const gone = !shown.has(v.profile);
    return { id, name: x.t(`links.line.${id}`), profile: v.profile, on: v.on && !gone, gone };
  };
  const sites = s.sites.map((r): Line => {
    const profile = r.spec.profile ?? "";
    const gone = !shown.has(profile);
    return {
      id: `site:${r.ref.site}`,
      name: x.name.site(r.ref.site),
      profile,
      on: r.spec.off !== true && !gone,
      gone,
    };
  });
  const rest = activeProfileOf(s.profiles, s.prefs.activeProfile)?.ref.key ?? "";
  const kinds = kindLines.map(automatic);
  const only = onlyLines.map(automatic);
  const offer = s.device?.notices.find((n) => n.code === "link_profiles");
  const all = [...kinds, ...only];
  const itemFor = (id: LineId, v: Partial<Value>): EditItem => {
    if (id === "yours") return { ref: s.device!.ref, patch: { activeProfile: v.profile } } as never;
    if (id.startsWith("site:"))
      return {
        ref: { _tag: "site", site: id.slice(5) },
        patch: {
          ...(v.profile === undefined ? {} : { profile: v.profile }),
          ...(v.on === undefined ? {} : { off: v.on ? null : true }),
        },
      } as never;
    const auto = id as Automatic;
    return {
      ref: { _tag: "setting", key: settingOf(auto) },
      patch: { value: { ...valueOf(auto), ...v } },
    } as never;
  };
  return {
    sites,
    kinds,
    only,
    /** Everything else's profile, this device's own. */
    rest,
    /** Every link of this device gets that one; the lines above it are kept, asleep. */
    one: s.device?.spec.oneProfile === true,
    /** No automatic line is on: Arroxy picks no profile by what a link is. */
    off: all.every((l) => !l.on),
    /** The core's offer to switch them on, while it stands. */
    offer,
    /** The profile it would make Everything else's too, where the person mostly picks another. */
    usual: (offer?.params as { readonly profile?: string } | undefined)?.profile,
    nameOf: (key: string) => profileNameOf(x.t, s.profiles, key),
    lineOf: (id: LineId): Line | undefined =>
      id === "yours"
        ? { id, name: x.t("links.line.yours"), profile: rest, on: true, gone: false }
        : [...sites, ...all].find((l) => l.id === id),
    /** What a line is about, in a sentence of its own: "Music", "Instagram links". */
    nameOfLine: (id: LineId) =>
      id.startsWith("site:")
        ? x.t("links.siteLinks", { site: x.name.site(id.slice(5)) })
        : x.t(`links.line.${id}`),
    /** The links a line reaches, as a choice of what to use a profile for: "All music". */
    linksOf: (id: LineId) =>
      id.startsWith("site:")
        ? x.t("links.siteLinks", { site: x.name.site(id.slice(5)) })
        : x.t(`links.reach.${id}`),
    /** Sets a line's profile, its switch or both; undefined where the core refused it. */
    set: (id: LineId, v: Partial<Value>) => edit([itemFor(id, v)]),
    setOne: (on: boolean) =>
      edit([{ ref: s.device!.ref, patch: { oneProfile: on ? true : null } } as never]),
    /** Switches every automatic line on whose profile is shown; Everything else stays. */
    turnOn: () => edit(all.filter((l) => !l.gone && !l.on).map((l) => itemFor(l.id, { on: true }))),
    itemFor,
  };
}
export type Links = ReturnType<typeof useLinks>;

/** Opens the list in Settings with `lines` marked; `from`: the profile whose page leads there, which the list then leads back to. */
export function useShowLinks() {
  const go = useGo();
  return (lines: ReadonlyArray<LineId> = [], from?: string) =>
    go("settings", {
      settings: "links",
      ...(lines.length ? { lines } : {}),
      ...(from === undefined ? {} : { from }),
    });
}
