// The contract-change check, a step of the CI gate (ARCHITECTURE.md,
// Contract and handshake).  It holds the served contract to the one
// saved when the last release was cut: a breaking change needs a higher
// contract version, and a field added to what the core sends is optional.
// Both are the contract as a release serves it, without the areas it turns
// off (`offInRelease`): a release refuses what those own, so no client relies
// on it and it may change until it ships, while turning off an area a release
// served takes it from the clients that use it.
//
//   node scripts/contract-check.ts           compare with the saved contract
//   node scripts/contract-check.ts --save    save it, when a release is cut
//   node scripts/contract-check.ts --released
//       that the saved contract is this commit's: a release's build runs it,
//       so no release ships a contract it didn't save
//
// Until release 1 is cut nothing is saved, the contract changes freely,
// and the check says so and passes.
//
// What breaks, by which way a schema crosses the wire:
// - what the core accepts (a call's payload, the choices): anything an
//   older client sent that is no longer accepted: a field, a value or a
//   union member removed, a field newly required, a type or bound narrowed.
// - what the core sends (answers, records, events, refusals): anything an
//   older client relied on that may no longer come or may come in a shape
//   it doesn't read: a required field removed or made optional, a new
//   required field, a type widened, such as a field that may now be null,
//   or a bound loosened.  A value, or a union member told by its tag, its
//   code or what it edits, added or removed breaks nothing: a client reads
//   an unknown one as unknown, with its code and message, and never needs
//   one sent.
// - either way, a method removed or its `stream` flag changed, and any
//   other keyword the walk doesn't read, such as `not` or `minLength`, that
//   changed at all; but text may become a site's (`x-site-text`), and a free
//   value be said to be a ref (`x-ref`), which only asks more care of a
//   client, never stop being so.

import * as fs from "node:fs";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { format } from "oxfmt";
import { CONTRACT_VERSION } from "../packages/contract/src/calls.ts";
import { offInRelease } from "../packages/contract/src/areas.ts";
import { served } from "../packages/contract/src/served.ts";

type Json = { readonly [k: string]: unknown };
type Way = "accepts" | "sends";
export interface Saved {
  readonly version: number;
  readonly contract: Json;
}

export const savedPath = path.join(
  import.meta.dirname,
  "..",
  "packages",
  "contract",
  "released.json",
);

// Keywords that only describe; never compared.
const notes = new Set(["description", "title", "x-values", "examples", "default", "$schema"]);
// Keywords the walk compares by their meaning; any other must stay equal.
const read = new Set([
  "type",
  "enum",
  "properties",
  "required",
  "additionalProperties",
  "patternProperties",
  "items",
  "anyOf",
  "allOf",
  "$ref",
  "$defs",
  "minimum",
  "exclusiveMinimum",
  "maximum",
  "exclusiveMaximum",
  "pattern",
]);

