// The client's words for what the core names by code: every code the core
// serves has English that reads its own params, words every value an enum
// param can take, and names what clients show on their own; a code from a
// newer core reads as the core's English (ARCHITECTURE.md, Contract and
// handshake: "a code's English message is shown only by a client that
// doesn't know the code").
import { offInRelease, partsOff } from "@arroxy/contract/areas";
import { choiceOptions } from "@arroxy/contract/choices";
import { actions, catalog } from "@arroxy/contract/codes";
// Registers the records' enums, such as `ToolState`.
import "@arroxy/contract/records";
import type { SchemaAST } from "effect";
import { readFileSync, readdirSync } from "node:fs";
import { IntlMessageFormat } from "intl-messageformat";
import { expect, it } from "vitest";
import { catalogs } from "../src/catalogs.ts";
import { catalogFile, shippedLanguages } from "../src/language.ts";
import { namer, noNames } from "../src/names.ts";
import {
  choiceValueText,
  enumOf,
  failureHelpText,
  fixAfterText,
  holdHelpText,
  importedText,
  named,
  text,
  translator,
  triedText,
} from "../src/text.ts";

// An ICU message's parsed elements (`@formatjs/icu-messageformat-parser`):
// types 1 to 6 read the param their `value` names, 5 is a select; plural
// and select options and tags nest more.
type Element = {
  readonly type: number;
  readonly value?: unknown;
  readonly options?: { readonly [o: string]: { readonly value: ReadonlyArray<Element> } };
  readonly children?: ReadonlyArray<Element>;
};
const nested = (e: Element) => [
  ...Object.values(e.options ?? {}).flatMap((o) => o.value),
  ...(e.children ?? []),
];
/**
 * How a message reads each param: the options of each select on it, or
 * `null` read plain; inside a select on a param, such as its `other` for a
 * newer core's value, reading that param plain is its fallback.
 */
const readsOf = (
  els: ReadonlyArray<Element>,
  selected: ReadonlyArray<string> = [],
): ReadonlyArray<readonly [string, ReadonlyArray<string> | null]> =>
  els.flatMap((e) => {
    const p = e.value as string;
    return [
      ...(e.type === 5
        ? [[p, Object.keys(e.options ?? {})] as const]
        : e.type >= 1 && e.type <= 6 && !selected.includes(p)
          ? [[p, null] as const]
          : []),
      ...readsOf(nested(e), e.type === 5 ? [...selected, p] : selected),
    ];
  });

const en = catalogs.en as unknown as {
  readonly [kind: string]: { readonly [code: string]: string };
};
const served = Object.entries(catalog).flatMap(([kind, table]) =>
  Object.entries(
    table as { [code: string]: { params: Record<string, { ast: SchemaAST.AST }> } },
  ).map(([code, entry]) => ({ kind, code, params: entry.params, words: en[kind]?.[code] })),
);

it("reads an enum param in a choice of words for every value it can take, or by the name the catalog gives the value", () => {
  const wrong: string[] = [];
  const seen: string[] = [];
  for (const { kind, code, params, words } of served) {
    if (words === undefined) continue;
    const reads = readsOf(new IntlMessageFormat(words, "en").getAst() as ReadonlyArray<Element>);
    for (const [p, s] of Object.entries(params)) {
      const e = enumOf(s.ast);
      if (e === undefined) continue;
      seen.push(`${kind}.${code}.${p}`);
      const byName = (named as ReadonlyArray<string>).includes(e.id);
      for (const [, options] of reads.filter(([q]) => q === p)) {
        if (e.list && !byName) wrong.push(`${kind}.${code}: reads {${p}}, a list of codes`);
        else if (byName && options !== null)
          wrong.push(`${kind}.${code}: selects on {${p}}, which reads as its name`);
        if (!byName && options === null) wrong.push(`${kind}.${code}: reads {${p}} as its code`);
        for (const v of byName || options === null ? [] : e.values)
          if (!options!.includes(v)) wrong.push(`${kind}.${code}: no words for {${p}} ${v}`);
      }
    }
  }
  // It sees an enum's value, one inside a wider union, and a list of them.
  expect(seen).toEqual(
    expect.arrayContaining([
      "hold.slot.resource",
      "notice.not_honored.choice",
      "failure.wrong_kind.has",
    ]),
  );
  expect(wrong).toEqual([]);
});

