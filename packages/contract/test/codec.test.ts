// The two codecs by property (codec.ts, decode.ts): what the core sends, a
// client reads as it was sent and writes back byte for byte, a newer core's
// additions included; and the front's strict decode refuses what the schema
// doesn't hold, naming where.  Values are built by hand per schema from the
// catalog's promises; each failure names its seed.

import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { Layer } from "../src/choices.ts";
import {
  actions,
  extraEnds,
  failures,
  FirstStartAsk,
  FirstStartStep,
  holds,
  ImportFailed,
  ImportLeft,
  ImportState,
  SignInWhy,
  TryAnswer,
  installManagers,
  notices,
  reworkEnds,
} from "../src/codes.ts";
import { decodeStrict, read, writeBack } from "../src/decode.ts";
import {
  EncoderId,
  EntryWord,
  LibraryType,
  SettingKey,
  SignedInGives,
  SubtitleKind,
  VideoCodec,
  lineSettings,
} from "../src/values.ts";
import { Failure, Hold, Notice, Wait } from "../src/outcomes.ts";
import { Feature, TipId } from "../src/features.ts";

// mulberry32: a small seeded generator, so a failure replays from its seed.
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
type Rng = () => number;
type Json = Schema.Json;
type Obj = { [k: string]: Json };
const int = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const one = <A>(r: Rng, xs: ReadonlyArray<A>) => xs[Math.floor(r() * xs.length)]!;
const some = <A>(r: Rng, max: number, f: (r: Rng) => A) =>
  Array.from({ length: int(r, 0, max) }, () => f(r));
const maybe = (r: Rng, k: string, f: (r: Rng) => Json): Obj => (r() < 0.5 ? { [k]: f(r) } : {});
const seeds = Array.from({ length: 300 }, (_, i) => i + 1);

// Equal as JSON, whatever the order of keys.
const canon = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(canon)
    : typeof x === "object" && x !== null
      ? Object.fromEntries(
          Object.entries(x)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, canon(v)]),
        )
      : x;
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
// What `body` finds wrong for each seed, and what it throws, each named
// by its seed: the first ten.
const bySeed = (body: (seed: number, wrong: (s: string) => void) => void) => {
  const bad: Array<string> = [];
  for (const seed of seeds) {
    const wrong = (s: string) => bad.push(`seed ${seed}: ${s}`);
    try {
      body(seed, wrong);
    } catch (e) {
      wrong(`threw ${String(e)}`);
    }
  }
  return bad.slice(0, 10);
};

// ---- Leaf values.

const str = (r: Rng) =>
  some(r, 5, (r) => one(r, ["a", "Ж", "日本", "😀", '"', "\\", "{title}", " ", "é", "/x"])).join(
    "",
  );
const pad = (n: number) => String(n).padStart(2, "0");
const instant = (r: Rng) =>
  `${int(r, 1990, 2099)}-${pad(int(r, 1, 12))}-${pad(int(r, 1, 28))}T${pad(int(r, 0, 23))}:${pad(
    int(r, 0, 59),
  )}:${pad(int(r, 0, 59))}${one(r, ["", ".5", ".123456"])}${one(r, ["Z", "+05:30", "-11:00"])}`;
const day = (r: Rng) => `${int(r, 1990, 2099)}-${pad(int(r, 1, 12))}-${pad(int(r, 1, 28))}`;
const json = (r: Rng, depth = 2): Json => {
  const x = r();
  if (depth === 0 || x < 0.5) return one(r, [null, true, false, 0, 7, -3, 1.5, "", "x", "Ж"]);
  return x < 0.75 ? some(r, 3, (r) => json(r, depth - 1)) : jsonObject(r, depth - 1);
};
const jsonObject = (r: Rng, depth = 2): Obj =>
  Object.fromEntries(some(r, 3, (r) => [`k${int(r, 0, 9)}`, json(r, depth)]));

const kinds = [
  "as_served",
  "video",
  "audio",
  "picture",
  "images",
  "documents",
  "subtitles",
  "transcript",
];
const outputs = [
  "media",
  "subtitles",
  "thumbnail",
  "description",
  "metadata",
  "transcript",
  "list_files",
  "playlist",
];
const choiceKeys = ["kind", "quality.height", "folder", "seedLimit", "filter.title", "names.item"];
const causes = [
  "network",
  "site",
  "sign_in",
  "folder",
  "tool",
  "choice",
  "resource",
  "library",
  "queue",
  "want",
  "lifetime",
  "update",
  "data",
  "config",
];

// ---- Coded things: each code's params, by the param's name, as the
// catalog describes it.  A param no generator knows fails the test, so a
// new one is generated here before it ships.

