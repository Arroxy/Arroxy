// Which choices can act on what a kind makes, by the kind alone: the one rule
// the planner's `actsOn` and the schema's `uses` both read, so a client that
// narrows a profile's editor to its kind never disagrees with the plan.
//
// Callers can rely on: a choice outside `uses(kind)` never acts on the output
// of an explicit `kind`, whatever the item offers or the other choices say.
// The converse needs the offer (a section, chapters, SponsorBlock's
// coverage, the switches a choice belongs to), which the planner reads after
// this. Under `as_served` the output is the item's own, so nothing narrows.

import type { PartKind } from "@arroxy/engine/values";
import { hasWords, type LyricsRecord } from "./lyrics.ts";
import type { Made } from "./planner.ts";

/** The part kinds each output takes. */
export const partKindsOf: Readonly<Record<Made, ReadonlyArray<PartKind>>> = {
  video: ["picture", "sound"],
  audio: ["sound"],
  picture: ["picture"],
  images: ["image"],
  documents: ["document"],
  files: ["file"],
  subtitles: ["subtitle"],
  // Its parts are the item's one caption track; whether the item has one
  // is the planner's (`transcriptTrack`), not a part kind.
  transcript: ["subtitle"],
};

/** The kinds an explicit `kind` makes, in the order a menu lists them. */
export const madeKinds: ReadonlyArray<Made> = [
  "video",
  "audio",
  "picture",
  "images",
  "documents",
  "files",
  "subtitles",
  "transcript",
];

// Outputs with a picture that moves or stays, with a sound, and with a timeline
// (which sections, chapters, tags and covers act on).
export const moving = (made: Made) => made === "video" || made === "picture";
const sounding = (made: Made) => made === "video" || made === "audio";
export const timed = (made: Made): made is "video" | "audio" | "picture" =>
  moving(made) || made === "audio";

const pictureKeys: ReadonlySet<string> = new Set([
  "quality.height",
  "quality.frameRate",
  "quality.hdr",
  "quality.codec",
  "quality.aiUpscaled",
  "container.video",
]);
const soundKeys: ReadonlySet<string> = new Set([
  "quality.sound",
  "quality.channels",
  "soundTracks",
  "audioBitrate",
]);

// Whether subtitles are taken and which, whatever they become.
const whichSubtitles: ReadonlySet<string> = new Set([
  "extras.subtitles",
  "subtitles.languages",
  "subtitles.sources",
  "subtitles.tracks",
]);

/**
 * Whether the choice `key` can act on an output `made`, by the kind alone.
 * `takes`: the part kinds the output takes, its kind's own unless the item
 * served more (an as served post of images beside documents), which the
 * container choices of images and documents read.  `words`: text is kept of
 * the subtitles of sound taken alone, which go nowhere else: false while
 * transcripts are off, and for a song, whose words are its lyrics.
 */
export const kindActs = (
  key: string,
  made: Made,
  takes: ReadonlyArray<PartKind> = partKindsOf[made],
  words = false,
): boolean => {
  // A file is saved as it is, with nothing made beside it.
  if (made === "files" && (key.startsWith("extras.") || key === "quality.formats")) return false;
  // A transcript's file is all it makes: a section cuts its lines, and the
  // names choices name it; no file of the media's and no extra besides it
  // acts, and the transcript choices ask for a transcript to be made
  // beside something else.
  if (made === "transcript")
    return !(
      pictureKeys.has(key) ||
      soundKeys.has(key) ||
      /^(quality|container|convert|split|sponsorBlock|embed|subtitles|transcript)\./.test(key) ||
      /^extras\.(subtitles|thumbnail|description|nfo|transcript)$/.test(key) ||
      key === "cover.shape" ||
      key === "loudness" ||
      key === "cut"
    );
  if (key === "extras.transcript") return sounding(made);
  if (made === "audio" && whichSubtitles.has(key)) return words;
  if (pictureKeys.has(key)) return moving(made);
  if (soundKeys.has(key)) return sounding(made);
  // SponsorBlock cuts a picture's timeline, never audio's or a subtitle's.
  if (key.startsWith("sponsorBlock.")) return moving(made);
  if (key.startsWith("subtitles.")) return made === "subtitles" || moving(made);
  if (key.startsWith("convert.")) return moving(made);
  if (key.startsWith("split.")) return timed(made);
  switch (key) {
    case "cover.shape":
    case "container.audio":
    // Words are a song's: a film's score or a video of a concert has none here.
    case "extras.lyrics":
      return made === "audio";
    case "loudness":
      return sounding(made);
    case "container.images":
      return takes.includes("image");
    case "container.documents":
      return takes.includes("document");
    case "extras.subtitles":
    case "embed.subtitles":
      return moving(made);
    case "embed.chapters":
    case "embed.tags":
    case "embed.cover":
    case "section.range":
    case "cut":
      return timed(made);
    default:
      return true;
  }
};

