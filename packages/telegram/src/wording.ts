// The words of one core, as the chat says them: in the language of the bot's
// device, with the core's own names for sites, tools and profiles.

import { Effect } from "effect";
import { catalogs } from "@arroxy/client/catalogs";
import { formatTime, timeParams } from "@arroxy/client/format";
import { languageShown } from "@arroxy/client/language";
import { everyProfileName, type Namer, namer, names } from "@arroxy/client/names";
import { endingNotices } from "@arroxy/contract/codes";
import type { rpcOver } from "@arroxy/client/session";
import { type Words, wordsAt } from "@arroxy/client/status";
import {
  type Coded,
  failureHelpText,
  holdHelpText,
  skipText,
  text,
  type Translate,
  translator,
} from "@arroxy/client/text";
import { plain, type Say, sayer, timed } from "./words.ts";

/** The contract's calls, as the bot's session takes them. */
export type Session = Effect.Success<ReturnType<typeof rpcOver>>;

/**
 * Telegram carries what these words say, so none names a path, only the last
 * folder or file of it, or where the person's network goes out.
 */
export interface Wording {
  readonly t: Translate;
  /** The chat's own sentences. */
  readonly say: Say;
  readonly name: Namer;
  /** Every link of the bot's gets its one profile, whatever its site's line says. */
  readonly one: boolean;
  /**
   * What a status line is worded with.  A time still to come is said by the
   * clock (words.ts, `timed`), as a message stays as it is while Arroxy is closed.
   */
  readonly words: () => Words;
  /** What the person can do about a hold or a failure, where that can be said here. */
  readonly holdHelp: (hold: Parameters<typeof holdHelpText>[1]) => string | undefined;
  readonly failureHelp: (failure: Parameters<typeof failureHelpText>[1]) => string | undefined;
  /** What a finished download has less of than was asked for, a line each. */
  /** What the core says once of using Arroxy, its web page's address whole. */
  readonly note: (notice: Coded) => string;
  readonly lacks: (notices: ReadonlyArray<Coded>) => ReadonlyArray<string>;
  /** Why the core left something out. */
  readonly skip: (skipped: Parameters<typeof skipText>[1]) => string;
}

/** The last folder's or file's own name in a path. */
export const lastOf = (path: string): string =>
  path
    .split(/[\\/]/)
    .filter((part) => part !== "")
    .at(-1) ?? path;
// A proxy's host and port, which a hold of the route names.
const namesProxy = (c: { readonly params?: unknown }) =>
  (c.params as { readonly address?: unknown } | undefined)?.address !== undefined;
// The times a coded thing names.
const timesOf = (c: { readonly params?: unknown }, shown: string, now: number) =>
  Object.fromEntries(
    Object.entries(timeParams(shown, now, c.params)).map(([k, words]) => [
      k,
      timed(Date.parse(String((c.params as Obj)[k])), now, String(words)),
    ]),
  );
// A tool's own words may hold a path.
const unquoted = <C extends { readonly params?: unknown }>(c: C): C => ({
  ...c,
  params: { ...(c.params as object | undefined), said: undefined },
});

// A coded thing's values as a sentence carries them: a site names files too, and
// its words could make lines of their own in a message.  Of a path that is the
// last part, as the sentence would say it.
const carried = <C>(c: C): C => {
  const of = (v: unknown): unknown =>
    typeof v === "string"
      ? plain(/^(?:[\\/]|[A-Za-z]:[\\/])/.test(v) ? lastOf(v) : v)
      : Array.isArray(v)
        ? v.map(of)
        : typeof v === "object" && v !== null
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, of(x)]))
          : v;
  return of(c) as C;
};

type Obj = { readonly [k: string]: unknown };
const ending: ReadonlySet<string> = new Set(endingNotices);

/** Read anew for each thing the person sends, so a profile they just renamed has its new name. */
export const readWording = (session: Session, device: string) =>
  Effect.gen(function* () {
    const own = (yield* session.call("get", { ref: { _tag: "device", id: device } })) as Obj;
    const spec = (own["spec"] ?? {}) as Obj;
    const { language, locale } = spec as Partial<Record<string, string>>;
    const { shown } = languageShown(language, locale === undefined ? [] : [locale]);
    const t = translator(shown as Parameters<typeof translator>[0], catalogs);
    const known = names(
      yield* session.call("find", {
        of: { _tag: "schema" },
        fields: ["sites", "tools", "engines"],
      }),
    );
    const profiles = yield* everyProfileName((q) => session.call("find", q));
    const name = { ...namer(t, { ...known, profiles }, shown), homeShort: lastOf };
    const say = sayer(t);
    return {
      t,
      say,
      name,
      one: spec["oneProfile"] === true,
      words: () => {
        const at = Date.now();
        const words = wordsAt(t, shown, name, at);
        return {
          ...words,
          due: (iso) => timed(Date.parse(iso), at, formatTime(shown, iso, at)),
          code: (kind, c) => {
            if (namesProxy(c)) return say("proxy_there").text;
            // Its words hold the folder's path twice, one time in a command.
            if (kind === "failure" && c.code === "folder_not_shared")
              return say("share_there", {
                folder: lastOf(String((c.params as Obj | undefined)?.["path"] ?? "")),
              }).text;
            return text(t, kind, carried(c), timesOf(c, shown, at), name);
          },
        };
      },
      // A proxy found or gone back to has help that names it.
      holdHelp: (hold) =>
        namesProxy(hold)
          ? undefined
          : holdHelpText(
              t,
              {
                ...carried(unquoted(hold)),
                actions: (hold.actions ?? []).filter((a) => !namesProxy(a)),
              },
              name,
            ),
      note: (notice) => text(t, "notice", { ...notice, message: "" }, undefined, name),
      lacks: (notices) =>
        notices
          .filter((n) => ending.has(n.code) && !namesProxy(n))
          .map((n) => text(t, "notice", { ...carried(unquoted(n)), message: "" }, undefined, name))
          // Without words of its own here, its message may say more than Telegram is to carry.
          .filter((words) => words !== ""),
      failureHelp: (failure) =>
        namesProxy(failure) ? undefined : failureHelpText(t, carried(unquoted(failure)), name),
      skip: (skipped) => skipText(t, carried(skipped), name),
    } satisfies Wording;
  });