type Entry = {
  readonly params: object;
  readonly cause?: string;
  readonly fixed?: { readonly [f: string]: string | boolean };
};
type Table = { readonly [code: string]: Entry };
// Whether a code's param may be left out, as the catalog's schema says.
const isOptional = (table: Table, code: string, k: string) =>
  (
    table[code]!.params as {
      readonly [k: string]: {
        readonly ast: { readonly context?: { readonly isOptional?: boolean } };
      };
    }
  )[k]?.ast.context?.isOptional === true;
const reasonOf = (r: Rng, tables: ReadonlyArray<Table>) => {
  const table = one(r, tables);
  const code = one(r, Object.keys(table));
  return { code, ...paramsOf(r, table, code), cause: table[code]!.cause! };
};
const byName: { readonly [name: string]: (r: Rng) => Json } = {
  resource: (r) => one(r, ["network", "probe", "cpu", "gpu", "upload"]),
  site: (r) => one(r, ["youtube", "bandcamp", "example.com", "fixture"]),
  search: (r) => one(r, ["YouTube", "YouTube Music", "reddit"]),
  signedIn: (r) => r() < 0.5,
  own: (r) => r() < 0.5,
  windows: (r) => r() < 0.5,
  cap: (r) => r() < 0.5,
  hour: (r) => r() < 0.5,
  proof: (r) => r() < 0.5,
  signIn: (r) => r() < 0.5,
  bot: (r) => r() < 0.5,
  limit: (r) => r() < 0.5,
  keptNone: (r) => r() < 0.5,
  names: str,
  source: (r) =>
    one<Json>(r, [
      { _tag: "explore" },
      { _tag: "browser", browser: "firefox" },
      { _tag: "browser", browser: "edge", profile: "Work" },
      { _tag: "browser" },
      { _tag: "file" },
    ]),
  at: instant,
  from: instant,
  to: instant,
  until: instant,
  kind: (r) => one(r, kinds),
  has: (r) => some(r, 3, (r) => one(r, kinds)),
  output: (r) => one(r, outputs),
  said: (r) => str(r),
  manager: (r) => one(r, Object.keys(installManagers)),
  command: (r) =>
    one(r, ["/opt/homebrew/bin/brew install yt-dlp", "pipx install 'yt-dlp[default]'", ""]),
  share: (r) => one(r, ["~/Documents/Test:create", "home"]),
  choice: (r) => one(r, [...choiceKeys, "names.show"]),
  won: (r) => one(r, choiceKeys),
  filters: (r) => some(r, 3, (r) => one(r, choiceKeys)),
  count: (r) => int(r, 0, 1000),
  known: (r) => r() < 0.5,
  leftOut: (r) => int(r, 0, 1000),
  milestone: (r) => int(r, 10, 1000),
  missing: (r) => int(r, 0, 1e12),
  need: (r) => int(r, 0, 1e12),
  kept: (r) => int(r, 0, 1e12),
  size: (r) => int(r, 0, 1e12),
  page: str,
  duration: (r) => int(r, 1, 1e8),
  of: (r) => jsonObject(r),
  offered: (r) => some(r, 3, str),
  languages: (r) => some(r, 3, str),
  hosts: (r) => some(r, 3, str),
  clear: (r) => some(r, 3, str),
  removed: () => true,
  files: (r) => some(r, 3, str),
  problem: (r) => one(r, ["port_closed", "tracker_error", "no_peers", "disk_error"]),
  // One turn of every field's every kind of value, so each is always on the wire.
  tried: (r) =>
    some(r, 3, (r) => ({
      engine: one(r, ["gallery-dl", "yt-dlp"]),
      identity: one(r, ["anonymous", "signed_in"]),
      answer: one(r, TryAnswer.strict.literals),
    })),
  ...Object.fromEntries(
    [
      "tool",
      "path",
      "task",
      "route",
      "key",
      "version",
      "current",
      "container",
      "engine",
      "what",
      "part",
      "language",
      "name",
      "profile",
      "now",
      "picked",
      "arrived",
      "asked",
      "used",
      "owner",
      "entry",
      "day",
      "browser",
      "page",
      "account",
      "label",
      "report",
    ].map((k) => [k, str]),
  ),
};
const importLeft = ImportLeft.strict.literals;
const importFailed = ImportFailed.strict.literals;
const importStates = ImportState.strict.literals;
const siteStates = ["brings", "ended", "kept_yours", "came", "again"];
const entryWords = EntryWord.strict.literals;
const videoCodecs = VideoCodec.strict.literals;
const encoderIds = EncoderId.strict.literals;
const signedInGives = SignedInGives.strict.literals;
const subtitleKinds = SubtitleKind.strict.literals;
// What came of the import from old Arroxy, as two notices carry it.
const imported = (r: Rng): Json => ({
  came: {
    settings: int(r, 0, 30),
    profiles: int(r, 0, 10),
    signInSource: r() < 0.5,
    ...(r() < 0.5 ? { folder: str(r) } : {}),
  },
  // One line with every field, so each field's type is always on the wire.
  left: [
    { code: one(r, importLeft), profile: str(r), path: str(r), setting: str(r), reason: str(r) },
    ...some(r, 3, (r) => ({
      code: one(r, importLeft),
      ...(r() < 0.5 ? { profile: str(r) } : {}),
      ...(r() < 0.5 ? { path: str(r) } : {}),
      ...(r() < 0.5 ? { setting: str(r) } : {}),
      ...(r() < 0.5 ? { reason: str(r) } : {}),
    })),
  ],
  ...(r() < 0.5 ? { failed: one(r, importFailed) } : {}),
  // How old downloads and the sign-ins went, each often absent.
  ...(r() < 0.5
    ? {
        downloads: {
          state: one(r, importStates),
          finished: int(r, 0, 9000),
          unfinished: int(r, 0, 90),
          unreadable: int(r, 0, 9),
          ...(r() < 0.5
            ? {
                came: {
                  finished: int(r, 0, 9000),
                  unfinished: int(r, 0, 90),
                  missing: int(r, 0, 90),
                },
              }
            : {}),
          ...(r() < 0.5 ? { failed: one(r, importFailed) } : {}),
        },
      }
    : {}),
  ...(r() < 0.5
    ? {
        signIns: {
          state: one(r, importStates),
          sites: some(r, 3, (r) => ({ site: str(r), state: one(r, siteStates) })),
          ...(r() < 0.5 ? { others: true } : {}),
          ...(r() < 0.5 ? { from: str(r), keep: some(r, 3, str) } : {}),
          ...(r() < 0.5 ? { failed: one(r, importFailed) } : {}),
        },
      }
    : {}),
});
const subtitleTracks = (r: Rng): Json =>
  some(r, 3, (r) => ({
    part: `subtitle:${str(r)}`,
    ...maybe(r, "language", str),
    ...maybe(r, "automatic", (r) => r() < 0.5),
  }));
