// What the OS says of the user's language and region: usage reports read
// their language from it, and whether to ask for consent first
// (ARCHITECTURE.md, Daemon, "Usage reports go only where the daemon is
// told").  Never an IP address, and nothing leaves the computer.
//
// Node's `Intl` locale comes from LANG-style variables alone, so it says
// en-US for every user whose process has none, such as a Mac app's: each OS
// is asked itself.  The language: macOS's first `AppleLanguages`, else
// `AppleLocale`'s; Windows' display language, the first of its preferred UI
// languages (`displayLanguage`; a group policy's language first, and only a
// language Windows has installed), else the
// user locale, which is the Regional format and not the language the user
// reads; Linux's language variables, which
// `daemonEnvironment` keeps.  The regions, every one any of these names:
// the countries the language tags name; macOS's `AppleLocale`, whose
// `@rg=` part is the format region the user picked apart from the
// language; Windows' user Country or region and the device's, which
// Windows itself reads to tell the EEA (`DeviceRegion`); and on every OS
// the time zone's country (tzdb's `zone.tab`, which
// `scripts/zone-countries.ts` regenerates a few times a year).

import { execFile } from "node:child_process";
import { ZONES_BY_COUNTRY } from "./zoneCountries.ts";

export interface OsRegion {
  /** The user's language as BCP 47, `undefined` where the OS names none (a C or POSIX locale). */
  readonly locale: string | undefined;
  /** The countries every signal names, ISO 3166-1 alpha-2 in capitals, once each. */
  readonly regions: ReadonlyArray<string>;
  /** The IANA time zone, which `regions` includes the country of. */
  readonly timeZone: string | undefined;
}

// ---- Parsing what each OS prints.

const regionOf = (tag: string): string | undefined => {
  try {
    return new Intl.Locale(tag.replace(/_/g, "-")).region;
  } catch {
    return undefined;
  }
};

/**
 * The locale a POSIX environment names, as BCP 47: the first of `LC_ALL`,
 * `LC_MESSAGES` and `LANG` that is set decides, and `C` or `POSIX` names no
 * language.
 */
export const posixLocale = (env: {
  readonly [k: string]: string | undefined;
}): string | undefined => {
  for (const k of ["LC_ALL", "LC_MESSAGES", "LANG"]) {
    const v = env[k];
    if (v === undefined || v === "") continue;
    const base = v.split(/[.@]/)[0] ?? "";
    return /^[a-z]{2,3}(_[A-Z]{2})?$/.test(base) ? base.replace("_", "-") : undefined;
  }
  return undefined;
};

/** `defaults read -g AppleLanguages`: a plist array, its strings quoted only where they need it. */
export const appleLanguages = (text: string): ReadonlyArray<string> =>
  text
    .split("\n")
    .map((l) =>
      l
        .trim()
        .replace(/,$/, "")
        .replace(/^"(.*)"$/, "$1"),
    )
    .filter((l) => l !== "" && l !== "(" && l !== ")");

/**
 * `defaults read -g AppleLocale`, such as `en_NL` or `en_US@rg=uazzzz`: the
 * locale's own region and the format region the user picked apart from it,
 * such as Ukraine's under an English locale.
 */
export const appleLocale = (
  text: string,
): { readonly language?: string; readonly regions: ReadonlyArray<string> } => {
  const value = text.trim().replace(/^"(.*)"$/, "$1");
  const [base = "", modifiers = ""] = value.split("@", 2);
  const region = regionOf(base);
  const override = /(?:^|;)rg=([a-z]{2})/i.exec(modifiers)?.[1]?.toUpperCase();
  const language = /^[a-z]{2,3}/i.exec(base)?.[0]?.toLowerCase();
  return {
    ...(language === undefined ? {} : { language }),
    regions: [region, override].filter((r): r is string => r !== undefined),
  };
};

