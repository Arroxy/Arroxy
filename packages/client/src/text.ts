// The words a client shows for what the core names by code: each notice,
// hold, failure, action, reason and state (ARCHITECTURE.md, Contract and
// handshake).  One catalog per language, keyed by the contract's catalog
// kind (`notice`, `boot_failure`, …) and code, in ICU MessageFormat with the
// code's own params.  A param that holds one of an enum's values is read in
// a `select` over every value, so each language words each value as its
// grammar needs; `value` names the enums a client also shows on their own,
// such as a choice (`value.ChoiceKey.quality.height`), a settings layer or a
// built-in profile, and a param holding one of those reads as its name.
// English has every code the core serves.  A code a newer core sends, which
// no catalog here has, reads as the core's English `message`.  Browser-safe:
// a client mounts the catalogs under `code` in its own translator, which
// does the ICU, or takes `translator`'s.  Only English's catalog loads with
// this module; `catalogs.ts` has every language's, and `catalogFile`
// (`language.ts`) says where each is, for a window to fetch one at a time.

import { BUILT_IN_PREFIX, Bytes, isPathText } from "@arroxy/contract/base";
import { catalog, type Imported, reworkEnds } from "@arroxy/contract/codes";
import type { Read } from "@arroxy/contract/codec";
import type { TextsSize } from "@arroxy/contract/texts";
import { ChoiceKey, SettingKey } from "@arroxy/contract/values";
import type { NotKilled } from "./bridge.ts";
import type { Catalog } from "./catalogCheck.ts";
import { SchemaAST } from "effect";
import { IntlMessageFormat } from "intl-messageformat";
import { formatSpeed } from "./bytes.ts";
import en from "./locales/en.json" with { type: "json" };
import { type Namer, languageWords, namedParams, namer, noNames, siteInMessage } from "./names.ts";

/** English's catalog, whole: every code the core serves, and the words a key another language lacks reads as. */
export const english = en;

/**
 * A table of the contract's served catalog, `value` for an enum's names,
 * `choice` for a choice's values by its key (`choice.quality.codec.av1`),
 * `format` for the words a format and a size are described with (`format.kbps`),
 * `status` for a task's one status line (`status.fetching`),
 * `trouble` for a trouble's line where a row standing for many of its
 * tasks words it otherwise than each one's (`trouble.after_trial`), with
 * the hold's params and `count`,
 * `setting` for a setting's name and what it does (`setting.speed_limit`),
 * `kind` for each kind's name and the line saying what it makes, which the
 * contract's `Kind` message joins as "‹name›: ‹what it makes›" for the CLI
 * and MCP (a kind param still reads in a `select`, for its grammar), or
 * `not_killed`: the desktop app's own words, for its dialog and its window,
 * on why its Force stop couldn't end the core, by reason (`NotKilled`),
 * which reach a window through the shell, never from the core; the CLI's
 * `daemon force-stop`, which offers no Force stop to choose again, words
 * them its own way; or `imported`: the words for the import's report
 * (`importedText`), or `cli` and `shell`: the sentences the command line
 * and the desktop app's own parts (menus, tray, dialogs) say, which no
 * code of the core names, or `connect_failure`: why a client has no session
 * with a core, by the client's own `ConnectError` code (`connectFailureText`),
 * or `reset`: Reset Arroxy's question, the same on every client (reset.ts),
 * or `ai_key`: what a person reads before a key goes to an address without
 * https: `unencrypted` of a service whose record says so, `if_unencrypted`
 * where none is there to say it,
 * or `call_failure`: a failure no refusal or connection names, the core's own bug
 * or the OS's, as a client tells them apart (live.ts, `callFailureLines`).
 */
export type CodeKind =
  | keyof typeof catalog
  | "telegram"
  | "value"
  | "choice"
  | "format"
  | "status"
  | "trouble"
  | "setting"
  | "hold_help"
  | "kind"
  | "not_killed"
  | "fileName"
  | "own_folder"
  | "imported"
  | "reset"
  | "ai_key"
  | "forgets"
  | "terms"
  | "cli"
  | "shell"
  | "connect_failure"
  | "call_failure";

/** A coded thing the core sent. */
export type Coded = {
  readonly code: string;
  readonly message: string;
  readonly params?: unknown;
};

/**
 * A problem the core sent with a refusal: a coded line, the field it names,
 * and what that field takes: the values this core accepts there when they
 * are few, and the kind of value it takes.
 */
export type Problem = Coded & {
  readonly path?: ReadonlyArray<unknown>;
  readonly allowed?: ReadonlyArray<unknown>;
  readonly expected?: ReadonlyArray<Coded>;
};

/** The values a problem's field accepts, as text (non-strings as JSON). */
export const takesOf = (p: Problem): ReadonlyArray<string> =>
  Array.isArray(p.allowed)
    ? p.allowed.map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
    : [];

/** A translator over the mounted catalogs, such as i18next's `t`. */
export type Translate = {
  (
    key: string,
    values: { readonly defaultValue: string; readonly [param: string]: unknown },
  ): string;
  /** The language it speaks, where it says: what a `namer` given none reads sizes and lists in. */
  readonly lang?: string;
};

/**
 * How a client words a coded thing under its catalog kind: `text` in a
 * translator (`catalogWords`), or its own version of it that names sites
 * and profiles and shows params as it shows them, such as the window's.
 */
export type CodedWords = (kind: CodeKind, c: Coded) => string;

/** `text` in `t`, as `CodedWords`. */
export const catalogWords =
  (t: Translate): CodedWords =>
  (kind, c) =>
    text(t, kind, c);

/** Where a code's words sit in a translator that mounts the catalogs under `code`. */
export const codeKey = (kind: CodeKind, code: string) => `code.${kind}.${code}`;

/** The enums `value` names, whose values a message reads by name; it reads any other's in a `select`. */
export const named: ReadonlyArray<string> = Object.keys(en.value);

