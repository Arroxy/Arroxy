// `readOsRegion` (`@arroxy/os/region`): what each OS says of the user's
// language and region.  Expected values are what the OS prints for a user
// with those settings: `captured` rows are the output of the command on a
// Mac (macOS 27, 2026-11-22, `defaults read -g <key>`), the others are
// hand-written in the same format, modeled on it and on `reg query`'s.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  appleLanguages,
  appleLocale,
  geoRegion,
  installedUiLanguages,
  posixLocale,
  readOsRegion,
  type Ask,
  regNumber,
  regString,
  regStrings,
  zoneCountry,
  type RegionDeps,
} from "../src/region.ts";

// captured: a Mac in English with its format region set to Ukraine.
const MAC_LOCALE = "en_US@rg=uazzzz\n";
const MAC_LANGUAGES = '(\n    "en-US",\n    "ru-UA",\n    "uk-UA"\n)\n';

const on = (platform: NodeJS.Platform, rest: Partial<RegionDeps> = {}): RegionDeps => ({
  platform,
  env: {},
  ask: () => Promise.resolve(""),
  timeZone: undefined,
  ...rest,
});

it("reads a Mac's language from AppleLanguages and its regions from AppleLocale's own and its format override, where the daemon's Intl says en-US", async () => {
  const answers: { [key: string]: string } = {
    AppleLocale: MAC_LOCALE,
    AppleLanguages: MAC_LANGUAGES,
  };
  const region = await readOsRegion(
    on("darwin", {
      ask: (_file, args) => Promise.resolve(answers[args[2] ?? ""] ?? ""),
      timeZone: "Europe/Kyiv",
    }),
  );
  expect(region).toEqual({ locale: "en-US", regions: ["US", "UA"], timeZone: "Europe/Kyiv" });
  // Hand-written: a Dutch Mac, whose only language is Dutch.
  expect(
    await readOsRegion(
      on("darwin", {
        ask: (_file, args) =>
          Promise.resolve(args[2] === "AppleLocale" ? "nl_NL" : '(\n    "nl-NL"\n)'),
        timeZone: "Europe/Amsterdam",
      }),
    ),
  ).toEqual({ locale: "nl-NL", regions: ["NL"], timeZone: "Europe/Amsterdam" });
});

it("reads the language when macOS prints a bare language tag, and nothing from a Mac that prints nothing", async () => {
  expect(appleLanguages('(\n    en,\n    "de-DE"\n)\n')).toEqual(["en", "de-DE"]);
  expect(appleLocale("en_US").regions).toEqual(["US"]);
  expect(await readOsRegion(on("darwin"))).toEqual({
    locale: undefined,
    regions: [],
    timeZone: undefined,
  });
});

it("reads a Windows user's Country or region and the device's, which Windows reads to tell the EEA, apart from the user's locale", async () => {
  // Hand-written in `reg query`'s format: a Finnish device whose user picked Country or
  // region Ukraine; DeviceRegion is a GeoID in hex (0x4d is 77, Finland).
  const hkcu =
    "\r\nHKEY_CURRENT_USER\\Control Panel\\International\\Geo\r\n    Name    REG_SZ    UA\r\n\r\n";
  const hklm =
    "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Control Panel\\DeviceRegion\r\n    DeviceRegion    REG_DWORD    0x4d\r\n\r\n";
  const region = await readOsRegion(
    on("win32", {
      ask: (_file, args) => Promise.resolve(args[1]?.startsWith("HKCU") ? hkcu : hklm),
      timeZone: "Europe/Helsinki",
    }),
  );
  expect(region.regions).toEqual(expect.arrayContaining(["UA", "FI"]));
  expect(regString(hkcu, "Name")).toBe("UA");
  expect(regNumber(hklm, "DeviceRegion")).toBe(0x4d);
  expect(geoRegion(176)).toBe("NL");
  expect(geoRegion(244)).toBeUndefined();
  // The places that only tell the user.
  expect(geoRegion(242)).toBe("GB");
  expect(geoRegion(223)).toBe("CH");
});