// Each change from `before` to `after` that breaks an older client, with
// where it is, as `methods.get.answer > AnyRecord | tag task.state`.
export const breaks = (before: Json, after: Json): ReadonlyArray<string> => {
  const out: Array<string> = [];
  const seen = new Set<string>();
  const defsOf = (d: Json) => (d["$defs"] ?? {}) as { readonly [k: string]: Json };
  const defs = [defsOf(before), defsOf(after)] as const;
  // An `allOf` whose other members only describe stands for its one member.
  const unwrap = (s: Json): Json => {
    const all = s["allOf"] as ReadonlyArray<Json> | undefined;
    if (all === undefined) return s;
    const real = all.filter((m) => Object.keys(m).some((k) => !notes.has(k)));
    return real.length === 1 ? unwrap(real[0]!) : s;
  };
  const refName = (s: Json) => {
    const r = unwrap(s)["$ref"];
    return typeof r === "string" ? r.replace("#/$defs/", "") : undefined;
  };
  const deref = (s: Json, side: 0 | 1): Json => {
    const n = refName(s);
    return n === undefined ? unwrap(s) : deref(defs[side][n] ?? {}, side);
  };
  const typesOf = (s: Json) =>
    s["type"] === undefined
      ? undefined
      : new Set(Array.isArray(s["type"]) ? (s["type"] as Array<string>) : [s["type"] as string]);
  // A schema as the union it is: its members, or itself alone, the members
  // that are only a set of string values read as one set, since which member
  // holds a value is no matter to a client.
  const members = (s: Json, side: 0 | 1): ReadonlyArray<Json> => {
    const d = deref(s, side);
    const any = d["anyOf"] as ReadonlyArray<Json> | undefined;
    if (any === undefined) return [s];
    const all = any.flatMap((m) => members(m, side));
    const values = (m: Json) => {
      const e = deref(m, side);
      return e["type"] === "string" &&
        Array.isArray(e["enum"]) &&
        Object.keys(e).every((k) => notes.has(k) || k === "type" || k === "enum")
        ? (e["enum"] as ReadonlyArray<unknown>)
        : undefined;
    };
    const sets = all.filter((m) => values(m) !== undefined);
    if (sets.length < 2) return all;
    const merged = { type: "string", enum: [...new Set(sets.flatMap((m) => values(m)!))] };
    return all.flatMap((m) => (m === sets[0] ? [merged] : sets.includes(m) ? [] : [m]));
  };
  // A member's key: its tag where it has one, with the key its `ref` names (a
  // setting's record), else its code (a notice's, an
  // action's, a failure's), else what its `ref` names (an edit's item), else
  // the one sort of record its `of` names (a find's, a watch's), else its one
  // type, else its definition's name; members alike count by their order.
  const keyed = (ms: ReadonlyArray<Json>, side: 0 | 1) => {
    const n = new Map<string, number>();
    return ms.flatMap((m) => {
      const d = deref(m, side);
      const field = (of: Json, key: string) =>
        (of["properties"] as Json | undefined)?.[key] as Json | undefined;
      const only = (of: Json, key: string) => {
        const values = field(of, key)?.["enum"] as ReadonlyArray<string> | undefined;
        return values?.length === 1 ? values[0] : undefined;
      };
      const tag = only(d, "_tag");
      const code = only(d, "code");
      // A setting's by its key too.
      const ref = field(d, "ref");
      const edits = ref && [only(deref(ref, side), "_tag"), only(deref(ref, side), "key")];
      const of = field(d, "of");
      const sorts = of && new Set(members(of, side).map((m) => only(deref(m, side), "_tag")));
      // Every sort it is of is turned off, so it takes nothing.
      if (sorts?.size === 0) return [];
      const sort = sorts?.size === 1 ? [...sorts][0] : undefined;
      const t = typesOf(d);
      const base =
        tag !== undefined
          ? `tag ${[tag, edits?.[1]].filter((e) => e !== undefined).join(" ")}`
          : code !== undefined
            ? `code ${code}`
            : edits?.[0] !== undefined
              ? `edits ${edits.filter((e) => e !== undefined).join(" ")}`
              : sort !== undefined
                ? `of ${sort}`
                : t !== undefined && t.size === 1
                  ? `type ${[...t][0]}`
                  : refName(m) !== undefined
                    ? `ref ${refName(m)}`
                    : "member";
      const c = n.get(base) ?? 0;
      n.set(base, c + 1);
      return [[c === 0 ? base : `${base} #${c + 1}`, m] as const];
    });
  };
  // An integer's exclusive bound is the inclusive one next to it: past 0 is
  // from 1, so the two spellings compare equal.
  const bound = (s: Json, low: boolean) => {
    const [inc, exc] = low ? ["minimum", "exclusiveMinimum"] : ["maximum", "exclusiveMaximum"];
    const e = s[exc] as number | undefined;
    const i = s[inc] as number | undefined;
    const t = typesOf(s);
    if (e !== undefined && t?.size === 1 && t.has("integer"))
      return { v: low ? Math.floor(e) + 1 : Math.ceil(e) - 1, exclusive: false };
    return e !== undefined
      ? { v: e, exclusive: true }
      : i !== undefined
        ? { v: i, exclusive: false }
        : undefined;
  };
  // Whether bound `a` lets through less than `b` on its side.
  const tighter = (b: ReturnType<typeof bound>, a: ReturnType<typeof bound>, low: boolean) => {
    if (a === undefined) return false;
    if (b === undefined) return true;
    if (a.v !== b.v) return low ? a.v > b.v : a.v < b.v;
    return a.exclusive && !b.exclusive;
  };

  const walk = (b0: Json, a0: Json, way: Way, at: string) => {
    const bn = refName(b0);
    const an = refName(a0);
    const here = an !== undefined ? `${at} > ${an}` : at;
    if (bn !== undefined && an !== undefined) {
      const pair = `${way}|${bn}|${an}`;
      if (seen.has(pair)) return;
      seen.add(pair);
    }
    const bm = keyed(members(b0, 0), 0);
    const am = keyed(members(a0, 1), 1);
    if (bm.length === 1 && am.length === 1) return one(bm[0]![1], am[0]![1], way, here);
    const after = new Map(am);
    const beforeKeys = new Set(bm.map(([k]) => k));
    for (const [key, m] of bm) {
      const match = after.get(key);
      if (match !== undefined) one(m, match, way, `${here} | ${key}`);
      else if (way === "accepts") out.push(`${here}: no longer accepts ${key}`);
    }
    if (way === "sends")
      for (const [key] of am)
        if (!beforeKeys.has(key) && !/^(?:tag|code|edits) /.test(key))
          out.push(`${here}: may now send ${key}`);
  };

  const one = (b0: Json, a0: Json, way: Way, here: string) => {
    const b = deref(b0, 0);
    const a = deref(a0, 1);
    const broke = (what: string) => out.push(`${here}: ${what}`);

    for (const k of new Set([...Object.keys(b), ...Object.keys(a)]))
      if (
        !notes.has(k) &&
        !read.has(k) &&
        !((k === "x-site-text" || k === "x-ref") && b[k] === undefined) &&
        JSON.stringify(b[k]) !== JSON.stringify(a[k])
      )
        broke(`${k} changed`);

    const bt = typesOf(b);
    const at = typesOf(a);
    if (bt !== undefined && at !== undefined) {
      const lost = [...bt].filter((t) => !at.has(t));
      const gained = [...at].filter((t) => !bt.has(t));
      if (way === "accepts" && lost.length > 0) broke(`no longer accepts ${lost.join(", ")}`);
      if (way === "sends" && gained.length > 0) broke(`may now send ${gained.join(", ")}`);
    }
    if (way === "accepts" && Array.isArray(b["enum"])) {
      const now = new Set((a["enum"] as Array<unknown> | undefined) ?? b["enum"]);
      const gone = (b["enum"] as Array<unknown>).filter((v) => !now.has(v));
      if (gone.length > 0)
        broke(`no longer accepts ${gone.map((v) => JSON.stringify(v)).join(", ")}`);
    }
    if (way === "accepts" && !Array.isArray(b["enum"]) && Array.isArray(a["enum"]))
      broke(`now accepts only ${a["enum"].map((v) => JSON.stringify(v)).join(", ")}`);
    for (const low of [true, false]) {
      const was = bound(b, low);
      const is = bound(a, low);
      const breaking = way === "accepts" ? tighter(was, is, low) : tighter(is, was, low);
      if (breaking)
        broke(
          `${low ? "lower" : "upper"} bound ${was === undefined ? "none" : `${was.exclusive ? "past " : ""}${was.v}`} → ${is === undefined ? "none" : `${is.exclusive ? "past " : ""}${is.v}`}`,
        );
    }
    if (b["pattern"] !== a["pattern"] && (b["pattern"] !== undefined || way === "accepts"))
      broke(`pattern ${String(b["pattern"])} → ${String(a["pattern"])}`);

    const bp = (b["properties"] ?? {}) as { readonly [k: string]: Json };
    const ap = (a["properties"] ?? {}) as { readonly [k: string]: Json };
    const breq = new Set((b["required"] as Array<string> | undefined) ?? []);
    const areq = new Set((a["required"] as Array<string> | undefined) ?? []);
    for (const [k, s] of Object.entries(bp)) {
      if (!(k in ap)) {
        if (way === "accepts") broke(`no longer accepts ${k}`);
        else if (breq.has(k)) broke(`no longer sends ${k}`);
        continue;
      }
      if (way === "accepts" && !breq.has(k) && areq.has(k)) broke(`${k} is now required`);
      if (way === "sends" && breq.has(k) && !areq.has(k)) broke(`${k} may now be left out`);
      walk(s, ap[k]!, way, `${here}.${k}`);
    }
    for (const k of Object.keys(ap))
      if (!(k in bp) && areq.has(k))
        broke(way === "accepts" ? `newly requires ${k}` : `sends a new required ${k}`);

    const bx = b["additionalProperties"];
    const ax = a["additionalProperties"];
    if (typeof bx === "object" && bx !== null && typeof ax === "object" && ax !== null)
      walk(bx as Json, ax as Json, way, `${here}[*]`);
    else if (way === "accepts" && bx !== undefined && bx !== false && ax === false)
      broke("no longer accepts keys it doesn't name");
    const bpp = (b["patternProperties"] ?? {}) as { readonly [k: string]: Json };
    const app = (a["patternProperties"] ?? {}) as { readonly [k: string]: Json };
    for (const [k, s] of Object.entries(bpp))
      if (app[k] === undefined) {
        if (way === "accepts") broke(`no longer accepts keys like ${k}`);
      } else walk(s, app[k], way, `${here}[${k}]`);

    if (b["items"] !== undefined && a["items"] !== undefined)
      walk(b["items"] as Json, a["items"] as Json, way, `${here}[]`);
    // Several real members, each walked against its place's: a value must
    // match every one, so a change inside a definition one names counts.
    const real = (s: Json) =>
      (unwrap(s)["allOf"] as ReadonlyArray<Json> | undefined)?.filter((m) =>
        Object.keys(m).some((k) => !notes.has(k)),
      ) ?? [];
    const ball = real(b);
    const aall = real(a);
    if (ball.length !== aall.length) broke("allOf changed");
    else ball.forEach((m, i) => walk(m, aall[i]!, way, `${here} & ${i + 1}`));
  };

  const methodsOf = (doc: Json) =>
    ((doc["properties"] as Json)["methods"] as Json)["properties"] as {
      readonly [m: string]: Json;
    };
  const bm = methodsOf(before);
  const am = methodsOf(after);
  for (const [m, s] of Object.entries(bm)) {
    const t = am[m];
    if (t === undefined) {
      out.push(`methods.${m}: removed`);
      continue;
    }
    const sp = (x: Json) => x["properties"] as { readonly [k: string]: Json };
    if (JSON.stringify(sp(s)["stream"]) !== JSON.stringify(sp(t)["stream"]))
      out.push(`methods.${m}: its stream flag changed`);
    walk(sp(s)["payload"]!, sp(t)["payload"]!, "accepts", `methods.${m}.payload`);
    walk(sp(s)["answer"]!, sp(t)["answer"]!, "sends", `methods.${m}.answer`);
  }
  const top = (doc: Json, k: string) => (doc["properties"] as Json)[k] as Json;
  walk(top(before, "refusal"), top(after, "refusal"), "sends", "refusal");
  walk(top(before, "choices"), top(after, "choices"), "accepts", "choices");
  return out;
};

