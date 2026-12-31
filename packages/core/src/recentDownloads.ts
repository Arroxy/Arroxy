// How the last downloads went, as the diagnostics tell it: enough to find
// what went wrong, and nothing of what was downloaded.  A report's reader
// can't ask back, so each row says the site, how it ended, what was chosen
// and by which layer, and which downloaders tried.
//
// This module alone decides what of a download may leave by itself.  It lets
// a thing out only where it is known to hold no title, link, id, file name,
// folder or word the person typed; a choice added later says that it was
// set, never its value, until it is put in `SAID` here.  A download's title
// and link stand beside its row, never in it: they go only once the person
// said yes.

import { Effect } from "effect";
import type { DiagnosticsRecord } from "@arroxy/contract/records";
import { parseTemplate } from "@arroxy/contract/values";
import { type Choice, same } from "./planner.ts";
import { siteSaid } from "./knownSites.ts";
import type { SiteRules } from "./sites.ts";
import type { Tasks } from "./tasks.ts";
import { type Micros, now, rfc3339 } from "./time.ts";

/** One download's row, as the contract's `DiagnosticsRecord` words it. */
export type RecentDownload = NonNullable<(typeof DiagnosticsRecord.strict.Type)["recent"]>[number];

type Obj = { readonly [k: string]: any };

const MOST = 10;
/** How far back a report tells of the downloads, and of the log. */
export const WEEK: Micros = 7 * 86_400_000_000;

const languages = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
const isLanguage = (tag: unknown): boolean => {
  try {
    return typeof tag === "string" && languages.of(tag) !== undefined;
  } catch {
    return false;
  }
};
const always = () => true;
// The choices whose value may be said, each with when.  Every value `always`
// is a fixed word, a number, a time or a yes or no.
export const SAID: { readonly [choice: string]: (value: any) => boolean } = {
  libraryType: always,
  kind: always,
  "quality.height": always,
  "quality.frameRate": always,
  "quality.hdr": always,
  "quality.codec": always,
  "convert.missing": always,
  "convert.quality": always,
  "convert.speed": always,
  "quality.sound": always,
  "quality.channels": always,
  "quality.aiUpscaled": always,
  "container.video": always,
  "container.audio": always,
  "container.images": always,
  "container.documents": always,
  soundTracks: (v) => v?._tag !== "selected" || v.languages.every(isLanguage),
  audioBitrate: always,
  "embed.subtitles": always,
  "embed.showSubtitles": always,
  "embed.chapters": always,
  "embed.tags": always,
  "embed.cover": always,
  "cover.shape": always,
  loudness: always,
  "split.chapters": always,
  "split.keepWhole": always,
  "extras.subtitles": always,
  "extras.thumbnail": always,
  "extras.description": always,
  "extras.nfo": always,
  "extras.lyrics": always,
  "extras.transcript": always,
  "extras.subtitleText": always,
  "extras.listFiles": always,
  "extras.playlist": always,
  "subtitles.languages": (v) =>
    v === "auto" || v === "spoken" || (Array.isArray(v) && v.every(isLanguage)),
  "subtitles.sources": always,
  "subtitles.format": always,
  "subtitles.place": always,
  "sponsorBlock.mode": always,
  "sponsorBlock.categories": always,
  "section.range": always,
  cut: always,
  itemOrList: always,
  entries: always,
  howMany: always,
  order: always,
  duplicates: always,
  seedLimit: always,
};

// A pattern as it may be said: Arroxy's own whole; any other as its fields
// and separators, each run of words typed into it as "…", since they can be
// that file's name, a folder's or a person's.
const patternSaid = (pattern: string, layer: string): string | undefined => {
  if (layer === "shipped") return pattern;
  const parsed = parseTemplate(pattern);
  if (parsed._tag !== "ok") return undefined;
  return parsed.pieces
    .map((p) =>
      "text" in p
        ? p.text.replace(/[\p{L}\p{M}\p{N}](?:.*[\p{L}\p{M}\p{N}])?/gsu, "…")
        : `{${p.fields.join("|")}${p.pad === undefined ? "" : `:0${p.pad}`}}`,
    )
    .join("");
};

// The layer that set a choice.  A step fixes the values it started with,
// which reads as a layer over all: what the layers beneath give says whose
// it is, unless they changed since.
type Given = { readonly [choice: string]: Pick<Choice, "layer" | "value" | "none"> };
const setIn = (choice: string, r: Obj, given: Given): string => {
  const from = r["layer"] === "started" ? given[choice] : undefined;
  return from !== undefined && same(from.none === true ? "none" : from.value, r["value"])
    ? from.layer
    : r["layer"];
};

const stateOf = (t: Obj): RecentDownload["state"] => {
  const tag = t["state"]["_tag"];
  if (tag === "done" || tag === "failed" || tag === "cancelled") return tag;
  if (t["state"]["question"] !== undefined) return "asking";
  // That nobody read what Arroxy is for stays on this computer (terms.ts).
  return t["trouble"]?.["of"] === "hold" && t["trouble"]["code"] !== "terms_unread"
    ? "held"
    : "unfinished";
};