const byCode: { readonly [codeParam: string]: (r: Rng) => Json } = {
  "proxy_unusable.why": (r) => one(r, ["socks4", "kind", "unreadable"]),
  "better_signed_in.what": (r) => one(r, signedInGives),
  "not_split_on_keyframes.value": str,
  "disk_full.downloads": (r) => r() < 0.5,
  "tip.tip": (r) => one(r, TipId.strict.literals),
  "tip.fresh": (r) => r() < 0.5,
  "show_tip.tip": (r) => one(r, Feature.strict.literals),
  "copy_had.file": str,
  "in_own_folder.file": str,
  "container_forced.kind": (r) => one(r, subtitleKinds),
  "track_dropped.kind": (r) => one(r, subtitleKinds),
  "kept_first.of": (r) => int(r, 0, 1000),
  "kept_first.entryWord": (r) => one(r, entryWords),
  "sites_refused.entryWord": (r) => one(r, entryWords),
  "entries_unrecognized.entryWord": (r) => one(r, entryWords),
  "nothing_kept.entryWord": (r) => one(r, entryWords),
  "only_previews.entryWord": (r) => one(r, entryWords),
  "check_match.why": (r) => one(r, ["other_words", "other_version", "other_length", "much_longer"]),
  "check_match.words": (r) => str(r),
  "check_match.length": (r) => int(r, 1, 1e9),
  "kept_unsaid.entryWord": (r) => one(r, entryWords),
  "entries_wrong_kind.entryWord": (r) => one(r, entryWords),
  "browser_unreadable.reason": str,
  "updated.imported": imported,
  "old_data_came.imported": imported,
  "rework_refused.why": (r) =>
    one(r, ["not_found", "deleted", "changed", "cut", "nothing", "other_task", "split"]),
  "mark_not_kept.system": (r) => one(r, ["windows", "macos"]),
  "segments_missing.why": (r) => one(r, ["none_yet", "unreachable"]),
  "subtitle_left_out.why": (r) => one(r, ["no_words", "unreadable"]),
  "subtitles_left_out.why": (r) => one(r, ["no_words", "unreadable"]),
  "file_relocated.by": (r) => one(r, ["id", "hash", "key", "pick"]),
  "look_in_added.folder": str,
  "subtitle_tracks_gone.tracks": subtitleTracks,
  "subtitle_tracks_missing.tracks": subtitleTracks,
  "sign_in.why": (r) => one(r, SignInWhy.strict.literals),
  "manifest_rejected.why": (r) => one(r, ["signature", "older", "expired"]),
  "update_not_downloaded.why": (r) => one(r, ["fetch_failed", "corrupt", "not_saved"]),
  "picture_converted.from": (r) => one(r, videoCodecs),
  "picture_converted.to": (r) => one(r, ["h264", "hevc", "av1"]),
  "converted_larger.to": (r) => one(r, ["h264", "hevc", "av1"]),
  "converted_larger.before": (r) => int(r, 1, 1e10),
  "converted_larger.after": (r) => int(r, 1, 1e10),
  "converted_smaller.to": (r) => one(r, ["h264", "hevc", "av1"]),
  "converted_smaller.before": (r) => int(r, 1, 1e10),
  "converted_smaller.after": (r) => int(r, 1, 1e10),
  "conversion_failed.at": (r) => int(r, 0, 1e5),
  "encoder_fallback.encoder": (r) => one(r, encoderIds),
  "test_encoder.encoder": (r) => one(r, encoderIds),
  "restore_encoder.encoder": (r) => one(r, encoderIds),
  "show_setting.setting": (r) => one(r, SettingKey.strict.literals),
  "terms_unanswered.updated": (r) => r() < 0.5,
  "welcome.steps": (r) =>
    Array.from({ length: int(r, 0, 4) }, () => one(r, FirstStartStep.strict.literals)),
  "welcome.folders": (r) => ({
    sorted: Array.from({ length: int(r, 0, 3) }, () => ({
      place: one(r, ["downloads", "videos", "music"]),
      types: [one(r, LibraryType.strict.literals)],
    })),
    one: one(r, ["downloads/Arroxy", "videos/Arroxy"]),
  }),
  "welcome.asks": (r) =>
    Array.from({ length: int(r, 0, 2) }, () => one(r, FirstStartAsk.strict.literals)),
  "section_no_part.reason": (r) => one(r, ["no_index", "unsupported"]),
  "failing.times": (r) => int(r, 2, 1000),
  "kept_failing.times": (r) => int(r, 1, 1000),
  "kept_failing.others": (r) => r() < 0.5,
  "short_output.asked": (r) => int(r, 1, 86_400),
  "short_output.got": (r) => int(r, 0, 86_400),
  "source_not_found.result": (r) => str(r),
  "source_changed.result": (r) => str(r),
  "source_not_found.link": (r) => str(r),
  "report_download.about": (r) => str(r),
  "restart_to_update.file": (r) => str(r),
  "restart_to_update.size": (r) => int(r, 1, 1e9),
  "restart_to_update.sha512": (r) => str(r),
  "restart_to_install.file": (r) => str(r),
  "restart_to_install.size": (r) => int(r, 1, 1e9),
  "restart_to_install.sha512": (r) => str(r),
  "download_list.kind": (r) => one(r, ["playlist", "album", "channel", "mix", "feed"]),
  "download_list_paused.kind": (r) => one(r, ["playlist", "album", "channel", "mix", "feed"]),
  "choose_list.kind": (r) => one(r, ["playlist", "album", "channel", "mix", "feed"]),
  "link_stopped.refused": (r) => ({
    why: one(r, ["another_file", "not_working", "cannot_continue"]),
    ...(r() < 0.5 ? {} : { size: int(r, 0, 1e12) }),
  }),
  "reset_finished.parts": (r) => some(r, 3, (x) => one(x, ["downloads", "sign_ins", "profiles"])),
  "reset_not_finished.parts": (r) =>
    some(r, 3, (x) => one(x, ["downloads", "sign_ins", "profiles"])),
  "sound_tracks_left_out.named": (r) => one(r, ["all", "some", "none"]),
  "link_profiles.sites": (r) => int(r, 0, 1000),
  "profile_removed_lines.lines": (r) => some(r, 4, (x) => one(x, Object.values(lineSettings))),
  "frame_rate_converted.to": (r) => int(r, 1, 240),
  "frame_rate_converted.from": (r) => int(r, 1, 240),
  "frame_rate_converted.height": (r) => int(r, 1, 4320),
  "frame_rate_converted.why": (r) => one(r, ["site", "download"]),
  "frame_rate_converted.motion": (r) => one(r, ["even", "uneven"]),
  "sound_tracks_left_out.why": (r) => one(r, ["choice", "type", "both", "empty"]),
  "proxy_refused.address": (r) => str(r),
  "proxy_refused.account": (r) => r() < 0.5,
  "proxy_refused.computer": (r) => r() < 0.5,
  "route_down.known": (r) => r() < 0.5,
  "route_down.address": (r) => str(r),
  "route_through.address": (r) => str(r),
  "route_through.by": (r) => one(r, ["app", "computer"]),
  "no_answer_through.address": (r) => str(r),
  "use_proxy.address": (r) => str(r),
  "use_proxy.by": (r) => one(r, ["app", "computer"]),
  "go_back_route.address": (r) => str(r),
  "go_back_route.earlier": (r) => str(r),
  "go_back_route.to": (r) => one(r, ["system", "direct", "proxy"]),
  "sign_in.because": (r) => one(r, ["private", "took_over", "elsewhere", "container"]),
  "sign_in.source": (r) => one(r, ["explore", "extension", "file", "browser"]),
  "sign_in.page": (r) => str(r),
  "sign_in.account": (r) => str(r),
  "browser_goes_on.why": (r) => one(r, ["turned_off", "given_back"]),
  "started_over.why": (r) => one(r, ["cannot_continue", "file_changed"]),
  "remove_text.made": (r) => one(r, ["speech", "translated"]),
  "started_over_often.why": (r) => one(r, ["cannot_continue", "file_changed"]),
  "extra_not_made.reason": (r) => {
    const { cause: _, ...reason } = reasonOf(r, [holds, failures, extraEnds]);
    return reason as Json;
  },
  "subtitle_tracks_missing.reason": (r) => {
    const { cause: _, ...reason } = reasonOf(r, [holds, failures, extraEnds]);
    return reason as Json;
  },
  "failed_before.reason": (r) => {
    const { cause: _, ...reason } = reasonOf(r, [holds, failures]);
    return reason as Json;
  },
  "rework_not_made.reason": (r) => {
    const { cause: _, ...reason } = reasonOf(r, [failures, reworkEnds]);
    return reason as Json;
  },
  "list_not_walked.reason": (r) => {
    const { cause: _, ...reason } = reasonOf(r, [failures]);
    return reason as Json;
  },
};
// `{params}`, absent or `{}` for a code that has none.
const paramsOf = (r: Rng, table: Table, code: string): { params?: Obj } => {
  const names = Object.keys(table[code]!.params);
  if (names.length === 0) return r() < 0.5 ? {} : { params: {} };
  const params: Obj = {};
  for (const k of names) {
    if (isOptional(table, code, k) && r() < 0.5) continue;
    params[k] = (byCode[`${code}.${k}`] ?? byName[k]!)(r);
  }
  return { params };
};
// Every param has a generator: one forgotten fails here, with the code that
// brings it, not later, with whatever first has a seed pick it.
const ungenerated = [notices, failures, holds, actions, extraEnds, reworkEnds].flatMap((table) =>
  Object.entries(table as Table).flatMap(([code, { params }]) =>
    Object.keys(params)
      .filter((k) => byCode[`${code}.${k}`] === undefined && byName[k] === undefined)
      .map((k) => `${code}.${k}`),
  ),
);
if (ungenerated.length > 0) throw new Error(`no generator for ${ungenerated.join(", ")}`);
// A notice that reports another code takes that code's cause.
const causeOf = (code: string, params: Obj | undefined) => {
  const entry = notices[code as keyof typeof notices] as Entry;
  if (entry.cause !== "of_reason") return entry.cause!;
  const reason = (params!["reason"] as Obj)["code"] as string;
  const tables: ReadonlyArray<Table> = [holds, failures, extraEnds, reworkEnds];
  return tables.find((t) => reason in t)![reason]!.cause!;
};

