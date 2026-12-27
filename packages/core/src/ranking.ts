// Quality ranking: which formats cover a task's parts under its quality
// rule, why each won, and what of the rule the picks leave unmet.  The rule
// ranks its fields in one fixed order, whatever layer set each, and meets
// what it can't get with the closest stream, never a failure.  First, a
// format the site demotes (damaged, watermarked) loses to any other before
// any of the rule's reasons is weighed; clients never see a format's
// demotion, only the reason `not_demoted` when it decided a pick.
// Picture: AI-upscaled `avoid`, HDR `avoid`, the height cap, the height,
// HDR `prefer` or, under `auto`, SDR, the frame-rate cap, the frame rate,
// the codec preference, the container fit.  Sound: AAC for H.264, which
// plays with it everywhere, no dynamic range compression, channels
// (under `surround` and `best`, Dolby before AAC or Opus: many TVs and
// receivers play those in stereo), `lossless`, the bitrate (lowest first only
// under `smallest`; unknown last either way), the container fit, then a format
// already picked and one carrying fewer parts.  Last, the site's own order, which the offer keeps: it already
// weighs what the rule leaves tied, such as a direct file over its
// streamed copy or a premium stream, and a streamed format's bitrate may
// be its manifest's peak, which no bitrate tie-break could compare with a
// file's average.  HDR `avoid` is a requirement, ranked above the height
// cap, so it takes SDR even at a lower height; under `auto` SDR ranks
// above frame rate, so SDR at the same height wins even at a lower frame
// rate, and HDR only where no SDR stream of that height is offered.  A
// reason the rule doesn't ask for (codec `any`, no cap) isn't one.
//
// The same pass explains each pick, which `plan` and `get(task)` give:
// each part's format and the rule's reasons in order, each naming its
// choice and judged against the offer: met; outranked, naming the reason
// above it on which the pick beats the format best on this one; not
// offered by any format; unknown, the pick doesn't say.  It decided the
// pick where the pick beats a format that tied with it on every reason
// above.  Over a sample offer, the order only (`orderOf`).  From the same
// judgments, so a notice and a reason never disagree, an unmet requirement
// (AI-upscaled or HDR `avoid`) or cap is a `not_honored`
// notice naming what won, and so is a capped height or frame rate below
// the best the cap allows, unless the height outranked it, which is the
// rule's order.  Unmet preferences are silent, and so are caps that only
// steer (`steering`), being Automatic: a video served only above Arroxy's
// own height (shipped.ts) gets its nearest without a word.  The codec is a
// preference below the height, so Convert takes the best stream at the
// height picked and converts it, never a lower stream in the codec; and
// H.264's AAC makes no notice: the planner converts a sound that isn't.
//
// The height cap holds a picture's size (`pictureSize`).
//
// Why: saving a task's values as a profile never changes its file, a TV
// that plays no HDR gets SDR, `auto` avoids HDR on a screen Arroxy can't
// see without costing any height, and the explanation can't drift from the
// pick.

import type { rankReasons } from "@arroxy/contract/codes";
import type { Container } from "@arroxy/engine/processor";
import type { Format, Offer, Part, Pick } from "@arroxy/engine/values";
import { type Fit, fits } from "./containers.ts";

export interface Rule {
  readonly height?: number; // a cap; absent: any
  readonly frameRate?: number; // a cap; absent: any
  readonly hdr: "auto" | "prefer" | "avoid";
  readonly codec: "any" | "h264" | "h265" | "vp9" | "av1";
  readonly sound: "best" | "smallest" | "lossless";
  readonly channels: "auto" | "stereo" | "surround";
  readonly aiUpscaled: "avoid" | "allow";
  // The caps that only steer, being Automatic: going over one makes no
  // notice.
  readonly steering?: ReadonlySet<"quality.height" | "quality.frameRate">;
}

export interface Unmet {
  readonly choice: string;
  readonly won?: string; // the choice that ranked above it
}

export type RankCode = keyof typeof rankReasons;
export type Verdict = "met" | "outranked" | "not_offered" | "unknown";
// One reason, as the contract's `PickReason` carries it.
export interface RankReason {
  readonly code: RankCode;
  readonly choice?: string;
  readonly verdict?: Verdict;
  readonly by?: RankCode;
  readonly decided?: true;
}
// One part's pick and why (the contract's `PartPick`).
export interface PartWhy {
  readonly part: string;
  readonly kind: Part["kind"];
  readonly format: string;
  readonly by: "ranked" | "id" | "seen";
  readonly reasons: ReadonlyArray<RankReason>;
  readonly thumbnail?: true;
}

