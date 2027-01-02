// "Pick formats and files…": the picture's formats, the sound tracks and the
// subtitle tracks of one download, and what they come to (`pickedLine`, which
// the question's footer says). It holds no picks
// of its own: every tick and tile writes the question's answer, one value
// per choice (`onChoices`), and where the answer sets nothing it shows the
// core's plan of the answer as it stands, so it always shows what Download
// sends. Each section shows while its choice acts under that answer, as the
// question's prompts say.
//
// Sound: a menu of the item's sound tracks to tick, and one grid of the
// shown track's tiles, the first ticked; a pick of a tile gives every other
// ticked track what the core says it gives it (the same codec at the nearest
// bitrate). Exact formats, one per ticked track, decide which sound tracks
// the download gets. Subtitles: the item's own tracks, by people and
// automatic, each tick exactly that track, and where they go.
//
// The sections, and the part to download, stand side by side where they fit
// (`view/columns.ts`), in the person's order (`view/chooseOrder.ts`), which may
// put the download's choices between them: the question then draws the picker
// once for each run of them.
import { PartTitle } from "./PartTitle";
import { type ReactNode, useId, useRef, useState } from "react";
import { codeKey } from "@arroxy/client/text";
import { pictureSizeOf } from "@arroxy/client/formats";
import { ButtonsField } from "@/screens/choices/fields";
import { buttonWords } from "@/view/value";
import { ChevronDown } from "lucide-react";
import type { Profile } from "@/store";
import type { questionOf } from "@/view/task";
import { useText } from "@/i18n";
import {
  columnOf,
  exactOf,
  fileTypeWords,
  type Picks,
  picksOf,
  plannedPicks,
} from "@/view/formats";
import {
  isTwin,
  pickTile,
  placed,
  plannedSize,
  type Places,
  setStable,
  type SoundTile,
  soundOrder,
  soundTilesOf,
  subtitleTracksOf,
  tickedTracks,
  tickSound,
  tickTracks,
  tileOf,
  unusualSound,
  withSound,
} from "@/view/picker";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { FormatBlock } from "@/view/chooseOrder";
import { formatRoom } from "@/view/formatRoom";
import { type Block, columnGap, columnsOf, useRoom } from "@/view/columns";
import { switchesFor, whereOf, wheres } from "@/view/subtitlesWhere";
import {
  AllStreamed,
  FormatCard,
  MoreHint,
  PictureFormats,
  kindOf,
  pictureGrid,
  useSizeOf,
} from "./FormatGrid";
import { WhyPick } from "./WhyPick";

type Question = NonNullable<ReturnType<typeof questionOf>>;
type Prompt = Question["prompts"][number];
type ChoicePrompt = Extract<Prompt, { _tag: "choice" }>;
type Offer = NonNullable<Question["offer"]>;
type Format = Offer["formats"][number];
type Part = Offer["parts"][number];
type Planned = NonNullable<Question["plan"]>["planned"][number];
type Size = NonNullable<Planned["size"]>;

/** Above this many sound tracks, the language menu has a Find box; above this many subtitle tracks, the Subtitles section. */
const findSounds = 5;
const findSubtitles = 8;

/**
 * Video codec as buttons, then the box that converts to it, or down to the
 * frame-rate cap, where the site doesn't serve it (shown while the core
 * plans Convert under that codec or cap), and what the file will be.
 * `slow`: the core says no graphics card here makes it.
 */
function CodecButtons({
  value,
  convert,
  convertActs,
  frameRate,
  slow,
  set,
}: NonNullable<Parameters<typeof FormatsPicker>[0]["codec"]> & { readonly slow: boolean }) {
  const x = useText();
  const codec = value ?? "any";
  const words = buttonWords(x, "quality.codec", codec);
  const named = buttonWords(x, "quality.codec", codec).short;
  const boxId = useId();
  const on = convertActs && convert === true;
  const cap = typeof frameRate === "number" ? frameRate : undefined;
  // Best and VP9 name no codec to convert to, so there the box is the cap's.
  const makes = cap === undefined ? "codec" : codec === "any" || codec === "vp9" ? "rate" : "both";
  const said = { codec: named, fps: cap ?? 0, makes };
  return (
    <div className="mt-1 flex max-w-[calc(22rem*var(--words))] flex-col gap-1.5">
      <ButtonsField
        choice="quality.codec"
        label={x.t(codeKey("value", "ChoiceKey.quality.codec"))}
        describedBy={`${boxId}-said`}
        values={["any", "av1", "vp9", "h264", "h265"]}
        picked={codec}
        set={(v) => v !== undefined && set({ "quality.codec": v })}
      />
      {convertActs ? (
        <span className="flex items-center gap-2 text-sm">
          <Checkbox
            id={boxId}
            checked={on}
            onCheckedChange={(c) => set({ "convert.missing": c === true })}
          />
          <Label htmlFor={boxId}>{x.t("picker.convert.box", said)}</Label>
        </span>
      ) : null}
      <p id={`${boxId}-said`} className="text-xs text-muted-foreground">
        {words.hint}{" "}
        {codec === "any" && !convertActs
          ? x.t("picker.convert.best")
          : x.t(on ? "picker.convert.on" : "picker.convert.off", said)}
        {on && slow ? ` ${x.t("picker.convert.slow")}` : ""}
      </p>
    </div>
  );
}

