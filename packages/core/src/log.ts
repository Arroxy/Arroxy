// What Arroxy did and what went wrong, as lines a person can read and post:
// `logs/arroxy.log` in the data folder, in English for any editor, with each
// line's code beside it, so a client shows it in the person's language.
//
// This module alone decides what a line holds.  It never holds a title, a
// link, an id, a file's name, a folder or a word a person typed: a param is
// kept only where its type has no room for words, or where it is a time, one
// of Arroxy's tools or a known site, and any other reads "…".  So
// a code added later is safe with no one thinking of the log.  A tool's own
// words stay out too, since they quote links, ids and file names; the core's
// own log, for its makers, holds them and stands apart (daemon.ts).

import { Effect, Schema, type Scope } from "effect";
import { failures, holds } from "@arroxy/contract/codes";
import { holdsWords } from "@arroxy/contract/marks";
import { LogLine as Line } from "@arroxy/contract/records";
import { english, ownEngineWords } from "./english.ts";
import type { Files } from "./files.ts";
import { siteSaid } from "./knownSites.ts";
import type { GateChange } from "./site-gates.ts";
import { makeSizedLog } from "./sizedLog.ts";
import { type Micros, now, rfc3339 } from "./time.ts";
import { toolWords } from "./tools.ts";

/** One line, as the contract's `DiagnosticsRecord` words it. */
export type LogLine = typeof Line.strict.Type;

type Params = { readonly [k: string]: unknown };

/** What a line can tell of. */
export type Told =
  | { readonly of: "failure" | "hold"; readonly code: string; readonly params?: unknown }
  | {
      readonly of: "tool";
      readonly tool: string;
      readonly version: string;
      readonly outcome: "ok" | "failed";
    }
  | ({ readonly of: "site" } & GateChange)
  | { readonly of: "crash"; readonly client: string }
  | { readonly of: "start"; readonly version: string };

export interface Log {
  /**
   * Tells the log of `what`, now.  It never fails and never waits for the
   * disk (sizedLog.ts), so any part of the core may call it at any moment.  A
   * hold of normal running, and trouble told within the hour, add no line.
   */
  readonly tell: (what: Told) => Effect.Effect<void>;
  /**
   * Its newest `most` lines, the newest first, none older than `since`; none
   * where the file can't be read.
   */
  readonly recent: (most: number, since?: Micros) => Effect.Effect<ReadonlyArray<LogLine>>;
  /** Waits until all it was told is written or lost, however long a drive takes. */
  readonly written: Effect.Effect<void>;
}

// The holds of normal running, which are no trouble: a download in line, one
// that waits on Arroxy's own work, or one whose time hasn't come.  A hold
// added later is told until it is put here.
const running: ReadonlySet<string> = new Set<keyof typeof holds>([
  "slot",
  "tool_setup",
  "same_parts",
  "earlier_delivery",
  "replace_unfinished",
  "day_open",
  "not_yet",
  "starts_at",
  "terms_unread",
  "not_yet_untimed",
  "live_processing",
  "after_trial",
  "browser_sign_in",
  "pacing",
  "looking_up",
]);

// The same trouble is told once in this time.
const HOUR: Micros = 3_600_000_000;
// The most troubles remembered for that.
const TROUBLES = 1000;
const HIDDEN = "…";
// The clients that draw, by their kind.  Any other names itself as it likes.
const windows: { readonly [client: string]: string } = {
  shell: "Arroxy's app",
  renderer: "Arroxy's window",
  phone: "Arroxy's phone app",
};
// For whom a site is closed or open, after what the line says of it.
const closedTo = {
  all: "",
  signed_out: " signed out",
  account: " with the account",
  extras: " for subtitles and pictures",
} as const satisfies Record<GateChange["who"], string>;
const turnedAway = {
  slow_down: "it asked Arroxy to slow down",
  blocked: "it refused this network",
  bot_check: "it asked whether Arroxy is a bot",
  unclear: "it refused several downloads in a row and didn't say why",
} as const satisfies Record<GateChange["why"], string>;
const isTime = (v: string) => /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(v);

// An engine that is a tool or Arroxy itself; any other is a site.
const isOurs = (engine: string) =>
  Object.hasOwn(toolWords, engine) || Object.hasOwn(ownEngineWords, engine);

// An object may hold a key its type doesn't name, and so a word.
const isPlain = (v: unknown): boolean =>
  Array.isArray(v) ? v.every(isPlain) : typeof v !== "object" || v === null;

// A code's params as a line holds them: every one its type names, since a
// client's sentence may name one the English doesn't, such as why a site
// wants a sign-in.
const kept = (
  entry: { readonly message: string; readonly params?: object },
  params: Params,
  siteOf: (site: string) => string | undefined,
): Params => {
  const known: { readonly [param: string]: (v: string) => string | undefined } = {
    site: siteOf,
    tool: (v) => (Object.hasOwn(toolWords, v) ? v : undefined),
    engine: (v) => (isOurs(v) ? v : siteOf(v)),
    at: (v) => (isTime(v) ? v : undefined),
  };
  const types = (entry.params ?? {}) as { readonly [param: string]: Schema.Top | undefined };
  return Object.fromEntries(
    Object.entries(types).flatMap(([k, type]) => {
      const v = params[k];
      if (type === undefined || v === undefined) return [];
      if (!holdsWords(type) && isPlain(v) && Schema.is(type)(v)) return [[k, v]];
      return [[k, (typeof v === "string" ? known[k]?.(v) : undefined) ?? HIDDEN]];
    }),
  );
};

