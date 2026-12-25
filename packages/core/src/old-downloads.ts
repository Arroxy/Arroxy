// Old Arroxy's downloads list: its `queue.json` read into rows this core
// can record.  Every fact about that file lives here and nowhere else.
//
// The file is `{items: [...]}`, or before 0.2.16 the bare array, and holds
// what the person hadn't cleared.  A person may update from any release, so
// a row is read field by field: one that names no link or no state this
// core knows drops only itself, counted as unreadable.  Reading is pure and
// total, and never changes the file.
//
// What a row proves, and so all that is said of it: a finished one was
// downloaded, to the files it lists, and which site's item it was only
// where the link itself says so.  Its files' names are never read for an id.

import * as path from "node:path";
import { Duration, Effect, Option } from "effect";
import type { SqlClient } from "effect/sql";
import { Layer } from "@arroxy/contract/choices";
import { takesLanguage } from "@arroxy/engine/media";
import { audioContainers, videoContainers } from "./containers.ts";
import type { Files } from "./files.ts";
import { idFrom } from "./ids.ts";
import type { Library } from "./library.ts";
import { extraChoices, mediaChoices, takes, template } from "./old-arroxy.ts";
import type { Look, OldDataParts, OldDownloadsFound } from "./old-data.ts";
import { pictureSize } from "./ranking.ts";
import { saidOf } from "./redaction.ts";
import type { SiteRules, Sites } from "./sites.ts";
import type { Tasks } from "./tasks.ts";
import { type Micros, now } from "./time.ts";

type Obj = { readonly [k: string]: unknown };
const obj = (v: unknown): Obj | undefined =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined;
const text = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

/** The largest list read: many thousands of downloads at about 2 kB each. */
export const MAX_LIST_BYTES = 256 * 1024 * 1024;

/** The parts of an item a download kept, as this core's result kinds. */
export type OldKind = "video" | "audio" | "picture" | "subtitles";
export interface OldFile {
  readonly output: "media" | "subtitles" | "thumbnail" | "description";
  readonly path: string;
  readonly size?: number;
}
/** One row of the old list. */
export interface OldDownload {
  /** Its id there, which every id made from it follows. */
  readonly id: string;
  readonly link: string;
  /** Absent where old Arroxy never learned it. */
  readonly title?: string;
  /** Its picture's link at the site, as old Arroxy last saw it. */
  readonly thumbnail?: string;
  readonly added?: Micros;
  /** Absent where the row doesn't say, as when it was never looked up. */
  readonly kind?: OldKind;
  /** Only a part of the item was downloaded, so it is never had by this. */
  readonly partCopy: boolean;
  readonly folder?: string;
  readonly state:
    | {
        readonly _tag: "finished";
        readonly at?: Micros;
        /** Its files, the main one first; none where old Arroxy kept no record of them. */
        readonly files: ReadonlyArray<OldFile>;
      }
    | {
        readonly _tag: "unfinished";
        /**
         * What it was to have, as choices, where its job says it: its quality, its part of the
         * item, its subtitles and other extras, and its name. The rest is the profile's, as is
         * all of a row from before 0.3.0 but its sound format and quality.
         */
        readonly choices?: Readonly<Record<string, unknown>>;
        /** Why it had failed: old Arroxy's code, and the tool's own line for it. */
        readonly failed?: { readonly code: string; readonly said?: string };
      };
}

// Its states, those of releases before 0.3.2 too.  A cancelled one was
// given up, so it isn't brought.
const FINISHED = new Set(["done"]);
const GIVEN_UP = new Set(["cancelled"]);
const UNFINISHED = new Set([
  "pending",
  "running",
  "probing",
  "needs-choice",
  "paused-held",
  "paused-active",
  "paused",
  "downloading",
  "error",
]);

const time = (v: unknown): Micros | undefined => {
  const ms = typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) && ms > 0 ? ms * 1000 : undefined;
};
const link = (v: unknown): string | undefined => {
  const s = text(v);
  return s !== undefined && /^https?:\/\//i.test(s) && URL.canParse(s) ? s : undefined;
};
const isAbsolute = (p: string) => path.isAbsolute(p);