const rowOf = (
  t: Obj,
  given: Given,
  site: string | undefined,
  engine: string | undefined,
): RecentDownload => {
  const state = stateOf(t);
  const steps = t["steps"] as ReadonlyArray<Obj>;
  // What served it stands on its result; else the last turn a step tells of.
  const reads = steps.filter((s) => s["kind"] === "probe" || s["kind"] === "fetch");
  // A failure repeats its step's turns, which a restart forgets.
  const turns = reads.flatMap((s) => (s["tried"] ?? []) as ReadonlyArray<Obj>);
  const tried =
    turns.length > 0
      ? turns
      : ((t["state"]["failure"]?.["params"]?.["tried"] ?? []) as ReadonlyArray<Obj>);
  const downloader =
    engine ??
    reads.findLast((s) => s["attempt"] !== undefined)?.["attempt"]["engine"] ??
    tried.at(-1)?.["engine"];
  const since = steps.findLast((s) => s["hold"] !== undefined)?.["hold"]["since"];
  const code =
    state === "failed"
      ? t["state"]["failure"]["code"]
      : state === "held"
        ? t["trouble"]["code"]
        : undefined;
  const resolved = Object.entries(t["resolved"] as { readonly [k: string]: Obj });
  const pattern = t["resolved"]["names.item"] as Obj | undefined;
  const patternLayer = pattern === undefined ? undefined : setIn("names.item", pattern, given);
  const said =
    typeof pattern?.["value"] === "string"
      ? patternSaid(pattern["value"], patternLayer!)
      : undefined;
  const kind = t["resolved"]["kind"]?.["value"];
  return {
    at: t["state"]["ended"] ?? since ?? t["added"]["at"],
    ...(site === undefined ? {} : { site }),
    ...(t["summary"]?.["list"] === undefined ? {} : { list: true }),
    ...(kind === undefined ? {} : { kind }),
    state,
    ...(code === undefined ? {} : { code }),
    ...(downloader === undefined ? {} : { downloader }),
    ...(tried.length === 0
      ? {}
      : { tried: tried.map((x) => ({ downloader: x["engine"], answer: x["answer"] })) }),
    choices: resolved.flatMap(([choice, r]) => {
      const layer = setIn(choice, r, given);
      if (layer === "shipped" || r["source"] === "automatic" || choice === "names.item") return [];
      const value = r["value"];
      return [
        { choice, layer, ...(value !== undefined && SAID[choice]?.(value) ? { value } : {}) },
      ];
    }),
    ...(said === undefined ? {} : { names: { pattern: said, layer: patternLayer } }),
    ...((t["notices"] as ReadonlyArray<Obj>).some((n) => n["code"] === "name_taken")
      ? { renamed: true }
      : {}),
  } as RecentDownload;
};

/** A download's row, and what a person may add to it. */
export interface Recent {
  readonly task: string;
  readonly row: RecentDownload;
  readonly title: string;
  // As a report may carry it; none for one that isn't a public site's.
  readonly link?: string;
}

/** Where the rows come from. */
export interface RecentDeps {
  readonly tasks: Pick<Tasks, "page" | "taskRecord" | "givenTo">;
  readonly rules: Pick<SiteRules, "recognize" | "ruled" | "linkForReport">;
  // The downloader a result's record says fetched it.
  readonly fetchedBy: (result: string) => Effect.Effect<string | undefined, unknown>;
}

/**
 * The rows of the last ten downloads that ended or wait for the person,
 * within a week, newest first; `about`'s before them however old it is or
 * wherever it stands, and never twice.  A list stands among them only where
 * it failed itself: its downloads are rows of their own.
 */
export const makeRecentDownloads =
  (deps: RecentDeps) =>
  (about?: string): Effect.Effect<ReadonlyArray<Recent>, unknown> =>
    Effect.gen(function* () {
      const since = { after: rfc3339((yield* now) - WEEK) };
      const ids = (where: Obj, sort: "ended" | "added", most: number) =>
        Effect.map(deps.tasks.page(where as never, sort, undefined, most), (p) =>
          (p?.rows ?? []).map((r) => r.t.id),
        );
      const ended = yield* ids({ ended: since, listTask: false }, "ended", MOST);
      const lists = yield* ids({ ended: since, listTask: true, state: ["failed"] }, "ended", MOST);
      const waiting = yield* ids(
        { needsPerson: true, state: ["queued", "active"], quietLookUp: false },
        "added",
        Infinity,
      );
      const read = (id: string) =>
        Effect.gen(function* () {
          const t = (yield* deps.tasks.taskRecord(id, false)) as Obj | undefined;
          if (t === undefined) return undefined;
          const input = t["input"] as Obj;
          const key: string | undefined =
            t["item"]?.["site"] ??
            (input["_tag"] === "link" ? siteOf(deps.rules.recognize(input["url"])) : undefined);
          const result = t["result"]?.["ref"]["id"] as string | undefined;
          const link =
            input["_tag"] === "link" ? deps.rules.linkForReport(input["url"]) : undefined;
          return {
            task: id,
            title: String(t["summary"]?.["title"] ?? link ?? ""),
            ...(link === undefined ? {} : { link }),
            row: rowOf(
              t,
              yield* deps.tasks.givenTo(id),
              key === undefined ? undefined : siteSaid(key, deps.rules.ruled(key)),
              result === undefined ? undefined : yield* deps.fetchedBy(result),
            ),
          };
        });
      const others = new Set([...ended, ...lists, ...waiting.slice(-MOST)]);
      if (about !== undefined) others.delete(about);
      const first = about === undefined ? undefined : yield* read(about);
      const rows = (yield* Effect.forEach([...others], read))
        .filter((r) => r !== undefined)
        .sort((a, b) => (a.row.at < b.row.at ? 1 : a.row.at > b.row.at ? -1 : 0));
      return [...(first === undefined ? [] : [first]), ...rows].slice(0, MOST);
    });

const siteOf = (r: ReturnType<SiteRules["recognize"]>): string | undefined =>
  "site" in r ? (r as { readonly site: string }).site : undefined;