/** The enum a param holds a value of, or a list of values of. */
export type EnumParam = {
  /** Its identifier, or for a union no enum names, the param's own `?`. */
  readonly id: string;
  readonly values: ReadonlyArray<string>;
  readonly list: boolean;
  /** Whether the param also takes values beyond the enum's, such as a key of a form the enum doesn't list. */
  readonly open: boolean;
};

/**
 * The enum a param's schema holds a value of, or a list of: a union of
 * string literals, found through a union that also takes other values,
 * such as a choice key or a newer core's key. Undefined for any other
 * schema.
 */
export const enumOf = (ast: SchemaAST.AST): EnumParam | undefined => {
  if (ast._tag === "Arrays") {
    const e = ast.elements.length === 0 && ast.rest.length === 1 ? enumOf(ast.rest[0]!) : undefined;
    return e && { ...e, list: true };
  }
  if (ast._tag !== "Union") return undefined;
  const literals = ast.types.flatMap((m) =>
    m._tag === "Literal" && typeof m.literal === "string" ? [m.literal] : [],
  );
  if (literals.length === ast.types.length)
    return {
      id: SchemaAST.resolveIdentifier(ast) ?? "?",
      values: literals,
      list: false,
      open: false,
    };
  const e = ast.types.map(enumOf).find((m) => m !== undefined);
  return e && { ...e, open: true };
};

// Each code's enum params, by kind and code: `hold.slot` → { resource: Resource }.
const enumParams: {
  readonly [kindAndCode: string]: { readonly [param: string]: EnumParam };
} = Object.fromEntries(
  Object.entries(catalog).flatMap(([kind, codes]) =>
    Object.entries(
      codes as { [code: string]: { params: Record<string, { ast: SchemaAST.AST }> } },
    ).map(([code, entry]) => [
      `${kind}.${code}`,
      Object.fromEntries(
        Object.entries(entry.params).flatMap(([p, s]) => {
          const e = enumOf(s.ast);
          return e === undefined ? [] : [[p, e]];
        }),
      ),
    ]),
  ),
);

// Each code's params that may be absent, by kind and code.
const optionalParams: { readonly [kindAndCode: string]: ReadonlyArray<string> } =
  Object.fromEntries(
    Object.entries(catalog).flatMap(([kind, codes]) =>
      Object.entries(
        codes as { [code: string]: { params: Record<string, { ast: SchemaAST.AST }> } },
      ).map(([code, entry]) => [
        `${kind}.${code}`,
        Object.keys(entry.params).filter((p) => SchemaAST.isOptional(entry.params[p]!.ast)),
      ]),
    ),
  );

// A param that may be absent is the same schema, marked so, with its checks;
// the frozen handshake's own copy goes by its name.
const isBytes = (ast: SchemaAST.AST) =>
  (ast.checks !== undefined && ast.checks === Bytes.ast.checks) ||
  SchemaAST.resolveIdentifier(ast) === "Bytes";
// Each code's params the contract types as a size in bytes, by kind and code.
const sizeParams: { readonly [kindAndCode: string]: ReadonlyArray<string> } = Object.fromEntries(
  Object.entries(catalog).flatMap(([kind, codes]) =>
    Object.entries(
      codes as { [code: string]: { params: Record<string, { ast: SchemaAST.AST }> } },
    ).map(([code, entry]) => [
      `${kind}.${code}`,
      Object.keys(entry.params).filter((p) => isBytes(entry.params[p]!.ast)),
    ]),
  ),
);

// Each code's params the contract types as a profile's key, by kind and code.
const profileParams: { readonly [kindAndCode: string]: ReadonlyArray<string> } = Object.fromEntries(
  Object.entries(catalog).flatMap(([kind, codes]) =>
    Object.entries(
      codes as { [code: string]: { params: Record<string, { ast: SchemaAST.AST }> } },
    ).map(([code, entry]) => [
      `${kind}.${code}`,
      Object.keys(entry.params).filter(
        (p) => SchemaAST.resolveIdentifier(entry.params[p]!.ast) === "ProfileKey",
      ),
    ]),
  ),
);

// A file type by the name its choice gives it, else as the core sent it.
const containerWords = (t: Translate, container: string): string =>
  t(codeKey("choice", `container.video.${container}`), {
    defaultValue: t(codeKey("choice", `container.audio.${container}`), { defaultValue: container }),
  });

const paths: { readonly [kindAndCode: string]: ReadonlyArray<string> } = Object.fromEntries(
  Object.entries(catalog).flatMap(([kind, codes]) =>
    Object.entries(
      codes as { [code: string]: { params: Record<string, { ast: SchemaAST.AST }> } },
    ).map(([code, entry]) => [
      `${kind}.${code}`,
      Object.keys(entry.params).filter((p) => isPathText(entry.params[p]!)),
    ]),
  ),
);

// A failed call's own path is the client's to give (`callFailureLines`), so no contract marks it.
const pathParams = (kind: CodeKind, code: string): ReadonlyArray<string> =>
  kind === "call_failure" ? ["path"] : (paths[`${kind}.${code}`] ?? []);

/** `c`'s params that hold a path on the core's machine (the contract's `PathText`), whole, as the core gave it. */
export const pathsIn = (kind: CodeKind, c: Coded): { readonly [param: string]: string } => {
  const ps = (c.params ?? {}) as { readonly [param: string]: unknown };
  return Object.fromEntries(
    pathParams(kind, c.code).flatMap((p) => (typeof ps[p] === "string" ? [[p, ps[p]]] : [])),
  );
};

/**
 * A coded thing's params as words: a param holding a value `value` names
 * read as that name (a list of them as a list of names, each choice's in
 * quotes), a param `namedParams` names as `name` names it, a size in bytes
 * as `name.bytes` shows it, a path as `name.homeShort` does, a file type as its choice names it, a choice's `value` as its picker does,
 * and any other list of words as a list in `name`'s language; the others as the core sent them.
 * Undefined where a param holds a value this client's contract doesn't
 * know, which the catalog has no words for.
 */
