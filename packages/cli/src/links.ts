// `arroxy links`: which profile a link gets, the list the window's Profiles
// for links page shows, in the order it is read, and its lines changed one at
// a time.  A line is named by the word its row starts with: a site by its
// key, name or a link to it, a kind of link or a link with one thing by its
// setting's, and the device's own profile as everything-else.  Each command
// sends one edit of the record that holds the line, as `arroxy setting set`,
// `arroxy site set` and `arroxy device set` do.

import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { kindLines, lineSettings, onlyLines } from "@arroxy/contract/values";
import { Core, refused } from "./fixed.ts";
import { emit } from "./out.ts";
import { reportWrite } from "./report.ts";
import { say } from "./say.ts";
import { usageSay } from "./values.ts";
import { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };
interface Line {
  readonly line: string;
  readonly profile: string;
  readonly on: boolean;
}

const REST = "everything-else";
const settings: { readonly [line: string]: string } = lineSettings;
const onlySettings: ReadonlyArray<string> = onlyLines.map((l) => lineSettings[l]);

/** Such a line's value in words, as `setting show` and `setting list` say it; none for another setting. */
export const lineValueWords = (key: string, value: unknown, w: Wording): string | undefined => {
  if (!Object.values(settings).includes(key)) return undefined;
  const v = value as { readonly profile?: unknown; readonly on?: unknown } | null;
  if (typeof v?.profile !== "string") return undefined;
  const asks = v.on !== true && onlySettings.includes(key);
  return say("links.value", {
    profile: w.name.profile(v.profile),
    state: v.on === true ? "on" : asks ? "asks" : "off",
  });
};

const records = (of: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const out: Array<Obj> = [];
    let after: unknown;
    do {
      const page = (yield* core.call("find", {
        of,
        page: { limit: 100, ...(after === undefined ? {} : { after }) },
      })) as Obj;
      out.push(...((page["records"] as ReadonlyArray<Obj> | undefined) ?? []));
      after = page["next"];
    } while (after !== undefined);
    return out;
  });
const thisDevice = Effect.map(
  records({ _tag: "device", where: {} }),
  (ds) => ds.find((d) => d["thisSession"] === true) ?? {},
);
const settingLine = (line: string) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const r = (yield* core.call("get", {
      ref: { _tag: "setting", key: settings[line] },
    })) as Obj;
    const v = ((r["spec"] as Obj)["value"] ?? r["shipped"]) as Omit<Line, "line">;
    return { line, profile: v.profile, on: v.on };
  });

const show = Effect.gen(function* () {
  const w = yield* Wording;
  const device = (yield* thisDevice)["spec"] as Obj;
  const sites = (yield* records({ _tag: "site", where: {} })).map((r): Line => {
    const spec = r["spec"] as Obj;
    return {
      line: String((r["ref"] as Obj)["site"]),
      profile: String(spec["profile"]),
      on: spec["off"] !== true,
    };
  });
  const ofKinds = yield* Effect.forEach(kindLines, settingLine);
  const ofOne = yield* Effect.forEach(onlyLines, settingLine);
  const rest = String(device["activeProfile"]);
  const one = device["oneProfile"] === true;
  yield* emit(
    "record",
    {
      oneProfile: one,
      sites,
      kinds: ofKinds,
      everythingElse: rest,
      onlyOneThing: ofOne,
    },
    () => {
      const wide = Math.max(
        REST.length,
        ...[...sites, ...ofKinds, ...ofOne].map((l) => l.line.length),
      );
      // With its key, which is what `set` takes.
      const named = (profile: string) => `${w.name.profile(profile)} (${profile})`;
      const row = (line: string, words: string) => `    ${line.padEnd(wide)}  ${words}`;
      const rows = (lines: ReadonlyArray<Line>, asks = false) =>
        lines.map((l) =>
          row(
            l.line,
            say("links.value", {
              profile: named(l.profile),
              state: l.on ? "on" : asks ? "asks" : "off",
            }),
          ),
        );
      const restRow = row(REST, named(rest));
      return [
        say(one ? "links.oneProfile" : "links.heading"),
        ...(one
          ? [restRow]
          : [
              ...(sites.length === 0 ? [] : [`  ${say("links.sites")}`, ...rows(sites)]),
              `  ${say("links.kinds")}`,
              ...rows(ofKinds),
              `  ${say("links.rest")}`,
              restRow,
            ]),
        `  ${say("links.only")}`,
        ...rows(ofOne, true),
        say(one ? "links.howBack" : "links.how", {
          set: "arroxy links set <line> <profile>",
          off: "arroxy links off <line>",
          all: "arroxy links by-link",
        }),
      ].join("\n");
    },
  );
}).pipe(Effect.catchTag("Refused", refused));

