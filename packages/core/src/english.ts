// The core's English: a code's message with its params put in, as
// the contract's `fill` does, but a param whose value is one of a
// `phrasesOf` enum's reads as that value's message, and a `site`,
// `tool`, `engine` or `browser`
// param reads as its name for people (an engine by its tool's name, one of
// Arroxy's own by `ownEngineWords`, else by its site's; a browser by its id,
// `browserName`), and an `output` as a sentence names it (`outputWords`),
// so the CLI, an agent and the shell read "YouTube needs a sign-in", never
// "youtube".  The params themselves keep
// the key.  Every message the core words goes through `english`; lint
// keeps `fill` out of the core's other modules.
//
// It reads the site rules and the tools table, and sites.ts imports much
// of the core (host.ts, signins.ts, settings.ts), which imports this
// module back: a cycle that holds only while no module calls `english` as
// it loads.  Call it inside functions, never at a module's top level.

import { type Schema } from "effect";
import type { Problem } from "@arroxy/contract/calls";
import { type In, phraseFor } from "@arroxy/contract/codec";
import { fill, problems } from "@arroxy/contract/codes";
import { browserName } from "@arroxy/contract/values";
import { siteName } from "./sites.ts";
import { toolName } from "./tools.ts";

type Params = { readonly [k: string]: unknown };

// The engines that are no tool and no site, by their name for people,
// which the core serves beside its sites' and tools' names: work Arroxy
// does itself, such as following a share link's redirects (`share`) or
// fetching a thumbnail (`thumbnails`), and `arroxy` for the rest.
export const ownEngineWords: { readonly [engine: string]: string } = {
  arroxy: "Arroxy",
  share: "Arroxy",
  thumbnails: "Arroxy",
};

// An output by its name in a sentence, as the client catalog's English
// words it, so "Make the download again", never "Make media again".  The
// words are lowercase and some plural ("the subtitles"), so a message never
// starts with `{output}`, and nothing in it agrees with the output in
// number: no verb of its own, no "it" pointing back.
const outputWords: { readonly [output: string]: string } = {
  media: "the download",
  subtitles: "the subtitles",
  thumbnail: "the thumbnail",
  description: "the description",
  metadata: "the info file",
  transcript: "the transcript",
  list_files: "the list's own files",
  playlist: "the playlist file",
};

const named = (params: Params): Params => {
  const out: { [k: string]: unknown } = { ...params };
  const output = params["output"];
  if (typeof output === "string" && Object.hasOwn(outputWords, output))
    out["output"] = outputWords[output];
  if (typeof params["site"] === "string") out["site"] = siteName(params["site"]);
  if (typeof params["tool"] === "string") out["tool"] = toolName(params["tool"]);
  if (typeof params["browser"] === "string") out["browser"] = browserName(params["browser"]);
  // An engine is a tool's, Arroxy's own work, or a site's, such as
  // SponsorBlock's.
  const engine = params["engine"];
  if (typeof engine === "string")
    out["engine"] =
      toolName(engine) !== engine
        ? toolName(engine)
        : Object.hasOwn(ownEngineWords, engine)
          ? ownEngineWords[engine]
          : siteName(engine);
  return out;
};

// A message's `{param, select, value {words} other {words}}`, as the client
// catalog's ICU says it, by the param's value, or `other`; a template it
// can't read stays as it is.
const selected = (template: string, params: Params): string => {
  const m = /\{(\w+), select, /.exec(template);
  if (m === null) return template;
  const options = new Map<string, string>();
  let i = m.index + m[0].length;
  while (template[i] !== "}") {
    const key = /^\s*(\w+)\s*\{/.exec(template.slice(i));
    if (key === null) return template;
    i += key[0].length;
    const start = i;
    for (let depth = 1; depth > 0; i++) {
      if (i >= template.length) return template;
      if (template[i] === "{") depth++;
      else if (template[i] === "}") depth--;
    }
    options.set(key[1]!, template.slice(start, i - 1));
    while (template[i] === " ") i++;
  }
  const chosen = options.get(String(params[m[1]!])) ?? options.get("other") ?? "";
  return (
    template.slice(0, m.index) + selected(chosen, params) + selected(template.slice(i + 1), params)
  );
};

// A code table's entry: its message and the schema of each of its params.
type Entry = { readonly message: string; readonly params?: object };

// Each param whose schema is a `phrasesOf` enum, as its value's message.
const phrased = (params: Params, fields: Entry["params"]): Params => {
  let out: { [k: string]: unknown } | undefined;
  for (const [k, v] of Object.entries(params)) {
    const words = phraseFor((fields as { readonly [k: string]: unknown } | undefined)?.[k], v);
    if (words !== undefined) (out ??= { ...params })[k] = words;
  }
  return out ?? params;
};

/** A code's entry with `params` put in, in the core's English. */
export const english = (entry: Entry, params?: Params): string =>
  params === undefined
    ? fill(entry.message)
    : fill(selected(entry.message, params), named(phrased(params, entry.params)));

/** A problem by its code, with its params and its English message. */
export const said = <const C extends keyof typeof problems>(
  code: C,
  ...given: keyof Schema.Struct<(typeof problems)[C]["params"]>["Type"] extends never
    ? []
    : [Schema.Struct<(typeof problems)[C]["params"]>["Type"]]
): Omit<Extract<In<typeof Problem>, { readonly code: C }>, "path"> => {
  const params = given[0] as Params | undefined;
  return {
    code,
    ...(params === undefined ? {} : { params }),
    message: english(problems[code], params),
  } as never;
};

/**
 * What a sign-in fix's English adds after its words for a source Explore
 * doesn't hold: where it is done, which each client words in its own
 * language.  A cookies file is renewed by signing in at a browser and
 * exporting it again.
 */
export const fixWords = (source: {
  readonly _tag: string;
  readonly browser?: string;
  readonly profile?: string;
}): string =>
  source._tag === "browser"
    ? source.browser === undefined
      ? " in the browser you pick in Settings"
      : ` in ${browserName(source.browser)}${source.profile === undefined ? "" : ` (${source.profile})`}`
    : source._tag === "file"
      ? " in a browser, then export your cookies file"
      : "";

/**
 * What a sign-in with another account in Explore adds where it clears the
 * account's cookies first: the person is told they are signed out of it.
 */
export const clearsWords = (account: string): string => ` (signs you out of ${account} here first)`;