export const wordedParams = (
  t: Translate,
  kind: CodeKind,
  c: Coded,
  name: Namer,
): { readonly [param: string]: unknown } | undefined => {
  const ps = (c.params ?? {}) as { readonly [param: string]: unknown };
  const names: Array<readonly [string, unknown]> = Object.entries(
    namedParams(name, ps, profileParams[`${kind}.${c.code}`]),
  );
  for (const [p, e] of Object.entries(enumParams[`${kind}.${c.code}`] ?? {})) {
    const v = ps[p];
    const vs = (Array.isArray(v) ? v : [v]).filter((w): w is string => typeof w === "string");
    if (!e.open && vs.some((w) => !e.values.includes(w))) return undefined;
    if (!named.includes(e.id) || (typeof v !== "string" && !Array.isArray(v))) continue;
    const valueName = (w: string) => t(codeKey("value", `${e.id}.${w}`), { defaultValue: w });
    // A list of choices reads with each name in quotes, as a filter does in `turned_away.filter`.
    const worded = e.id === "ChoiceKey" ? (w: string) => `“${valueName(w)}”` : valueName;
    names.push([p, Array.isArray(v) ? vs.map(worded) : valueName(v as string)]);
  }
  for (const p of sizeParams[`${kind}.${c.code}`] ?? [])
    if (typeof ps[p] === "number") names.push([p, name.bytes(ps[p])]);
  for (const p of ["container", "asked", "used"])
    if (typeof ps[p] === "string") names.push([p, containerWords(t, ps[p])]);
  // A choice's value beside the choice it is of, as its picker words it.
  if (typeof ps["choice"] === "string" && typeof ps["value"] === "string")
    names.push([
      "value",
      t(codeKey("choice", `${ps["choice"]}.${ps["value"]}`), { defaultValue: ps["value"] }),
    ]);
  for (const [p, path] of Object.entries(pathsIn(kind, c))) names.push([p, name.homeShort(path)]);
  // One left out is given as such: a text that picks its words by it then takes
  // its `other`, where one given no value for it can't be formatted at all.
  const none = Object.fromEntries(
    (optionalParams[`${kind}.${c.code}`] ?? []).map((p) => [p, undefined]),
  );
  const withNames = { ...none, ...ps, ...Object.fromEntries(names) };
  return Object.fromEntries(
    Object.entries(withNames).map(([p, v]) => [
      p,
      Array.isArray(v) && v.every((w) => typeof w === "string") ? name.list(v) : v,
    ]),
  );
};

/**
 * A coded thing's words: its code's catalog entry with its params as
 * `wordedParams` words them, else the core's English message, which is also
 * what a value this client's contract doesn't know reads as, since the
 * catalog has no words for it. An action reads the catalog's words for it
 * on the record type its call writes (`action_on`) where there are some.
 * `shown` overrides params with how the client shows them, such as a time
 * as "in 5 minutes".
 */
export const text = (
  t: Translate,
  kind: CodeKind,
  c: Coded,
  shown?: { readonly [param: string]: unknown },
  name: Namer = namer(t, noNames),
): string => {
  const ps = (c.params ?? {}) as { readonly [param: string]: unknown };
  const worded = wordedParams(t, kind, c, name);
  if (worded === undefined) return c.message;
  const params = { ...worded, ...shown };
  // A sign-in's fix for a source other than Explore says where it is done.
  const src = ps["source"] as { readonly _tag?: unknown } | undefined;
  // Explore's fix that clears an account's cookies first says it signs the person out of it.
  const key =
    kind === "action" && src?._tag !== undefined && src._tag !== "explore"
      ? `code.action_from.${String(src._tag)}.${c.code}`
      : kind === "action" && typeof ps["account"] === "string"
        ? `code.action_clears.${c.code}`
        : // Back's or Follow's profile, removed since, says so after its name.
          kind === "action" && ps["removed"] === true
          ? `code.action_removed.${c.code}`
          : codeKey(kind, c.code);
  const plain = t(key, { ...params, defaultValue: c.message });
  // A wait a Try now's failed trial started again says so first, by how
  // the site answered the try (its last turn), where that answer has such words.
  const last = kind === "hold" ? triedOf(ps).at(-1)?.answer : undefined;
  const words =
    typeof last === "string"
      ? t(`code.hold_tried.${last}`, { ...params, defaultValue: plain })
      : plain;
  const record = kind === "action" ? recordOf(c) : undefined;
  return record === undefined
    ? words
    : t(`code.action_on.${record}.${c.code}`, { ...params, defaultValue: words });
};
/** Contract `TaskRecord.leftOut`. */
export interface LeftOut {
  readonly count: number;
  readonly message: string;
  readonly of: unknown; // a ref for `find`
  readonly reasons: ReadonlyArray<Coded & { readonly of: unknown }>;
}
/** What a list says it left out, in one line: “12 left out: 8 too short, 4 too old”. */
export const leftOutText = (t: Translate, left: LeftOut, name: Namer = namer(t, noNames)): string =>
  t("code.status.leftOut", {
    count: left.count,
    reasons: left.reasons.map((r) => text(t, "left_out", r, undefined, name)).join(", "),
    defaultValue: left.message,
  });
/**
 * Why it happened, which a notice's words don't say.  The coded reason it
 * carries in its `reason` param, such as why an extra wasn't made, and the catalog kind that words it: a hold's code reads
 * as a hold, an end an extra has with no hold or failure in the way (`dropped`,
 * `had`, `deleted`) as that, a rework's refusal as the skip whose words it
 * shares, any other, which includes a code a newer core sends, as a failure.
 * With no coded reason, `said`: the line of the tool that met it, in its own
 * words and language.  Undefined when the notice has neither; a reason that
 * is the reading tool's own words, a string, has none to word.
 * A notice that offers a proxy found names it here (`hold_help`), as the help
 * of a hold that offers one does.
 */
