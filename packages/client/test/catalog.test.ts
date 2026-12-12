// The client's words for what the core names by code: every code the core
// serves has English that reads its own params, words every value an enum
// param can take, and names what clients show on their own; a code from a
// newer core reads as the core's English (ARCHITECTURE.md, Contract and
// handshake: "a code's English message is shown only by a client that
// doesn't know the code").
import { actionOn, actions, catalog } from "@arroxy/contract/codes";
import { registry } from "@arroxy/contract/codec";
import { browserNames } from "@arroxy/contract/values";
// Registers the records' enums, such as `ToolState`.
import "@arroxy/contract/records";
import type { SchemaAST } from "effect";
import { readdirSync } from "node:fs";
import { IntlMessageFormat } from "intl-messageformat";
import { expect, it } from "vitest";
import { DeviceW } from "@arroxy/contract/writes";
import { catalogs } from "../src/catalogs.ts";
import { loadCatalog, shippedLanguages } from "../src/language.ts";
import { namer, noNames, profileNames } from "../src/names.ts";
import {
  devicePrefName,
  enumOf,
  failureHelpText,
  fixAfterText,
  holdHelpText,
  importLeftText,
  importedText,
  named,
  takesText,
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
/** The params an ICU message reads. */
const argsOf = (els: ReadonlyArray<Element>): string[] =>
  els.flatMap((e) => [
    ...(e.type >= 1 && e.type <= 6 ? [e.value as string] : []),
    ...argsOf(nested(e)),
  ]);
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

it("a profile's key reads as its name: the one the core's profiles hold, a built-in's by the catalog, else the key itself", () => {
  const t = translator("en", catalogs);
  const n = namer(t, {
    ...noNames,
    profiles: profileNames({
      records: [
        { ref: { key: "p_1" }, spec: { name: "My videos" }, message: "My videos" },
        { ref: { key: "p_2" }, spec: { name: "Old" }, message: "Old" },
      ],
    }),
  });
  const back = (profile: string) =>
    text(t, "action", { code: "back_to_profile", message: "", params: { profile } }, undefined, n);
  expect(back("p_1")).toBe("Back to My videos");
  expect(back("builtin.720p")).toBe(`Back to ${catalogs.en.value.BuiltInCode["720p"]}`);
  expect(back("p_unseen")).toBe("Back to p_unseen");
  expect(
    text(
      t,
      "notice",
      { code: "device_profile_removed", message: "", params: { profile: "p_2", now: "p_1" } },
      undefined,
      n,
    ),
  ).toBe("Its profile Old was removed, so it uses My videos");
});

it("has English for every code the core serves, reading only that code's params, and words an action for a record only where that record offers it", () => {
  const wrong: string[] = [];
  const reads = (at: string, words: string, params: object) => {
    const ast = new IntlMessageFormat(words, "en").getAst() as ReadonlyArray<Element>;
    for (const a of argsOf(ast)) if (!(a in params)) wrong.push(`${at}: reads {${a}}, not a param`);
  };
  for (const { kind, code, params, words } of served) {
    if (words === undefined) {
      wrong.push(`${kind}.${code}: no English`);
      continue;
    }
    reads(`${kind}.${code}`, words, params);
  }
  const byRecord = (catalogs.en as unknown as { action_on: Record<string, Record<string, string>> })
    .action_on;
  const on = actionOn as { readonly [code: string]: ReadonlyArray<string> };
  for (const [type, codes] of Object.entries(byRecord))
    for (const [code, words] of Object.entries(codes)) {
      const action = (catalog.action as { readonly [code: string]: { params: object } })[code];
      // A user's own profile is a profile record (`text`'s `recordOf`).
      const record = type === "own_profile" ? "profile" : type;
      if (action === undefined || !(on[code] ?? []).includes(record))
        wrong.push(`action_on.${type}.${code}: no ${type} offers ${code}`);
      else reads(`action_on.${type}.${code}`, words, action.params);
    }
  expect(wrong).toEqual([]);
});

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

it("names every built-in profile, starting profile group, choice, settings layer, tool state, what the import from old Arroxy leaves or fails on, why a setting can't apply here, every video and audio codec, what each pass does, each step's state, where an encoder runs, every encoder and its test's result, in English", () => {
  const t = translator("en", catalogs);
  const unnamed = (
    [
      "BuiltInCode",
      "StartingGroupCode",
      "ChoiceKey",
      "LayerCode",
      "ToolState",
      "ImportLeft",
      "ImportFailed",
      "SettingUnsupported",
      "VideoCodec",
      "AudioCodec",
      "PassOp",
      "StepState",
      "EncoderPlace",
      "EncoderId",
      "EncoderTest",
    ] as const
  ).flatMap((e) =>
    Object.keys(registry.get(e)!).filter(
      (v) => t(`code.value.${e}.${v}`, { defaultValue: "" }) === "",
    ),
  );
  expect(unnamed).toEqual([]);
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
    text(t, "turned_away", { code: "filter", message: "", params: { filter: "filter.title" } }),
  ).toBe("Filtered out by “Title contains”");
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
      code: "styles_dropped",
      message: "",
      params: { language: "uk", container: "MP4" },
    }),
  ).toBe("The Ukrainian subtitles lost their styles in MP4");
  expect(
    text(t, "notice", {
      code: "converted_larger",
      message: "",
      params: { to: "av1", before: 3734456, after: 5078352 },
    }),
  ).toBe(
    "Converted the picture to AV1: 5.1 MB, larger than the 3.7 MB download, which the site had already compressed well",
  );
  expect(
    text(t, "notice", {
      code: "converted_smaller",
      message: "",
      params: { to: "av1", before: 211_000_000, after: 132_000_000 },
    }),
  ).toBe("Converted the picture to AV1: 132 MB instead of 211 MB");
  // A tag no language has reads as itself.
  expect(
    text(t, "notice", { code: "subtitles_missing", message: "", params: { languages: ["xx-?"] } }),
  ).toBe("No subtitles in xx-?");
  expect(text(t, "notice", { code: "from_a_newer_core", message: "Something new happened" })).toBe(
    "Something new happened",
  );
  expect(
    text(t, "action", { code: "take_kind", message: "Download as 3d", params: { kind: "3d" } }),
  ).toBe("Download as 3d");
  // A browser param is the browser's id, which each code's words turn into its maker's name.
  const edge = { browser: "edge", reason: "r", files: "f", command: "c", label: "l", profile: "p" };
  for (const [kind, code] of [
    ["notice", "browser_locked"],
    ["notice", "browser_unreadable"],
    ["notice", "browser_not_shared"],
    ["notice", "browser_keyring_not_shared"],
    ["action", "choose_sites"],
    ["action", "use_browser"],
    ["action", "use_browser_profile"],
  ] as const) {
    const words = text(t, kind, { code, message: "", params: edge });
    expect(words, code).toContain("Microsoft Edge");
    expect(words, code).not.toContain("edge");
  }
  expect(
    text(t, "notice", { code: "browser_locked", message: "", params: { browser: "edge" } }),
  ).toBe("Arroxy can't read Microsoft Edge's sign-ins on Windows");
  // A param its words read that the core didn't send.
  expect(text(t, "hold", { code: "slot", message: "Waiting for a slot" })).toBe(
    "Waiting for a slot",
  );
});