// The check's verdict on the contract served now, against the one saved at
// the last release, if any: every line to print, and whether it passes.
export const verdict = (
  saved: Saved | undefined,
  contract: Json,
  version: number,
): { readonly ok: boolean; readonly lines: ReadonlyArray<string> } => {
  if (saved === undefined)
    return {
      ok: true,
      lines: ["No release has been cut, so the contract changes freely until release 1."],
    };
  if (version < saved.version)
    return {
      ok: false,
      lines: [`The contract version ${version} is older than the released ${saved.version}.`],
    };
  const found = breaks(saved.contract, contract);
  if (found.length === 0)
    return { ok: true, lines: [`The contract keeps every promise of version ${saved.version}.`] };
  if (version > saved.version)
    return {
      ok: true,
      lines: [
        `Version ${version} breaks version ${saved.version}, as its higher number says:`,
        ...found.map((f) => `  ${f}`),
      ],
    };
  return {
    ok: false,
    lines: [
      `These changes break contract version ${saved.version}, which a release shipped:`,
      ...found.map((f) => `  ${f}`),
      "Make them additions (a field the core sends is optional), or bump CONTRACT_VERSION in packages/contract/src/calls.ts.",
    ],
  };
};

// The contract a release saved, or none before release 1.
export const load = (file: string): Saved | undefined =>
  fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Saved) : undefined;