const calls: ReadonlyArray<Obj> = [
  { _tag: "edit", batch: [{ ref: { _tag: "task", id: "t1" }, patch: { want: "go" } }] },
  {
    _tag: "edit",
    batch: [{ ref: { _tag: "task", id: "t2" }, patch: { want: "paused" }, revision: "r1" }],
  },
];
const action = (r: Rng): Obj => {
  const code = one(r, Object.keys(actions));
  return {
    code,
    ...paramsOf(r, actions, code),
    message: str(r),
    ...maybe(r, "call", (r) => one(r, calls)),
    ...maybe(r, "slots", (r) =>
      some(r, 2, (r) => ({
        at: some(r, 3, (r) => (r() < 0.5 ? str(r) : int(r, 0, 9))),
        ...maybe(r, "need", (r) => one(r, ["folder", "file", "answer"])),
        ...maybe(r, "prompt", (r) => int(r, 0, 5)),
      })),
    ),
    ...maybe(r, "confirm", () => true),
  };
};
const notice = (r: Rng): Obj => {
  const code = one(r, Object.keys(notices));
  const p = paramsOf(r, notices, code);
  return {
    code,
    ...p,
    message: str(r),
    id: str(r),
    cause: causeOf(code, p.params),
    at: instant(r),
    actions: some(r, 2, action),
  };
};
const failure = (r: Rng): Obj => {
  const code = one(r, Object.keys(failures));
  return {
    code,
    ...paramsOf(r, failures, code),
    message: str(r),
    cause: (failures as Table)[code]!.cause!,
    movedBy: "person",
    at: instant(r),
    ...maybe(r, "step", str),
    actions: some(r, 2, action),
  };
};
const hold = (r: Rng): Obj => {
  const code = one(r, Object.keys(holds));
  const entry = (holds as Table)[code]!;
  return {
    code,
    ...paramsOf(r, holds, code),
    message: str(r),
    cause: entry.cause!,
    // A hold on another task takes that task's mover, either one.
    movedBy: (entry.fixed!["movedBy"] as string | undefined) ?? one(r, ["arroxy", "person"]),
    since: instant(r),
    ...maybe(r, "until", instant),
    passes: { startNow: r() < 0.5, tryNow: r() < 0.5 },
    ...maybe(r, "progress", (r) => ({
      ...maybe(r, "done", (r) => int(r, 0, 100) / 4),
      ...maybe(r, "total", (r) => int(r, 0, 100)),
      ...maybe(r, "unit", (r) => one(r, ["bytes", "entries", "seconds", "percent", "ratio"])),
    })),
    actions: some(r, 2, action),
  };
};
const wait = (r: Rng): Obj =>
  one(r, [
    () => ({ _tag: "question", message: str(r), movedBy: "person", cause: "choice", step: str(r) }),
    () => ({
      _tag: "paused",
      message: str(r),
      movedBy: "person",
      cause: "want",
      by: one(r, ["task", "add", "queue"]),
      stamp: {
        at: instant(r),
        ...maybe(r, "device", str),
        client: one(r, ["shell", "renderer", "phone", "cli", "mcp", "extension", "core"]),
      },
    }),
    () => ({
      _tag: "held",
      message: str(r),
      step: str(r),
      output: one(r, ["main", "extra"]),
      hold: hold(r),
    }),
    () => ({
      _tag: "turn",
      message: str(r),
      movedBy: "arroxy",
      cause: "queue",
      step: str(r),
      ...maybe(r, "position", (r) => int(r, 0, 99)),
    }),
  ])();