it("every browser id the core can send has a name in the catalog", () => {
  const t = translator("en", catalogs);
  for (const [id, name] of Object.entries(browserNames))
    expect(t(`code.browser.${id}`, { defaultValue: "\u0000" }), id).toBe(name);
});

it("words an action by the record its call names, else by the catalog's words for the action: a task's Remove takes it off the list, a built-in profile's hides it and a user's own deletes it, each brought back in its own words, a result's moves its files to the trash, a sign-in's signs out", () => {
  const t = translator("en", catalogs);
  // Hand-written, modeled on each record's Remove (a removed
  // profile is hidden from pickers, a removed result's files go to the
  // trash, a pushed sign-in's Remove signs out), its core English apart
  // from any catalog words.
  const remove = (ref: object) => ({
    code: "remove",
    message: "Remove it",
    call: { _tag: "remove", batch: [{ ref }] },
  });
  expect(text(t, "action", remove({ _tag: "task", id: "7" }))).toBe("Remove from list");
  expect(text(t, "action", remove({ _tag: "profile", key: "builtin.1080p" }))).toBe("Hide");
  expect(text(t, "action", remove({ _tag: "profile", key: "music" }))).toBe("Delete");
  const restore = (key: string) => ({
    code: "restore_profile",
    message: "Restore it",
    call: { _tag: "edit", batch: [{ ref: { _tag: "profile", key } }] },
  });
  expect([
    text(t, "action", restore("builtin.1080p")),
    text(t, "action", restore("music")),
  ]).toEqual(["Show again", "Restore"]);
  expect(text(t, "action", remove({ _tag: "result", id: "r1" }))).toBe("Move to trash");
  expect(text(t, "action", remove({ _tag: "signin", site: "youtube" }))).toBe("Sign out");
  // A record no words are for reads the catalog's words for the action.
  expect(text(t, "action", remove({ _tag: "add", key: "k" }))).toBe("Remove");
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
        { code: "refused", setting: "speed_limit", reason: "invalid" },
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
    // A setting's key and Settings' reason are codes, never words.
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
    "Your settings couldn't be brought over from your earlier Arroxy: their file is damaged",
    "Each kind of download now has its own folder",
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
    "Not brought over: Speed limit (already changed here, stays as you set it), HDR (already changed here, stays as you set it), Theme (already changed here, stays as you set it), Download shortcut (already changed here, stays as you set it), and profile “Full HD (TV)” (already changed here, stays as you set it)",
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
    "Each kind of download now has its own folder",
    "Profiles no longer add a subfolder such as “Balanced 720p”",
  ]);
  expect(missing).toEqual([]);
});