// One reason of the order: its score, higher first.  `reads`: the
// attribute it reads, absent on a format that doesn't say it.  `full`: the
// score that meets it; absent, the best score on offer does.  `honor`: an
// unmet requirement or cap is a notice; `under_cap`, a capped value is one
// only when a reason of another choice than the caps' outranked it.
// `outsideRule`: not the rule's own (the site's demotion and order, Arroxy's
// tie-breaks), so left out of the rule's order and a reason only where it
// decided.
interface Criterion {
  readonly code: RankCode;
  readonly choice?: string;
  readonly score: (f: Format, listed: number) => number; // `listed`: its place in the offer
  readonly reads?: (f: Format) => unknown;
  readonly full?: number;
  readonly honor?: "always" | "under_cap";
  readonly outsideRule?: true;
}

// The sizes sites and encoders make, by their usual names.
const usualSizes = [144, 240, 360, 480, 576, 720, 1080, 1440, 2160, 4320];
// Cinema's 2K, 4K and 8K, wider than a TV's and often cropped, as 3996 by
// 2160 or 4096 by 1716: past `over` and up to `to` wide, by the TV size
// people call them.
const cinemaSizes = [
  { over: 1920, to: 2048, size: 1080 },
  { over: 3840, to: 4096, size: 2160 },
  { over: 7680, to: 8192, size: 4320 },
];
/**
 * A picture's size, the height a cap holds it to and `{n}p` names: the
 * height of the smallest 16:9 frame, turned as the picture is, that holds
 * it.  So a wide film at 1920 by 804 is 1080p, as sites name it, and a 720
 * by 1280 portrait video 720p.  A usual size keeps its name where it is a
 * little wider, up to cinema's 17:9, as 864 by 480 or 1366 by 720, so a 480
 * cap still takes the first, or where an encoder trimmed its frame by up to
 * 1%, as 426 by 178, a wide film's 240p; and a cinema's is the TV's
 * (`cinemaSizes`), so a 2160 cap takes 4096 by 1716.
 * Its height where it doesn't say its width; none where it doesn't say its
 * height.
 */
export const pictureSize = (p: {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}): number | undefined => {
  if (p.height === undefined || p.width === undefined) return p.height;
  const short = Math.min(p.width, p.height);
  const frame = Math.max(short, Math.floor((Math.max(p.width, p.height) * 9) / 16));
  // About 16:9 or wider: 2048 by 1536 is no cinema's.
  const wide = p.height <= ((p.width * 9) / 16) * 1.02;
  const cinema = cinemaSizes.find((c) => p.width! > c.over && p.width! <= c.to);
  if (wide && cinema !== undefined) return cinema.size;
  const usual = usualSizes.find(
    (s) => (short === s && frame <= s * 1.067) || (frame < s && frame >= s * 0.99),
  );
  return usual ?? frame;
};

/**
 * Whether a picture at `rate` is above the frame-rate cap `cap`; never when
 * either is unknown.  A little above still meets it, since sites round their
 * rates and a file's average drifts: 24.2 is 24, and 61.5 is 60.
 */
export const overCap = (rate: number | undefined, cap: number | undefined): boolean =>
  rate !== undefined && cap !== undefined && rate > Math.max(cap + 1, cap * 1.03);
const within = (v: number | undefined, cap: number, unknown: number) =>
  v === undefined ? unknown : v <= cap ? 1 : 0;
// At or under the cap, the highest; above it, the closest; unknown, last.
const toward = (v: number | undefined, cap: number | undefined) =>
  v === undefined ? Number.NEGATIVE_INFINITY : cap !== undefined && v > cap ? -v : v;
const fitScore = (f: Fit) => ({ copy: 3, copy_poorly: 2, convert_sound: 1, no: 0 })[f];
const lossless = (f: Format) =>
  f.audioCodec === "flac" || f.audioCodec === "alac" || f.audioCodec === "pcm";
// Whether a file for `target` keeps surround most receivers play as such:
// Dolby that goes in as it is, or lossless sound, which no Dolby outranks.
const reachesReceivers = (f: Format, target: Container | undefined) =>
  lossless(f) ||
  ((f.audioCodec === "eac3" || f.audioCodec === "ac3") &&
    (target === undefined || fits(target, undefined, f.audioCodec) === "copy"));
const capChoices: ReadonlySet<string> = new Set(["quality.height", "quality.frameRate"]);

// A cap's `honor`, none when it only steers.
const honored = (
  rule: Rule,
  cap: "quality.height" | "quality.frameRate",
  honor: "always" | "under_cap",
): { readonly honor?: "always" | "under_cap" } => (rule.steering?.has(cap) ? {} : { honor });