it("reads a code in a language's catalog with its enum values worded, a choice by its name, a language by its name, a list as a list and a size in bytes as the window shows a size, and a code or a value it lacks as the core's English", () => {
  const t = translator("en", catalogs);
  expect(text(t, "hold", { code: "slot", message: "", params: { resource: "cpu" } })).toBe(
    "Waiting for a free CPU slot",
  );
  expect(
    text(t, "notice", {
      code: "choice_retired",
      message: "",
      params: { choice: "quality.height" },
    }),
  ).toBe("“Highest quality” is no longer honored");
  expect(
    text(t, "notice", {
      code: "nothing_kept",
      message: "",
      params: { count: 3, filters: ["filter.tab", "filter.title"], entryWord: "videos" },
    }),
  ).toBe("Nothing kept to download: “Channel tabs” and “Title contains” turned 3 videos away");
  expect(
    text(t, "action", { code: "take_languages", message: "", params: { languages: ["en", "fr"] } }),
  ).toBe("Download the subtitles in English and French");
  expect(
    text(t, "notice", {
      code: "converted_smaller",
      message: "",
      params: { to: "av1", before: 211_000_000, after: 132_000_000 },
    }),
  ).toBe("Converted the picture to AV1: 132 MB instead of 211 MB");
  expect(text(t, "notice", { code: "from_a_newer_core", message: "Something new happened" })).toBe(
    "Something new happened",
  );
  expect(
    text(t, "action", { code: "take_kind", message: "Download as 3d", params: { kind: "3d" } }),
  ).toBe("Download as 3d");
  // A browser param is the browser's id, which each code's words turn into its maker's name.
  expect(
    text(t, "notice", { code: "browser_locked", message: "", params: { browser: "edge" } }),
  ).toBe("Arroxy can't read Microsoft Edge's sign-ins on Windows");
});

it("words the import from old Arroxy's report line by line from the catalog: that this is the new Arroxy, why nothing came over, what came, where downloads go, which profiles lost their subfolder, and what was left, each with the profile or path it names", () => {
  const en = translator("en", catalogs);
  const missing: string[] = [];
  // English that reads only the catalog's words, never a line's fallback.
  const t: typeof en = (key, values) => {
    const words = en(key, { ...values, defaultValue: "\u0000" });
    if (words === "\u0000") missing.push(key);
    return words === "\u0000" ? values.defaultValue : words;
  };
  expect(
    importedText(t, "en", {
      came: { settings: 3, profiles: 1, signInSource: true, folder: "/Users/a/Movies" },
      left: [
        { code: "queue" },
        { code: "browser_sites" },
        { code: "refused", setting: "device", reason: "invalid" },
        { code: "profile_subfolder", profile: "Lectures" },
        { code: "inside_old_folder", setting: "cookies_file", path: "/old/cookies.txt" },
        { code: "icon_unfit", profile: "Clips" },
      ],
    }),
  ).toEqual([
    "This is the new Arroxy, rebuilt from the ground up, so some things work differently.",
    "Brought over from your earlier Arroxy: your settings, 1 profile, and where your sign-ins come from",
    "Downloads still go to /Users/a/Movies",
    // The sites that read the browser are left to Choose sites, beside these lines.
    "Profiles no longer add a subfolder: “Lectures” now saves straight into the download folder",
    // A whole layer refused names no Settings row, and Settings' code is never words.
    "Not brought over: your queue, a setting Arroxy refused, a file inside your earlier Arroxy's folder (/old/cookies.txt), and a profile's icon (profile “Clips”)",
  ]);
  expect(
    importedText(t, "en", {
      came: { settings: 0, profiles: 0, signInSource: false },
      left: [{ code: "history" }],
      failed: "unparsable",
    }),
  ).toEqual([
    "This is the new Arroxy, rebuilt from the ground up, so some things work differently.",
    "Your settings couldn't be brought over from your earlier Arroxy: the file is damaged",
    "Unless you set a folder, new downloads go to Downloads, Music, Pictures, or Videos, sorted by kind",
    "Profiles no longer add a subfolder such as “Balanced 720p”",
    "Not brought over: your download history",
  ]);
  // What the person had already changed names the setting, the choice, the device's preference or the profile, from the core's data.
  expect(
    importedText(t, "en", {
      came: { settings: 1, profiles: 0, signInSource: false },
      left: [
        { code: "kept_yours", setting: "speed_limit" },
        { code: "kept_yours", setting: "quality.hdr" },
        { code: "kept_yours", setting: "theme" },
        // The download shortcut and its keys are one Settings row, named once.
        { code: "kept_yours", setting: "hotkeyOn" },
        { code: "kept_yours", setting: "hotkey" },
        { code: "kept_yours", profile: "Full HD (TV)" },
      ],
    }).at(-1),
  ).toBe(
    "Not brought over: Speed limit (already changed here, stays as you set it), HDR (already changed here, stays as you set it), Light or dark (already changed here, stays as you set it), Download shortcut (already changed here, stays as you set it), and profile “Full HD (TV)” (already changed here, stays as you set it)",
  );
  // Bug: a refused setting read only as "a setting Arroxy refused", every
  // one as that one phrase.  Each names its setting, its path and why.
  expect(
    importedText(t, "en", {
      came: { settings: 1, profiles: 0, signInSource: false },
      left: [
        { code: "refused", setting: "tools.ffmpeg", path: "D:\\ffmpeg.exe", reason: "no_ffprobe" },
        { code: "refused", setting: "tools.yt-dlp", path: "D:\\yt-dlp.exe", reason: "missing" },
        {
          code: "refused",
          profile: "Archive",
          setting: "folder",
          path: "Media/Archive",
          reason: "relative",
        },
        { code: "refused", setting: "speed_limit", reason: "invalid" },
      ],
    }).at(-1),
  ).toBe(
    "Not brought over: Your own FFmpeg, run instead of Arroxy's (D:\\ffmpeg.exe): no ffprobe is beside it, Your own yt-dlp, run instead of Arroxy's (D:\\yt-dlp.exe): nothing is there, Folder (profile “Archive”, Media/Archive): it isn't a full path, and Speed limit: Arroxy refused it",
  );
  // A Mac's core that serves no Pictures: named as that computer does, and only what it serves.
  const mac = new Map([
    ["downloads", "/Users/a/Downloads"],
    ["music", "/Users/a/Music"],
    ["videos", "/Users/a/Movies"],
  ]);
  expect(
    importedText(
      t,
      "en",
      { came: { settings: 1, profiles: 0, signInSource: false }, left: [] },
      namer(t, { ...noNames, places: mac }),
    ),
  ).toContain(
    "Unless you set a folder, new downloads go to Downloads, Music, or Movies, sorted by kind",
  );
  // A part with nothing in it is left out.
  expect(
    importedText(t, "en", {
      came: { settings: 1, profiles: 0, signInSource: true },
      left: [{ code: "browser_sites" }],
    }),
  ).toEqual([
    "This is the new Arroxy, rebuilt from the ground up, so some things work differently.",
    "Brought over from your earlier Arroxy: your settings and where your sign-ins come from",
    "Unless you set a folder, new downloads go to Downloads, Music, Pictures, or Videos, sorted by kind",
    "Profiles no longer add a subfolder such as “Balanced 720p”",
  ]);
  expect(missing).toEqual([]);
});