/**
 * What a choice does to a finished file when an action sets it and it changes
 * something, declared here beside `kindActs` so that the planner, the task
 * and the judgment of which writes delete all read one line: `rewrites`
 * cuts, drops or re-encodes a stream (an action it does that for makes a
 * copy beside the file), `packages` changes only how the streams are carried,
 * every one over whole (an action that sets only these remakes the file in
 * place); a choice in neither changes no file.  `loudness` is read by its
 * value, tags packaging and an adjustment rewriting the sound.
 */
export type ChoiceEffect = "rewrites" | "packages";

const packagingKeys: ReadonlySet<string> = new Set([
  "container.video",
  "container.audio",
  "container.images",
  "container.documents",
  "cover.shape",
]);

/**
 * What choice `key` set to `value` does to a finished file; absent: nothing.
 * Some choices only choose among what an item offers (quality, tracks, the
 * cut's kind) and change a file only beside another that acts: a section,
 * Convert's `missing`, `kind` other than as served.
 */
export const effectOf = (key: string, value?: unknown): ChoiceEffect | undefined => {
  switch (key) {
    case "loudness":
      return value === "adjust" ? "rewrites" : value === "tags" ? "packages" : undefined;
    case "kind":
      return value === undefined || value === "as_served" ? undefined : "rewrites";
    case "section.range":
    case "files":
      // `none`: the section off, the whole file (contract `None`).
      return value === undefined || value === null || value === "none" ? undefined : "rewrites";
    case "convert.missing":
    case "split.chapters":
      return value === true ? "rewrites" : undefined;
  }
  if (
    packagingKeys.has(key) ||
    key.startsWith("embed.") ||
    key.startsWith("sponsorBlock.") ||
    key === "extras.lyrics"
  )
    return "packages";
  return undefined;
};

/**
 * Whether a remake in place may take choice `key`: only packaging is its
 * outcome's own, and `loudness` too, whose value tells tags from a rewrite
 * (`rewritesSound`).  Every other choice, and the folder, would make it
 * another sort than its add fixed.
 */
export const packagesOnly = (key: string): boolean =>
  key === "loudness" || effectOf(key) === "packages";

/** Whether `loudness` set to `value` rewrites the sound, which makes a copy. */
export const rewritesSound = (value: unknown): boolean =>
  effectOf("loudness", value) === "rewrites";

/** What an action comes to, from the choices that change the file: a copy when any rewrites a stream, the file remade in place when all only package, absent when none changes it. */
export const outcomeOf = (
  changes: Iterable<{ readonly key: string; readonly value?: unknown }>,
): "copy" | "in_place" | undefined => {
  let out: "copy" | "in_place" | undefined;
  for (const c of changes) {
    const e = effectOf(c.key, c.value);
    if (e === "rewrites") return "copy";
    if (e === "packages") out = "in_place";
  }
  return out;
};

/**
 * The choices that take subtitles as text alone: what Make a transcript asks
 * for a result whose files are gone.
 */
export const textOnly = {
  "extras.subtitles": true,
  "subtitles.languages": "spoken",
  "subtitles.place": "transcripts",
} as const;

/**
 * Whether an action's choices add to a result what its link has, changing
 * no file of it: a transcript kept with it or made as a file beside it.
 */
export const addsOnly = (choices: { readonly [key: string]: unknown }): boolean =>
  outcomeOf(Object.entries(choices).map(([key, value]) => ({ key, value }))) === undefined &&
  (choices["extras.transcript"] === true ||
    (choices["extras.subtitles"] === true && choices["subtitles.place"] === "transcripts"));