/** The formats picker's props: the question's formats prompt and offer, and the answer as it stands. */
export type FormatsPickerProps = {
  /** The formats prompt, whose options hold each sound track's tiles. */
  p: ChoicePrompt;
  /** The exact subtitle tracks' prompt, whose options list the tracks; absent, no Subtitles section. */
  tracks: ChoicePrompt | undefined;
  offer: Pick<Offer, "formats" | "parts" | "vr">;
  /** The question's planned view: why the core picks what it picks. */
  planned: Planned | undefined;
  profile: Profile | undefined;
  /** The profile's pick per part, which keeps the dot. */
  dots: Picks;
  /** The core's plan of the answer as it stands, or the last one while the next is on its way: its picks, once it said. */
  drafted: Pick<Planned, "picks" | "converted"> | undefined;
  /** The core's size for the answer as it stands: none while its plan is on its way or failed, so the line never pairs the words of one answer with the size of another. */
  size: Size | undefined;
  /** The answer's value of a choice: its pick, else what the core preselected. */
  value: (choice: string) => unknown;
  /** The answer's pick of a choice, unset while it is left as composed. */
  slot: (choice: string) => unknown;
  /** Whether a choice acts under the answer as it stands. */
  acts: (choice: string) => boolean;
  /** Writes picks into the answer in one go; `undefined` leaves a choice as composed. */
  onChoices: (c: Readonly<Record<string, unknown>>) => void;
  /**
   * Video codec and Convert, which end the Picture section: each one's
   * value as the download's choices resolve it, whether the core plans
   * Convert under that codec or the frame-rate cap, that cap, and their write (the answer where the question
   * asks them, the download's own layer otherwise).
   */
  codec?: {
    readonly value: unknown;
    readonly convert: unknown;
    readonly convertActs: boolean;
    readonly frameRate: unknown;
    readonly set: (c: Readonly<Record<string, unknown>>) => void;
  };
  /** What the download makes, and its change: the switch over the sections between a video and its sound alone. */
  kind?: { readonly value: unknown; readonly set: (v: unknown) => void } | undefined;
  /** The part to download, where the question asks it: the picker gives it its place among the sections. */
  part?: ReactNode;
};

/**
 * The picker's answer as it stands, as the core plans it: the formats it sends
 * per part, which sections show, and the words that say what Download makes.
 */