const coded = [
  ["Notice", Notice, notice],
  ["Failure", Failure, failure],
  ["Hold", Hold, hold],
  ["Wait", Wait, wait],
] as const;

describe("coded things, by property", () => {
  // One wrong edit to a valid notice, failure or hold: a cause, a mover or a
  // code the catalog doesn't pair with it, or params outside its code's.
  // A core from before the param, or one that leaves it out, sends a
  // block with no `proof`, which reads as the network's.
  it("a site's block with no proof param decodes as it is", () => {
    let seed = 0;
    let h = hold(rng(seed));
    while (h["code"] !== "blocked") h = hold(rng(++seed));
    const { proof: _, ...params } = h["params"] as Obj;
    const old = { ...h, params };
    const d = decodeStrict(Hold, old);
    expect(Result.isSuccess(d) ? d.success : d.failure).toEqual(old);
  });

  it("the strict codec refuses a code's wrong cause, mover, params, or an unknown code", () => {
    const bad = bySeed((seed, wrong) => {
      const r = rng(seed);
      const [name, def, gen] = one(r, coded.slice(0, 3));
      const v = gen(r);
      const code = String(v["code"]);
      const params = v["params"] as Obj | undefined;
      const keys = Object.keys(params ?? {});
      // What the edit is, the edited value, and the problem's path when the
      // edit is inside the code's params.
      type Edit = readonly [what: string, x: Obj, path?: ReadonlyArray<string>, code?: string];
      const edits: Array<Edit> = [["a code the catalog doesn't have", { ...v, code: "brand_new" }]];
      // A notice that reports another code takes that code's cause; every
      // other code has one cause.
      edits.push([
        "a cause the catalog doesn't give its code",
        {
          ...v,
          cause: one(
            r,
            causes.filter((c) => c !== v["cause"]),
          ),
        },
      ]);
      // A hold on another task takes that task's mover, so none is wrong.
      if (
        "movedBy" in v &&
        (name !== "Hold" || (holds as Table)[code]!.fixed!["movedBy"] !== undefined)
      )
        edits.push([
          "a mover the catalog doesn't give its code",
          { ...v, movedBy: v["movedBy"] === "person" ? "arroxy" : "person" },
        ]);
      // A code with no params takes any: by decision, left out here.
      if (keys.length > 0) {
        const k = one(r, keys);
        const { [k]: _, ...rest } = params!;
        edits.push(
          [
            "an unknown param",
            { ...v, params: { ...params, brand_new: 1 } },
            ["params", "brand_new"],
            "unsupported",
          ],
          [
            "a param of the wrong type",
            { ...v, params: { ...params, [k]: typeof params![k] === "boolean" ? "yes" : true } },
            ["params", k],
            "invalid",
          ],
        );
        const table = (
          name === "Notice" ? notices : name === "Failure" ? failures : holds
        ) as Table;
        if (!isOptional(table, code, k))
          edits.push([
            "a required param left out",
            { ...v, params: rest },
            ["params", k],
            "missing",
          ]);
      }
      for (const [what, x, path, problem] of edits) {
        const d = decodeStrict(def, x);
        const why = (s: string) => wrong(`${name} with ${what} ${JSON.stringify(x)}: ${s}`);
        if (Result.isSuccess(d)) {
          why("accepted");
          continue;
        }
        const tag = problem === "unsupported" ? "unsupported" : "invalid";
        if (d.failure._tag !== tag) why(`refused ${d.failure._tag}, expected ${tag}`);
        const ps = "problems" in d.failure ? d.failure.problems : [];
        if (path !== undefined && !ps.some((p) => same(p.path, path) && p.code === problem))
          why(`no ${problem} at ${JSON.stringify(path)}: ${JSON.stringify(ps)}`);
      }
    });
    expect(bad).toEqual([]);
  });
});