export const noticeWhy = (notice: {
  readonly params?: unknown;
  readonly actions?: ReadonlyArray<{ readonly code: string; readonly params?: unknown }>;
}): { readonly kind: CodeKind; readonly reason: Coded } | { readonly said: string } | undefined => {
  const proxy = notice.actions?.find((a) => a.code === "use_proxy");
  if (proxy !== undefined)
    return {
      kind: "hold_help",
      reason: {
        code: "proxy_found.tool",
        message: proxy.code,
        params: { ...(notice.params as object | undefined), ...(proxy.params as object) },
      },
    };
  const { reason, said } = (notice.params ?? {}) as {
    readonly reason?: unknown;
    readonly said?: unknown;
  };
  const code = (reason as { readonly code?: unknown } | null | undefined)?.code;
  if (typeof code !== "string") return typeof said === "string" ? { said } : undefined;
  const kind =
    code in catalog.hold
      ? "hold"
      : code in catalog.extra_end
        ? "extra_end"
        : code in reworkEnds
          ? "skip"
          : "failure";
  // A reason on the wire is its code and params; a code no catalog here words reads as itself.
  return { kind, reason: { message: code, ...(reason as object) } as Coded };
};
/**
 * What a field takes, in words: each kind of value it may be as the `takes`
 * catalog words it, as alternatives ("a number or text"); undefined when
 * the core named none.
 */
export const takesText = (
  t: Translate,
  expected: ReadonlyArray<Coded> | undefined,
  name: Namer = namer(t, noNames),
): string | undefined =>
  expected === undefined || expected.length === 0
    ? undefined
    : name.either(expected.map((c) => text(t, "takes", c, undefined, name)));

/**
 * What follows a sign-in fix done at its source, in words, by where
 * the fix sits: on a failure, the person's Retry; on a hold the browser
 * gives the sign-in of, Arroxy checking again by itself, but for access got
 * for the account, which nothing tells it: the person tries again. None for
 * Explore's fix, which a window opens, or where nothing follows by itself.
 */
export const fixAfterText = (
  t: Translate,
  fix: { readonly code?: string; readonly params?: unknown },
  on: "hold" | "failure" | undefined,
): string | undefined => {
  const kind = (fix.params as { readonly source?: { readonly _tag?: unknown } } | undefined)?.source
    ?._tag;
  if (kind === undefined || kind === "explore" || on === undefined) return undefined;
  if (on === "hold" && fix.code === "get_access")
    return t("code.fix_after.access", { defaultValue: "" }) || undefined;
  if (on === "hold" && kind !== "browser") return undefined;
  return t(`code.fix_after.${on}`, { defaultValue: "" }) || undefined;
};
// The record type an action's call writes, whose words for that action
// the catalog's `action_on` may give, since one code, such as `remove`,
// does something different to each record (a built-in profile is hidden,
// a user's own deleted, a result's files go to the trash).  A user's own
// profile is `own_profile`: a built-in's key carries `BUILT_IN_PREFIX`.  A
// result none of whose files is left is `result_without_files`.
const recordOf = (c: Coded): string | undefined => {
  const call = (c as { readonly call?: { readonly batch?: ReadonlyArray<unknown> } }).call;
  const ref = (
    call?.batch?.[0] as
      | { readonly ref?: { readonly _tag?: unknown; readonly key?: unknown } }
      | undefined
  )?.ref;
  const tag = ref?._tag;
  if (tag === "profile" && typeof ref?.key === "string" && !ref.key.startsWith(BUILT_IN_PREFIX))
    return "own_profile";
  // Then its Remove asks nothing (contract `Action`, `confirm`).
  if (
    tag === "result" &&
    c.code === "remove" &&
    (c as { readonly confirm?: unknown }).confirm !== true
  )
    return "result_without_files";
  return typeof tag === "string" ? tag : undefined;
};

/**
 * Why the core skipped something it was asked to do: a skip in the `skip`
 * catalog's words, except `ignored_input`, a link the core doesn't download,
 * which says why in its `reason`'s own words (`ignored`), as the core's
 * message does, and `texts_unconfirmed`, which says its size.  A skip carries no message the core can't have: the code
 * stands in when it came without one.
 */
export const skipText = (
  t: Translate,
  skip: { readonly code: string; readonly message?: string; readonly params?: unknown },
  name: Namer = namer(t, noNames),
): string => {
  const message = skip.message ?? skip.code;
  if (skip.code === "texts_unconfirmed") {
    const { size } = (skip.params ?? {}) as { readonly size?: Read<typeof TextsSize> };
    const unknown = size?.unknownLength ?? 0;
    return size === undefined
      ? message
      : t(codeKey("cli", "report.textsSize"), {
          ai: size.ai === undefined ? "none" : size.ai.videos === size.videos ? "all" : "some",
          name: size.ai?.name ?? "",
          translated: size.ai?.videos ?? 0,
          costs: size.ai?.costs === true,
          count: size.videos,
          // One of unknown length counts as an hour, as the core counts it.
          hours: Math.round(size.length / 3_600_000 + unknown),
          unknown,
          defaultValue: message,
        });
  }
  const reason =
    skip.code === "ignored_input"
      ? (skip.params as { readonly reason?: Coded } | undefined)?.reason
      : undefined;
  return reason === undefined
    ? text(t, "skip", { code: skip.code, message, params: skip.params }, undefined, name)
    : text(t, "ignored", reason, undefined, name);
};

/**
 * Why a task isn't moving: a wait that holds on a hold in the hold's words,
 * any other wait in the `wait` catalog's, by its tag (`question`, `paused`…),
 * with the wait record's own fields as params.  `shown` words the hold's
 * params, such as its times.
 */
export const waitText = (
  t: Translate,
  wait: { readonly _tag: string; readonly message: string; readonly hold?: Coded },
  name: Namer = namer(t, noNames),
  shown?: { readonly [param: string]: unknown },
): string =>
  wait.hold === undefined
    ? text(t, "wait", { code: wait._tag, message: wait.message, params: wait }, undefined, name)
    : text(t, "hold", wait.hold, shown, name);

/**
 * What a person can do about a hold, and what follows: a sentence the
 * hold's status line doesn't say, for the holds that have one
 * (`hold_help`), such as a sign-in only they can give or the VPN a
 * download that got no answer may need; none for the others.  The same
 * sentence in every client.
 */