function answerOf(
  x: ReturnType<typeof useText>,
  { p, tracks, offer, planned, drafted, value, slot, acts }: FormatsPickerProps,
) {
  const { formats, parts } = offer;
  const byId = (id: string | undefined) => formats.find((f) => f.id === id);
  const sounds = soundOrder(
    parts.filter((q) => q.kind === "sound"),
    x.lang,
  );
  const soundIds: ReadonlyArray<string> = sounds.map((q) => q.id);
  const pictures = formats.filter((f) => {
    const k = kindOf(parts, f);
    return k === "picture" || k === "both";
  });
  const tiles = soundTilesOf(p.options);
  const showPicture = acts("quality.height") && pictures.length > 0;
  const showSound = acts("soundTracks") && sounds.length > 0;

  // ---- What the answer sends now: its exact formats where it names them,
  // the sound tracks' and the picture's each, else the core's plan of it.
  const planPicks = plannedPicks(drafted?.picks ?? planned?.picks ?? []);
  const exact = slot("quality.formats") === undefined ? {} : picksOf(slot("quality.formats"));
  const split = (ps: Picks) => {
    const sound = Object.entries(ps).filter(([k]) => soundIds.includes(k));
    const other = Object.entries(ps).filter(([k]) => !soundIds.includes(k));
    return { sound: Object.fromEntries(sound), other: Object.fromEntries(other) };
  };
  const e = split(exact);
  const pl = split(planPicks);
  const sound: Picks = Object.keys(e.sound).length ? e.sound : pl.sound;
  const now: Picks = { ...(Object.keys(e.other).length ? e.other : pl.other), ...sound };
  const ticked = sounds.filter((q) => sound[q.id] !== undefined);
  const shown = ticked[0];
  const shownFormat = shown && byId(sound[shown.id]);
  const stable = shown !== undefined && isTwin(tiles, shown.id, sound[shown.id]);
  // ---- Subtitles: the item's own tracks, a machine translation never.
  const subtitles = subtitlesOf({ tracks, planned, drafted, value, slot, acts });
  const { places, ticked: subsTicked } = subtitles;
  const subsFormat = String(value("subtitles.format") ?? "srt").toUpperCase();

  // ---- What Download makes, as the core plans the answer.
  const picture = showPicture ? byId(now["picture"]) : undefined;
  const codecName = (kind: "video" | "audio", f: Format | undefined) =>
    columnOf(x.t, kind, kind === "video" ? f?.videoCodec : f?.audioCodec, f?.container).name;
  const where = x.lists().format(
    [
      places.inside?.on ? x.t("picker.picked.inside") : undefined,
      acts("subtitles.format")
        ? x.t("picker.picked.asFiles", {
            format: subsFormat,
            folder: places.files?.on && value("subtitles.place") === "folder" ? "yes" : "no",
          })
        : (places.text?.on || places.files?.on) && !places.inside?.on
          ? x.t("picker.picked.inTranscripts")
          : undefined,
    ].filter((w): w is string => w !== undefined),
  );
  const said = [
    picture
      ? [
          pictureSizeOf(picture)
            ? x.t("code.choice.height", { n: pictureSizeOf(picture) })
            : undefined,
          codecName("video", picture),
        ]
          .filter(Boolean)
          .join(" ")
      : undefined,
    showSound
      ? ticked.length
        ? x.t("picker.picked.sound", {
            count: ticked.length,
            codec: codecName("audio", shownFormat),
            stable: stable ? "yes" : "no",
          })
        : x.t("picker.picked.noSound")
      : undefined,
    subsTicked.length && placed(places)
      ? x.t("picker.picked.subtitles", { count: subsTicked.length, where })
      : undefined,
  ].filter((w): w is string => w !== undefined);
  return {
    formats,
    parts,
    byId,
    pictures,
    sounds,
    soundIds,
    tiles,
    showPicture,
    showSound,
    e,
    now,
    sound,
    ticked,
    shown,
    shownFormat,
    stable,
    subtitles,
    said,
  };
}

/**
 * What Download makes with the picker's answer as it stands, in one line, such
 * as "1080p VP9, 1 sound track (Opus) · 57 kB", with the size once the core
 * has it, for the question's footer to say; none where the site offers nothing to
 * pick from, as a file served whole, which Download makes all the same.
 */
export function pickedLine(
  x: ReturnType<typeof useText>,
  props: FormatsPickerProps,
): string | undefined {
  const { said, pictures, sounds } = answerOf(x, props);
  if (said.length === 0 && pictures.length + sounds.length === 0 && !props.tracks) return undefined;
  return said.length
    ? x.t("picker.picked.line", {
        what: x.joined(said, ", "),
        size: props.size === undefined ? "" : plannedSize(x, props.size),
        sized: props.size === undefined ? "no" : "yes",
      })
    : x.t("picker.picked.nothing");
}

/**
 * The blocks the picker draws here, each with the room it takes, as Arroxy
 * orders them: from what the site offers, so a pick never moves one.
 * `whole`: the profile's pick is a file with picture and sound together, which
 * then comes first, so the pick is in sight as the pane opens: a site may have
 * the best file whole and its picture alone only in a small size.
 */
export function formatsIn(
  x: ReturnType<typeof useText>,
  props: FormatsPickerProps,
): { readonly blocks: ReadonlyArray<Block<FormatBlock>>; readonly whole: boolean } {
  const { formats, parts, byId, sounds, tiles, showPicture, showSound, subtitles } = answerOf(
    x,
    props,
  );
  const picture = formats.filter((f) => kindOf(parts, f) === "picture");
  const both = formats.filter((f) => kindOf(parts, f) === "both");
  const suggested = byId(props.dots["picture"]);
  return {
    blocks: formatRoom({
      picture: showPicture && picture.length > 0 ? pictureGrid(picture) : undefined,
      sound: showSound
        ? Math.max(0, ...sounds.map((q) => tiles.filter((t) => t.part === q.id).length))
        : undefined,
      together: showPicture && both.length > 0 ? both.length : undefined,
      subtitles: subtitles.shown ? subtitles.tracks.length : undefined,
      part: props.part !== undefined,
    }),
    whole: suggested !== undefined && kindOf(parts, suggested) === "both",
  };
}

/**
 * What stands over the formats, and over the choices among them: the switch
 * between a video and its sound alone, and why the core picked what it picked.
 */