/** What an action's choices do to a file's streams, as a task's summary names it (`TaskSummary.did`), in the order a title says it. */
export const didOf = (
  choices: Iterable<readonly [string, unknown]>,
): ReadonlyArray<"trim" | "extract_audio" | "convert" | "loudness" | "split"> => {
  const set = new Map(choices);
  const did: Array<"trim" | "extract_audio" | "convert" | "loudness" | "split"> = [];
  if (effectOf("section.range", set.get("section.range")) === "rewrites") did.push("trim");
  if (set.get("kind") === "audio") did.push("extract_audio");
  if (effectOf("convert.missing", set.get("convert.missing")) === "rewrites") did.push("convert");
  if (effectOf("loudness", set.get("loudness")) === "rewrites") did.push("loudness");
  if (effectOf("split.chapters", set.get("split.chapters")) === "rewrites") did.push("split");
  return did;
};

/** The choices of `keys` that can act on an output `made`, by the kind alone; `words` as for `kindActs`. */
export const uses = (made: Made, keys: Iterable<string>, words: boolean): ReadonlyArray<string> =>
  [...keys].filter((k) => kindActs(k, made, partKindsOf[made], words));

/** An action a finished result lists (the record's table of actions): its code, what it comes to, and the choices it sets itself; a dialog over `plan` sets the rest. */
export interface ResultAct {
  readonly code:
    | "trim"
    | "extract_audio"
    | "convert"
    | "loudness"
    | "change_container"
    | "embed"
    | "sponsorblock"
    | "get_lyrics"
    | "look_again"
    | "remove_lyrics";
  // As listed: Loudness as tags, which a dialog may turn into an adjustment
  // that makes a copy, and `plan` says which.
  readonly outcome: "copy" | "in_place";
  readonly set?: Readonly<Record<string, unknown>>;
  // The choices the action is about, which a client offers first; none for one
  // that asks nothing, so a click sends it as it is.
  readonly keys: ReadonlyArray<string>;
}

/**
 * The actions that fit a finished result, from what its record stores alone,
 * so a page of results reads no file: its kind, the part kinds it holds, its
 * media file's container, and whether its loudness is tags (`loudnessTags`):
 * the file holds them, or its pass was asked for them and wrote none.
 * SponsorBlock is listed for a video of a site SponsorBlock covers, never
 * for a sound, on which it doesn't act (`kindActs`), and only for one
 * whose file no cut has touched (`sponsorBlock`), since segments are times
 * of the whole item: it fetches them and cuts them out, or marks them.  Whether one would change anything is `plan`'s, which
 * reads the file.  An action named for a change to this file (Loudness,
 * Change container, Embed) sets off every pass a profile or your defaults
 * would add that rewrites a stream, as `also`'s rows turn one off, so it
 * changes this file unless the person adds such a pass to it.  None for a
 * file whose parts nobody recorded, an old download's: a pass keeps only
 * the parts it is told of, so it would drop the rest of the person's file.
 * A song's lyrics are looked up on the person's click alone, whatever the
 * choice says, and never for a part of a song or a podcast's episode
 * (`noSong`).  One with words its own site served has only Remove: another
 * look-up would ask lrclib.net, and put its answer in their place.
 * For the same reason none that remakes a file no pass made
 * (`asFetched`), whose other streams nobody recorded.
 */