export const holdHelpText = (
  t: Translate,
  hold: Held,
  name: Namer = namer(t, noNames),
): string | undefined => {
  const worded = wordedParams(t, "hold", hold, name);
  if (worded === undefined) return undefined;
  // A proxy found, by its action's address.
  const found = { ...worded, ...(routeFixIn(hold)?.params as object | undefined) };
  return withSaid(t, t(holdHelpKey(hold), { ...found, defaultValue: "" }) || undefined, worded);
};
/** A hold as the core sends it, with the fixes it offers. */
type Held = Coded & {
  readonly actions?: ReadonlyArray<{
    readonly code: string;
    readonly params?: unknown;
    readonly deletes?: true | undefined;
  }>;
};
/**
 * The fix a hold offers that changes the route itself: back from a proxy that
 * isn't answering, which the hold's own words name, or through one found on the
 * core's computer, which only its help names, so a surface that shows that
 * button shows the help beside it.
 */
export const routeFixIn = <A extends { readonly code: string }>(hold: {
  readonly actions?: ReadonlyArray<A>;
}): A | undefined =>
  hold.actions?.find((a) => a.code === "go_back_route" || a.code === "use_proxy");
// Why a sign-in is waited for though there is one: the site turned that account down.
const accountTurnedDown: ReadonlySet<unknown> = new Set([
  "refused",
  "link_refused_signed_in",
  "no_access",
  "account_age",
  "account_members",
]);
// A sign-in wait's help depends on why the sign-in is asked; a core that
// sent no reason gets the one for a cause it doesn't know.  A spent
// allowance's says a key of the user's own lifts it where the core offers one.
const holdHelpKey = (hold: Held): string => {
  // Another folder for a file partly downloaded starts it over, which its button doesn't say.
  if (hold.actions?.some((a) => a.code === "pick_folder" && a.deletes === true) === true)
    return "code.hold_help.folder_starts_over";
  if (routeFixIn(hold)?.code === "use_proxy")
    return `code.hold_help.proxy_found.${
      hold.code === "no_answer" ? "site" : hold.code === "no_connection" ? "tool" : "other"
    }`;
  const why = (hold.params as { readonly why?: unknown } | undefined)?.why;
  if (hold.code === "allowance")
    return `code.hold_help.allowance.${
      (hold.params as { readonly own?: unknown } | undefined)?.own === true
        ? "own"
        : hold.actions?.some((a) => a.code === "use_own_key") === true
          ? "shared"
          : "unkeyed"
    }`;
  if (hold.code === "proxy_refused") {
    const p = hold.params as { readonly account?: unknown; readonly computer?: unknown };
    return `code.hold_help.proxy_refused.${p.computer === true ? "computer_" : ""}${
      p.account === true ? "wrong" : "missing"
    }`;
  }
  if (hold.code === "page_unread")
    return `code.hold_help.page_unread.${
      (hold.params as { readonly own?: unknown } | undefined)?.own === true ? "own" : "newer"
    }`;
  // A block where a sign-in is there and wasn't used says that first.
  if (hold.code === "blocked" && hold.actions?.some((a) => a.code === "always_sign_in") === true)
    return "code.hold_help.blocked_signed_out";
  if (hold.code === "link_stopped")
    return `code.hold_help.link_stopped.${
      (hold.params as { readonly kept?: unknown } | undefined)?.kept === undefined ? "some" : "kept"
    }`;
  if (hold.code !== "sign_in") return `code.hold_help.${hold.code}`;
  // Arroxy hears nothing of a sign-in made in the person's own browser until
  // its extension sends it, so the download doesn't go on by itself before.
  const fromExtension = hold.actions?.some(
    (a) =>
      (a.params as { readonly source?: { readonly _tag?: unknown } } | undefined)?.source?._tag ===
      "extension",
  );
  if (fromExtension === true && why !== "user_agent")
    return `code.hold_help.sign_in_extension.${
      why === "expired" ? "expired" : accountTurnedDown.has(why) ? "account" : "none"
    }`;
  return `code.hold_help.sign_in.${typeof why === "string" ? why : "unknown"}`;
};

/**
 * What a failure says under its sentence, for the failures that have one
 * (`failure_help`): why no downloader could read a page and who refused;
 * then the tool's or the site's own words where the failure carries them
 * (`said`), such as FFmpeg's.
 * None for the others.
 */
export const failureHelpText = (
  t: Translate,
  failure: Coded,
  name: Namer = namer(t, noNames),
): string | undefined => {
  const worded = wordedParams(t, "failure", failure, name);
  if (worded === undefined) return undefined;
  const help = t(`code.failure_help.${failure.code}`, { ...worded, defaultValue: "" }) || undefined;
  return withSaid(t, help, worded);
};
// `help`, then the words the params carry of the tool or the site.  Those
// with no tool named are the site's or its downloader's, which nobody can
// tell apart, so the line says neither spoke.
const withSaid = (
  t: Translate,
  help: string | undefined,
  worded: { readonly [param: string]: unknown },
): string | undefined => {
  const words = worded["said"];
  if (typeof words !== "string" || words === "") return help;
  const said =
    worded["tool"] === undefined
      ? t("code.failure_answer", { said: words, defaultValue: `What came back: “${words}”` })
      : t("code.failure_said", {
          tool: String(worded["tool"]),
          said: words,
          defaultValue: `${String(worded["tool"])} said: “${words}”`,
        });
  return help === undefined ? said : `${help} ${said}`;
};

/**
 * One downloader's turn as the core sent it: who spoke, as whom, what it
 * answered, and its own words for it where it gave some.
 */
type TriedTurn = {
  readonly engine: string;
  readonly identity: string;
  readonly answer: string | { readonly code: string; readonly message?: string };
  readonly said?: string;
};