it("names each device preference by its row's words in Settings, which the import's report uses too: the download shortcut's keys as its row, and the device's own name and its system's locale as no preference", () => {
  const t = translator("en", catalogs);
  const prefs = Object.keys(DeviceW.specFields).filter((k) => k !== "name" && k !== "locale");
  expect(prefs.filter((k) => devicePrefName(t, k) === undefined)).toEqual([]);
  expect(devicePrefName(t, "hotkeyOn")).toBe("Download shortcut");
  expect(devicePrefName(t, "hotkey")).toBe("Download shortcut");
  expect(devicePrefName(t, "name")).toBeUndefined();
  expect(importLeftText(t, { code: "kept_yours", setting: "hotkey" })).toBe(
    "Download shortcut (already changed here, stays as you set it)",
  );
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
  expect(kinds).toEqual(["explore", "browser", "file"]);
  const source: { readonly [kind: string]: object } = {
    explore: { _tag: "explore" },
    browser: { _tag: "browser", browser: "firefox", profile: "Work" },
    file: { _tag: "file" },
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
    "Get access to youtube in a browser, then export your cookies file again",
  );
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
  const on = (kind: string, where: "hold" | "failure" | undefined) =>
    fixAfterText(t, { source: source[kind] }, where);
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

// A profile removed since a download read it is still Back's and Follow's
// target, and the button says it is gone, in the client's language.
it("words Back and Follow to a removed profile as removed, and to one in use as its name alone", () => {
  const t = translator("en", catalogs);
  const words = (code: string, removed: boolean) =>
    text(
      t,
      "action",
      {
        code,
        message: "the core's English",
        params: { profile: "p1", ...(removed ? { removed: true } : {}) },
      },
      { profile: "720p video" },
    );
  expect([
    words("back_to_profile", true),
    words("follow_profile", true),
    words("back_to_profile", false),
    words("follow_profile", false),
  ]).toEqual([
    "Back to 720p video (removed)",
    "Follow 720p video (removed)",
    "Back to 720p video",
    "Follow 720p video",
  ]);
});

// A built-in profile's name is shown by the window from this catalog and by
// the CLI from the core's English message: they are one name.
it("names each built-in profile as the core's English does", () => {
  const catalogued = (catalogs.en as unknown as { value: { BuiltInCode: Record<string, string> } })
    .value.BuiltInCode;
  expect(catalogued).toEqual(registry.get("BuiltInCode"));
});

// A kind is shown by the window from this catalog, its name over what it
// makes, and by the CLI and MCP from the core's English message: one set of
// words, the message reading "‹name›: ‹what it makes›".
it("words each kind by its name and what it makes, which the core's English joins, 'as served' reading Everything", () => {
  const kinds = (
    catalogs.en as unknown as { kind: Record<string, { name: string; makes: string }> }
  ).kind;
  expect(
    Object.fromEntries(
      Object.entries(kinds).map(([k, w]) => [
        k,
        `${w.name}: ${w.makes[0]!.toLowerCase()}${w.makes.slice(1)}`,
      ]),
    ),
  ).toEqual(registry.get("Kind"));
  expect(kinds["as_served"]).toEqual({
    name: "Everything",
    makes: "Video, sound, images or a file, as the link has them",
  });
});

it("words what a field takes from the catalog, its kinds as alternatives, and a code a newer core sent as the core's English", () => {
  const t = translator("en", catalogs);
  // The words for a code that names no param are the core's own, so a client that has the code and one that lacks it agree.
  const plain = Object.entries(catalog.takes).filter(([, e]) => Object.keys(e.params).length === 0);
  expect(plain.length).toBeGreaterThan(10);
  expect(plain.map(([code]) => text(t, "takes", { code, message: "?" }))).toEqual(
    plain.map(([, e]) => e.message),
  );
  expect(
    takesText(t, [
      { code: "number", message: "a number" },
      { code: "null", message: "null" },
    ]),
  ).toBe("a number or null");
  expect(takesText(t, undefined)).toBeUndefined();
  expect(
    takesText(t, [{ code: "zoom_percent", message: "?", params: { min: 50, max: 300 } }]),
  ).toBe("a zoom in percent, 50 to 300");
  // Braces and angle brackets the message shows are literal, never params or tags.
  expect(
    takesText(t, [{ code: "item_name_template", message: "?", params: { fields: "title, id" } }]),
  ).toBe(
    "a name template whose file name holds {title} or {id}, of literal text, / between folders, and fields: {field}, {field:02}, {a|b}; the fields: title, id",
  );
  expect(takesText(t, [{ code: "saved_layer", message: "?" }])).toBe("profile:<key> or defaults");
  expect(takesText(t, [{ code: "from_a_newer_core", message: "a thing only it knows" }])).toBe(
    "a thing only it knows",
  );
});

it("words why a call was refused, not only that it was: a screenshot's limit, a template's field, a key's prefix", () => {
  const t = translator("en", catalogs);
  expect(
    text(t, "problem", { code: "not_a_still_webp", message: "?", params: { side: 2560 } }),
  ).toBe(
    "Not a still WebP with no animation or extra chunks, at most 2560 pixels on its long side",
  );
  expect(
    text(t, "problem", {
      code: "template_no_field",
      message: "?",
      params: { part: "{artist}", field: "artist" },
    }),
  ).toBe("{artist}: no field artist");
  expect(text(t, "problem", { code: "template_unmatched_open", message: "?" })).toBe(
    "An unmatched {",
  );
  expect(text(t, "problem", { code: "template_no_title_or_id", message: "?" })).toBe(
    "The file name names neither {title} nor {id}",
  );
});

// A translation the pipeline refused leaves its key out, so a language's
// catalog may lack keys; a person reads English there, never a blank.
it("words a key in the language that has it, a key it lacks in English, and an unknown key as the default", () => {
  const small = {
    en: { cli: { greet: "Hello {name}", stop: "Stop" } },
    fr: { cli: { greet: "Bonjour {name}" } },
  };
  const t = translator("fr", small);
  expect(t("code.cli.greet", { name: "Ana", defaultValue: "?" })).toBe("Bonjour Ana");
  expect(t("code.cli.stop", { defaultValue: "?" })).toBe("Stop");
  expect(t("code.cli.nothing", { defaultValue: "fallback" })).toBe("fallback");
});

it("words a dropped subtitle track and a container forced for subtitles in the language's own words, whatever kind of subtitles it was, with no English left in them", () => {
  for (const lang of ["uk", "ar"] as const) {
    const t = translator(lang, catalogs);
    for (const kind of ["text", "styled", "bitmap"]) {
      for (const [code, params] of [
        ["track_dropped", { kind, container: "" }],
        ["container_forced", { kind, container: "" }],
      ] as const) {
        const words = text(t, "notice", { code, message: "A bitmap subtitle track", params });
        expect(words, `${lang} ${code} ${kind}`).not.toMatch(/[A-Za-z]/);
      }
    }
    // An older core sent the English phrase as `what` and no `kind`: the sentence is its
    // own English, whole, never empty and never with a bare {kind}.
    const older = "A bitmap subtitle track was left out: MP4 can't hold it";
    expect(
      text(t, "notice", {
        code: "track_dropped",
        message: older,
        params: { what: "bitmap subtitle", container: "MP4" },
      }),
      lang,
    ).toBe(older);
  }
});

it("lists each language it has a catalog file for, up front and to load one at a time, each loading its own file, so a language shipped can't miss its entry", async () => {
  const files = readdirSync(new URL("../src/locales/", import.meta.url))
    .filter((f) => f.endsWith(".json") && !f.endsWith(".source.json"))
    .map((f) => f.slice(0, -".json".length));
  expect(Object.keys(catalogs).toSorted()).toEqual(files.toSorted());
  expect(shippedLanguages.toSorted()).toEqual(files.toSorted());
  for (const lang of files)
    expect(await loadCatalog(lang)).toEqual(catalogs[lang as keyof typeof catalogs]);
  await expect(loadCatalog("xx")).rejects.toThrow("No catalog for xx");
});

// Hand-written, modeled on the holds and the notice the core sends for a
// download that got no answer (tools.ts, sites.ts).  The core can't tell
// offline from blocked, so the words say a VPN or proxy may be needed,
// only if the computer is online, and never that anything is blocked.
it("words a download that got no answer, a tool's or a site's, as a VPN or proxy maybe being needed if the computer is online, never as blocked", () => {
  const t = translator("en", catalogs);
  const hint =
    "If you're online, a VPN or proxy may be needed: turn on its system proxy or TUN mode, or set a proxy in Arroxy's settings.";
  const tool = { code: "no_connection", message: "m", params: { tool: "yt-dlp" } };
  const site = { code: "no_answer", message: "m", params: { site: "youtube" } };
  expect(text(t, "hold", tool)).toBe("Waiting for an internet connection");
  expect(holdHelpText(t, tool)).toBe(`No answer from yt-dlp's download server. ${hint}`);
  expect(text(t, "hold", site)).toBe("No answer from youtube");
  expect(holdHelpText(t, site)).toBe(
    "If you're online, a VPN or proxy may be needed to reach youtube: turn on its system proxy or TUN mode, or set a proxy in Arroxy's settings.",
  );
  expect(
    text(t, "notice", { code: "tool_unreachable", message: "m", params: { tool: "yt-dlp" } }),
  ).toBe(`yt-dlp can't be set up: Arroxy can't download it and keeps trying. ${hint}`);
});

// Hand-written, modeled on the wait and the failure the core sends (outcomes.ts).
it("words a sign-in wait's help by why it is asked, a failure's help, and each downloader's turn as a sentence", () => {
  const t = translator("en", catalogs);
  const wait = (why: string) => ({
    code: "sign_in",
    message: "m",
    params: { site: "instagram", why, tried: [] },
  });
  expect(holdHelpText(t, wait("age"))).toBe(
    "instagram shows this only to accounts old enough to see it. Sign in to instagram with one, and the download goes on by itself.",
  );
  expect(holdHelpText(t, wait("connection"))).toContain("turning away this computer's connection");
  expect(text(t, "hold", wait("expired"))).toBe("Waiting for a new sign-in to instagram");
  expect(text(t, "hold", wait("unknown"))).toBe("Waiting for a sign-in to instagram");
  // A core that gave no reason: the one for a cause it doesn't know.
  expect(
    holdHelpText(t, { code: "sign_in", message: "m", params: { site: "instagram" } }),
  ).toContain("couldn't get this from instagram without a sign-in");
  expect(failureHelpText(t, { code: "not_read", message: "m", params: { site: "vimeo" } })).toBe(
    "The page may have changed. Arroxy gets newer downloaders as they come out.",
  );
  expect(
    failureHelpText(t, {
      code: "sign_in_off",
      message: "m",
      params: { site: "vimeo", why: "age" },
    }),
  ).toBe("vimeo shows this only to accounts old enough to see it.");
  expect(failureHelpText(t, { code: "sign_in_off", message: "m", params: { site: "vimeo" } })).toBe(
    undefined,
  );
  expect(
    triedText(t, "instagram", [
      { engine: "gallery-dl", identity: "anonymous", answer: "refused" },
      { engine: "yt-dlp", identity: "signed_in", answer: "unreadable" },
      {
        engine: "yt-dlp",
        identity: "anonymous",
        answer: { code: "new_answer", message: "It did a new thing" },
      },
    ]),
  ).toEqual([
    "Not signed in, gallery-dl was refused.",
    "Signed in, yt-dlp couldn't read instagram's page.",
    "It did a new thing",
  ]);
});