// A sign-in's fix says where the site's sign-in comes from, so every
// kind of source the contract names has words in each fix, which the
// catalog's English gives and a newer core's kind falls back from.
it("words every source a sign-in's fix can name, the browser with its profile", () => {
  const t = translator("en", catalogs);
  const kinds = (
    actions.sign_in.params["source"] as unknown as {
      readonly members: ReadonlyArray<{
        readonly fields: { readonly _tag: { readonly literal: string } };
      }>;
    }
  ).members.map((m) => m.fields._tag.literal);
  expect(kinds).toEqual(["explore", "browser", "file", "extension"]);
  const source: { readonly [kind: string]: object } = {
    explore: { _tag: "explore" },
    browser: { _tag: "browser", browser: "firefox", profile: "Work" },
    file: { _tag: "file" },
    extension: { _tag: "extension" },
  };
  const words = (code: string, kind: string) =>
    text(t, "action", {
      code,
      message: "the core's English",
      params: { site: "youtube", source: source[kind] },
    });
  for (const code of ["sign_in", "sign_in_other_account", "get_access", "confirm_at_site"])
    for (const kind of kinds.filter((k) => k !== "explore"))
      expect(words(code, kind)).not.toContain("the core's English");
  expect(words("confirm_at_site", "browser")).toBe("Confirm it's you at youtube in Firefox (Work)");
  expect(words("get_access", "file")).toBe(
    "Get access to youtube in a browser, then export your cookies file",
  );
  expect(words("sign_in", "extension")).toBe("Sign in to youtube in your browser");
  // No browser picked yet: the fix says to pick one.
  expect(
    text(t, "action", {
      code: "sign_in",
      message: "core",
      params: { site: "youtube", source: { _tag: "browser" } },
    }),
  ).toBe("Sign in to youtube in the browser you pick in Settings");
  expect(words("confirm_at_site", "explore")).toBe("Confirm it's you");
  // Explore's fix that clears an account first says it signs the person out of it.
  expect(
    text(t, "action", {
      code: "sign_in_other_account",
      message: "core",
      params: { site: "youtube", source: { _tag: "explore" }, account: "Google" },
    }),
  ).toBe("Sign in with another account (signs you out of Google here first)");
  expect(words("sign_in_other_account", "explore")).toBe("Sign in with another account");
  // What follows, by where the fix sits: a failure's Retry, a hold's own
  // recheck only where the browser gives the sign-in, nothing for Explore's.
  const on = (kind: string, where: "hold" | "failure" | undefined, code = "sign_in") =>
    fixAfterText(t, { code, params: { source: source[kind] } }, where);
  // Access got for the account is told to no one, so the person tries again.
  expect(on("browser", "hold", "get_access")).toBe("Then try the download again");
  expect([
    on("browser", "hold"),
    on("browser", "failure"),
    on("file", "failure"),
    on("file", "hold"),
    on("explore", "failure"),
    on("browser", undefined),
  ]).toEqual([
    "Arroxy checks again by itself",
    "Then retry the download",
    "Then retry the download",
    undefined,
    undefined,
    undefined,
  ]);
});