/**
 * What Arroxy tried before a hold or a failure, a line for each downloader's
 * turn at the link that its params carry, in the order they had them, as a
 * sentence of the `tried` catalog, followed by the downloader's own words
 * where the turn kept them; a value a newer core added reads as its own
 * English.  A failure's or a wait's quoted words aren't said again, unless
 * some turn's are others, so a client shows `failureHelpText` or
 * `holdHelpText` above these.  The line is plain text: a caller never reads
 * the words as markup.
 */
export const triedText = (
  t: Translate,
  reason: { readonly params?: unknown } | undefined,
  name: Namer = namer(t, noNames),
): ReadonlyArray<string> => {
  const tried = triedOf(reason?.params);
  const { site, said: quoted } = (reason?.params ?? {}) as {
    readonly site?: unknown;
    readonly said?: unknown;
  };
  const quotedAbove = tried.every((turn) => !turn.said || turn.said === quoted);
  return tried.map((turn) => {
    const answer = typeof turn.answer === "string" ? turn.answer : turn.answer.code;
    const fallback =
      typeof turn.answer === "string"
        ? `${name.engine(turn.engine)}: ${answer}`
        : (turn.answer.message ?? answer);
    const engine = name.engine(turn.engine);
    const line = t(`code.tried.${answer}`, {
      identity: turn.identity,
      engine,
      site: siteInMessage(name, String(site ?? "")),
      defaultValue: fallback,
    });
    if (quotedAbove || typeof turn.said !== "string" || turn.said === "") return line;
    return t("code.tried_said", {
      turn: line,
      engine,
      said: turn.said,
      defaultValue: `${line} ${engine} said: “${turn.said}”`,
    });
  });
};

/** The turns a record's params carry, if it carries any. */
const triedOf = (params: unknown): ReadonlyArray<TriedTurn> => {
  const tried = (params as { readonly tried?: unknown } | undefined)?.tried;
  return Array.isArray(tried) ? (tried as ReadonlyArray<TriedTurn>) : [];
};

/**
 * What the user does about a Force stop that couldn't end the core, in the
 * catalog's words for its reason, naming its process where it has one: the
 * same sentence in the app's dialog and its window.
 */
export const notKilledText = (t: Translate, n: NotKilled): string =>
  t(codeKey("not_killed", n.reason), {
    ...("pid" in n ? { pid: n.pid } : {}),
    defaultValue: `Force stop couldn't end Arroxy (${n.reason}${"pid" in n ? `, process ${n.pid}` : ""}).`,
  });

// A preference set in another's row reads as that row: the download
// shortcut's keys are set in the Download shortcut row.
const prefRow: { readonly [pref: string]: string } = {
  hotkey: "hotkeyOn",
  darkTheme: "lightTheme",
  sidebarHidden: "sidebarOrder",
};

/**
 * A device preference's name, by its key (`theme`): the label of the row
 * that sets it in the window's Settings, or first start's for the device's
 * profile, which the import's report and the CLI name it by too, so a
 * person finds the word they read; undefined for a key that is no device
 * preference.
 */
export const devicePrefName = (t: Translate, key: string): string | undefined => {
  const row = prefRow[key] ?? key;
  return Object.hasOwn(en.value.DevicePref, row)
    ? t(codeKey("value", `DevicePref.${row}`), { defaultValue: key })
    : undefined;
};

/** A setting, a choice or a device's preference by its name in the catalog's words; undefined for a key no catalog names. */
const knownSettingName = (t: Translate, key: string): string | undefined =>
  (SettingKey.strict.literals as ReadonlyArray<string>).includes(key)
    ? t(codeKey("setting", key), { defaultValue: key })
    : (ChoiceKey.strict.literals as ReadonlyArray<string>).includes(key)
      ? t(codeKey("value", `ChoiceKey.${key}`), { defaultValue: key })
      : devicePrefName(t, key);
const settingName = (t: Translate, key: string): string => knownSettingName(t, key) ?? key;

/**
 * One thing the import from old Arroxy leaves behind, with the profile, path
 * (as `short` shows it) or file name template it names.  A refused setting
 * names itself and why, where a Settings row names it; a whole layer refused (`defaults`, `device`) names neither,
 * since no one row holds it.
 */
export const importLeftText = (
  t: Translate,
  l: {
    readonly code: string;
    readonly profile?: string;
    readonly path?: string;
    readonly template?: string;
    readonly setting?: string;
    readonly reason?: string;
    readonly command?: string;
  },
  { homeShort }: Pick<Namer, "homeShort"> = namer(t, noNames),
): string => {
  const say = (key: string, defaultValue: string, values: { [param: string]: unknown } = {}) =>
    t(codeKey("imported", key), { ...values, defaultValue });
  // What the person had already changed names itself, as the core says which.
  if (l.code === "kept_yours" && l.profile !== undefined)
    return say(
      "kept_yours_profile",
      `profile “${l.profile}” (already changed here, stays as you set it)`,
      {
        profile: l.profile,
      },
    );
  if (l.code === "kept_yours" && l.setting !== undefined) {
    const name = settingName(t, l.setting);
    return say("kept_yours_setting", `${name} (already changed here, stays as you set it)`, {
      name,
    });
  }
  const about = [
    ...(l.profile === undefined
      ? []
      : [say("profile", `profile “${l.profile}”`, { profile: l.profile })]),
    ...(l.path === undefined ? [] : [homeShort(l.path)]),
    ...(l.template === undefined ? [] : [l.template]),
  ].join(", ");
  const refused =
    l.code === "refused" && l.setting !== undefined ? knownSettingName(t, l.setting) : undefined;
  if (refused !== undefined) {
    const why =
      l.reason === "this_device_only" && l.command !== undefined
        ? t(codeKey("skip", l.reason), {
            command: l.command,
            defaultValue: `Set only on the computer Arroxy runs on: there, run ${l.command}`,
          })
        : (l.reason ?? "");
    return about === ""
      ? say("refused", `${refused}: ${why}`, { name: refused, why })
      : say("refused_about", `${refused} (${about}): ${why}`, { name: refused, about, why });
  }
  const what = t(codeKey("value", `ImportLeft.${l.code}`), { defaultValue: l.code });
  return about === "" ? what : say("about", `${what} (${about})`, { what, about });
};