// ---- A layer of choices: what a user writes, and a client writes back.

const ask = (r: Rng, f: (r: Rng) => Json) => (): Json => (r() < 0.15 ? "ask" : f(r));
// A range's ends in order, sometimes equal, which a range allows.
const range = (r: Rng, lo: number, hi: number): Obj => {
  const a0 = int(r, lo, hi);
  const [a, b] = [a0, r() < 0.3 ? a0 : int(r, lo, hi)].sort((x, y) => x - y);
  return { ...maybe(r, "min", () => a!), ...maybe(r, "max", () => b!) };
};
const templates = [
  "{title} [{id}]",
  "{artist}/{album}/{track:02} {title}",
  "{id}",
  "{{x}} {title}",
];
// Each choice's values, by hand: the value lists are copied from values.ts.
const choices: { readonly [k: string]: (r: Rng) => Json } = {
  kind: (r) => one(r, kinds),
  libraryType: (r) => one(r, ["general", "music", "shows", "films", "manga"]),
  "quality.height": (r) => (r() < 0.3 ? "any" : int(r, 1, 4320)),
  "quality.hdr": (r) => one(r, ["auto", "prefer", "avoid"]),
  "quality.codec": (r) => one(r, ["any", "av1", "vp9", "h264"]),
  "quality.formats": (r) =>
    some(r, 3, (r) => ({
      format: str(r),
      parts: some(r, 2, str),
      ...maybe(r, "seen", (r) => ({
        ...maybe(r, "height", (r) => int(r, 1, 4320)),
        ...maybe(r, "codec", str),
      })),
    })),
  files: (r) => some(r, 3, str),
  "container.video": (r) => one(r, ["auto", "mp4", "mkv", "webm"]),
  soundTracks: (r) =>
    r() < 0.5
      ? { _tag: one(r, ["auto", "single", "all"]) }
      : { _tag: "selected", languages: some(r, 3, str) },
  audioBitrate: (r) => one(r, ["128", "192", "256", "320"]),
  "embed.subtitles": (r) => r() < 0.5,
  "extras.thumbnail": (r) => r() < 0.5,
  "subtitles.languages": (r) => (r() < 0.3 ? "auto" : some(r, 3, str)),
  "sponsorBlock.categories": (r) => some(r, 3, (r) => one(r, ["sponsor", "intro", "outro"])),
  // A part has a length: its end comes after its start.
  "section.range": (r) => {
    const { min, max } = range(r, 0, 1e7) as { min?: number; max?: number };
    const from = min ?? 0;
    return {
      ...(min === undefined ? {} : { from: min }),
      ...(max === undefined ? {} : { to: max > from ? max : from + 1 }),
    };
  },
  "names.item": (r) => one(r, templates),
  folder: (r) =>
    one(r, [
      "/media/Music",
      "~",
      "~/Downloads",
      "C:\\Users\\a",
      "\\\\nas\\share",
      "videos",
      "music/My Talks/Live",
    ]),
  howMany: (r) => (r() < 0.3 ? "all" : int(r, 1, 500)),
  duplicates: (r) => one(r, ["skip_present", "skip_ever_had", "again"]),
  "filter.title": (r) => ({
    ...maybe(r, "matches", (r) => some(r, 2, str)),
    ...maybe(r, "excludes", (r) => some(r, 2, str)),
  }),
  "filter.duration": (r) => range(r, 0, 1e7),
  "filter.date": (r) => {
    const d = day(r);
    const [a, b] = [d, r() < 0.3 ? d : day(r)].sort();
    return { ...maybe(r, "after", () => a!), ...maybe(r, "before", () => b!) };
  },
  "filter.media": (r) => some(r, 3, (r) => one(r, ["video", "audio", "image", "document"])),
  liveEnd: instant,
  seedLimit: (r) =>
    r() < 0.5
      ? { _tag: "ratio", ratio: int(r, 1, 40) / 4 }
      : { _tag: "seeded", seeded: int(r, 1, 1e9) },
};
// The choices whose value is an object a newer core may add keys to.
const structs = [
  "soundTracks",
  "section.range",
  "filter.title",
  "filter.duration",
  "filter.date",
  "seedLimit",
];
// The choices whose value is an enum's.
const enums = [
  "kind",
  "libraryType",
  "quality.hdr",
  "quality.codec",
  "container.video",
  "audioBitrate",
  "duplicates",
];
const layer = (r: Rng): Obj => {
  const out: Obj = {};
  for (const [k, g] of Object.entries(choices)) if (r() < 0.4) out[k] = ask(r, g)();
  if (r() < 0.3)
    out[`names.${one(r, ["show", "season", "album"])}`] = one(r, ["{show}", "Season {season}"]);
  if (r() < 0.1) out["*"] = "ask";
  return out;
};

