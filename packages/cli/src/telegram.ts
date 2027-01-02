// `arroxy telegram`'s and `arroxy webhook`'s own commands, beside what every
// record type has (tree.ts): connecting the person's Telegram bot and waiting
// for their Start, how it works for them, and the web address the core calls.
// The bot's key and the address, which often holds a secret, are typed at a
// prompt that shows nothing, or piped in, never taken on the command line,
// where shell history and process lists keep them.

import { Effect, Option, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import {
  BOT_FATHER,
  botAnswer,
  botLink,
  botQuestionNames,
  botQuestions,
  type BotSettings,
  hourText,
} from "@arroxy/client/telegram";
import { codeKey } from "@arroxy/client/text";
import { Core, refused } from "./fixed.ts";
import { emit, Exit, secret, withoutSecret } from "./out.ts";
import { reportWrite } from "./report.ts";
import { language, say, wordsFor } from "./say.ts";
import { usageSay } from "./values.ts";
import { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };

const bot = { _tag: "telegram_bot" };
const hook = { _tag: "webhook" };

/** The bot's own words, which the chat and the window say too. */
const botSay = (key: string, values: Obj = {}) =>
  wordsFor()(codeKey("telegram", key), { ...values, defaultValue: key });
const atName = (r: Obj) => `@${String(r["username"] ?? "")}`;
const personOf = (r: Obj) => {
  const p = r["person"] as Obj | undefined;
  return `${String(p?.["name"] ?? "")}${p?.["username"] === undefined ? "" : ` (@${String(p["username"])})`}`;
};

/** How the bot stands, in a line. */
export const telegramState = (r: Obj): string =>
  r["state"] === "connected"
    ? say("telegram.works", { name: atName(r), person: personOf(r) })
    : r["state"] === "connecting"
      ? say("telegram.connecting", { name: atName(r), command: "arroxy telegram code" })
      : say("telegram.none", { page: BOT_FATHER, command: "arroxy telegram connect" });
/** What `show` says of it under how it stands: what keeps it from working, and, where there is a bot or `set` says so, how it works for the person. */
export const telegramLines = (r: Obj, set = r["state"] !== "none"): ReadonlyArray<string> => {
  const s = r as unknown as BotSettings;
  const trouble = r["trouble"];
  return [
    ...(typeof trouble === "string"
      ? [
          `  ${botSay(`trouble.${trouble}.title`)}. ${botSay(`trouble.${trouble}.body`)}`,
          ...(trouble === "key"
            ? [`    ${say("telegram.newKey", { command: "arroxy telegram connect" })}`]
            : []),
        ]
      : []),
    ...(!set
      ? []
      : botQuestionNames.map(
          (q) =>
            `  ${botSay(`${q}.title`)}: ${
              q === "night" && s.night.on
                ? botSay("night_between", {
                    from: hourText(language(), s.night.from),
                    to: hourText(language(), s.night.to),
                  })
                : botSay(`${q}.${botAnswer(s, q)}`)
            }`,
        )),
  ];
};

/** How the web address stands, in a line; the address itself is `webhookLines`' to say. */
export const webhookState = (r: Obj): string => {
  if (r["hasAddress"] !== true) return say("webhook.none", { command: "arroxy webhook address" });
  const last = r["last"] as Obj | undefined;
  return last === undefined
    ? say("webhook.noCall")
    : say(`webhook.last.${String(last["outcome"])}`, { status: String(last["status"] ?? "none") });
};
/** What `show` says of it under that. */
export const webhookLines = (r: Obj): ReadonlyArray<string> =>
  r["hasAddress"] !== true
    ? []
    : [
        ...(r["address"] === undefined
          ? []
          : [`  ${String((withoutSecret(r) as Obj)["address"])}`]),
        ...(r["unencrypted"] === true ? [`  ${say("webhook.unencrypted")}`] : []),
        ...(Number(r["waiting"]) > 0
          ? [`  ${say("webhook.waiting", { count: Number(r["waiting"]) })}`]
          : []),
        ...(["done", "failed", "needsYou"] as const).map(
          (k) => `  ${say(`webhook.${k}`, { on: r[k] === true ? "on" : "off" })}`,
        ),
      ];

const stdin = (what: "tree.keyFromStdin" | "webhook.fromStdin") =>
  Flag.Boolean("stdin").pipe(Flag.withDescription(say(what)), Flag.withDefault(false));
// A secret typed on the command line, refused with the way to give it.
const typed = Argument.String("value").pipe(
  Argument.withDescription("Never taken: pipe it in with --stdin, or type it at the prompt"),
  Argument.optional,
);

const send = (ref: Obj, patch: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    return yield* core.call("edit", { batch: [{ ref, patch }] });
  });