const outputs: { readonly [kind: string]: OldFile["output"] } = {
  media: "media",
  subtitle: "subtitles",
  thumbnail: "thumbnail",
  description: "description",
};
const filesOf = (v: unknown): ReadonlyArray<OldFile> => {
  const seen = new Set<string>();
  const files = (Array.isArray(v) ? v : []).flatMap((a): ReadonlyArray<OldFile> => {
    const o = obj(a);
    const at = text(o?.["path"]);
    const output = outputs[String(o?.["kind"])];
    if (at === undefined || output === undefined || o?.["internal"] === true) return [];
    if (!isAbsolute(at) || seen.has(at)) return [];
    seen.add(at);
    const size = o?.["sizeBytes"];
    return [
      {
        output,
        path: path.normalize(at),
        ...(typeof size === "number" && Number.isSafeInteger(size) && size >= 0 ? { size } : {}),
      },
    ];
  });
  // The final media file is listed last (a download that moved its file
  // listed the earlier name first), and only one is the download's.
  // A download of subtitles alone has them for its main files.
  const media = files.findLast((f) => f.output === "media");
  return media === undefined ? files : [media, ...files.filter((f) => f.output !== "media")];
};

const extOf = (file: string) => path.extname(file).slice(1).toLowerCase();
const isAudioFile = (file: string) =>
  (audioContainers as ReadonlyArray<string>).includes(extOf(file)) &&
  !(videoContainers as ReadonlyArray<string>).includes(extOf(file));
// What a row downloads, where it says so: a single format named by the
// site's own id alone may be a video or a sound, until its file tells.
const kindOf = (
  job: Obj | undefined,
  row: Obj,
  files: ReadonlyArray<OldFile>,
): OldKind | undefined => {
  const wanted = obj(job?.["intent"])?.["kind"];
  if (job?.["kind"] === "subtitle-only") return "subtitles";
  if (job?.["kind"] === "audio-convert" || wanted === "audio-only") return "audio";
  if (obj(job?.["audioConvert"]) !== undefined || obj(row["audioConvert"]) !== undefined)
    return "audio";
  const main = files[0];
  if (main?.output === "subtitles") return "subtitles";
  if (main?.output === "media" && isAudioFile(main.path)) return "audio";
  if (wanted === "video-only") return "picture";
  return wanted === "video-audio" || main?.output === "media" ? "video" : undefined;
};
const failedOf = (row: Obj): { readonly code: string; readonly said?: string } => {
  const e = obj(row["error"]);
  const raw = text(e?.["raw"]) ?? text(e?.["rawMessage"]) ?? text(row["errorMessage"]);
  // The tool's own line for the error, of all it printed.
  const lines = (raw ?? "").split(/[\r\n]+/).map((l) => l.trim());
  const line = lines.find((l) => l.startsWith("ERROR:")) ?? lines.findLast((l) => l !== "");
  const said = saidOf(line?.replace(/^ERROR:\s*/, ""));
  return {
    code: text(e?.["kind"]) ?? text(e?.["key"]) ?? "unknown",
    ...(said === undefined ? {} : { said }),
  };
};

// The quality an unfinished row was to have: its conversion's format, else
// the media settings it took of a profile or a preset, else the size of the
// one format picked for it, which its label begins with as yt-dlp says it
// (the rest of a label is in the language old Arroxy was in).  None where it
// was never looked up.
const qualityOf = (job: Obj | undefined, row: Obj): Readonly<Record<string, unknown>> => {
  const convert = obj(job?.["audioConvert"]) ?? obj(row["audioConvert"]);
  const size = /^([1-9]\d{1,4})x([1-9]\d{1,4})(?!\S)/.exec(text(row["formatLabel"]) ?? "");
  const said =
    convert !== undefined
      ? mediaChoices({ kind: "audio-only", audio: { ...convert, format: convert["target"] } })
      : job?.["intent"] !== undefined
        ? mediaChoices(job["intent"])
        : size === null
          ? {}
          : { "quality.height": pictureSize({ width: Number(size[1]), height: Number(size[2]) }) };
  return Object.fromEntries(
    Object.entries(said).filter(([key, value]) => value !== null && key !== "kind"),
  );
};

// The part of its item a row was to have, and how it was to be cut, as
// choices; one that isn't a stretch of time says nothing.
const partOf = (job: Obj | undefined): Readonly<Record<string, unknown>> => {
  const part = obj(job?.["videoPart"]);
  const ms = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : undefined;
  const from = ms(part?.["startSeconds"]);
  const to = ms(part?.["endSeconds"]);
  if (from === undefined || to === undefined || to <= from) return {};
  const exact = part?.["exactCut"];
  return {
    "section.range": { from, to },
    ...(typeof exact === "boolean" ? { cut: exact ? "exact" : "keyframes" } : {}),
  };
};

