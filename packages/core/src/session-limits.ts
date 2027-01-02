// What a session may ask of the core because of who is behind it: the one
// judgment of a call that the front refuses by and that it sends actions by, so
// no client is given a call that would be refused.
//
// The Telegram bot's session is the only one limited here.  Whoever holds the
// person's unlocked phone has its chat, and Telegram carries its words, so it
// does what the chat is for and nothing else: it adds links, acts on downloads,
// and sets how the bot itself works.  What is listed is allowed, so a write or
// a record that joins the contract is none of its until it is listed.  It never
// deletes a file, signs in or out, sets anything else of Arroxy's, or names a
// folder or a file on the computer.  Where a profile of the person's asks what
// to do about a name that is taken, its answer may put Arroxy's own older file
// in the trash, as that question's does everywhere.

import type { MethodName } from "@arroxy/contract/calls";
import { placesIn } from "@arroxy/contract/places";
import { lineSettings } from "@arroxy/contract/values";

type Obj = { readonly [k: string]: unknown };

/** Who asks: the kind of client, and its device. */
export interface Asker {
  readonly client: string;
  readonly device: string;
}

const named = (...names: ReadonlyArray<string>): ReadonlySet<string> => new Set(names);

// The records it reads, and the parts of each it writes.
const reads = named(
  "task",
  "add",
  "queue",
  "profile",
  "profile_group",
  // A list's entries, as its question shows them.
  "listed",
  "site",
  "device",
  "telegram_bot",
);
const writes: { readonly [tag: string]: ReadonlySet<string> } = {
  task: named(
    "want",
    "retry",
    "startOver",
    "tryAt",
    "newLink",
    "profile",
    "inheritProfile",
    "choices",
    // An answer to its question, or none.
    "pick",
    "discard",
  ),
  add: named("want", "accept", "clear", "profile", "inheritProfile", "choices"),
  queue: named("want"),
  site: named("profile", "off"),
  device: named("activeProfile", "oneProfile"),
  telegram_bot: named("asksFirst", "about", "progress", "night"),
};
// Of an add: nothing that repeats it, remembers its choices or starts it later.
const adds = named("key", "inputs", "choices", "profile", "again");
// Of the settings, which profile music or a podcast gets.
const lines = named(...Object.values(lineSettings));
// Of the schema, what things are called; its other parts name folders.
const callable = named("sites", "tools", "engines");
const isLink = (input: Obj) => input["_tag"] === "link";
// What files are called is left as the person set it, which is all an answer
// composed by the core says of it.
const namesNothing = (choices: unknown) =>
  Object.entries((choices ?? {}) as Obj).every(
    ([k, v]) => (k !== "fileName" && !k.startsWith("names.")) || v === "accepted",
  );
const every = (of: unknown, holds: (one: Obj) => boolean): boolean =>
  (Array.isArray(of) ? of : [of]).every((one) => holds((one ?? {}) as Obj));

/**
 * Whether `who` may make this call, its payload as decoded.  A call is
 * judged whole: one part that isn't theirs to ask refuses it.
 */
export const allows = (who: Asker, method: string, payload: Obj): boolean => {
  if (who.client !== "telegram") return true;
  const theirs = (ref: Obj) =>
    ref["_tag"] !== "device" || (ref["id"] === who.device && ref["where"] === undefined);
  const read = (ref: Obj) =>
    ref["_tag"] === "setting"
      ? lines.has(String(ref["key"]))
      : reads.has(String(ref["_tag"])) && theirs(ref);
  const may = (): boolean => {
    switch (method) {
      case "add":
        return (
          Object.entries(payload).every(([k, v]) => v === undefined || adds.has(k)) &&
          every(payload["inputs"], isLink) &&
          namesNothing(payload["choices"])
        );
      case "plan": {
        // An add's or an edit's draft, or links alone: none reads a file.
        const inputs = ((payload["of"] ?? {}) as Obj)["inputs"];
        return inputs === undefined || every(inputs, isLink);
      }
      case "get":
        return every(payload["ref"], read);
      case "find": {
        const fields = payload["fields"];
        if ((payload["of"] as Obj | undefined)?.["_tag"] === "schema")
          return Array.isArray(fields) && fields.every((f) => callable.has(String(f)));
        return every(payload["of"], read);
      }
      case "watch":
        return every(payload["of"], read);
      case "edit":
        return every(payload["batch"], (item) => {
          const ref = (item["ref"] ?? {}) as Obj;
          const patch = (item["patch"] ?? {}) as Obj;
          const parts = writes[String(ref["_tag"])];
          return (
            parts !== undefined &&
            theirs(ref) &&
            Object.keys(patch).every((k) => parts.has(k)) &&
            namesNothing(patch["choices"])
          );
        });
      default:
        return false;
    }
  };
  return may() && placesIn(method as MethodName, payload).length === 0;
};

/**
 * An action of a record as `who` is sent it: as it is where they may do what it
 * offers, and else with no call, as one a person does at the computer, so they
 * can be told of it there.
 */
export const actionFor = (who: Asker, action: Obj): Obj => {
  if (allowsAction(who, action)) return action;
  const { call: _, slots: _slots, ...named } = action;
  return named;
};
/** Whether `who` may do what an action of a record offers, with what it leaves them to fill in. */
export const allowsAction = (who: Asker, action: Obj): boolean => {
  if (who.client !== "telegram") return true;
  const call = action["call"] as Obj | undefined;
  if (call === undefined) return true;
  const { _tag, ...payload } = call;
  // A part still to fill in may stand in no patch yet.
  const asked = ((action["slots"] ?? []) as ReadonlyArray<{ readonly at?: unknown }>).every(
    ({ at }) => {
      if (!Array.isArray(at) || at[0] !== "batch" || at[2] !== "patch") return true;
      const item = (payload["batch"] as ReadonlyArray<Obj> | undefined)?.[Number(at[1])];
      const ref = (item?.["ref"] ?? {}) as Obj;
      return writes[String(ref["_tag"])]?.has(String(at[3])) === true;
    },
  );
  return asked && allows(who, String(_tag), payload);
};