export const resultActs = (r: {
  readonly kind: Made;
  readonly parts: ReadonlyArray<string>;
  readonly container?: string;
  readonly loudnessTags?: boolean;
  readonly sponsorBlock?: boolean;
  readonly asFetched?: boolean;
  readonly lyrics?: Pick<LyricsRecord, "state" | "source">; // how its last look-up ended
  readonly lyricsRefused?: boolean; // the manifest refuses lrclib.net now
  readonly noSong?: boolean; // a part of its item, whose words are timed to the whole, or an episode
}): ReadonlyArray<ResultAct> => {
  if (!timed(r.kind) || r.parts.length === 0) return [];
  const picture = r.parts.some((p) => p.startsWith("picture"));
  const sound = r.parts.some((p) => p.startsWith("sound"));
  const acts: Array<ResultAct> = [
    // A sound is always cut at the times asked, so only a picture asks how.
    {
      code: "trim",
      outcome: "copy",
      keys: ["section.range", ...(picture ? ["cut" as const] : [])],
    },
  ];
  if (r.kind === "video" && picture && sound)
    acts.push({
      code: "extract_audio",
      outcome: "copy",
      set: { kind: "audio" },
      keys: ["container.audio", "audioBitrate", "loudness"],
    });
  if (picture)
    acts.push({
      code: "convert",
      outcome: "copy",
      // Off, a codec picked would only choose among what a site serves.
      set: { "convert.missing": true },
      keys: ["quality.codec", "convert.quality", "convert.speed"],
    });
  // A file that holds its loudness tags keeps them, which `off` can't say;
  // one whose pass was asked for them and wrote none still asks.
  const keep = {
    kind: offOf("kind"),
    "convert.missing": offOf("convert.missing"),
    "split.chapters": offOf("split.chapters"),
    loudness: r.loudnessTags === true ? "tags" : offOf("loudness"),
  };
  if (sound)
    acts.push({
      code: "loudness",
      outcome: "in_place",
      set: { ...keep, loudness: "tags" },
      keys: ["loudness"],
    });
  acts.push({
    code: "change_container",
    outcome: "in_place",
    set: keep,
    keys: [r.kind === "audio" ? "container.audio" : "container.video"],
  });
  if (r.container !== "wav")
    acts.push({
      code: "embed",
      outcome: "in_place",
      set: keep,
      keys: ["embed.subtitles", "embed.chapters", "embed.tags", "embed.cover"],
    });
  if (r.sponsorBlock === true && r.kind === "video")
    acts.push({
      code: "sponsorblock",
      outcome: "in_place",
      set: { ...keep, "sponsorBlock.mode": "cut" },
      keys: ["sponsorBlock.mode", "sponsorBlock.categories"],
    });
  if (r.kind === "audio" && r.noSong !== true) {
    const words = hasWords(r.lyrics?.state);
    const fromSite = r.lyrics?.source === "site";
    if (r.lyricsRefused !== true && !(words && fromSite))
      acts.push({
        code: r.lyrics === undefined || fromSite ? "get_lyrics" : "look_again",
        outcome: "in_place",
        set: { ...keep, "extras.lyrics": true },
        keys: [],
      });
    if (words)
      acts.push({
        code: "remove_lyrics",
        outcome: "in_place",
        set: { ...keep, "extras.lyrics": false },
        keys: [],
      });
  }
  return r.asFetched === true ? acts.filter((a) => a.outcome === "copy") : acts;
};

/** What a choice does to a file, as a plan names it (`also`, in `plan`). */
export type Pass = "cut" | "audio" | "convert" | "loudness" | "split" | "embed";

const passOrder: ReadonlyArray<Pass> = ["cut", "audio", "convert", "loudness", "split", "embed"];

// The pass a choice set to `value` asks for, none where it turns one off or
// only chooses among what an item offers.  The container and SponsorBlock
// ask for none: a copy takes the plan's container, and an action's plan
// turns SponsorBlock off.
const passOf = (key: string, value: unknown): Pass | undefined => {
  if (value === undefined || value === null || value === false || value === "off") return undefined;
  if (key.startsWith("embed.")) return "embed";
  if (effectOf(key, value) !== "rewrites" && key !== "loudness") return undefined;
  if (key === "section.range" || key === "files") return "cut";
  if (key === "kind") return "audio";
  if (key === "convert.missing") return "convert";
  if (key === "loudness") return "loudness";
  if (key === "split.chapters") return "split";
  return undefined;
};

// What the add's own layer writes for `key` to ask for no pass.
const offOf = (key: string): unknown => {
  if (key === "loudness") return "off";
  if (key === "kind") return "as_served";
  if (key === "section.range") return null;
  return false;
};

const userLayers: ReadonlyArray<string> = ["profile", "defaults", "type_defaults"];
// Choice values compare as the layers store them: a string, a flag or a
// range, whose keys may come in any order.
const canonical = (v: unknown): unknown =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v)
          .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, canonical(x)]),
      )
    : v;
