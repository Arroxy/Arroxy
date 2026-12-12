// The census's judgement, in process: what one probe answered, as a row of
// its results, and what a run's rows say against the order of downloaders
// (`scripts/tools/orders.json`), the run before it and, before a pin moves,
// the old tools.  The census reports; it never rewrites the order, since a
// generated order has no reason a reader can find (ARCHITECTURE.md, Engines).

import type { AloneProbe } from "../../src/sites.ts";
import type { Shape } from "../../src/orders.ts";

export type Identity = "anonymous" | "signed_in";
// What a probe answered: `read` when it found a file or listed an entry,
// else the downloader's `why` (`no_reader`, `refused`, `nothing`, …), the
// site's word (`sign_in`, `age`, `members`, `private`, `gone`) or the error
// class it had (`cooldown`, `backoff`, `final`, …); `no_tool` when its tool
// couldn't start, `crash` when the probe died, `too_long` when the census
// stopped it at its own limit.
export type Answer = string;

/** One probe of one sample link by one downloader, as one identity. */
export interface Row {
  readonly id: string; // the sample link's, `#video` added for its hand-off
  readonly site: string;
  readonly shape: Shape | "none";
  readonly engine: string;
  readonly identity: Identity;
  readonly tools: "new" | "old";
  readonly version: string;
  readonly answer: Answer;
  readonly code?: string; // the error's own code
  readonly raw?: string; // the start of the tool's own output, for an error it didn't recognize
  readonly files: { readonly [kind: string]: number }; // the offer's parts by kind
  readonly rows: number; // the entries its listing gave
  readonly height?: number; // the best picture's
  readonly requests: number;
  readonly quietest: number; // ms
  readonly ceiling: AloneProbe["ceiling"];
  readonly seconds: number;
}

/** What `probe` answered, as a row, with the sample's facts in `of`. */
export const rowOf = (
  of: Omit<
    Row,
    "answer" | "code" | "files" | "rows" | "height" | "requests" | "quietest" | "ceiling"
  >,
  probe: AloneProbe,
): Row => {
  const base = {
    ...of,
    rows: probe.rows,
    requests: probe.requests,
    quietest: probe.quietest,
    ceiling: probe.ceiling,
  };
  const o = probe.outcome;
  if (o._tag === "Failure") {
    const e = o.cause.reasons.find((r) => r._tag === "Fail")?.error;
    if (e === undefined) return { ...base, answer: "crash", files: {} };
    if (e._tag === "gone") return { ...base, answer: "gone", files: {} };
    if (e._tag === "spawn_error") return { ...base, answer: "no_tool", code: e.reason, files: {} };
    const c = e.class;
    const answer =
      c._tag === "wall" ? c.reason : c._tag === "downloader" ? c.why : (c._tag as string);
    return {
      ...base,
      answer,
      code: e.code,
      ...(e.raw === undefined ? {} : { raw: e.raw.slice(0, 300) }),
      files: {},
    };
  }
  if (o.value._tag !== "probed") return { ...base, answer: "nothing", files: {} };
  const offer = o.value.probed.offer;
  const files: { [kind: string]: number } = {};
  for (const p of offer.parts) files[p.kind] = (files[p.kind] ?? 0) + 1;
  const pictures = new Set(offer.parts.filter((p) => p.kind === "picture").map((p) => p.id));
  const heights = offer.formats
    .filter((f) => f.height !== undefined && f.carries.some((c) => pictures.has(c)))
    .map((f) => f.height!);
  return {
    ...base,
    answer: offer.parts.length > 0 || probe.rows > 0 ? "read" : "nothing",
    files,
    ...(heights.length === 0 ? {} : { height: Math.max(...heights) }),
  };
};

/** Why a run is red: one line each. */
export interface Finding {
  readonly kind: "order" | "less" | "worse" | "ceiling" | "broken" | "nothing";
  readonly text: string;
}

type Orders = unknown;
const field = (o: unknown, k: string): unknown =>
  typeof o === "object" && o !== null && !Array.isArray(o) && Object.hasOwn(o, k)
    ? (o as { readonly [k: string]: unknown })[k]
    : undefined;
