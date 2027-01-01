// `arroxy ai`'s own commands: an AI at an address of the person's, and the
// key, address and switch of any, beside what every record type has (tree.ts).
// A key is typed at a prompt that shows nothing, or piped in, never taken on
// the command line, where shell history and process lists keep it.

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { codeKey } from "@arroxy/client/text";
import { Core, refused } from "./fixed.ts";
import { secret } from "./out.ts";
import { reportWrite } from "./report.ts";
import { say, wordsFor } from "./say.ts";
import { usageSay } from "./values.ts";

type Obj = { readonly [k: string]: unknown };

const ai = Argument.String("ai").pipe(
  Argument.withDescription("An AI, as arroxy ai list shows it, such as openai"),
);
const stdin = Flag.Boolean("stdin").pipe(
  Flag.withDescription(say("tree.keyFromStdin")),
  Flag.withDefault(false),
);
/**
 * Asks for the key of `of`, after what it means to send one without https.
 * That is said as an if: reading the AI's record, which knows, would have the
 * core look at the AI first.
 */
const keyFor = (of: string, fromStdin: boolean) =>
  secret(
    `${wordsFor()(codeKey("ai_key", "if_unencrypted"), { defaultValue: "if_unencrypted" })}\n${say("tree.keyPrompt", { key: of })}`,
    fromStdin,
  );
const write = (id: string | undefined, patch: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const ref = { _tag: "ai_service", ...(id === undefined ? {} : { id }) };
    yield* reportWrite(yield* core.call("edit", { batch: [{ ref, patch }] }));
  });