const sameValue = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
// Whether `value` still gives what `beneath` asks of the file: a pass, and a
// rewrite where `beneath` rewrites (Loudness's tags don't adjust it).
const gives = (key: string, value: unknown, beneath: unknown) =>
  passOf(key, value) !== undefined &&
  (effectOf(key, beneath) !== "rewrites" || effectOf(key, value) === "rewrites");

interface Row {
  pass: Pass;
  from: string;
  choices: Array<string>;
  off: Record<string, unknown>;
}
// Rows of one choice each, merged per pass and layer, in the order a file is
// made; `on` only where the rows give one.
const grouped = (
  rows: ReadonlyArray<{ key: string; pass: Pass; from: string; off: unknown; on?: unknown }>,
): ReadonlyArray<Row & { on?: Record<string, unknown> }> => {
  const groups = new Map<string, Row & { on?: Record<string, unknown> }>();
  for (const r of rows) {
    const id = `${r.pass}/${r.from}`;
    const g = groups.get(id) ?? { pass: r.pass, from: r.from, choices: [], off: {} };
    groups.set(id, g);
    g.choices.push(r.key);
    g.off[r.key] = r.off;
    if ("on" in r) g.on = { ...g.on, [r.key]: r.on };
  }
  return [...groups.values()].toSorted(
    (a, b) => passOrder.indexOf(a.pass) - passOrder.indexOf(b.pass) || a.from.localeCompare(b.from),
  );
};

/**
 * The passes a profile, Your defaults or the library type's defaults ask
 * for that the add's own layer turns off (an action named for a change to
 * this file turns off those that rewrite a stream; a person turns one off in
 * its pane), grouped as `alsoOf` groups them, with `on`, what the add's own
 * layer writes to turn each on again.
 */
export const offAlsoOf = (
  resolved: Readonly<
    Record<
      string,
      | {
          readonly value?: unknown;
          readonly layer: string;
          readonly beneath?: { readonly value?: unknown; readonly layer: string };
        }
      | undefined
    >
  >,
): ReadonlyArray<Row & { on: Record<string, unknown> }> =>
  grouped(
    Object.entries(resolved).flatMap(([key, c]) => {
      const b = c?.beneath;
      if (c === undefined || c.layer !== "add" || b === undefined || !userLayers.includes(b.layer))
        return [];
      const pass = passOf(key, b.value);
      if (pass === undefined || gives(key, c.value, b.value)) return [];
      return [{ key, pass, from: b.layer, off: c.value, on: b.value }];
    }),
  ).map((r) => ({ ...r, on: r.on ?? {} }));

/**
 * The passes the layers beyond an action add to a copy: each choice a user
 * layer (the profile, Your defaults or the library type's) gives that asks
 * for a pass under the plan, grouped by pass and by the layer it comes
 * from, with what the add's own layer writes to turn each off.  `resolved` is the plan's own choices, so none that doesn't act
 * under it appears.  A shipped value, which every task reads, and the
 * action's own choices, resolved at the add's layer, are none of them; but
 * an add's value that only repeats a user layer's beneath it is that
 * layer's, as a pass turned on again in an action's pane is.  The call
 * names no action, so an action's own choice that repeats a layer is that
 * layer's row too: a client that knows the action leaves it out.
 */
export const alsoOf = (
  resolved: Readonly<
    Record<
      string,
      | {
          readonly value?: unknown;
          readonly layer: string;
          readonly beneath?: { readonly value?: unknown; readonly layer: string };
        }
      | undefined
    >
  >,
): ReadonlyArray<Row> =>
  grouped(
    Object.entries(resolved).flatMap(([key, c]) => {
      if (c === undefined) return [];
      const b = c.beneath;
      const from = userLayers.includes(c.layer)
        ? c.layer
        : c.layer === "add" &&
            b !== undefined &&
            userLayers.includes(b.layer) &&
            sameValue(c.value, b.value)
          ? b.layer
          : undefined;
      const pass = from === undefined ? undefined : passOf(key, c.value);
      if (from === undefined || pass === undefined) return [];
      return [{ key, pass, from, off: offOf(key) }];
    }),
  );