const write = (ref: Obj, patch: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    yield* reportWrite(yield* core.call("edit", { batch: [{ ref, patch }] }));
  });
const deviceWrite = (patch: Obj) =>
  Effect.flatMap(thisDevice, (d) => write(d["ref"] as Obj, patch));

// Whether the site `word` names has a line; a word that names none is left for
// the core to refuse.
const hasLine = (word: string) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const r = (yield* core.call("get", { ref: { _tag: "site", site: word } })) as Obj;
    return r["_tag"] === "absent" || (r["spec"] as Obj | undefined)?.["profile"] !== undefined;
  });
const noLine = (word: string) =>
  usageSay("links.noLine", { line: word, command: `arroxy links set ${word} <profile>` });

const line = Argument.String("line").pipe(
  Argument.withDescription(
    "A site, by its name or a link to it, or music, podcasts, everything-else, pictures or sound",
  ),
);
const set = Command.make(
  "set",
  {
    line,
    profile: Argument.String("profile").pipe(
      Argument.withDescription("The profile's key, as `arroxy profile list` prints it"),
    ),
  },
  (i) =>
    Effect.gen(function* () {
      if (i.line === REST) return yield* deviceWrite({ activeProfile: i.profile });
      const key = settings[i.line];
      return yield* key === undefined
        ? write({ _tag: "site", site: i.line }, { profile: i.profile })
        : write({ _tag: "setting", key }, { value: { profile: i.profile, on: true } });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription("Give a line a profile, which switches it on; a site gets a line so"),
  Command.withExamples([
    { command: "arroxy links set music builtin.audio", description: "Music comes as sound" },
    {
      command: "arroxy links set instagram builtin.images",
      description: "Instagram links come as images",
    },
    {
      command: "arroxy links set everything-else builtin.720p",
      description: "Every link without a line of its own comes as 720p video",
    },
  ]),
);
const switched = (name: "on" | "off", about: string) =>
  Command.make(name, { line }, (i) =>
    Effect.gen(function* () {
      if (i.line === REST)
        return yield* usageSay("links.restStays", {
          command: `arroxy links set ${REST} <profile>`,
        });
      const key = settings[i.line];
      if (key === undefined && !(yield* hasLine(i.line))) return yield* noLine(i.line);
      if (key === undefined)
        return yield* write({ _tag: "site", site: i.line }, { off: name === "off" ? true : null });
      const { profile } = yield* settingLine(i.line);
      return yield* write({ _tag: "setting", key }, { value: { profile, on: name === "on" } });
    }).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(Command.withDescription(about));
const remove = Command.make(
  "remove",
  { site: Argument.String("site").pipe(Argument.withDescription("The site")) },
  (i) =>
    Effect.gen(function* () {
      if (i.site === REST || settings[i.site] !== undefined)
        return yield* usageSay("links.staysOff", { command: `arroxy links off ${i.site}` });
      if (!(yield* hasLine(i.site))) return yield* noLine(i.site);
      return yield* write({ _tag: "site", site: i.site }, { profile: null });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Remove a site's line"));

export const linksCommand = Command.make("links", {}, () => show).pipe(
  Command.withDescription("Which profile a link gets: show the list, or change a line of it"),
  Command.withSubcommands([
    set,
    switched("on", "Switch a line on again"),
    switched(
      "off",
      "Switch a line off: its links go by the next one; for pictures and sound, Arroxy asks you",
    ),
    remove,
    Command.make("one-profile", {}, () =>
      deviceWrite({ oneProfile: true }).pipe(Effect.catchTag("Refused", refused)),
    ).pipe(
      Command.withDescription("Give every link one profile, everything-else's; the lines are kept"),
    ),
    Command.make("by-link", {}, () =>
      deviceWrite({ oneProfile: null }).pipe(Effect.catchTag("Refused", refused)),
    ).pipe(Command.withDescription("Go by the lines again")),
  ]),
);