const add = Command.make(
  "add",
  {
    address: Argument.String("address").pipe(
      Argument.withDescription("Where it answers, such as http://localhost:8080/v1"),
    ),
    name: Flag.String("name").pipe(Flag.withDescription("What to call it"), Flag.optional),
    key: Flag.Boolean("key").pipe(
      Flag.withDescription("It wants a key, which is asked for next"),
      Flag.withDefault(false),
    ),
    stdin,
  },
  (i) =>
    Effect.gen(function* () {
      const key = i.key || i.stdin ? yield* keyFor(i.address, i.stdin) : "";
      if ((i.key || i.stdin) && key === "") return yield* usageSay("tree.keyNone");
      yield* write(undefined, {
        address: i.address,
        ...Option.match(i.name, { onNone: () => ({}), onSome: (name) => ({ name }) }),
        ...(key === "" ? {} : { key }),
      });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Add an AI at an address, that speaks as OpenAI's does"));

const key = Command.make(
  "key",
  {
    ai,
    typed: Argument.String("value").pipe(
      Argument.withDescription(
        "Never taken: pipe the key in with --stdin, or type it at the prompt",
      ),
      Argument.optional,
    ),
    stdin,
    forget: Flag.Boolean("forget").pipe(
      Flag.withDescription("Forget the key it has"),
      Flag.withDefault(false),
    ),
  },
  (i) =>
    Effect.gen(function* () {
      if (Option.isSome(i.typed))
        return yield* usageSay("tree.keyOnCommandLine", {
          command: `arroxy ai key ${i.ai} --stdin`,
        });
      if (i.forget) return yield* write(i.ai, { key: null });
      const given = yield* keyFor(i.ai, i.stdin);
      if (given === "") return yield* usageSay("tree.keyNone");
      yield* write(i.ai, { key: given });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Give an AI your own key, typed at a prompt or piped in"));

const address = Command.make(
  "address",
  {
    ai,
    address: Argument.String("address").pipe(
      Argument.withDescription("Where it answers now; its key is forgotten, as it was for the old"),
    ),
  },
  (i) => write(i.ai, { address: i.address }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Change where an AI is"));

const name = Command.make(
  "name",
  {
    ai,
    name: Argument.String("name").pipe(
      Argument.withDescription("What to call it; without one, its own name comes back"),
      Argument.optional,
    ),
  },
  (i) => write(i.ai, { name: Option.getOrNull(i.name) }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Change what an AI is called"));

const colours = ["blue", "green", "orange", "pink", "purple", "none"] as const;
const colour = Command.make(
  "colour",
  {
    ai,
    colour: Argument.Literals("colour", colours).pipe(
      Argument.withDescription(`The dot on its logo in the window: ${colours.join(", ")}`),
    ),
  },
  (i) =>
    write(i.ai, { colour: i.colour === "none" ? null : i.colour }).pipe(
      Effect.catchTag("Refused", refused),
    ),
).pipe(Command.withDescription("Tell two accounts of one program apart by a colour"));

const model = Argument.String("model").pipe(
  Argument.withDescription("One of its models, as arroxy ai show lists them"),
);
const effort = Flag.ChoiceWithValue("effort", [
  ["low", "low"],
  ["medium", "medium"],
  ["high", "high"],
] as const).pipe(
  Flag.withDescription("How long it thinks before it answers; low unless you say"),
  Flag.optional,
);
const setTo = (key: string, value: unknown) =>
  Effect.gen(function* () {
    const core = yield* Core;
    yield* reportWrite(
      yield* core.call("edit", { batch: [{ ref: { _tag: "setting", key }, patch: { value } }] }),
    );
  });
/** The model a person named, by its id or its name, as a setting keeps it. */
const picked = (id: string, named: string, at: Option.Option<string>) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const r = (yield* core.call("get", { ref: { _tag: "ai_service", id } })) as Obj;
    if (r["_tag"] === "absent") return yield* usageSay("ai.none", { ai: id });
    const models = (r["models"] ?? []) as ReadonlyArray<Obj>;
    const same = (x: unknown) => String(x).toLowerCase() === named.toLowerCase();
    const m = models.find((x) => same(x["id"]) || same(x["name"]));
    const command = `arroxy ai show ${id}`;
    if (m === undefined)
      return yield* usageSay("ai.noModel", { ai: String(r["message"]), model: named, command });
    if (Option.isSome(at) && m["effort"] !== true)
      return yield* usageSay("ai.noEffort", { model: String(m["name"]) });
    return {
      service: id,
      model: m["id"],
      ...(Option.isSome(at) ? { effort: at.value } : {}),
    };
  });

const use = Command.make("use", { ai, model, effort }, (i) =>
  Effect.flatMap(picked(i.ai, i.model, i.effort), (v) => setTo("answers_model", v)).pipe(
    Effect.catchTag("Refused", refused),
  ),
).pipe(
  Command.withDescription("Choose the main model, which writes summaries and answers"),
  Command.withExamples([
    { command: "arroxy ai use claude opus --effort medium", description: "Claude Code's Opus" },
  ]),
);

const translateWith = Command.make(
  "translate-with",
  {
    by: Argument.String("ai").pipe(
      Argument.withDescription(
        "arroxy for its own small translator, main for whichever the main model is, or an AI",
      ),
    ),
    model: model.pipe(Argument.optional),
    effort,
  },
  (i) =>
    Effect.gen(function* () {
      if (Option.isSome(i.model))
        return yield* setTo("translator", yield* picked(i.by, i.model.value, i.effort));
      if (i.by === "arroxy" || i.by === "main")
        return yield* setTo("translator", i.by === "main" ? "main" : "computer");
      return yield* usageSay("ai.whichModel", { command: `arroxy ai show ${i.by}` });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription("Choose what translates transcripts"),
  Command.withExamples([
    { command: "arroxy ai translate-with main", description: "The same as the main model" },
  ]),
);

const turned = (name: "on" | "off", what: string) =>
  Command.make(name, { ai }, (i) =>
    write(i.ai, { on: name === "on" }).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(Command.withDescription(what));

export const aiCommands = [
  add,
  key,
  address,
  use,
  translateWith,
  name,
  colour,
  turned("on", "Let Arroxy ask an AI"),
  turned("off", "Stop Arroxy from asking an AI; its key stays"),
] as const;