// A Finn with an English Windows: the Regional format is Finnish (what Node's
// ICU says), the display language English, and a report's language is the
// display language, as on a Mac.  Captured on a Windows 11 VM, 2026-11-30
// (test/captured/windows-display-language.json).
const WINDOWS_DISPLAY = JSON.parse(
  readFileSync(new URL("./captured/windows-display-language.json", import.meta.url), "utf8"),
);
type Captured = {
  readonly machinePolicy: string;
  readonly userPolicy: string;
  readonly preferred: string;
  readonly pending: string;
  readonly resolved: string;
  readonly installed: string;
  /** What Windows showed in this case, as `(Get-UICulture).Name`. */
  readonly shows?: string;
};
// Each `reg query` answers with what the VM printed for its key.
const windowsAnswering =
  (c: Captured): Ask =>
  (_file, args) =>
    Promise.resolve(
      args[1]?.startsWith("HKLM\\SOFTWARE\\Policies")
        ? c.machinePolicy
        : args[1]?.startsWith("HKCU\\Software\\Policies")
          ? c.userPolicy
          : args[1]?.endsWith("MuiCached")
            ? c.resolved
            : args[1]?.endsWith("UILanguages")
              ? c.installed
              : args[3] === "PreferredUILanguages"
                ? c.preferred
                : args[3] === "PreferredUILanguagesPending"
                  ? c.pending
                  : "",
    );
const languageOn = async (c: Captured | undefined) =>
  (
    await readOsRegion(
      on("win32", {
        ...(c === undefined ? {} : { ask: windowsAnswering(c) }),
        formatLocale: "fi-FI",
      }),
    )
  ).locale;
const w = WINDOWS_DISPLAY as { readonly [name: string]: Captured };

it("reads a Windows user's language from the display language Windows shows, never the Regional format", async () => {
  // An English install with Finnish formats and no choice: English.
  expect(await languageOn(w["no_preference"])).toBe("en-US");
  // A language chosen in Settings waits for the next sign-in: until then Windows
  // still shows the old one, and the pending value is never read.
  expect(await languageOn(w["chosen_before_sign_out"])).toBe("en-US");
  expect(await languageOn(w["chosen_after_sign_in"])).toBe("en-GB");
  // Several chosen: the first.
  expect(await languageOn(w["several_languages"])).toBe("en-GB");
  expect(regStrings(w["several_languages"]!.preferred, "PreferredUILanguages")).toEqual([
    "en-GB",
    "fi-FI",
  ]);
  // Nothing answers: the Regional format, as before.
  expect(await languageOn(undefined)).toBe("fi-FI");
  // The Regional format still names its region, and the display language none: only
  // the language changes, so what a report asks consent for is as before.
  expect(
    (
      await readOsRegion(
        on("win32", {
          ask: windowsAnswering(w["no_preference"]!),
          formatLocale: "fi-FI",
          timeZone: "Europe/Helsinki",
        }),
      )
    ).regions,
  ).toEqual(["FI"]);
});

// Group policies, each case with the language Windows showed (`shows`): a
// machine-wide policy beats the user's, a policy's language Windows hasn't
// installed is skipped for the next source, and a policy beats the user's own choice.
it("names the language Windows shows under a user's or a machine-wide group policy, skipping one it hasn't installed", async () => {
  const policies = Object.entries(w).filter(([, c]) => c.shows !== undefined);
  expect(policies.map(([name]) => name)).toEqual([
    "machine_policy_only",
    "machine_policy_en_gb_over_user_policy_en_us",
    "machine_policy_en_us_over_user_policy_en_gb",
    "user_policy_not_installed",
    "machine_policy_not_installed_user_policy_next",
    "machine_policy_not_installed_user_choice_next",
    "user_policy_only",
  ]);
  for (const [name, c] of policies) expect([name, await languageOn(c)]).toEqual([name, c.shows]);
  expect(installedUiLanguages(w["machine_policy_only"]!.installed)).toEqual(["en-GB", "en-US"]);
  expect(installedUiLanguages(w["no_preference"]!.installed)).toEqual(["en-US"]);
  expect(installedUiLanguages("")).toEqual([]);
  // The installed list unreadable: no policy language is skipped, and the tag's case never matters.
  const base = w["user_policy_not_installed"]!;
  expect(await languageOn({ ...base, installed: "" })).toBe("fi-FI");
  const upper = w["user_policy_only"]!;
  expect(await languageOn({ ...upper, installed: upper.installed.toUpperCase() })).toBe("en-GB");
});