/** Writes `saved` to `file` as the format check wants it, so the commit that saves it passes. */
export const save = async (file: string, saved: Saved) => {
  // `format` discovers no config; the test holds its output to `oxfmt
  // --check`, so a config added later shows there.
  const formatted = await format(file, JSON.stringify(saved, null, 2));
  if (formatted.errors.length > 0)
    throw new Error(`oxfmt refused ${file}: ${formatted.errors.map((e) => e.message).join("; ")}`);
  fs.writeFileSync(file, formatted.code);
};

/** Why `saved` isn't the contract and version a release of this commit ships; none when it is. */
export const unreleased = (
  saved: Saved | undefined,
  contract: Json,
  version: number,
): string | undefined => {
  const fix = "run `pnpm contract-check --save` and commit released.json before cutting a release";
  if (saved === undefined) return `No contract is saved: ${fix}.`;
  if (saved.version !== version)
    return `released.json saves contract version ${saved.version}, this commit's is ${version}: ${fix}.`;
  if (!isDeepStrictEqual(saved.contract, contract))
    return `released.json saves another contract than this commit's, both version ${version}: ${fix}.`;
  return undefined;
};

/** The contract a release of this checkout serves. */
export const releases = (): Json => served(offInRelease).jsonSchema;

if (import.meta.main) {
  const contract = releases();
  if (process.argv.includes("--released")) {
    const why = unreleased(load(savedPath), contract, CONTRACT_VERSION);
    console.log(why ?? `released.json saves this commit's contract, version ${CONTRACT_VERSION}.`);
    process.exitCode = why === undefined ? 0 : 1;
  } else if (process.argv.includes("--save")) {
    await save(savedPath, { version: CONTRACT_VERSION, contract });
    console.log(`Saved contract version ${CONTRACT_VERSION} to ${savedPath}.`);
  } else {
    const v = verdict(load(savedPath), contract, CONTRACT_VERSION);
    for (const l of v.lines) console.log(l);
    process.exitCode = v.ok ? 0 : 1;
  }
}
