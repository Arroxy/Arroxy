// How a profile reads: a built-in's name comes from its code's catalog
// entry unless the user renamed it; a user's own is its spec's name.
import type { TFunction } from "i18next";
import { namer, noNames, profileName as clientName, profileNames } from "@arroxy/client/names";
import { codeKey } from "@arroxy/client/text";
import type { Profile } from "@/store";

/**
 * What this device's new downloads use, for a screen to name: the profile
 * the device's record names, or undefined until the core has said. Adds and
 * plans name no profile, so the core reads the device's own.
 */
export const activeProfileOf = (
  profiles: ReadonlyArray<Profile>,
  active: string | undefined,
): Profile | undefined => profiles.find((p) => p.ref.key === active);

/**
 * Two records in an order the core keeps, such as profiles' or groups', by
 * their `order` keys, compared as the core compares them: byte by byte, so
 * a capital sorts before every small letter, which a locale's order doesn't.
 */
export const byOrder = (a: { readonly order: string }, b: { readonly order: string }) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : 0;

/** The profiles a picker offers: the active ones, in the core's order. */
export const shownProfilesOf = (profiles: ReadonlyArray<Profile>): ReadonlyArray<Profile> =>
  [...profiles].filter((p) => p.state === "active").sort(byOrder);

/** A profile's name as every client words it (`@arroxy/client/names`, `profileName`). */
export const profileName = (t: TFunction, p: Profile) => clientName(p, t);

/**
 * A profile's name by its key, as every client words it (`Namer.profile`);
 * a key no profile has reads as a built-in's catalog name, else as it is.
 */
export const profileNameOf = (
  t: TFunction,
  profiles: ReadonlyArray<Profile>,
  key: string,
): string => namer(t, { ...noNames, profiles: profileNames({ records: profiles }) }).profile(key);

/**
 * A Download's hint: the profile its links all read, by name, else that each link goes with
 * its own, as when the links of a paste read different ones or the profiles aren't known yet.
 */
export const downloadHint = (t: TFunction, p: Profile | undefined) =>
  p ? t("add.downloadHint", { profile: profileName(t, p) }) : t("add.downloadEachHint");

/** A built-in's name as Arroxy ships it, whatever the user renamed it; none for the user's own. */
export const arroxyName = (t: TFunction, p: Profile): string | undefined =>
  p.builtIn
    ? t(codeKey("value", `BuiltInCode.${p.builtIn}`), { defaultValue: p.message })
    : undefined;

// The built-ins whose line has no number in it: a line each, under `profiles.what`.
const plainLines: ReadonlySet<string> = new Set([
  "best",
  "share",
  "audio",
  "subtitles",
  "everything",
  "images",
  "documents",
  "no_sound",
  "av1",
]);

// The height each built-in's line names, by the built-in's code.
const lineHeights: { readonly [code: string]: number } = {
  "2160p": 2160,
  "1440p": 1440,
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
  "240p": 240,
  "144p": 144,
  tv_1080p: 1080,
  tv_720p: 720,
  tv_480p: 480,
};

/**
 * What a built-in profile makes, as the line under its name says it, with
 * "with your edits" after it once the user changed it; Arroxy's plain "Built
 * into Arroxy." for one whose words this window doesn't have.
 */
export const builtInLine = (t: TFunction, p: Profile): string | undefined => {
  if (!p.builtIn) return undefined;
  const code = p.builtIn as string;
  const height = lineHeights[code];
  const what = plainLines.has(code)
    ? t(`profiles.what.${code}`)
    : height === undefined
      ? undefined
      : code.startsWith("tv_")
        ? t("profiles.what.tv", { height })
        : t("profiles.what.height", { height });
  if (what === undefined) return t(p.modified ? "profiles.builtInEdited" : "profiles.builtIn");
  return p.modified ? t("profiles.whatEdited", { what }) : what;
};