/**
 * What the import from old Arroxy leaves behind, as one list in `lang`:
 * each thing worded as `importLeftText` words it, once, so two preferences
 * one Settings row sets (the download shortcut and its keys) read as that
 * row once.
 */
export const importLeftList = (
  t: Translate,
  lang: string,
  lines: ReadonlyArray<Parameters<typeof importLeftText>[1]>,
  names?: Pick<Namer, "homeShort">,
): string =>
  new Intl.ListFormat(lang, { type: "conjunction" }).format([
    ...new Set(lines.map((l) => importLeftText(t, l, names))),
  ]);

/**
 * What came over from old Arroxy and what didn't, each part in the catalog's
 * words as its own line; `parts` are the words of what came, `folder` the
 * line about where downloads go; `folderNames` names the usual folders as
 * this computer calls them, and shortens that one's path.
 */
export const importedLines = (
  t: Translate,
  lang: string,
  imported: typeof Imported.strict.Type,
  folderNames: Pick<Namer, "homeShort" | "place" | "places"> = namer(t, noNames),
) => {
  const say = (key: string, defaultValue: string, values: { [param: string]: unknown } = {}) =>
    t(codeKey("imported", key), { ...values, defaultValue });
  const name = (e: "ImportLeft" | "ImportFailed", v: string) =>
    t(codeKey("value", `${e}.${v}`), { defaultValue: v });
  const { came, failed } = imported;
  // Profiles whose own subfolder went, which the subfolder line names;
  // and the sites that read the browser, which Choose sites, beside these
  // lines, already says.
  const subfolders = imported.left.flatMap((l) =>
    l.code === "profile_subfolder" && l.profile !== undefined ? [`“${l.profile}”`] : [],
  );
  const left = imported.left.filter(
    (l) =>
      l.code !== "browser_sites" && !(l.code === "profile_subfolder" && l.profile !== undefined),
  );
  const parts = [
    ...(came.settings > 0 ? [say("settings", "your settings")] : []),
    ...(came.profiles > 0
      ? [say("profiles", `${came.profiles} profiles`, { count: came.profiles })]
      : []),
    ...(came.signInSource ? [say("sign_in_source", "where your sign-ins come from")] : []),
  ];
  const list = new Intl.ListFormat(lang, { type: "conjunction" });
  const folder = came.folder === undefined ? undefined : folderNames.homeShort(came.folder);
  // Where the usual kinds go (core's shipped.ts; books and manga, to Documents,
  // go unnamed), but for a folder the core serves none of, as Pictures in the
  // Flatpak, whose downloads go to Downloads.
  const kinds = ["downloads", "music", "pictures", "videos"]
    .filter((p) => folderNames.places.length === 0 || folderNames.places.includes(p))
    .map(folderNames.place);
  return {
    parts: list.format(parts),
    news: say(
      "new",
      "This is the new Arroxy, rebuilt from the ground up, so some things work differently.",
    ),
    failed:
      failed === undefined
        ? undefined
        : say(
            "failed",
            `Your settings couldn't be brought over from your earlier Arroxy: ${failed}`,
            {
              reason: name("ImportFailed", failed),
            },
          ),
    came:
      parts.length === 0
        ? undefined
        : say("came", `Brought over from your earlier Arroxy: ${parts.join(", ")}`, {
            parts: list.format(parts),
          }),
    folder:
      folder !== undefined
        ? say("folder", `Downloads still go to ${folder}`, { folder })
        : // True whatever folder the person had set, or sets after this was recorded.
          say(
            "own_folders",
            `Unless you set a folder, new downloads go to ${kinds.join(", ")}, sorted by kind`,
            { folders: new Intl.ListFormat(lang, { type: "disjunction" }).format(kinds) },
          ),
    subfolder:
      subfolders.length === 0
        ? say("no_subfolder", "Profiles no longer add a subfolder such as “Balanced 720p”")
        : say(
            "no_subfolder_named",
            `Profiles no longer add a subfolder: ${subfolders.join(", ")} now save straight into the download folder`,
            { profiles: list.format(subfolders), count: subfolders.length },
          ),
    left:
      left.length === 0
        ? undefined
        : say("left", `Not brought over: ${left.map((l) => l.code).join(", ")}`, {
            what: importLeftList(t, lang, left, folderNames),
          }),
  };
};

/**
 * The words for what the upgrade from old Arroxy brought over and left
 * behind (the `updated` notice's `imported`), one line each, as a
 * client shows them under that notice: first, always, that this is the new
 * Arroxy; then why nothing came over, what came, where downloads now
 * go and which profiles lost their subfolder, then what stayed in old
 * Arroxy's folder, each with the profile or path it names.  `lang` is the
 * language of `t`'s words, which words each list as a list, and `names`
 * the usual folders (`importedLines`).
 */
export const importedText = (
  t: Translate,
  lang: string,
  imported: typeof Imported.strict.Type,
  names?: Pick<Namer, "homeShort" | "place" | "places">,
): ReadonlyArray<string> => {
  const l = importedLines(t, lang, imported, names);
  return [l.news, l.failed, l.came, l.folder, l.subfolder, l.left].filter(
    (line): line is string => line !== undefined,
  );
};

/**
 * The line Settings shows under a setting's name, which the CLI's `setting
 * show` and `setting list` print under it too: the catalog's hint, or while
 * the setting waits for the user's answer (`unset: "unanswered"`), the one
 * that says so; undefined for a setting the catalog gives no hint, for one
 * whose hint says nothing of the value it has, and for one this computer can't apply or someone else manages, which each client
 * says in its own words instead.
 */