describe("a layer of choices, by property", () => {
  // A newer core's choices, keys, values and union members, which an older
  // client can't read: writing back what it read never unsets them.
  it("keeps what a newer core added through an older client's read and write-back", () => {
    const bad = bySeed((seed, wrong) => {
      const r = rng(seed);
      const x = layer(r);
      for (let n = int(r, 1, 4); n > 0; n--)
        one(r, [
          () => (x[`newChoice${int(r, 0, 9)}`] = json(r)),
          () => {
            const s = one(r, structs);
            x[s] = { ...(choices[s]!(r) as Obj), [`newKey${int(r, 0, 9)}`]: json(r) };
          },
          () => (x[one(r, enums)] = `new_value_${int(r, 0, 9)}`),
          () =>
            (x[one(r, ["soundTracks", "seedLimit"])] = {
              _tag: `new_member_${int(r, 0, 9)}`,
              ...jsonObject(r),
            }),
          () => (x[one(r, ["quality.height", "howMany"])] = { newShape: json(r) }),
        ])();
      const back = writeBack(Layer, read(Layer, x));
      if (!same(back, x)) wrong(`${JSON.stringify(x)} written back as ${JSON.stringify(back)}`);
    });
    expect(bad).toEqual([]);
  });

  // One wrong edit to a valid layer: exactly one problem, at that path,
  // `unsupported` for a key the core doesn't know and `invalid` otherwise;
  // a wrong name template's problem names what in it is wrong.
  it("the front refuses one wrong value or unknown key, naming its path", () => {
    const bad = bySeed((seed, wrong) => {
      const r = rng(seed);
      const v = layer(r);
      const s = one(
        r,
        structs.filter((k) => k !== "soundTracks" && k !== "seedLimit"),
      );
      type Edit = readonly [
        x: Obj,
        path: ReadonlyArray<string>,
        code: "invalid" | "unsupported",
        names?: string,
      ];
      const edits: ReadonlyArray<() => Edit> = [
        () => [{ ...v, newChoice: 1 }, ["newChoice"], "unsupported"],
        () => [
          { ...v, [s]: { ...(choices[s]!(r) as Obj), newKey: 1 } },
          [s, "newKey"],
          "unsupported",
        ],
        () => {
          const e = one(r, enums);
          return [{ ...v, [e]: "new_value" }, [e], "invalid"];
        },
        () => {
          const b = one(r, ["embed.subtitles", "extras.thumbnail"]);
          return [{ ...v, [b]: one(r, ["yes", 1, null]) }, [b], "invalid"];
        },
        () => {
          const t = one(r, ["soundTracks", "seedLimit"]);
          return [{ ...v, [t]: { _tag: "new_member" } }, [t, "_tag"], "invalid"];
        },
        () => {
          const [k, lo, hi] = one(r, [
            ["filter.duration", "min", "max"],
            ["section.range", "from", "to"],
          ] as const);
          const a = int(r, 1, 1e6);
          return [{ ...v, [k]: { [lo]: a, [hi]: a - int(r, 1, a) } }, [k], "invalid"];
        },
        () => [{ ...v, "quality.height": int(r, -5, 0) }, ["quality.height"], "invalid"],
        () => {
          const [t, wrongPart] = one(r, [
            ["{uploader}", "{title}"],
            ["{titel}", "titel"],
            ["a|b {title}", "|"],
          ] as const);
          return [{ ...v, "names.item": t }, ["names.item"], "invalid", wrongPart];
        },
        // A relative path, or a place's name with what isn't a folder under it.
        () => [
          {
            ...v,
            folder: one(r, [
              "Music",
              "./x",
              "",
              "Media/music",
              "videos/..",
              "videos/",
              "videos/a\\b",
              "videos/a:b",
              "music/AUX",
              "music/aux.old",
              "videos/x.",
              "videos/x ",
              "videos/a?",
            ]),
          },
          ["folder"],
          "invalid",
        ],
        () => [
          { ...v, liveEnd: one(r, ["2026-02-30T10:00:00Z", "tomorrow"]) },
          ["liveEnd"],
          "invalid",
        ],
      ];
      const [x, path, code, names] = one(r, edits)();
      const d = decodeStrict(Layer, x);
      const why = (m: string) => wrong(`${JSON.stringify(x)}: ${m}`);
      if (Result.isSuccess(d)) return why("accepted");
      const ps = "problems" in d.failure ? d.failure.problems : [];
      if (d.failure._tag !== code) why(`refused ${d.failure._tag}, expected ${code}`);
      // A name template says why it was refused, in a code of its own.
      const reasoned = names !== undefined && ps[0]?.code.startsWith("template_") === true;
      if (ps.length !== 1 || !same(ps[0]!.path, path) || (ps[0]!.code !== code && !reasoned))
        why(`problems ${JSON.stringify(ps)}, expected one ${code} at ${JSON.stringify(path)}`);
      if (names !== undefined && !ps[0]?.message.includes(names))
        why(`problem ${JSON.stringify(ps[0])} doesn't name ${names}`);
    });
    expect(bad).toEqual([]);
  });
});