// The codec `quality.codec` prefers, as the offer names codecs.
const codecOf = { h264: "h264", h265: "hevc", vp9: "vp9", av1: "av1" } as const;
const preferred = (rule: Rule) => (rule.codec === "any" ? undefined : codecOf[rule.codec]);

const picture = (rule: Rule, target: Container | undefined): ReadonlyArray<Criterion> => [
  ...(rule.aiUpscaled === "avoid"
    ? [
        {
          code: "not_ai_upscaled" as const,
          choice: "quality.aiUpscaled",
          score: (f: Format) => (f.aiUpscaled === true ? 0 : 1),
          full: 1,
          honor: "always" as const,
        },
      ]
    : []),
  ...(rule.hdr === "avoid"
    ? [
        {
          code: "sdr_avoiding_hdr" as const,
          choice: "quality.hdr",
          score: (f: Format) => (f.hdr === true ? 0 : 1),
          full: 1,
          honor: "always" as const,
        },
      ]
    : []),
  ...(rule.height === undefined
    ? []
    : [
        {
          code: "height_cap" as const,
          choice: "quality.height",
          score: (f: Format) => within(pictureSize(f), rule.height!, 0),
          reads: (f: Format) => pictureSize(f),
          full: 1,
          ...honored(rule, "quality.height", "always"),
        },
      ]),
  {
    code: "height" as const,
    choice: "quality.height",
    score: (f) => toward(pictureSize(f), rule.height),
    reads: (f) => pictureSize(f),
    ...(rule.height === undefined ? {} : honored(rule, "quality.height", "under_cap")),
  },
  ...(rule.hdr === "prefer"
    ? [
        {
          code: "hdr" as const,
          choice: "quality.hdr",
          score: (f: Format) => (f.hdr === true ? 1 : 0),
          full: 1,
        },
      ]
    : rule.hdr === "auto"
      ? [
          {
            code: "sdr" as const,
            choice: "quality.hdr",
            score: (f: Format) => (f.hdr === true ? 0 : 1),
          },
        ]
      : []),
  // A format that doesn't say its frame rate isn't held against a cap.
  ...(rule.frameRate === undefined
    ? []
    : [
        {
          code: "frame_rate_cap" as const,
          choice: "quality.frameRate",
          score: (f: Format) => (overCap(f.frameRate, rule.frameRate) ? 0 : 1),
          reads: (f: Format) => f.frameRate,
          full: 1,
          ...honored(rule, "quality.frameRate", "always"),
        },
      ]),
  {
    code: "frame_rate" as const,
    choice: "quality.frameRate",
    score: (f) => toward(f.frameRate, rule.frameRate),
    reads: (f) => f.frameRate,
    ...(rule.frameRate === undefined ? {} : honored(rule, "quality.frameRate", "under_cap")),
  },
  ...(rule.codec !== "any"
    ? [
        {
          code: "codec" as const,
          choice: "quality.codec",
          score: (f: Format) => (f.videoCodec === preferred(rule) ? 1 : 0),
          reads: (f: Format) => f.videoCodec,
          full: 1,
        },
      ]
    : []),
  ...(target === undefined
    ? []
    : [
        {
          code: "container_fit" as const,
          choice: "container.video",
          score: (f: Format) => fitScore(fits(target, f.videoCodec)),
          reads: (f: Format) => f.videoCodec,
          full: fitScore("copy"),
        },
      ]),
];