it("lists each language it has a catalog file for, up front and to fetch one at a time, each naming its own file, so a language shipped can't miss its entry", () => {
  const files = readdirSync(new URL("../src/locales/", import.meta.url))
    .filter((f) => f.endsWith(".json") && !f.endsWith(".source.json"))
    .map((f) => f.slice(0, -".json".length));
  expect(Object.keys(catalogs).toSorted()).toEqual(files.toSorted());
  expect(shippedLanguages.toSorted()).toEqual(files.toSorted());
  for (const lang of files)
    expect(JSON.parse(readFileSync(catalogFile(lang)!, "utf8"))).toEqual(
      catalogs[lang as keyof typeof catalogs],
    );
  expect(catalogFile("xx")).toBeUndefined();
});

// Hand-written, modeled on the wait and the failure the core sends (outcomes.ts).
it("words a sign-in wait's help by why it is asked, a failure's help, and each downloader's turn as a sentence", () => {
  const t = translator("en", catalogs);
  const wait = {
    code: "sign_in",
    message: "m",
    params: { site: "instagram", why: "age", tried: [] },
  };
  expect(holdHelpText(t, wait)).toBe(
    "instagram shows this only to accounts old enough to see it. Sign in to instagram with one, and the download goes on by itself.",
  );
  expect(failureHelpText(t, { code: "not_read", message: "m", params: { site: "vimeo" } })).toBe(
    "The page may have changed. Arroxy gets newer downloaders as they come out.",
  );
  // A tool's own words for its error follow, as the core passed them on.
  expect(
    failureHelpText(t, {
      code: "pass_failed",
      message: "m",
      params: {
        tool: "ffmpeg",
        output: "media",
        said: "embed.0.en.srt: Invalid data found when processing input",
      },
    }),
  ).toBe("ffmpeg said: “embed.0.en.srt: Invalid data found when processing input”");
  expect(
    triedText(t, {
      params: {
        site: "instagram",
        tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "refused" }],
      },
    }),
  ).toEqual(["Not signed in, gallery-dl was refused."]);
});

// Bug: seven choices, and later 22 codes of the Library's, had no words in the
// catalog, so they read in English in every language.
it("has words of its own for every code a release serves and every value a choice offers", () => {
  const off = partsOff(offInRelease);
  const silent = served.filter(
    ({ kind, code, words }) =>
      words === undefined && !(kind === "action" ? off.actions : off.codes).has(code),
  );
  expect(silent.map(({ kind, code }) => `${kind}.${code}`)).toEqual([]);
  const unworded = Object.entries(choiceOptions).flatMap(([key, options]) =>
    (options ?? []).flatMap((o) =>
      choiceValueText(translator("en", catalogs), key, o.value, "none") === "none"
        ? [`${key}: ${String(o.value)}`]
        : [],
    ),
  );
  expect(unworded).toEqual([]);
});

// The downloader's words are the site's and the tool's text: they show as
// they came, after Arroxy's sentence, never read as the catalog's markup.
it("a turn's line ends with what its downloader said, as it said it", () => {
  const t = translator("en", catalogs);
  expect(
    triedText(t, {
      params: {
        site: "youtube",
        tried: [
          {
            engine: "yt-dlp",
            identity: "anonymous",
            answer: "turned_away",
            said: "Sign in to confirm you’re not a bot. {site} <b>x</b>",
          },
        ],
      },
    }),
  ).toEqual([
    "Not signed in, yt-dlp was turned away by youtube. yt-dlp said: “Sign in to confirm you’re not a bot. {site} <b>x</b>”",
  ]);
});

// ARCHITECTURE.md, Daemon, "Usage reports go only where the daemon is told":
// what goes out is named in one account, whichever client shows it.
it("words the usage-reports notices in the core's own English, so what reports send reads the same from every client", () => {
  for (const code of [
    "usage_reports_unanswered",
    "usage_reports_uses_unanswered",
    "usage_reports_on",
  ] as const)
    expect(en["notice"]?.[code]).toBe(catalog.notice[code].message);
});