// A subtitle key's language, without what follows it: the site's own name for
// a further track (`en-nP7-2PuUl7o`), or the `-orig` of YouTube's captions.
const languageOf = (key: string): string | undefined =>
  /^([a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?)(?:-.+)?$/i.exec(
    key.replace(/_/g, "-").replace(/-orig$/, ""),
  )?.[1];

// A row's subtitles as a profile says them.  A track is known here only once
// its item is looked up again, so the tracks picked by hand are asked for by
// their languages, which may take a regional one beside it.  Before 0.7.3 a row
// held keys beside the tool's flags, read here as 0.7.4 read them: with both
// sources on, a key is either's, and an `-orig` one always automatic.
const subtitlesOf = (job: Obj): Obj | undefined => {
  const s = obj(job["subtitles"]);
  // Every media job since 0.3.0 says what it embeds; with no subtitles beside it, it has none.
  if (s === undefined) return obj(job["embed"]) === undefined ? undefined : { enabled: false };
  const texts = (v: unknown) => (Array.isArray(v) ? v : []).flatMap((k) => text(k) ?? []);
  const said = { enabled: true, mode: s["mode"], format: s["format"] };
  const request = obj(s["request"]);
  if (request?.["kind"] === "languages")
    return { ...said, languages: texts(request["languages"]), source: request["source"] };
  const old = texts(s["languages"]);
  const both = s["writeAuto"] === true && s["autoOnly"] !== true;
  if (request === undefined && s["languagesAreCodes"] === true)
    return {
      ...said,
      languages: old,
      source: !both
        ? s["writeAuto"] === true
          ? "auto-only"
          : "manual-only"
        : s["autoAlongsideManual"] === true
          ? "manual-and-auto"
          : "manual-first",
    };
  const picked = (Array.isArray(request?.["tracks"]) ? request["tracks"] : []).map(
    (t) => obj(t) ?? {},
  );
  const keysOf = (auto: boolean) =>
    request === undefined
      ? old.filter((k) =>
          auto ? s["writeAuto"] === true : both ? !k.endsWith("-orig") : s["writeAuto"] !== true,
        )
      : texts(picked.filter((t) => (t["auto"] === true) === auto).map((t) => t["key"]));
  const uploaded = keysOf(false);
  const automatic = keysOf(true);
  const languages = (keys: ReadonlyArray<string>) =>
    new Set(keys.flatMap((k) => languageOf(k) ?? []));
  // Whether an uploaded track picked would do for an automatic one's language.
  const beside = (k: string) =>
    uploaded.some((u) => takesLanguage(languageOf(k) ?? "", languageOf(u) ?? ""));
  return {
    ...said,
    languages: [...languages([...uploaded, ...automatic])],
    source:
      automatic.length === 0
        ? "manual-only"
        : uploaded.length === 0
          ? "auto-only"
          : automatic.some((k) => !uploaded.includes(k) && beside(k))
            ? "manual-and-auto"
            : "manual-first",
  };
};

// The subtitles, SponsorBlock choice, embeds and other files a row was to
// have.  One format with no file may be a video or a sound: it says what a
// video would, and a sound has no use for the rest.
const extrasOf = (
  job: Obj | undefined,
  kind: OldKind | undefined,
): Readonly<Record<string, unknown>> =>
  job === undefined || job["kind"] === "unresolved"
    ? {}
    : extraChoices(
        { ...job, subtitles: subtitlesOf(job) },
        kind === "subtitles"
          ? "subtitles-only"
          : kind === "audio"
            ? "audio-only"
            : kind === "picture"
              ? "video-only"
              : "video-audio",
      );

// The two names releases before 0.4.5 gave, in the tool's words.
const toolNames: { readonly [template: string]: string } = {
  "%(title).200B [%(id)s].%(ext)s": "{title} [{id}]",
  "%(title).200B.%(ext)s": "{title}",
};
// The shortest start of a title that is taken for it: old Arroxy never cut one
// below about 40 characters, and a shorter one may be the uploader's name, which
// X's titles begin with.
const TITLE_START = 32;
// The most text, in bytes, a name keeps as written: this core shortens a title
// to fit, never a name's own text, and a part's range still goes after it.
const NAME_TEXT_MAX = 75;
// The name a row's file was to have, as a template.  Old Arroxy wrote it out
// with what it knew of the item, the title cut short to fit, leaving only
// fields it didn't know.  The title is found in it and named again, or else
// the id, as an item's name must hold one of them; the rest stays as written,
// which is right for this one item.  The range of a part goes, since a part's
// name gets it here anyway.  None, so the profile's name, where neither is found.
const nameOf = (job: Obj | undefined, title: string | undefined, url: string) => {
  const kept = text(job?.["filenameTemplate"]) ?? toolNames[String(job?.["outputTemplate"])];
  if (kept === undefined) return {};
  const written =
    obj(job?.["videoPart"]) === undefined ? kept : kept.replace(/ \[[\dhms]+-[\dhms]+\]$/, "");
  // The title as old Arroxy cleaned it for a file's name.
  const cleaned = [
    ...(title ?? "")
      .normalize("NFC")
      .replace(/[<>:"/\\|?*{}\p{Cc}]/gu, "_")
      .replace(/\s+/g, " ")
      .trim(),
  ];
  const word = /[\p{L}\p{N}]/u;
  const titled = () => {
    if (written.includes("{title}")) return written;
    for (let n = cleaned.length; n > 0; n = n > TITLE_START ? n - 1 : 0) {
      const start = cleaned.slice(0, n).join("").trimEnd();
      const at = written.indexOf(start);
      if (at < 0) continue;
      const [before, after] = [written.slice(0, at), written.slice(at + start.length)];
      // A short title may stand inside another word.
      if (n < TITLE_START && (word.test(before.slice(-1)) || word.test(after.slice(0, 1))))
        continue;
      return `${before}{title}${after}`;
    }
    // The last brackets, as others may be the uploader's or the site's.
    return written.replace(/\[([^[\]{}]+)\](?=[^[\]]*$)/, (all, id: string) =>
      url.includes(id) ? "[{id}]" : all,
    );
  };
  const name = template(titled());
  return name === undefined || Buffer.byteLength(name.replace(/\{[^}]*\}/g, "")) > NAME_TEXT_MAX
    ? {}
    : { "names.item": name };
};

const rowOf = (v: unknown): OldDownload | "given_up" | undefined => {
  const row = obj(v);
  if (row === undefined) return undefined;
  const status = String(row["status"]);
  if (GIVEN_UP.has(status)) return "given_up";
  const id = text(row["id"]);
  const url = link(row["url"]);
  if (id === undefined || url === undefined) return undefined;
  const finished = FINISHED.has(status);
  if (!finished && !UNFINISHED.has(status)) return undefined;
  const listed = filesOf(row["artifacts"]);
  const job = obj(row["job"]);
  const main = listed[0];
  const kind = kindOf(job, row, listed);
  // The main files are a result's media, whatever they hold.
  const files =
    kind === "subtitles"
      ? listed.map((f) => (f.output === "subtitles" ? { ...f, output: "media" as const } : f))
      : // With no main file listed, what lies beside it is no result.
        main?.output === "media"
        ? listed
        : [];
  // A title old Arroxy made up says nothing; the file's name does.
  const title =
    row["titleIsPlaceholder"] !== true
      ? text(row["title"])
      : main === undefined
        ? undefined
        : path.basename(main.path, path.extname(main.path));
  const thumbnail = link(row["thumbnail"]);
  const added = time(row["addedAt"]);
  const at = time(row["finishedAt"]);
  const folder = text(row["outputDir"]);
  const choices = finished
    ? {}
    : Object.fromEntries(
        Object.entries({
          ...qualityOf(job, row),
          ...partOf(job),
          ...extrasOf(job, kind),
          ...nameOf(job, title, url),
        }).filter(([key, value]) => takes(Layer, { [key]: value })),
      );
  return {
    id,
    link: url,
    ...(title === undefined ? {} : { title }),
    ...(thumbnail === undefined ? {} : { thumbnail }),
    ...(added === undefined ? {} : { added }),
    ...(kind === undefined ? {} : { kind }),
    partCopy: obj(job?.["videoPart"]) !== undefined,
    ...(folder === undefined || !isAbsolute(folder) ? {} : { folder }),
    state: finished
      ? { _tag: "finished", ...(at === undefined ? {} : { at }), files }
      : {
          _tag: "unfinished",
          ...(Object.keys(choices).length === 0 ? {} : { choices }),
          ...(status === "error" ? { failed: failedOf(row) } : {}),
        },
  };
};

/** The old list's rows, and how many couldn't be read; undefined when the text is no list. */
export const readOldList = (
  json: string,
): { readonly rows: ReadonlyArray<OldDownload>; readonly unreadable: number } | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  const items = Array.isArray(parsed) ? parsed : obj(parsed)?.["items"];
  if (!Array.isArray(items)) return undefined;
  const rows: Array<OldDownload> = [];
  const ids = new Set<string>();
  let unreadable = 0;
  for (const item of items) {
    const row = rowOf(item);
    if (row === "given_up") continue;
    if (row === undefined || ids.has(row.id)) unreadable += 1;
    else {
      ids.add(row.id);
      rows.push(row);
    }
  }
  return { rows, unreadable };
};

// ---- Finding the list and bringing it over.

// Why a row failed, in this core's words for a reason, where one says the
// same; old Arroxy's other codes are left to what the tool said.
const reasonOf = (code: string, site: string): Obj | undefined => {
  switch (code) {
    case "ageRestricted":
      return { code: "age_restricted", params: { site, signedIn: false } };
    case "geoBlocked":
      return { code: "geo_restricted", params: { site } };
    case "drmProtected":
      return { code: "drm", params: { site } };
    case "unsupportedUrl":
      return { code: "unsupported_link", params: {} };
    case "noSubtitles":
      return { code: "subtitles_missing", params: { offered: [] } };
    case "rateLimit":
      return { code: "cooldown", params: { site } };
    case "ipBlock":
      return { code: "blocked", params: { site } };
    case "botBlock":
      return { code: "account_check", params: { site } };
  }
  return undefined;
};
const failedAs = (f: { readonly code: string; readonly said?: string }, site: string) => {
  const reason = reasonOf(f.code, site);
  return {
    ...(reason === undefined ? {} : { reason }),
    ...(f.said === undefined ? {} : { said: f.said }),
  };
};

const FILE = "queue.json";
// The limit around one read of the list: a share that stops answering
// leaves it unread for now, and a later start tries again.
const READ_LIMIT = Duration.seconds(30);
// How many downloads are written in one transaction, and how many files are
// looked at once: a write holds the core's thread and every other write, so
// a batch stays well under what a person notices.
const BATCH = 25;
const LOOKS = 8;

type Failed = Extract<Look<never>, { _tag: "failed" }>["why"];
type ReadList =
  | {
      readonly _tag: "read";
      readonly rows: ReadonlyArray<OldDownload>;
      readonly unreadable: number;
      readonly saved: Micros;
    }
  | { readonly _tag: "none" }
  | { readonly _tag: "failed"; readonly why: Failed };

const readFrom = (files: Pick<Files, "read" | "stat">, place: string): Effect.Effect<ReadList> =>
  Effect.gen(function* () {
    const at = path.join(place, FILE);
    const st = yield* files.stat(at);
    if (st === undefined) return { _tag: "none" } as const;
    const bytes = yield* files.read(at, MAX_LIST_BYTES + 1);
    if (bytes === undefined) return { _tag: "none" } as const;
    if (bytes.length > MAX_LIST_BYTES) return { _tag: "failed", why: "too_large" } as const;
    const list = readOldList(bytes.toString("utf8"));
    if (list === undefined) return { _tag: "failed", why: "unparsable" } as const;
    return { _tag: "read", ...list, saved: Math.round(st.mtime) * 1000 } as const;
  }).pipe(
    Effect.catch((e) => {
      const code = (e as { readonly code?: unknown } | undefined)?.code;
      return Effect.succeed({
        _tag: "failed",
        why:
          code === "EACCES" || code === "EPERM"
            ? "permission"
            : code === "EISDIR"
              ? "not_a_file"
              : "io",
      } as const);
    }),
    Effect.timeoutOption(READ_LIMIT),
    Effect.map((r): ReadList =>
      Option.getOrElse(r, () => ({ _tag: "failed", why: "timed_out" }) as const),
    ),
  );

/**
 * How old downloads are found and brought over (old-data.ts,
 * `OldDataParts`).  Every key it makes follows from the old row's id, so a
 * run cut short goes on where it stopped and none is here twice.
 *
 * Rows go newest first, so of two that name one file the newest owns it, as
 * it is the one whose download is there.  A finished row with no date reads
 * as no newer than any the list dates.  An item is keyed as this core would
 * key its link; a link that doesn't say which item it is gets a key of the
 * row's own, so it shows its title and is never called had.
 */
export const oldDownloads = (o: {
  readonly sql: SqlClient.SqlClient;
  readonly files: Pick<Files, "read" | "stat">;
  readonly library: Pick<Library, "recordEarlier">;
  readonly tasks: Pick<Tasks, "addEarlier">;
  /** Keeps the links of pictures for when a client asks for one (Sites' `noteOldThumbnails`). */
  readonly noteThumbnails: Sites["noteOldThumbnails"];
  readonly recognize: SiteRules["recognize"];
}): NonNullable<OldDataParts["downloads"]> => ({
  look: (place) =>
    Effect.map(readFrom(o.files, place), (l): Look<OldDownloadsFound> => {
      if (l._tag !== "read") return l;
      const finished = l.rows.filter((r) => r.state._tag === "finished").length;
      const unfinished = l.rows.length - finished;
      return l.rows.length === 0
        ? { _tag: "none" }
        : { _tag: "found", found: { finished, unfinished, unreadable: l.unreadable } };
    }),
  bring: (place) =>
    Effect.gen(function* () {
      const list = yield* readFrom(o.files, place);
      if (list._tag === "failed") return { failed: list.why };
      if (list._tag === "none") return { failed: "gone" as const };
      const at = yield* now;
      const oldest = list.rows
        .flatMap((r) => [r.added, r.state._tag === "finished" ? r.state.at : undefined])
        .reduce<Micros>((a, b) => (b === undefined ? a : Math.min(a, b)), Math.min(list.saved, at));
      const endOf = (r: OldDownload) =>
        Math.min(at, (r.state._tag === "finished" ? r.state.at : undefined) ?? r.added ?? oldest);
      const places = new Map(list.rows.map((r, i) => [r.id, i]));
      const rows = list.rows.toSorted((a, b) => endOf(b) - endOf(a));
      const came = { finished: 0, unfinished: 0, missing: 0 };
      for (let i = 0; i < rows.length; i += BATCH) {
        const ready = yield* Effect.forEach(
          rows.slice(i, i + BATCH),
          (r) =>
            Effect.gen(function* () {
              const task = idFrom("t", r.id);
              const seen = o.recognize(r.link);
              const isLink = seen._tag === "link";
              const list_ = isLink && seen.names === "list";
              const item =
                isLink && seen.item !== undefined
                  ? seen.item
                  : {
                      site: isLink ? seen.site : new URL(r.link).hostname,
                      id: idFrom("old", r.id),
                    };
              const { state } = r;
              const ended = endOf(r);
              const made = yield* o.library.recordEarlier({
                id: idFrom("r", r.id),
                task,
                item,
                link: r.link,
                ...(r.title === undefined ? {} : { title: r.title }),
                kind: r.kind ?? "video",
                partCopy: r.partCopy,
                libraryType: (isLink ? seen.libraryType : undefined) ?? "general",
                made: ended,
                files: state._tag === "finished" ? state.files : [],
              });
              if (state._tag === "unfinished") came.unfinished += 1;
              else {
                came.finished += 1;
                if (made.found === "gone") came.missing += 1;
              }
              return {
                id: task,
                add: idFrom("a", r.id),
                record: made.write,
                link: isLink ? seen.cleaned : r.link,
                // A list's row has no item of its own.
                ...(state._tag === "unfinished" && list_ ? {} : { item }),
                added: Math.min(r.added ?? ended, ended),
                place: places.get(r.id)!,
                picture: r.thumbnail === undefined ? undefined : { url: r.thumbnail, at: ended },
                ...(state._tag === "finished"
                  ? { ended }
                  : {
                      choices: {
                        ...state.choices,
                        ...(r.folder === undefined ? {} : { folder: r.folder }),
                        ...(r.kind === undefined ? {} : { kind: r.kind }),
                      },
                      ...(state.failed === undefined
                        ? {}
                        : { failed: failedAs(state.failed, item.site) }),
                    }),
              };
            }),
          { concurrency: LOOKS },
        );
        const pictured = ready.flatMap(({ item, picture }) =>
          item === undefined || picture === undefined ? [] : [{ item, ...picture }],
        );
        const tell = yield* o.sql.withTransaction(
          Effect.andThen(o.noteThumbnails(pictured), o.tasks.addEarlier(ready)),
        );
        yield* tell;
        yield* Effect.yieldNow;
      }
      return { came };
    }).pipe(Effect.orDie),
});