const rateOf = (f: Format) => f.audioBitrate ?? (f.carries.length === 1 ? f.bitrate : undefined);
const sound = (
  rule: Rule,
  target: Container | undefined,
  video: boolean,
  picked: ReadonlySet<string>,
): ReadonlyArray<Criterion> => [
  ...(video && rule.codec === "h264"
    ? [
        {
          code: "compatible" as const,
          choice: "quality.codec",
          score: (f: Format) => (f.audioCodec === "aac" ? 1 : 0),
          reads: (f: Format) => f.audioCodec,
          full: 1,
        },
      ]
    : []),
  { code: "no_drc", score: (f) => (f.drc === true ? 0 : 1), full: 1 },
  ...(rule.channels === "auto"
    ? []
    : [
        {
          code: "channels" as const,
          choice: "quality.channels",
          score: (f: Format) =>
            rule.channels === "stereo"
              ? f.channels === undefined || f.channels <= 2
                ? 1
                : 0
              : f.channels === undefined || f.channels <= 2
                ? 0
                : rule.sound === "best" && reachesReceivers(f, target)
                  ? 2
                  : 1,
          reads: (f: Format) => f.channels,
          full: 1,
        },
      ]),
  ...(rule.sound === "lossless"
    ? [
        {
          code: "lossless" as const,
          choice: "quality.sound",
          score: (f: Format) => (lossless(f) ? 1 : 0),
          reads: (f: Format) => f.audioCodec,
          full: 1,
        },
      ]
    : []),
  rule.sound === "smallest"
    ? {
        code: "sound_smallest" as const,
        choice: "quality.sound",
        score: (f) => {
          const rate = rateOf(f);
          return rate === undefined ? Number.NEGATIVE_INFINITY : -rate;
        },
        reads: rateOf,
      }
    : {
        code: "sound_bitrate" as const,
        choice: "quality.sound",
        score: (f) => rateOf(f) ?? Number.NEGATIVE_INFINITY,
        reads: rateOf,
      },
  ...(target === undefined
    ? []
    : [
        {
          code: "container_fit" as const,
          choice: video ? "container.video" : "container.audio",
          score: (f: Format) => fitScore(fits(target, undefined, f.audioCodec)),
          reads: (f: Format) => f.audioCodec,
          full: fitScore("copy"),
        },
      ]),
  // On a tie, a format already picked costs nothing more, and one carrying
  // fewer parts costs less: never a muxed picture fetched only for its sound.
  { code: "shared", score: (f) => (picked.has(f.id) ? 1 : 0), outsideRule: true },
  { code: "fewer_parts", score: (f) => -f.carries.length, outsideRule: true },
];

const largest: ReadonlyArray<Criterion> = [
  { code: "largest", score: (f) => f.size ?? 0, reads: (f) => f.size },
];

const notDemoted: Criterion = {
  code: "not_demoted",
  score: (f) => -(f.demoted ?? 0),
  outsideRule: true,
};
// The offer lists the site's best last.
const siteBest: Criterion = { code: "site_best", score: (_, listed) => listed, outsideRule: true };

const criteriaOf = (
  kind: Part["kind"],
  rule: Rule,
  target: Container | undefined,
  video: boolean,
  picked: ReadonlySet<string>,
): ReadonlyArray<Criterion> => [
  notDemoted,
  ...(kind === "picture"
    ? picture(rule, target)
    : kind === "sound"
      ? sound(rule, target, video, picked)
      : largest),
  siteBest,
];

/** The labels a client was shown on a format: all that a tie can use. */
export interface SeenLabels {
  readonly segmented?: true;
  readonly enhancedBitrate?: true;
  readonly flaw?: "damaged" | "watermarked";
  readonly spatialAudio?: true;
}

/**
 * Of formats that all match what a client was shown of a format that has
 * since left the offer, the one it was most likely shown, `fs` in the
 * offer's order: the order outside the user's rule, a format the site
 * doesn't demote first, then the one whose labels agree with those seen on
 * most, then the site's best.
 */
export const closest = (fs: ReadonlyArray<Format>, seen: SeenLabels): Format | undefined => {
  const agree = (f: Format) =>
    Number(f.segmented === seen.segmented) +
    Number(f.enhancedBitrate === seen.enhancedBitrate) +
    Number(f.flaw === seen.flaw) +
    Number(f.spatialAudio === seen.spatialAudio);
  const key = (f: Format, i: number) => [notDemoted.score(f, i), agree(f), siteBest.score(f, i)];
  let best: Format | undefined;
  let bestKey: ReadonlyArray<number> = [];
  for (const [i, f] of fs.entries()) {
    const k = key(f, i);
    const j = k.findIndex((v, n) => v !== bestKey[n]);
    if (best === undefined || (j >= 0 && k[j]! > bestKey[j]!)) {
      best = f;
      bestKey = k;
    }
  }
  return best;
};

// The rule's order for a part of `kind` before Arroxy looks a link up: each
// reason and the choice it serves, unjudged, without the reasons outside it,
// so it can't depend on a sample offer.
export const orderOf = (
  kind: Part["kind"],
  rule: Rule,
  target: Container | undefined,
  video: boolean,
): ReadonlyArray<RankReason> =>
  criteriaOf(kind, rule, target, video, new Set())
    .filter((c) => c.outsideRule !== true)
    .map((c) => ({ code: c.code, ...(c.choice === undefined ? {} : { choice: c.choice }) }));