/** A string value of `reg query <key> /v <name>`. */
export const regString = (text: string, name: string): string | undefined =>
  new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(\\S+)`, "mi").exec(text)?.[1];

/**
 * A REG_MULTI_SZ or REG_SZ value of `reg query <key> /v <name>`, whose strings
 * `reg` prints joined by a literal `\0`.
 */
export const regStrings = (text: string, name: string): ReadonlyArray<string> =>
  (new RegExp(`^\\s*${name}\\s+REG_(?:MULTI_)?SZ\\s+(.*)$`, "mi").exec(text)?.[1] ?? "")
    .split("\\0")
    .map((t) => t.trim())
    .filter((t) => t !== "");

/** The UI languages Windows has installed: the subkeys `reg query HKLM\SYSTEM\CurrentControlSet\Control\MUI\UILanguages` lists. */
export const installedUiLanguages = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/^\s*HKEY_LOCAL_MACHINE\\.*\\UILanguages\\([^\\\s]+)\s*$/gim)].map(
    (m) => m[1]!,
  );

/**
 * The language Windows shows its own words in, as BCP 47: the first of these
 * in this order, each `reg query`'s output (a value `reg` finds none of is
 * empty); a policy names a language only if Windows has it installed, and
 * Windows skips one it hasn't for the next source:
 * - `machinePolicy`, `HKLM\SOFTWARE\Policies\Microsoft\MUI\Settings`'s
 *   `PreferredUILanguages` (REG_SZ), a group policy for every user, which
 *   wins over the user's policy;
 * - `userPolicy`, `HKCU\Software\Policies\Microsoft\Control Panel\Desktop`'s
 *   `PreferredUILanguages` (REG_SZ), which wins over the user's own choice;
 * - `preferred`, `HKCU\Control Panel\Desktop`'s `PreferredUILanguages`, the
 *   first the user set under Display language, which Windows copies there
 *   from `PreferredUILanguagesPending` at the next sign-in: until then it
 *   still shows the language before, so the pending value is never read;
 * - `resolved`, `MuiCached\MachinePreferredUILanguages`, which holds the
 *   install's language when the user set none.
 * `installed` is `installedUiLanguages`' list; where it is empty (the query
 * failed) no policy language is skipped.  The user's own choice and the
 * resolved list are taken as they are: Settings offers installed languages
 * alone, and a language that comes as a Store pack may not be in that list.  Not the Regional format, which a Finn with
 * an English Windows sets to Finnish.
 */
export const displayLanguage = (r: {
  readonly machinePolicy: string;
  readonly userPolicy: string;
  readonly preferred: string;
  readonly resolved: string;
  readonly installed: ReadonlyArray<string>;
}): string | undefined => {
  const has = new Set(r.installed.map((t) => t.toLowerCase()));
  const shown = (tags: ReadonlyArray<string>) =>
    tags.find((t) => has.size === 0 || has.has(t.toLowerCase()));
  return (
    shown(regStrings(r.machinePolicy, "PreferredUILanguages")) ??
    shown(regStrings(r.userPolicy, "PreferredUILanguages")) ??
    regStrings(r.preferred, "PreferredUILanguages")[0] ??
    regStrings(r.resolved, "MachinePreferredUILanguages")[0]
  );
};

/** A DWORD value of `reg query <key> /v <name>`, which `reg` prints in hex. */
export const regNumber = (text: string, name: string): number | undefined => {
  const hex = new RegExp(`^\\s*${name}\\s+REG_DWORD\\s+0x([0-9a-f]+)`, "mi").exec(text)?.[1];
  return hex === undefined ? undefined : Number.parseInt(hex, 16);
};

// Windows' geographical location identifiers of the places that ask first
// or only tell (the European Economic Area and its territories, the United
// Kingdom and Switzerland: consent.ts), from Microsoft's "Table of
// Geographical Locations"
// (learn.microsoft.com/windows/win32/intl/table-of-geographical-locations).
// `DeviceRegion` holds one; a place left out reads as no place, which can
// only add a consent prompt where no other signal names one.
const GEO_IDS: { readonly [id: number]: string } = {
  14: "AT",
  21: "BE",
  35: "BG",
  59: "CY",
  61: "DK",
  68: "IE",
  70: "EE",
  75: "CZ",
  77: "FI",
  84: "FR",
  94: "DE",
  98: "GR",
  108: "HR",
  109: "HU",
  110: "IS",
  118: "IT",
  140: "LV",
  141: "LT",
  143: "SK",
  145: "LI",
  147: "LU",
  163: "MT",
  176: "NL",
  177: "NO",
  191: "PL",
  193: "PT",
  198: "RE",
  200: "RO",
  212: "SI",
  217: "ES",
  221: "SE",
  223: "CH",
  242: "GB",
  317: "GF",
  321: "GP",
  330: "MQ",
  331: "YT",
  31706: "MF",
  10026358: "AX",
};
export const geoRegion = (id: number): string | undefined => GEO_IDS[id];

let countryOfZone: ReadonlyMap<string, string> | undefined;
/**
 * The country of an IANA time zone, by tzdb's `zone.tab` and its links; a
 * name the table lacks is tried by the name the runtime's own ICU knows it
 * by.  UTC, `Etc/*` and an unknown zone name no country.
 */