// A write whose end these commands say themselves; a refused one is reported as every write is.
const quietly = (ref: Obj, patch: Obj) =>
  Effect.gen(function* () {
    const r = yield* send(ref, patch);
    const results = (r as { readonly results: ReadonlyArray<Obj> }).results;
    if (results.some((x) => x["outcome"] === "refused")) yield* reportWrite(r);
  });

// The record as it stands now, as `show` prints it, after a change these commands made.
const shown = (ref: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const r = (yield* core.call("get", { ref })) as Obj;
    const [state, lines] =
      ref === bot ? [telegramState(r), telegramLines(r, true)] : [webhookState(r), webhookLines(r)];
    yield* emit("record", r, () => [`${String(r["message"])}: ${state}`, ...lines].join("\n"));
  });
const change = (ref: Obj, patch: Obj) => Effect.andThen(quietly(ref, patch), shown(ref));

/** Says how to press Start, and waits until the person did or the code is no good any more. */
const started = Effect.gen(function* () {
  const core = yield* Core;
  const now = (yield* core.call("get", { ref: bot })) as Obj;
  const connected = (r: Obj) =>
    emit("record", r, () => say("telegram.connected", { name: atName(r), person: personOf(r) }));
  if (now["state"] === "connected") return yield* connected(now);
  const code = now["code"] as Obj | undefined;
  if (code === undefined) return yield* shown(bot);
  yield* emit("record", now, () =>
    say("telegram.open", {
      link: botLink(String(now["username"]), String(code["code"])),
      text: `/start ${String(code["code"])}`,
    }),
  );
  const left = Date.parse(String(code["until"])) - Date.now();
  const end = yield* core.watch({ of: bot }).pipe(
    Stream.filter(
      (e) =>
        (e as Obj)["_tag"] === "record" && ((e as Obj)["record"] as Obj)["state"] !== "connecting",
    ),
    Stream.map((e) => (e as Obj)["record"] as Obj),
    Stream.runHead,
    Effect.timeoutOption(Math.max(0, left)),
    Effect.map(Option.flatten),
  );
  if (Option.isSome(end) && end.value["state"] === "connected") return yield* connected(end.value);
  yield* emit("status", { code: "code_passed" }, () =>
    say("telegram.passed", { command: "arroxy telegram code" }),
  );
  return yield* new Exit({ code: 5 });
});

const connect = Command.make("connect", { typed, stdin: stdin("tree.keyFromStdin") }, (i) =>
  Effect.gen(function* () {
    if (Option.isSome(i.typed))
      return yield* usageSay("tree.keyOnCommandLine", {
        command: "arroxy telegram connect --stdin",
      });
    const key = yield* secret(say("telegram.keyPrompt", { page: BOT_FATHER }), i.stdin);
    if (key === "") return yield* usageSay("tree.keyNone");
    yield* quietly(bot, { key });
    yield* started;
  }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Connect your own Telegram bot by the key BotFather gave, then wait until you press Start in it (exit code 5: nobody did within 10 minutes)",
  ),
);
const code = Command.make("code", {}, () =>
  Effect.andThen(quietly(bot, { newCode: true }), started).pipe(
    Effect.catchTag("Refused", refused),
  ),
).pipe(Command.withDescription("Make a new code to press Start with, and wait for it"));

const answer = (q: "asksFirst" | "about" | "progress", what: string, name: string = q) =>
  Flag.Literals(name, botQuestions[q]).pipe(Flag.withDescription(what), Flag.optional);