export const settingHintText = (
  t: Translate,
  r: {
    readonly ref: { readonly key: string };
    readonly spec?: { readonly value?: unknown } | undefined;
    readonly unset?: string;
    readonly unsupported?: string;
    readonly managedBy?: string;
  },
): string | undefined => {
  if (r.unsupported !== undefined || r.managedBy !== undefined) return undefined;
  // Its hint says when a download stops being tried, which none is under Keep trying.
  if (r.ref.key === "give_up_after" && r.spec?.value === "never") return undefined;
  const hint = (suffix: string) =>
    t(codeKey("setting", `${r.ref.key}${suffix}`), { defaultValue: "" }) || undefined;
  return (r.unset === "unanswered" ? hint("Unanswered") : undefined) ?? hint("Hint");
};

/**
 * A setting's value in the words Settings shows it in, for the values it
 * shows as words: a switch, a level of converting on the graphics card, where
 * sign-ins come from and when they are used, where the Library plays, how
 * Arroxy connects, the language of titles by its name, and the speed limit
 * in MB/s, the unit its field takes, in `lang`; undefined for any other, which a client shows as it is.
 */
export const settingValueText = (
  t: Translate,
  lang: string,
  key: string,
  value: unknown,
): string | undefined => {
  if (typeof value === "boolean")
    return t(codeKey("choice", value ? "on" : "off"), { defaultValue: String(value) });
  if (
    (key === "encoder" || key === "sign_in_mode" || key === "sign_in_use" || key === "play_in") &&
    typeof value === "string"
  )
    return t(codeKey("choice", `${key}.${value}`), { defaultValue: value });
  // The route by its tag; a proxy with its address.
  const route = value as { readonly _tag?: unknown; readonly url?: unknown } | null;
  if (key === "route" && typeof route?._tag === "string")
    return t(codeKey("choice", `route.${route._tag}`), {
      url: typeof route.url === "string" ? route.url : "",
      defaultValue: route._tag,
    });
  if (key === "title_language" && typeof value === "string") return languageWords(t, lang)(value);
  if (key === "speed_limit" && typeof value === "number") return formatSpeed(lang, value);
  return undefined;
};

/**
 * Which profile a link or a download has and why: "Audio only, because this
 * is music".  `from`: the contract's `ProfileFrom`, or `every` for the profile
 * of a device that gives every link one; `site`: the name of the site whose
 * line it is, read for one a site's line gave alone.
 */
export const profileFromText = (
  t: Translate,
  from: string,
  names: { readonly profile: string; readonly site: string },
): string => t(`code.profileFrom.${from}`, { ...names, defaultValue: names.profile });

/**
 * One value of a choice in the catalog's words, for the values a choice
 * offers as plain words, numbers and switches; `message`, the core's
 * English, for a value this catalog has no words for, as a newer core sends.
 * Given `lang`, the language `t` words in, a value that names languages
 * (a tagged one's `languages`, or the list `subtitles.languages` and
 * `filter.language` hold) reads as their names (`languageWords`), an empty
 * list of `subtitles.languages` or `filter.language` as none; without it,
 * as `message`.  Any other value built of parts (a range, a name template)
 * is the window's to word.
 */
export const choiceValueText = (
  t: Translate,
  key: string,
  value: unknown,
  message: string,
  lang?: string,
): string => {
  const names =
    lang === undefined
      ? () => message
      : (tags: ReadonlyArray<string>) =>
          new Intl.ListFormat(lang).format(tags.map(languageWords(t, lang)));
  const strings = (v: unknown): v is ReadonlyArray<string> =>
    Array.isArray(v) && v.every((x) => typeof x === "string");
  const own = (path: string, values?: Record<string, unknown>) =>
    t(codeKey("choice", path), { ...values, defaultValue: message });
  if (value === "ask" || value === "inherit") return own(value);
  if (typeof value === "boolean") return own(value ? "on" : "off");
  if (key === "quality.height" || key === "quality.frameRate") {
    if (value === "any") return own("any");
    if (typeof value === "number")
      return own(key === "quality.height" ? "height" : "fps", { n: value });
  }
  // A tagged value, such as which sound tracks, by its tag.
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const { _tag: tag, languages } = value as {
      readonly _tag?: unknown;
      readonly languages?: unknown;
    };
    if (strings(languages) && languages.length > 0) return names(languages);
    return typeof tag === "string" ? own(`${key}.${tag}`) : message;
  }
  if ((key === "subtitles.languages" || key === "filter.language") && strings(value))
    return value.length === 0 && lang !== undefined ? own("none") : names(value);
  if (typeof value !== "string" && typeof value !== "number") return message;
  // A kind by the name every client gives it.
  if (key === "kind") return t(codeKey("kind", `${value}.name`), { defaultValue: message });
  return own(`${key}.${value}`);
};

/**
 * A translator over one language's catalog, for a client with none of its
 * own, such as the shell or the CLI: a key the language lacks, because it
 * isn't translated yet or its translation was refused, reads as English's
 * words, and a key English lacks too, or a message it can't format, reads as
 * its `defaultValue`.  `from` is the catalogs to read, by language:
 * `catalogs.ts`'s, or a test's small ones.
 */
export const translator = (lang: string, from: { readonly [lang: string]: Catalog }): Translate => {
  const formats = new Map<string, IntlMessageFormat | undefined>();
  const wordsAt = (tag: string, path: ReadonlyArray<string>): unknown => {
    let at: unknown = from[tag];
    for (const k of path) at = (at as { readonly [k: string]: unknown } | undefined)?.[k];
    return at;
  };
  const formatOf = (key: string) => {
    if (!formats.has(key)) {
      const [head, ...path] = key.split(".");
      const own = head === "code" ? wordsAt(lang, path) : undefined;
      const [words, tag] =
        typeof own === "string" || head !== "code" ? [own, lang] : [wordsAt("en", path), "en"];
      formats.set(key, typeof words === "string" ? new IntlMessageFormat(words, tag) : undefined);
    }
    return formats.get(key);
  };
  const words = (key: string, values: Parameters<Translate>[1]) => {
    try {
      const f = formatOf(key);
      return f === undefined
        ? values.defaultValue
        : String(f.format(values as Record<string, string>));
    } catch {
      return values.defaultValue;
    }
  };
  return Object.assign(words, { lang });
};