// The pick, each reason judged, and the notices its unmet requirements and
// caps make, judged before the tie-breaks that didn't decide are dropped.
const rank = (fs: ReadonlyArray<Format>, cs: ReadonlyArray<Criterion>) => {
  // Offers hold hundreds of formats, so it looks through them once a reason
  // and never sorts them.
  const keys = fs.map((f, i) => cs.map((c) => c.score(f, i)));
  const differAt = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => {
    let i = 0;
    while (i < cs.length && a[i] === b[i]) i++;
    return i;
  };
  // Whether `a` comes before `b` in the rule's order; a tie keeps the offer's.
  const before = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => {
    const i = differAt(a, b);
    return i < cs.length && a[i]! > b[i]!;
  };
  let first = 0;
  for (let i = 1; i < fs.length; i++) if (before(keys[i]!, keys[first]!)) first = i;
  const p = fs[first];
  if (p === undefined) return undefined;
  const kp = keys[first]!;
  // The reasons that set the pick apart from a format equal to it on all before.
  const decides = new Set(keys.map((k) => differAt(k, kp)));
  const judged = cs.map((c, i): RankReason => {
    const head = { code: c.code, ...(c.choice === undefined ? {} : { choice: c.choice }) };
    const decided = decides.has(i) ? { decided: true as const } : {};
    if (c.reads !== undefined && c.reads(p) === undefined)
      return { ...head, verdict: "unknown", ...decided };
    // The format best on this reason, the rule's order breaking ties: the
    // pick beats it on the first reason where they differ.
    let kb = kp;
    for (const k of keys) if (k[i]! > kb[i]! || (k[i] === kb[i] && before(k, kb))) kb = k;
    if (kb[i]! > kp[i]!) {
      const j = kp.findIndex((v, n) => v !== kb[n]);
      return { ...head, verdict: "outranked", by: cs[j]!.code, ...decided };
    }
    const met = c.full === undefined || kp[i]! >= c.full;
    return { ...head, verdict: met ? "met" : "not_offered", ...decided };
  });
  return {
    pick: p,
    reasons: judged.filter((r, i) => cs[i]!.outsideRule !== true || r.decided === true),
    unmet: unmetOf(cs, judged),
  };
};

// The notices an unmet requirement or cap makes, one per choice; `reasons`
// in `cs`'s order.
const unmetOf = (cs: ReadonlyArray<Criterion>, reasons: ReadonlyArray<RankReason>) => {
  const out: Array<Unmet> = [];
  for (const [i, r] of reasons.entries()) {
    const c = cs[i]!;
    if (c.choice === undefined || out.some((u) => u.choice === c.choice)) continue;
    const won = r.by === undefined ? undefined : cs.find((x) => x.code === r.by)?.choice;
    const unmet =
      c.honor === "always"
        ? r.verdict === "outranked" || r.verdict === "not_offered"
        : c.honor === "under_cap" && r.verdict === "outranked" && !capChoices.has(won ?? "");
    if (unmet) out.push({ choice: c.choice, ...(won === undefined ? {} : { won }) });
  }
  return out;
};

/** The format the rule ranks first for a part of `kind` among `fs`, as `cover` picks one; none among none. */
export const bestOf = (
  fs: ReadonlyArray<Format>,
  kind: Part["kind"],
  rule: Rule,
  target: Container | undefined,
  video: boolean,
): Format | undefined => rank(fs, criteriaOf(kind, rule, target, video, new Set()))?.pick;

export interface Ranked {
  readonly picks: ReadonlyArray<Pick>;
  readonly unmet: ReadonlyArray<Unmet>;
  readonly why: ReadonlyArray<PartWhy>;
}

// The formats that cover `needed`, each part from exactly one format: the
// picture's best format, then each sound part's, preferring a format
// already picked when it carries that track as well as any other would.
// `video`: the output holds a picture, so H.264 asks AAC of the sound.
// `unmet`: one notice per choice across the parts.  `seed`: a pick already
// made, which the parts in `needed` may share as any picked format.
export const cover = (
  o: Offer,
  needed: ReadonlyArray<Part>,
  rule: Rule,
  target: Container | undefined,
  video: boolean,
  seed?: Pick,
): Ranked => {
  const by = new Map<string, Array<string>>(
    seed === undefined ? [] : [[seed.format, [...seed.parts]]],
  );
  const unmet: Array<Unmet> = [];
  const why: Array<PartWhy> = [];
  for (const p of needed) {
    const fs = o.formats.filter((f) => f.carries.includes(p.id));
    const r = rank(fs, criteriaOf(p.kind, rule, target, video, new Set(by.keys())));
    if (r === undefined) continue;
    for (const u of r.unmet) if (!unmet.some((x) => x.choice === u.choice)) unmet.push(u);
    by.set(r.pick.id, [...(by.get(r.pick.id) ?? []), p.id]);
    why.push({ part: p.id, kind: p.kind, format: r.pick.id, by: "ranked", reasons: r.reasons });
  }
  return { picks: [...by].map(([format, parts]) => ({ format, parts })), unmet, why };
};