/** `what` as a line, less its time; undefined for a hold of normal running. */
export const lineOf = (
  what: Told,
  siteOf: (site: string) => string | undefined,
): Omit<LogLine, "at"> | undefined => {
  switch (what.of) {
    case "failure":
    case "hold": {
      if (what.of === "hold" && running.has(what.code)) return undefined;
      const table: { readonly [code: string]: { readonly message: string } } =
        what.of === "failure" ? failures : holds;
      const entry = table[what.code];
      if (entry === undefined) return undefined;
      const params = kept(entry, (what.params ?? {}) as Params, siteOf);
      return {
        of: what.of,
        problem: true,
        code: what.code,
        ...(Object.keys(params).length === 0 ? {} : { params: params as never }),
        message: english(entry, params),
      };
    }
    case "tool": {
      const { tool, version, outcome } = what;
      const name = (toolWords as { readonly [t: string]: { readonly name: string } })[tool]?.name;
      if (name === undefined) return undefined;
      return {
        of: "tool",
        ...(outcome === "failed" ? { problem: true } : {}),
        code: outcome,
        params: { tool, version },
        message:
          outcome === "failed"
            ? `${name} ${version} couldn't be set up`
            : `${name} ${version} is set up`,
      };
    }
    case "site": {
      const { change, why, named, who } = what;
      const site = siteOf(what.site) ?? HIDDEN;
      const until = rfc3339(what.until);
      const { downloader: d } = what;
      const by = d === undefined || !isOurs(d) ? undefined : d;
      const to = `${closedTo[who]}${by === undefined ? "" : ` to what ${toolWords[by as keyof typeof toolWords]?.name ?? by} looks up`}`;
      const time = named ? "the time it named" : "Arroxy's guess";
      return {
        of: "site",
        code: change,
        params: {
          site,
          who,
          ...(by === undefined ? {} : { downloader: by }),
          ...(change === "opened" ? {} : { why, until, named }),
        },
        message:
          change === "opened"
            ? `${site} lets Arroxy in again${to}`
            : change === "closed"
              ? `${site} is closed${to} until ${until}, ${time}: ${turnedAway[why]}`
              : `${site} stays closed${to} until ${until}, ${time}: a try didn't get through`,
      };
    }
    case "crash": {
      const name = Object.hasOwn(windows, what.client) ? windows[what.client] : undefined;
      return {
        of: "crash",
        problem: true,
        params: { client: name === undefined ? HIDDEN : what.client },
        message: `A part of ${name ?? HIDDEN} stopped working`,
      };
    }
    case "start":
      return {
        of: "start",
        params: { version: what.version },
        message: `Arroxy ${what.version} started`,
      };
  }
};

/**
 * The sites `lines` name, each once, the newest line's first, and whether any
 * tells of a site it doesn't name.
 */
export const sitesIn = (
  lines: ReadonlyArray<LogLine>,
): { readonly named: ReadonlyArray<string>; readonly others: boolean } => {
  const sites = new Set<unknown>();
  for (const { code, params = {} } of lines) {
    // The one sentence with a site's name written in it.
    if (code === "reddit_list_refused") sites.add("reddit");
    sites.add(params["site"]);
    const engine = params["engine"];
    if (typeof engine === "string" && !isOurs(engine)) sites.add(engine);
  }
  return {
    named: [...sites].filter((s): s is string => typeof s === "string" && s !== HIDDEN),
    others: sites.has(HIDDEN),
  };
};

const decode = Schema.decodeUnknownOption(Line.strict);
// A line of the file; none for one cut short, written by hand, or in a form
// another version of Arroxy gave it.
const parsed = (line: string, since = ""): LogLine | undefined => {
  try {
    const json = JSON.parse(line) as { readonly at?: unknown };
    // Before the decode, which costs far more, as a quiet week reads the whole log.
    if (!(typeof json.at === "string" && json.at >= since)) return undefined;
    const read = decode(json);
    return read._tag === "Some" ? read.value : undefined;
  } catch {
    return undefined;
  }
};

/** The log of the core on `dataFolder`; `ruled`: whether a site has a rule of Arroxy's. */
export const makeLog = (
  files: Files,
  dataFolder: string,
  ruled: (site: string) => boolean,
): Effect.Effect<Log, never, Scope.Scope> =>
  Effect.map(makeSizedLog(files, dataFolder, "logs/arroxy"), (file) => {
    // When each trouble was last told, by its code and the site or tool it
    // names: a playlist of refused videos would otherwise fill the file.
    const told = new Map<string, Micros>();
    const again = (line: Omit<LogLine, "at">, at: Micros) => {
      const { site, tool, engine, client } = (line.params ?? {}) as Params;
      const trouble = JSON.stringify([line.of, line.code, site, tool, engine, client]);
      const last = told.get(trouble);
      if (last !== undefined && at >= last && at - last < HOUR) return true;
      told.delete(trouble); // the newest last
      told.set(trouble, at);
      if (told.size > TROUBLES) told.delete(told.keys().next().value!);
      return false;
    };
    return {
      tell: (what) =>
        Effect.ignoreCause(
          Effect.map(now, (at) => {
            const line = lineOf(what, (site) => siteSaid(site, ruled(site)));
            if (line === undefined || (line.problem === true && again(line, at))) return;
            file.add(JSON.stringify({ at: rfc3339(at), ...line }));
          }),
        ),
      recent: (most, since) =>
        Effect.map(file.lines, (lines) => {
          const out: Array<LogLine> = [];
          for (let i = lines.length - 1; i >= 0 && out.length < most; i--) {
            const line = parsed(lines[i]!, since === undefined ? undefined : rfc3339(since));
            if (line !== undefined) out.push(line);
          }
          return out;
        }),
      written: file.written,
    };
  });