// `off`, or the hours: 22-8.
const nightOf = (word: string): BotSettings["night"] | { readonly on: false } | undefined => {
  if (word === "off") return { on: false };
  const [, from, to] = /^(\d{1,2})-(\d{1,2})$/.exec(word) ?? [];
  const hours = [Number(from), Number(to)];
  return hours.every((h) => Number.isInteger(h) && h <= 23)
    ? { on: true, from: hours[0]!, to: hours[1]! }
    : undefined;
};
const set = Command.make(
  "set",
  {
    asksFirst: answer(
      "asksFirst",
      "What it asks about before it downloads: only playlists and channels (lists), every link (always) or none (never)",
      "ask",
    ),
    about: answer(
      "about",
      "Which downloads it writes about: what you sent it, or all, so Telegram sees all their titles",
    ),
    progress: answer(
      "progress",
      "What becomes of the message that said how far a download is, once it is done: delete or keep",
    ),
    night: Flag.String("night").pipe(
      Flag.withDescription("The hours its messages come without a sound, such as 22-8, or off"),
      Flag.optional,
    ),
  },
  (i) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const patch: { [k: string]: unknown } = {};
      for (const q of ["asksFirst", "about", "progress"] as const)
        if (Option.isSome(i[q])) patch[q] = i[q].value;
      if (Option.isSome(i.night)) {
        const night = nightOf(i.night.value);
        if (night === undefined) return yield* usageSay("telegram.badNight");
        const was = (yield* core.call("get", { ref: bot })) as Obj;
        patch["night"] = { ...(was["night"] as Obj), ...night };
      }
      if (Object.keys(patch).length === 0)
        return yield* usageSay("telegram.nothingSet", { command: "arroxy telegram set --help" });
      yield* change(bot, patch);
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription("Change how it works for you, as Settings in its chat does"),
  Command.withExamples([
    {
      command: "arroxy telegram set --ask always --night 22-8",
      description: "Ask first, and no sound at night",
    },
  ]),
);

const BY_LINK = "by-link";
const profile = Command.make(
  "profile",
  {
    profile: Argument.String("profile").pipe(
      Argument.withDescription(
        `${BY_LINK}, for what arroxy links gives each link, or a profile's key, as arroxy profile list prints it; without one, says which`,
      ),
      Argument.optional,
    ),
  },
  (i) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const w = yield* Wording;
      const own = Effect.map(core.call("find", { of: { _tag: "device", where: {} } }), (r) =>
        (r as { readonly records: ReadonlyArray<Obj> }).records.find((d) => d["bot"] === true),
      );
      const device = yield* own;
      if (device === undefined)
        return yield* usageSay("telegram.noBot", { command: "arroxy telegram connect" });
      if (Option.isSome(i.profile))
        yield* quietly(
          device["ref"] as Obj,
          i.profile.value === BY_LINK
            ? { oneProfile: null }
            : { activeProfile: i.profile.value, oneProfile: true },
        );
      const spec = ((yield* own) ?? device)["spec"] as Obj;
      const key = String(spec["activeProfile"]);
      const one = spec["oneProfile"] === true;
      return yield* emit("record", { profile: key, every: one }, () =>
        say(one ? "telegram.oneProfile" : "telegram.byLink", {
          profile: `${w.name.profile(key)} (${key})`,
          command: "arroxy links",
        }),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription("Which profile the links you send it get"),
  Command.withExamples([
    {
      command: "arroxy telegram profile builtin.720p",
      description: "Every link you send comes as 720p video",
    },
  ]),
);
export const telegramCommands = [connect, code, set, profile] as const;

const address = Command.make("address", { typed, stdin: stdin("webhook.fromStdin") }, (i) =>
  Effect.gen(function* () {
    if (Option.isSome(i.typed))
      return yield* usageSay("webhook.onCommandLine", {
        command: "arroxy webhook address --stdin",
      });
    const to = yield* secret(say("webhook.prompt"), i.stdin);
    if (to === "") return yield* usageSay("webhook.nothing");
    yield* change(hook, { address: to });
  }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Give the address, typed at a prompt or piped in, since it often holds a secret",
  ),
);
const on = (name: string, what: string) =>
  Flag.Literals(name, ["on", "off"] as const).pipe(Flag.withDescription(what), Flag.optional);
const when = Command.make(
  "set",
  {
    done: on("done", "Call it when a download is done"),
    failed: on("failed", "Call it when a download failed"),
    needsYou: on("needs-you", "Call it when a download asks a question or wants a sign-in"),
  },
  (i) =>
    Effect.gen(function* () {
      const patch: { [k: string]: unknown } = {};
      for (const k of ["done", "failed", "needsYou"] as const)
        if (Option.isSome(i[k])) patch[k] = i[k].value === "on";
      if (Object.keys(patch).length === 0)
        return yield* usageSay("telegram.nothingSet", { command: "arroxy webhook set --help" });
      yield* change(hook, patch);
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription("Choose when the address is called"),
  Command.withExamples([
    {
      command: "arroxy webhook set --needs-you on",
      description: "Also when a download waits for you",
    },
  ]),
);
export const webhookCommands = [address, when] as const;