const orderOf = (orders: Orders, site: string, shape: string, identity: Identity) => {
  const list = field(field(field(orders, site), shape), identity);
  return Array.isArray(list) ? list.filter((d): d is string => typeof d === "string") : undefined;
};

const read = (r: Row) => r.answer === "read";
// Answers that say nothing of whether the downloader reads the link: it
// doesn't read such links at all, the link's item is gone, which a removed
// one answers whoever reads it, it or the census broke, a ceiling stopped
// it, or the site or the network held it off.  Every other answer is
// evidence: the site's word, a refusal, nothing found, an unreadable page.
const NO_EVIDENCE = new Set([
  "no_reader",
  "gone",
  "crash",
  "no_tool",
  "too_long",
  "too_slow",
  "too_many",
  "cooldown",
  "backoff",
  "not_yet",
  "reprobe",
]);
const evidence = (r: Row) => !read(r) && !NO_EVIDENCE.has(r.answer);
// How `now` got less than `before` of the same link, by the same
// downloader as the same identity: nothing where it got as much or more.
const lessThan = (before: Row, now: Row): string | undefined => {
  if (!read(before)) return undefined;
  if (!read(now)) return `read before, now ${now.answer}`;
  for (const [kind, n] of Object.entries(before.files))
    if ((now.files[kind] ?? 0) < n) return `${n} ${kind} before, now ${now.files[kind] ?? 0}`;
  if (now.rows < before.rows) return `${before.rows} entries before, now ${now.rows}`;
  if (before.height !== undefined && (now.height ?? 0) < before.height)
    return `${before.height}p before, now ${now.height ?? "no picture"}`;
  return undefined;
};
const keyOf = (r: Row) => `${r.id} ${r.engine} ${r.identity}`;
const who = (r: Row) =>
  `${r.id}, ${r.engine}, ${r.identity === "signed_in" ? "signed in" : "signed out"}`;

/**
 * What makes a run red, from its rows (the new tools', and before a pin
 * moves the old tools' too), the order, and the rows of the run before:
 * - a downloader in an order that read none of its links, where another
 *   did; where none read any signed out, as an Instagram profile, the order
 *   names every downloader whose answer is evidence (a refusal, the site's
 *   word, nothing found), each one's being the evidence for the sign-in,
 *   and only those; signed in, a group no downloader read;
 * - a downloader outside an order that read one of its links;
 * - a link that got less than in the run before, or with the new tools than
 *   with the old, a link no longer probed as it was included;
 * - a probe past half a ceiling, or stopped at one or at the census's limit;
 * - a probe that crashed, whose tool didn't start, or that the site asked
 *   to slow down;
 * - a run that read nothing at all.
 * Sites without an order, and identities a run didn't measure, are only
 * compared with the run before.
 */