it("reads a Linux user's language from LC_ALL, then LC_MESSAGES, then LANG, and none from a C or POSIX locale", async () => {
  expect(posixLocale({ LANG: "nl_NL.UTF-8" })).toBe("nl-NL");
  expect(posixLocale({ LANG: "nl_NL.UTF-8", LC_MESSAGES: "de_DE.UTF-8" })).toBe("de-DE");
  expect(posixLocale({ LANG: "nl_NL.UTF-8", LC_MESSAGES: "de_DE", LC_ALL: "fr_FR.UTF-8" })).toBe(
    "fr-FR",
  );
  expect(posixLocale({ LANG: "sr_RS@latin" })).toBe("sr-RS");
  expect(posixLocale({ LANG: "uk" })).toBe("uk");
  expect(posixLocale({ LANG: "C.UTF-8" })).toBeUndefined();
  expect(posixLocale({ LANG: "nl_NL.UTF-8", LC_ALL: "C" })).toBeUndefined();
  expect(posixLocale({})).toBeUndefined();
  expect(
    await readOsRegion(on("linux", { env: { LANG: "de_AT.UTF-8" }, timeZone: "Europe/Vienna" })),
  ).toEqual({ locale: "de-AT", regions: ["AT"], timeZone: "Europe/Vienna" });
  // A container: no language, a UTC zone.
  expect(await readOsRegion(on("linux", { env: {}, timeZone: "UTC" }))).toEqual({
    locale: undefined,
    regions: [],
    timeZone: "UTC",
  });
});

it("names a time zone's country by its old and new spellings alike, and none for UTC", () => {
  // The same zone under tzdb's current name and the one ICU still knows it by.
  expect(zoneCountry("Europe/Kyiv")).toBe("UA");
  expect(zoneCountry("Europe/Kiev")).toBe("UA");
  expect(zoneCountry("Asia/Kolkata")).toBe("IN");
  expect(zoneCountry("Asia/Calcutta")).toBe("IN");
  expect(zoneCountry("Asia/Ho_Chi_Minh")).toBe("VN");
  expect(zoneCountry("America/Argentina/Buenos_Aires")).toBe("AR");
  expect(zoneCountry("Atlantic/Canary")).toBe("ES");
  for (const none of ["UTC", "Etc/UTC", "Etc/GMT+5", "Not/AZone", undefined])
    expect(zoneCountry(none)).toBeUndefined();
});

// The run's own Node knows these zones: each must name a country, or a
// person in it would read as living nowhere.
it("names a country for every time zone the runtime knows but UTC", () => {
  const nameless = Intl.supportedValuesOf("timeZone").filter(
    (z) => zoneCountry(z) === undefined && !/^(UTC|Etc\/)/.test(z),
  );
  expect(nameless).toEqual([]);
});

// The real OS: what it prints is in the format the parsers read, so a Mac
// or a Windows computer names at least its own region.
it("reads this computer's region from the OS", async () => {
  const region = await readOsRegion();
  const linux = process.platform === "linux";
  const tag = /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(region.locale ?? "");
  expect(linux ? region.locale === posixLocale(process.env) : tag).toBe(true);
  expect(linux || region.regions.length > 0).toBe(true);
  expect(region.regions.filter((r) => !/^[A-Z]{2}$/.test(r))).toEqual([]);

  // The parsers find their value in what the OS really prints.
  const run = (file: string, args: string[]) =>
    execFileSync(file, args, { encoding: "utf8", timeout: 5_000 });
  const reg = `${process.env["SystemRoot"] ?? "C:\\Windows"}\\System32\\reg.exe`;
  const parsed =
    process.platform === "darwin"
      ? appleLocale(run("/usr/bin/defaults", ["read", "-g", "AppleLocale"])).regions.length > 0
      : process.platform === "win32"
        ? regString(
            run(reg, ["query", "HKCU\\Control Panel\\International\\Geo", "/v", "Name"]),
            "Name",
          ) !== undefined
        : true;
  expect(parsed).toBe(true);
});