export const zoneCountry = (zone: string | undefined): string | undefined => {
  if (zone === undefined) return undefined;
  countryOfZone ??= new Map(
    Object.entries(ZONES_BY_COUNTRY).flatMap(([cc, zones]) =>
      zones.split(" ").map((z): [string, string] => [z, cc]),
    ),
  );
  const found = countryOfZone.get(zone);
  if (found !== undefined) return found;
  try {
    return countryOfZone.get(
      new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone,
    );
  } catch {
    return undefined;
  }
};

// ---- Asking the OS.

/** What a program prints, or nothing when it fails: a missing signal is no signal. */
export type Ask = (file: string, args: ReadonlyArray<string>) => Promise<string>;

const ask: Ask = (file, args) =>
  new Promise((resolve) =>
    execFile(
      file,
      [...args],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5_000,
        env: process.platform === "win32" ? { SystemRoot: systemRoot() } : {},
      },
      (e, out) => resolve(e === null ? out : ""),
    ),
  );

const systemRoot = () => process.env["SystemRoot"] ?? "C:\\Windows";

export interface RegionDeps {
  readonly platform: NodeJS.Platform;
  readonly env: { readonly [k: string]: string | undefined };
  readonly ask: Ask;
  readonly timeZone: string | undefined;
  /** The runtime's own locale, which on Windows is the Regional format. */
  readonly formatLocale?: string | undefined;
}

const thisComputer = (): RegionDeps => ({
  platform: process.platform,
  env: process.env,
  ask,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  formatLocale: Intl.DateTimeFormat().resolvedOptions().locale,
});

/** Never fails; what the OS doesn't say is left out. */
export const readOsRegion = async (deps: RegionDeps = thisComputer()): Promise<OsRegion> => {
  const found: Array<string | undefined> = [];
  let locale: string | undefined;
  if (deps.platform === "darwin") {
    const defaults = (key: string) => deps.ask("/usr/bin/defaults", ["read", "-g", key]);
    const [localeText, languagesText] = await Promise.all([
      defaults("AppleLocale"),
      defaults("AppleLanguages"),
    ]);
    const apple = appleLocale(localeText);
    const languages = appleLanguages(languagesText);
    locale = languages[0] ?? apple.language;
    found.push(...apple.regions, ...languages.map(regionOf));
  } else if (deps.platform === "win32") {
    const reg = `${systemRoot()}\\System32\\reg.exe`;
    const [geo, device, machinePolicy, userPolicy, preferred, resolved, installed] =
      await Promise.all([
        deps.ask(reg, ["query", "HKCU\\Control Panel\\International\\Geo", "/v", "Name"]),
        deps.ask(reg, [
          "query",
          "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Control Panel\\DeviceRegion",
          "/v",
          "DeviceRegion",
        ]),
        deps.ask(reg, [
          "query",
          "HKLM\\SOFTWARE\\Policies\\Microsoft\\MUI\\Settings",
          "/v",
          "PreferredUILanguages",
        ]),
        deps.ask(reg, [
          "query",
          "HKCU\\Software\\Policies\\Microsoft\\Control Panel\\Desktop",
          "/v",
          "PreferredUILanguages",
        ]),
        deps.ask(reg, ["query", "HKCU\\Control Panel\\Desktop", "/v", "PreferredUILanguages"]),
        deps.ask(reg, [
          "query",
          "HKCU\\Control Panel\\Desktop\\MuiCached",
          "/v",
          "MachinePreferredUILanguages",
        ]),
        deps.ask(reg, ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\MUI\\UILanguages"]),
      ]);
    // The user's own Regional format, which Windows gives Node's ICU: a
    // region signal, never the language.
    const formats = deps.formatLocale ?? Intl.DateTimeFormat().resolvedOptions().locale;
    const display = displayLanguage({
      machinePolicy,
      userPolicy,
      preferred,
      resolved,
      installed: installedUiLanguages(installed),
    });
    locale = display ?? formats;
    const id = regNumber(device, "DeviceRegion");
    found.push(
      regionOf(formats),
      regString(geo, "Name")?.toUpperCase(),
      id === undefined ? undefined : geoRegion(id),
    );
  } else {
    locale = posixLocale(deps.env);
    if (locale !== undefined) found.push(regionOf(locale));
  }
  found.push(zoneCountry(deps.timeZone));
  return {
    locale,
    regions: [
      ...new Set(found.filter((r): r is string => r !== undefined && /^[A-Z]{2}$/.test(r))),
    ],
    timeZone: deps.timeZone,
  };
};