export const findingsOf = (
  rows: ReadonlyArray<Row>,
  orders: Orders,
  before: ReadonlyArray<Row> = [],
): ReadonlyArray<Finding> => {
  const out: Array<Finding> = [];
  const fresh = rows.filter((r) => r.tools === "new");
  if (!fresh.some(read))
    out.push({ kind: "nothing", text: "no probe read anything: the run measured nothing" });

  const groups = new Map<string, Array<Row>>();
  for (const r of fresh) {
    if (r.shape === "none") continue;
    const k = `${r.site} ${r.shape} ${r.identity}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [k, group] of groups) {
    const { site, shape, identity } = group[0]!;
    const order = orderOf(orders, site, shape, identity);
    if (order === undefined) continue;
    const links = new Set(group.map((r) => r.id)).size;
    const engines = [...new Set(group.map((r) => r.engine))];
    const readers = new Set(group.filter(read).map((r) => r.engine));
    const answered = new Set(group.filter(evidence).map((r) => r.engine));
    if (identity === "signed_in" && readers.size === 0) {
      out.push({ kind: "order", text: `${k}: no downloader read any of its ${links} links` });
      continue;
    }
    for (const d of order.filter((d) => engines.includes(d))) {
      if (readers.size > 0 && !readers.has(d))
        out.push({
          kind: "order",
          text: `${k}: ${d} is in the order but read none of its ${links} links`,
        });
      if (readers.size === 0 && !answered.has(d))
        out.push({
          kind: "order",
          text: `${k}: no downloader read its ${links} links, and ${d}, in the order, gave no evidence`,
        });
    }
    for (const d of engines.filter((d) => !order.includes(d))) {
      if (readers.has(d))
        out.push({ kind: "order", text: `${k}: ${d} read a link but isn't in the order` });
      else if (readers.size === 0 && answered.has(d))
        out.push({
          kind: "order",
          text: `${k}: no downloader read its ${links} links, and ${d} gave evidence but isn't in the order`,
        });
    }
  }

  const earlier = new Map(before.filter((r) => r.tools === "new").map((r) => [keyOf(r), r]));
  const old = new Map(rows.filter((r) => r.tools === "old").map((r) => [keyOf(r), r]));
  // A row read before whose link this run probed again, as that identity,
  // with no row of its own now, as a hand-off's video the new offer no
  // longer hands off.
  const now = new Set(fresh.map(keyOf));
  const probed = new Set(fresh.map((r) => `${r.id.split("#")[0]} ${r.identity}`));
  const gone = (r: Row) =>
    read(r) && !now.has(keyOf(r)) && probed.has(`${r.id.split("#")[0]} ${r.identity}`);
  for (const r of earlier.values())
    if (gone(r))
      out.push({ kind: "less", text: `${who(r)}: read in the run before, now not probed` });
  for (const r of old.values())
    if (gone(r))
      out.push({
        kind: "worse",
        text: `${who(r)}: read with ${r.engine} ${r.version}, not probed with the new tools`,
      });
  for (const r of fresh) {
    const was = earlier.get(keyOf(r));
    const less = was === undefined ? undefined : lessThan(was, r);
    if (less !== undefined)
      out.push({ kind: "less", text: `${who(r)}: ${less} in the run before` });
    const o = old.get(keyOf(r));
    const worse = o === undefined ? undefined : lessThan(o, r);
    if (worse !== undefined)
      out.push({
        kind: "worse",
        text: `${who(r)}: ${worse} with ${r.engine} ${o!.version}, against ${r.version}`,
      });
  }

  for (const r of rows) {
    const label = r.tools === "old" ? `${who(r)} (${r.version})` : who(r);
    if (r.answer === "too_many" || r.answer === "too_slow")
      out.push({ kind: "ceiling", text: `${label}: stopped at a ceiling, ${r.answer}` });
    else if (r.answer === "too_long")
      out.push({ kind: "ceiling", text: `${label}: ran past the census's limit on one probe` });
    else if (r.requests * 2 > r.ceiling.requests)
      out.push({
        kind: "ceiling",
        text: `${label}: ${r.requests} requests, past half its ceiling of ${r.ceiling.requests}`,
      });
    else if (r.answer === "crash" || r.answer === "no_tool" || r.answer === "cooldown")
      out.push({
        kind: "broken",
        text: `${label}: ${r.answer === "cooldown" ? "the site asked to slow down" : r.answer === "crash" ? "the probe crashed" : "its tool didn't start"}${r.code === undefined ? "" : ` (${r.code})`}`,
      });
    else if (r.quietest * 2 > r.ceiling.silence)
      out.push({
        kind: "ceiling",
        text: `${label}: silent ${Math.round(r.quietest / 1000)} s, past half its ceiling of ${r.ceiling.silence / 1000} s`,
      });
  }
  return out;
};

/** The run's rows as a table, one line each, in the order they ran. */
export const tableOf = (rows: ReadonlyArray<Row>): string => {
  const files = (r: Row) =>
    Object.entries(r.files)
      .map(([k, n]) => `${n} ${k}`)
      .join(", ");
  return [
    "| link | site | shape | downloader | identity | tools | answer | files | entries | best | requests | seconds |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.id} | ${r.site} | ${r.shape} | ${r.engine} | ${r.identity} | ${r.version} | ${r.answer}${r.code === undefined || r.code === r.answer ? "" : ` (${r.code})`} | ${files(r)} | ${r.rows || ""} | ${r.height === undefined ? "" : `${r.height}p`} | ${r.requests} | ${r.seconds} |`,
    ),
  ].join("\n");
};