export function FormatsHead({ kind, offer, planned, profile }: FormatsPickerProps) {
  const x = useText();
  const has = (k: string) => offer.parts.some((q) => q.kind === k);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="sr-only">{x.t("question.formats")}</h3>
      {kind && has("picture") && has("sound") ? (
        <ButtonsField
          choice="kind"
          label={x.t(codeKey("value", "ChoiceKey.kind"))}
          describedBy=""
          // Any other kind the download makes stands first, so the one in force is always in sight.
          values={[
            ...(kind.value === "video" || kind.value === "audio" || kind.value === undefined
              ? []
              : [kind.value]),
            "video",
            "audio",
          ]}
          picked={kind.value}
          set={(v) => v !== undefined && kind.set(v)}
        />
      ) : null}
      <WhyPick
        picks={planned?.picks ?? []}
        formats={offer.formats}
        choices={planned?.choices ?? {}}
        profile={profile}
        sample={planned?.offer === "sample"}
        note={x.t("question.formatsWhy")}
      />
    </div>
  );
}

/** `blocks`: those of `formatsIn` to draw here, in order. */
export function FormatsPicker({
  blocks,
  ...props
}: FormatsPickerProps & { readonly blocks: ReadonlyArray<Block<FormatBlock>> }) {
  const { offer, planned, dots, drafted, value, acts, onChoices, codec, part } = props;
  const x = useText();
  const sizeOf = useSizeOf();
  const nameOf = (language: string | undefined) =>
    language === undefined ? x.t("picker.unknownLanguage") : x.name.language(language);
  const {
    formats,
    parts,
    byId,
    sounds,
    soundIds,
    tiles,
    showPicture,
    showSound,
    e,
    now,
    sound,
    ticked,
    shown,
    stable,
    subtitles,
  } = answerOf(x, props);
  // Every pick rewrites the exact formats whole: the picture's and one per
  // ticked sound track, each only while its section shows.
  const write = (next: Picks) => {
    const sent = Object.fromEntries(
      Object.entries(next).filter(([k]) => (soundIds.includes(k) ? showSound : showPicture)),
    );
    const v = exactOf(sent, formats);
    onChoices({ "quality.formats": v.length ? v : undefined });
  };
  const carries = (id: string) => byId(id)?.carries;
  const writeSound = (next: Readonly<Record<string, string>>) =>
    write(withSound(now, next, soundIds, carries, dots));

  // A picture's pick sends the sound tracks' exact formats only where they
  // already are, or where its format carries sound too: the plan's sound is
  // no pick of the person's.
  const picturePart = (of: "picture" | "both") => (
    <PictureFormats
      of={of}
      formats={formats}
      parts={parts}
      value={now}
      preselected={dots}
      vr={offer.vr === true}
      codecs={
        of === "picture" && codec ? (
          <CodecButtons {...codec} slow={(drafted ?? planned)?.converted?.slow === true} />
        ) : undefined
      }
      converted={
        of === "picture" && codec?.convertActs && codec.convert === true
          ? (drafted?.converted ?? planned?.converted)
          : undefined
      }
      onPick={(next) =>
        write(
          Object.fromEntries(
            Object.entries(next).filter(
              ([k, id]) =>
                !soundIds.includes(k) ||
                Object.keys(e.sound).length > 0 ||
                (carries(id)?.length ?? 1) > 1,
            ),
          ),
        )
      }
    />
  );

  const at = useRef<HTMLDivElement>(null);
  const rows = columnsOf(blocks, useRoom(at));
  const draw: { readonly [S in FormatBlock]: () => ReactNode } = {
    picture: () => picturePart("picture"),
    together: () => picturePart("both"),
    sound: () => (
      <SoundSection
        sounds={sounds}
        ticked={ticked.map((q) => q.id)}
        sound={sound}
        tiles={tiles}
        dots={dots}
        stable={stable}
        byId={byId}
        nameOf={nameOf}
        sizeOf={sizeOf}
        onTick={(part, on) => writeSound(tickSound(sound, part, on, tiles, shown?.id))}
        onTile={(t) => writeSound(pickTile(sound, t, stable))}
        onStable={(on) => writeSound(setStable(sound, tiles, on))}
        withPicture={
          showPicture &&
          shown !== undefined &&
          now["picture"] !== undefined &&
          sound[shown.id] === now["picture"]
        }
      />
    ),
    subtitles: () => (
      <SubtitlesOf
        subtitles={subtitles}
        nameOf={nameOf}
        value={value}
        acts={acts}
        onChoices={onChoices}
      />
    ),
    part: () => part,
  };

  return (
    <div ref={at} className="flex flex-col gap-5">
      {/* Keyed by place: a section keeps its column as the picks change, and only a new width moves it. */}
      {rows.map((row, i) => (
        <div key={i} className="flex items-start" style={{ gap: `${columnGap}rem` }}>
          {row.map((c, j) => (
            <div
              key={j}
              className={cn(
                "flex min-w-0 flex-col gap-5",
                j === row.length - 1 ? "flex-1" : "shrink-0",
              )}
              style={
                j === row.length - 1 ? undefined : { width: `calc(${c.width}rem * var(--words))` }
              }
            >
              {c.ids.map((k) => (
                <div key={k} className="min-w-0">
                  {draw[k]()}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const kbps = (f: Format | undefined) =>
  f === undefined ? 0 : Math.round((f.audioBitrate ?? f.bitrate ?? 0) / 1000);

/** A sound track's tags, as the site marks it. */
function useTags() {
  const x = useText();
  return (q: Part) =>
    [
      q.original ? x.t("picker.original") : undefined,
      q.aiDubbed ? x.t("formats.aiDubbed") : undefined,
      q.audioDescription ? x.t("formats.audioDescription") : undefined,
    ].filter((t): t is string => t !== undefined);
}

// The Sound section: the language menu, the shown track's grid, what the
// other ticked tracks get, and Stable volume.
type SubtitlesProps = {
  /** The exact subtitle tracks' prompt, whose options list the tracks. */
  tracks: ChoicePrompt | undefined;
  planned: Planned | undefined;
  drafted: Pick<Planned, "picks"> | undefined;
  value: (choice: string) => unknown;
  slot: (choice: string) => unknown;
  acts: (choice: string) => boolean;
};

/**
 * The Subtitles section's state under the answer as it stands: the tracks,
 * where they may go, whether the section shows, and the tracks ticked.
 */
const subtitlesOf = ({ tracks, planned, drafted, value, slot, acts }: SubtitlesProps) => {
  const places: Places = {
    inside: acts("embed.subtitles") ? { on: value("embed.subtitles") === true } : undefined,
    files: acts("extras.subtitles") ? { on: value("extras.subtitles") === true } : undefined,
    text: acts("extras.subtitleText") ? { on: value("extras.subtitleText") === true } : undefined,
  };
  const shown =
    tracks !== undefined &&
    ["embed.subtitles", "extras.subtitles", "subtitles.languages", "subtitles.tracks"].some(acts);
  const plannedSubs = (drafted?.picks ?? planned?.picks ?? []).flatMap((k) =>
    k.kind === "subtitle" ? [k.part] : [],
  );
  const picked = slot("subtitles.tracks") as ReadonlyArray<string> | undefined;
  return {
    tracks: subtitleTracksOf(tracks?.options),
    places,
    shown,
    ticked: shown ? tickedTracks(picked, plannedSubs, places) : [],
  };
};

/** The Subtitles section over `subtitlesOf`'s state, writing ticks and places into the answer. */
function SubtitlesOf({
  subtitles,
  nameOf,
  value,
  acts,
  onChoices,
}: {
  subtitles: ReturnType<typeof subtitlesOf>;
  nameOf: (language: string | undefined) => string;
  value: (choice: string) => unknown;
  acts: (choice: string) => boolean;
  onChoices: (c: Readonly<Record<string, unknown>>) => void;
}) {
  const { places } = subtitles;
  return (
    <SubtitlesSection
      tracks={subtitles.tracks}
      ticked={subtitles.ticked}
      places={places}
      nameOf={nameOf}
      place={
        acts("subtitles.place") && places.files?.on === true ? value("subtitles.place") : undefined
      }
      format={acts("subtitles.format") ? value("subtitles.format") : undefined}
      onTick={(next) => onChoices(tickTracks(next, places))}
      onChoices={onChoices}
    />
  );
}

/**
 * A question that asks the exact subtitle tracks without the formats, as
 * Pick the subtitles again does: the formats picker's Subtitles section
 * alone, its tracks named and grouped as there.
 */
export function TracksPicker({
  onChoices,
  ...props
}: SubtitlesProps & { onChoices: (c: Readonly<Record<string, unknown>>) => void }) {
  const x = useText();
  const nameOf = (language: string | undefined) =>
    language === undefined ? x.t("picker.unknownLanguage") : x.name.language(language);
  return (
    <SubtitlesOf
      subtitles={subtitlesOf(props)}
      nameOf={nameOf}
      value={props.value}
      acts={props.acts}
      onChoices={onChoices}
    />
  );
}

function SoundSection({
  sounds,
  ticked,
  sound,
  tiles,
  dots,
  stable,
  byId,
  nameOf,
  sizeOf,
  onTick,
  onTile,
  onStable,
  withPicture,
}: {
  /** The item's sound tracks, in the menu's order. */
  sounds: ReadonlyArray<Part>;
  ticked: ReadonlyArray<string>;
  sound: Picks;
  tiles: ReadonlyArray<SoundTile>;
  dots: Picks;
  stable: boolean;
  byId: (id: string | undefined) => Format | undefined;
  nameOf: (language: string | undefined) => string;
  sizeOf: (f: Format) => string;
  onTick: (part: string, on: boolean) => void;
  onTile: (t: SoundTile) => void;
  onStable: (on: boolean) => void;
  /** The shown track comes in the picture's own file, so it has no sound-only format to pick. */
  withPicture: boolean;
}) {
  const x = useText();
  const tagsOf = useTags();
  const [find, setFind] = useState("");
  const shown = sounds.find((q) => q.id === ticked[0]);
  const mine = shown === undefined ? [] : tiles.filter((t) => t.part === shown.id);
  const picked = shown && tileOf(tiles, shown.id, sound[shown.id]);
  const dot = shown && tileOf(tiles, shown.id, dots[shown.id]);
  // What a tile shows: its twin while Stable volume is on, where it has one.
  const shownOf = (t: SoundTile) => byId(stable && t.twin !== undefined ? t.twin : t.format);
  const colOf = (t: SoundTile) => {
    const f = byId(t.format);
    return columnOf(x.t, "audio", f?.audioCodec, f?.container);
  };
  const cols = [...new Set(mine.map((t) => colOf(t).name))].sort(
    (a, b) =>
      colOf(mine.find((t) => colOf(t).name === a)!).place -
      colOf(mine.find((t) => colOf(t).name === b)!).place,
  );
  const twins = mine.some((t) => t.twin !== undefined);
  const allStreamed = mine.length > 1 && mine.every((t) => shownOf(t)?.segmented);
  const head = (q: Part) => x.joined([nameOf(q.language), ...tagsOf(q)]);
  const trigger = shown
    ? ticked.length > 1
      ? x.t("picker.sound.more", { head: head(shown), count: ticked.length - 1 })
      : head(shown)
    : x.t("picker.sound.none");
  const options = sounds.filter((q) =>
    `${nameOf(q.language)} ${q.language ?? ""}`.toLowerCase().includes(find.toLowerCase()),
  );
  const ref = picked ?? mine[0];
  const shownCodec = ref === undefined ? undefined : colOf(ref).name;
  const others = sounds
    .filter((q) => q !== shown && ticked.includes(q.id))
    .map((q) => {
      const f = byId(sound[q.id]);
      const col = columnOf(x.t, "audio", f?.audioCodec, f?.container).name;
      return [nameOf(q.language), col === shownCodec ? undefined : col, kbps(f) || undefined]
        .filter((w) => w !== undefined)
        .join(" ");
    });
  const unusualWords = (f: Format) => {
    const u = unusualSound(f);
    return [
      u.channels === "mono"
        ? x.t("picker.mono")
        : u.channels === "surround"
          ? "5.1"
          : u.channels !== undefined
            ? x.t("formats.channels", { n: u.channels })
            : undefined,
      u.kHz !== undefined ? x.t("picker.kHz", { n: x.number(u.kHz) }) : undefined,
    ].filter((w): w is string => w !== undefined);
  };
  return (
    <div role="group" aria-label={x.t("formats.sound")} className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h4 className="text-xs font-semibold">
          <PartTitle kind="sound" />
        </h4>
        {sounds.length > 1 ? (
          <span className="text-xs text-muted-foreground">
            {x.t("picker.sound.languages", { count: sounds.length })}
          </span>
        ) : null}
      </div>
      {sounds.length > 1 ? (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full max-w-[calc(18rem*var(--words))] min-w-0 justify-between"
              />
            }
          >
            <span className="sr-only">{x.t("picker.sound.menu")}: </span>
            <span className="truncate">{trigger}</span>
            <ChevronDown aria-hidden />
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] gap-1 p-1.5">
            {sounds.length > findSounds ? (
              <Input
                type="search"
                placeholder={x.t("picker.find")}
                aria-label={x.t("picker.find")}
                className="h-8"
                value={find}
                onChange={(ev) => setFind(ev.target.value)}
              />
            ) : null}
            <div
              role="group"
              aria-label={x.t("picker.sound.menu")}
              className="flex max-h-64 flex-col overflow-auto"
            >
              {options.map((q) => {
                const on = ticked.includes(q.id);
                // The last one ticked stays: the download takes some sound.
                const last = on && ticked.length === 1;
                return (
                  <Label
                    row
                    key={q.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted has-disabled:cursor-default"
                  >
                    <Checkbox
                      checked={on}
                      disabled={last}
                      onCheckedChange={(v) => onTick(q.id, v === true)}
                    />
                    <span className="flex-1">{nameOf(q.language)}</span>
                    {tagsOf(q).map((t) => (
                      <span
                        key={t}
                        className="rounded-full border px-1.5 text-2xs text-muted-foreground"
                      >
                        {t}
                      </span>
                    ))}
                  </Label>
                );
              })}
            </div>
            <p className="px-2 py-1 text-xs text-muted-foreground">{x.t("picker.sound.several")}</p>
          </PopoverContent>
        </Popover>
      ) : null}
      {shown && mine.length ? (
        <>
          <RadioGroup
            aria-label={x.t("formats.sound")}
            value={picked ? (shownOf(picked)?.id ?? null) : null}
            onValueChange={(id: unknown) => {
              const t = mine.find((m) => shownOf(m)?.id === id);
              if (t) onTile(t);
            }}
            className="flex w-auto flex-wrap gap-1.5"
          >
            {cols.map((c) => (
              <div key={c} className="flex w-[calc(6rem*var(--words))] flex-col gap-1.5">
                <span className="ps-[9px] text-xs text-muted-foreground">{c}</span>
                {mine
                  .filter((t) => colOf(t).name === c)
                  .toSorted((a, b) => kbps(byId(b.format)) - kbps(byId(a.format)))
                  .flatMap((t) => {
                    const f = shownOf(t);
                    if (f === undefined) return [];
                    return [
                      <FormatCard
                        key={t.format}
                        f={f}
                        main={
                          kbps(f)
                            ? x.t("code.format.kbps", { n: kbps(f) })
                            : (fileTypeWords(f.container) ?? f.id)
                        }
                        sub={x.joined([...unusualWords(f), sizeOf(f)])}
                        said={allStreamed}
                        picked={t === picked}
                        suggested={t === dot}
                        // A levelled copy with no plain twin says so itself.
                        more={t.twin === undefined && f.drc ? [x.t("picker.stable.name")] : []}
                      />,
                    ];
                  })}
              </div>
            ))}
          </RadioGroup>
          {allStreamed ? <AllStreamed /> : null}
          {others.length ? (
            <p className="text-xs text-muted-foreground">
              {x.t("picker.sound.others", {
                shown: nameOf(shown.language),
                others: x.lists({ type: "unit" }).format(others),
              })}
            </p>
          ) : null}
          {twins ? (
            <div className="flex items-center gap-1">
              <Label row className="flex items-center gap-2 text-sm">
                <Switch checked={stable} onCheckedChange={(v) => onStable(v === true)} />
                {x.t("picker.stable.name")}
              </Label>
              <MoreHint text={x.t("picker.stable.hint")} />
            </div>
          ) : null}
        </>
      ) : shown === undefined ? (
        <p className="text-sm text-muted-foreground">{x.t("picker.sound.noneHint")}</p>
      ) : withPicture ? (
        <p className="text-sm text-muted-foreground">{x.t("picker.sound.withPicture")}</p>
      ) : null}
    </div>
  );
}

// The Subtitles section: the item's tracks to tick, by people and
// automatic, and where the ticked ones go.
function SubtitlesSection({
  tracks,
  ticked,
  places,
  nameOf,
  place,
  format,
  onTick,
  onChoices,
}: {
  tracks: ReturnType<typeof subtitleTracksOf>;
  ticked: ReadonlyArray<string>;
  places: Places;
  nameOf: (language: string | undefined) => string;
  /** Where subtitles that aren't inside the video go, while that acts. */
  place: unknown;
  /** The subtitle files' format, while that acts. */
  format: unknown;
  onTick: (next: ReadonlyArray<string>) => void;
  onChoices: (c: Readonly<Record<string, unknown>>) => void;
}) {
  const x = useText();
  const [find, setFind] = useState("");
  const match = (t: (typeof tracks)[number]) =>
    `${nameOf(t.language)} ${t.language ?? ""}`.toLowerCase().includes(find.toLowerCase());
  const people = tracks.filter((t) => !t.automatic);
  const automatic = tracks.filter((t) => t.automatic);
  const choosable = places.inside !== undefined || places.files !== undefined;
  // Each column holds the longest name on one line, a Chinese or Japanese character counted as two.
  const widest = Math.max(
    0,
    ...tracks.map((t) => [...nameOf(t.language)].reduce((n, c) => n + (c > "\u2e7f" ? 2 : 1), 0)),
  );
  const row = (t: (typeof tracks)[number]) => (
    <Label
      row
      key={t.part}
      className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted"
    >
      <Checkbox
        checked={ticked.includes(t.part)}
        onCheckedChange={(v) =>
          onTick(v === true ? [...ticked, t.part] : ticked.filter((p) => p !== t.part))
        }
      />
      <span className="min-w-0">{nameOf(t.language)}</span>
      {/* The heading over them says it to the eye; a language can stand under both. */}
      {t.automatic ? <span className="sr-only">{x.t("picker.subtitles.automaticTag")}</span> : null}
    </Label>
  );
  const group = (heading: string, of: typeof tracks) =>
    of.some(match) ? (
      <div className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">{heading}</span>
        <div
          role="group"
          aria-label={heading}
          className="grid gap-x-1 text-sm"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, calc(${widest}ch + 2.4rem)), 1fr))`,
          }}
        >
          {of.filter(match).map(row)}
        </div>
      </div>
    ) : null;
  const segmented = (
    label: string,
    current: unknown,
    options: ReadonlyArray<readonly [string, string]>,
    set: (v: string) => void,
  ) => (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <ToggleGroup
        value={typeof current === "string" ? [current] : []}
        onValueChange={(v) => v[0] && set(v[0])}
        size="sm"
        variant="outline"
        aria-label={label}
      >
        {options.map(([v, words]) => (
          <ToggleGroupItem key={v} value={v}>
            {words}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
  const box = (label: string, on: boolean, locked: boolean, set: (v: boolean) => void) => (
    <Label row className="flex items-center gap-2 text-sm">
      <Checkbox
        checked={on}
        // While tracks are ticked, the last place that is on stays: they go somewhere.
        disabled={locked}
        onCheckedChange={(v) => set(v === true)}
      />
      {label}
    </Label>
  );
  return (
    // Named apart from the download's choices' Subtitles group, so each landmark has its own name.
    <section aria-label={x.t("picker.subtitles.region")} className="flex flex-col gap-2">
      <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
        <h4 className="text-xs font-semibold">
          <PartTitle kind="subtitle" />{" "}
          <span className="font-normal text-muted-foreground">
            ·{" "}
            {ticked.length
              ? x.t("picker.subtitles.picked", { count: ticked.length })
              : x.t("picker.subtitles.off")}
          </span>
        </h4>
        {/* Subtitles only takes some track: there, None would do nothing. */}
        {ticked.length && choosable ? (
          <Button variant="outline" size="xs" onClick={() => onTick([])}>
            {x.t("picker.subtitles.none")}
          </Button>
        ) : null}
        {tracks.length > findSubtitles ? (
          <Input
            type="search"
            placeholder={x.t("picker.find")}
            aria-label={x.t("picker.subtitles.find")}
            className="ms-auto h-7 w-[calc(11rem*var(--words))] max-w-full"
            value={find}
            onChange={(ev) => setFind(ev.target.value)}
          />
        ) : null}
      </div>
      {tracks.length ? (
        <>
          {group(x.t("picker.subtitles.people", { count: people.length }), people)}
          {group(x.t("picker.subtitles.automatic", { count: automatic.length }), automatic)}
          {ticked.length && places.inside && places.files ? (
            segmented(
              x.t("choices.whereSubtitlesGo"),
              whereOf(places.files.on, places.inside.on, places.text?.on === true),
              wheres
                .filter((w) => w !== "transcripts" || places.text !== undefined)
                .map((w) => [w, x.t(codeKey("value", `SubtitlesWhere.${w}`))]),
              (v) => onChoices(switchesFor(v)),
            )
          ) : ticked.length && choosable && !(places.text && !places.inside) ? (
            <div
              role="group"
              aria-label={x.t("picker.subtitles.put")}
              className="flex flex-wrap items-center gap-x-4 gap-y-2"
            >
              <span className="text-xs text-muted-foreground">{x.t("picker.subtitles.put")}</span>
              {places.inside
                ? box(
                    x.t("picker.subtitles.inside"),
                    places.inside.on,
                    places.inside.on && places.files?.on !== true,
                    (v) => onChoices({ "embed.subtitles": v }),
                  )
                : null}
              {places.files
                ? box(
                    x.t("picker.subtitles.files"),
                    places.files.on,
                    places.files.on && places.inside?.on !== true,
                    (v) => onChoices({ "extras.subtitles": v }),
                  )
                : null}
            </div>
          ) : null}
          {ticked.length && place !== undefined
            ? segmented(
                x.t("picker.subtitles.where"),
                place,
                [
                  ["beside", x.t("picker.subtitles.beside")],
                  ["folder", x.t("picker.subtitles.folder")],
                ],
                (v) => onChoices({ "subtitles.place": v }),
              )
            : null}
          {ticked.length && format !== undefined
            ? segmented(
                x.t("picker.subtitles.as"),
                format,
                [
                  ["srt", "SRT"],
                  ["vtt", "VTT"],
                  ["ass", "ASS"],
                  ["lrc", "LRC"],
                ],
                (v) => onChoices({ "subtitles.format": v }),
              )
            : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{x.t("picker.subtitles.noneHere")}</p>
      )}
    </section>
  );
}
