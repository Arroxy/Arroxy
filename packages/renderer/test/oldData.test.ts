// What the window says came over from old Arroxy, in one line, for each way it can end.
import i18next from "i18next";
import ICU from "i18next-icu";
import { expect, it } from "vitest";
import { catalogs } from "@arroxy/client/catalogs";
import { namer, noNames } from "@arroxy/client/names";
import type { useText } from "@/i18n";
import en from "../src/locales/en.json" with { type: "json" };
import { type Imported, toldShort, toldWhole } from "../src/screens/upgrade/oldData.ts";

const i18n = i18next.createInstance();
await i18n.use(ICU).init({
  lng: "en",
  resources: { en: { translation: { ...en, code: catalogs.en } } },
});
const sites: { readonly [key: string]: string } = { youtube: "YouTube", instagram: "Instagram" };
const x = {
  t: i18n.t,
  lang: "en",
  name: {
    ...namer(i18n.t, { ...noNames, places: new Map([["videos", "/Users/a/Movies"]]) }),
    site: (key: string) => sites[key] ?? key,
  },
} as unknown as ReturnType<typeof useText>;

const none = { came: { settings: 0, profiles: 0, signInSource: false }, left: [] };
const settings = { came: { settings: 3, profiles: 2, signInSource: false }, left: [] };
const signIns = (states: { readonly [site: string]: string }, others?: true) =>
  ({
    signIns: {
      state: "done",
      sites: Object.entries(states).map(([site, state]) => ({ site, state })),
      ...(others ? { others } : {}),
    } as NonNullable<Imported["signIns"]>,
  }) as const;
const downloads = (came: object, unreadable = 0) => ({
  downloads: {
    state: "done",
    finished: 4,
    unfinished: 0,
    unreadable,
    came: { finished: 4, unfinished: 0, missing: 0, ...came },
  } as NonNullable<Imported["downloads"]>,
});

it.each<[string, Imported, string]>([
  [
    "all of it",
    { ...settings, ...downloads({}), ...signIns({ youtube: "came" }) },
    "Your downloads, sign-ins and settings came over.",
  ],
  [
    "a file that is gone and an entry that can't be read",
    { ...none, ...downloads({ missing: 1 }, 1) },
    "Your downloads came over. The file of 1 download is gone. Some things stayed behind.",
  ],
  [
    "cookies that may hold no sign-in, and a sign-in that ended",
    { ...none, ...signIns({ instagram: "again" }, true) },
    "Your cookies from Explore came over. Instagram needs a new sign-in.",
  ],
  [
    "a setting kept as it was set here, which nobody misses",
    { ...settings, left: [{ code: "kept_yours", setting: "speed_limit" }] },
    "Your settings came over.",
  ],
  [
    "how many downloads at once and how gently, which this Arroxy sets itself",
    { ...settings, left: [{ code: "own_pace" }] },
    "Your settings came over.",
  ],
  [
    "a pacing of one's own, as 1.0.0 recorded it, which nobody misses either",
    { ...settings, left: [{ code: "custom_pacing" }] },
    "Your settings came over.",
  ],
  [
    "a setting this Arroxy can't use",
    { ...settings, left: [{ code: "socks4_proxy" }] },
    "Your settings came over. Some things stayed behind.",
  ],
  [
    "sign-ins that couldn't be read",
    { ...settings, signIns: { state: "failed", sites: [], failed: "unparsable" } },
    "Your settings came over. Your sign-ins couldn't come over: the file is damaged.",
  ],
])("the result says in a line only what is true of %s", (_, imported, line) => {
  expect(toldShort(x, imported).sentences.join(" ")).toBe(line);
});

it("a site already signed in to here is told in the account, where its old sign-in stayed behind", () => {
  expect(
    toldWhole(x, { ...none, ...signIns({ youtube: "came", instagram: "kept_yours" }) }, false),
  ).toEqual(["Sign-ins came over: YouTube", "Instagram: already signed in here"]);
});

it("cookies of other sites are told once: in the line where nothing else came, else in the account", () => {
  const told = (imported: Imported) =>
    [...toldShort(x, imported).sentences, ...toldWhole(x, imported, false)].filter((l) =>
      l.startsWith("Your cookies from Explore"),
    );
  expect(told({ ...none, ...signIns({}, true) })).toHaveLength(1);
  expect(told({ ...settings, ...signIns({}, true) })).toHaveLength(1);
  expect(told({ ...none, ...signIns({ youtube: "came" }, true) })).toHaveLength(1);
});

it("the account names the folder new downloads go to as the core's computer calls it", () => {
  expect(toldWhole(x, settings, true)).toContain(
    "Unless you set a folder, new downloads go to Movies, sorted by kind",
  );
});
