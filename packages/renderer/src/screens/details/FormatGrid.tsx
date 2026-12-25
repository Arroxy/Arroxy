// The picture's side of the formats picker, and the card every format is
// drawn as. The picture's formats are a grid, a row per height and a column
// per codec, split into SDR and HDR when the site offers both; a format that
// carries picture and sound together picks both. Every card says its size.
// The suggested pick, what the profile and the defaults give, keeps a dot,
// so a user who wanders off can find it again. What the site marks on a
// format (streamed, enhanced bitrate, damaged, watermarked, spatial audio,
// AI-upscaled) shows as words in its card, and a 360° picture in the
// picture's heading: words inside a control, as DESIGN.md's Components say.
// A format whose codec isn't known stands in a column headed by its file type.
import { SectionIcon } from "@/screens/choices/SectionIcon";
import { pictureSizeOf } from "@arroxy/client/formats";
import { PartTitle } from "./PartTitle";
import { Gauge } from "lucide-react";
import type { questionOf } from "@/view/task";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { columnOf, fileTypeWords, type Picks, pickFormat } from "@/view/formats";
import { marksWords, offeredWords } from "@/view/value";
import { sizeKnown } from "@/view/picker";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupCard } from "@/components/ui/radio-group";

type Question = NonNullable<ReturnType<typeof questionOf>>;
type Offer = NonNullable<Question["offer"]>;
type Format = Offer["formats"][number];
type Part = Offer["parts"][number];

export const kindOf = (parts: ReadonlyArray<Part>, f: Format) => {
  const kinds = new Set(f.carries.map((id) => parts.find((p) => p.id === id)?.kind));
  return kinds.has("picture") && kinds.has("sound")
    ? "both"
    : kinds.has("picture")
      ? "picture"
      : kinds.has("sound")
        ? "sound"
        : "other";
};

/** A format in a few words: its height and codec, or for sound its codec and bitrate, and what the site marks on it. */
export function useFormatLabel() {
  const x = useText();
  return (f: Format) => offeredWords(x, f);
}

/** Several formats in a few words each, as one list. */
export function useFormatsText() {
  const x = useText();
  const label = useFormatLabel();
  return (fs: ReadonlyArray<Format>) => x.lists({ type: "unit" }).format(fs.map(label));
}

/**
 * One format as a card that is a radio of its group: its main words, a
 * second line, and what the site marks on it, with the profile's pick
 * keeping a dot. Its tooltip names the format as the site does.
 */
export function FormatCard({
  f,
  main,
  sub,
  picked,
  suggested,
  more = [],
}: {
  f: Format;
  main: React.ReactNode;
  sub: React.ReactNode;
  picked: boolean;
  suggested: boolean;
  /** Words this card adds to the site's marks, such as Stable volume. */
  more?: ReadonlyArray<string>;
}) {
  const x = useText();
  // The offer's `aiUpscaled` isn't among what a pick keeps of a format, so only this card says it.
  const marks = [
    ...marksWords(x, f),
    ...(f.aiUpscaled ? [x.t("formats.aiUpscaled")] : []),
    ...more,
  ];
  return (
    <RadioGroupCard
      value={f.id}
      render={<Button size="block" variant="outline" />}
      title={x.joined([
        f.videoCodec ?? f.audioCodec,
        f.width && f.height ? `${f.width}×${f.height}` : undefined,
        f.bitrate ? x.t("code.format.kbps", { n: Math.round(f.bitrate / 1000) }) : undefined,
        f.hdr ? "HDR" : undefined,
        f.container,
        x.t("formats.id", { id: f.id }),
      ])}
      className={cn(
        "relative w-full min-w-20 flex-col items-start gap-0 rounded-lg px-2 py-1.5 text-start hover:border-primary/60 hover:bg-primary/5",
        picked && "border-primary bg-primary/10 ring-1 ring-primary",
        // Focus shows apart from the pick: an outline outside the card.
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
      )}
    >
      {suggested ? (
        <span
          className="absolute -end-1 -top-1 size-2.5 rounded-full border-2 border-background bg-primary"
          role="img"
          aria-label={x.t("formats.suggested")}
        />
      ) : null}
      <span className="flex items-center gap-1 text-sm font-medium">{main}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{sub}</span>
      {marks.length ? (
        <span className="text-xs text-muted-foreground">{x.joined(marks)}</span>
      ) : null}
    </RadioGroupCard>
  );
}

/** A format's size in words: exact, the site's estimate, or not known. */
export function useSizeOf() {
  const x = useText();
  return (f: Format) =>
    f.size
      ? x.bytes(f.size)
      : f.sizeApprox
        ? x.t("formats.sizeApprox", { size: x.bytes(f.sizeApprox) })
        : x.t("formats.sizeUnknown");
}

/**
 * The picture's formats (`of: "picture"`), or those that carry picture and
 * sound together (`of: "both"`), as a radio group showing `value`, the picks
 * as they stand; a pick changes them through `onPick`.
 */
export function PictureFormats({
  of,
  formats,
  parts,
  value,
  preselected,
  vr = false,
  lead,
  converted,
  onPick,
}: {
  of: "picture" | "both";
  formats: ReadonlyArray<Format>;
  parts: ReadonlyArray<Part>;
  value: Picks;
  /** The profile's pick, which keeps a dot. */
  preselected: Picks;
  /** The item is a 360° picture. */
  vr?: boolean | undefined;
  /** What opens the section in place of the codecs' hint, such as the codec's buttons. */
  lead?: React.ReactNode;
  /** Under Convert: the file each height gives, as the core plans it, in place of the site's streams. */
  converted?: ConvertedCards | undefined;
  onPick: (v: Picks) => void;
}) {
  const x = useText();
  const sizeOf = useSizeOf();
  const picked = (f: Format) => f.carries.every((id) => value[id] === f.id);
  const suggested = (f: Format) => f.carries.every((id) => preselected[id] === f.id);
  const pictures = formats.filter((f) => kindOf(parts, f) === "picture");
  const both = formats.filter((f) => kindOf(parts, f) === "both");
  // Each part's formats are one radio group: one Tab stop, the arrow keys move the pick.
  const group = (of: ReadonlyArray<Format>) => ({
    value: of.find(picked)?.id ?? null,
    onValueChange: (id: unknown) => {
      const f = of.find((g) => g.id === id);
      if (f) onPick(pickFormat(value, f, formats, preselected));
    },
  });
  const cell = (f: Format, main: string, sub: React.ReactNode) => (
    <FormatCard
      key={f.id}
      f={f}
      main={main}
      sub={sub}
      picked={picked(f)}
      suggested={suggested(f)}
    />
  );
  if (of === "picture" && converted !== undefined && converted.cards.length > 0)
    return (
      <ConvertedGrid
        converted={converted}
        formats={formats}
        value={value}
        preselected={preselected}
        vr={vr}
        lead={lead}
        onPick={onPick}
      />
    );
  return of === "picture" ? (
    <>
      {pictures.length ? (
        <PictureGrid
          formats={pictures}
          cell={cell}
          sizeOf={sizeOf}
          group={group(pictures)}
          vr={vr}
          lead={lead}
        />
      ) : null}
      {[...pictures, ...both].some((f) => f.segmented) ? (
        <p className="text-xs text-muted-foreground">{x.t("formats.segmentedHint")}</p>
      ) : null}
    </>
  ) : (
    <>
      {both.length ? (
        <div role="group" aria-label={x.t("formats.both")}>
          <h4 className="mb-1.5 text-xs font-semibold">
            <SectionIcon id="both" className="me-1.5 inline-block align-text-bottom" />
            {x.t("formats.both")}
          </h4>
          <RadioGroup
            {...group(both)}
            aria-label={x.t("formats.both")}
            className="flex w-auto flex-wrap gap-2"
          >
            {both
              .toSorted((a, b) => (pictureSizeOf(b) ?? 0) - (pictureSizeOf(a) ?? 0))
              .map((f) => (
                // The width of a Sound card, not the row's.
                <div key={f.id} className="w-36">
                  {cell(
                    f,
                    [
                      pictureSizeOf(f)
                        ? x.t("code.choice.height", { n: pictureSizeOf(f) })
                        : undefined,
                      columnOf(x.t, "video", f.videoCodec, f.container).name,
                    ]
                      .filter(Boolean)
                      .join(" "),
                    sizeOf(f),
                  )}
                </div>
              ))}
          </RadioGroup>
        </div>
      ) : null}
    </>
  );
}

/** The core's cards under Convert (`Planned.converted`). */
export type ConvertedCards = {
  readonly codec: string;
  readonly slow?: true;
  readonly cards: ReadonlyArray<{
    readonly height?: number;
    readonly hdr?: true;
    readonly codec?: string;
    readonly frameRate?: number;
    readonly source: string;
    readonly parts: ReadonlyArray<string>;
    readonly converts?: true;
    readonly size: { readonly bytes: number; readonly estimate?: true; readonly partial?: true };
  }>;
};

// Under Convert, the file the user gets: a row per height, a column for SDR
// and one for HDR where a card is HDR, each card its codec and the size the
// core plans, "~" where it converts, saying the stream it is made from: its
// frame rate where that comes down, else its codec.  A pick takes the card's source for the parts it names.
function ConvertedGrid({
  converted,
  formats,
  value,
  preselected,
  vr,
  lead,
  onPick,
}: {
  converted: ConvertedCards;
  formats: ReadonlyArray<Format>;
  value: Picks;
  preselected: Picks;
  vr: boolean;
  lead: React.ReactNode;
  onPick: (v: Picks) => void;
}) {
  const x = useText();
  const ranges = converted.cards.some((c) => c.hdr) ? [false, true] : [false];
  const heights = [...new Set(converted.cards.map((c) => c.height ?? 0))].sort((a, b) => b - a);
  const takes = (c: ConvertedCards["cards"][number], p: Picks) =>
    c.parts.every((part) => p[part] === c.source);
  const cardOf = (c: ConvertedCards["cards"][number]) => {
    const f = formats.find((g) => g.id === c.source);
    if (f === undefined) return null;
    const size = x.bytes(c.size.bytes);
    const codec = c.codec ?? converted.codec;
    const target = columnOf(x.t, "video", codec as never, undefined).name;
    const sized = c.converts ? x.t("formats.convertedSize", { size }) : size;
    const from = columnOf(x.t, "video", f.videoCodec, f.container).name;
    return (
      <FormatCard
        key={c.source}
        f={f}
        main={x.joined([target, sizeKnown(c.size) ? sized : x.t("formats.sizeUnknown")])}
        sub={x.joined(
          c.frameRate !== undefined && f.frameRate
            ? [
                x.t("code.choice.fps", { n: c.frameRate }),
                x.t("formats.convertedFrom", {
                  codec: x.joined([
                    f.videoCodec === codec ? undefined : from,
                    x.t("code.choice.fps", { n: Math.round(f.frameRate) }),
                  ]),
                }),
              ]
            : [
                f.frameRate && f.frameRate > 30
                  ? x.t("code.choice.fps", { n: f.frameRate })
                  : undefined,
                c.converts ? x.t("formats.convertedFrom", { codec: from }) : undefined,
              ],
        )}
        picked={takes(c, value)}
        suggested={takes(c, preselected)}
      />
    );
  };
  return (
    <div role="group" aria-label={x.t("formats.picture")}>
      <h4 className="mb-1.5 text-xs font-semibold">
        <PartTitle kind="picture" />
        {vr ? ` · ${x.t("formats.vr")}` : ""}
      </h4>
      {lead}
      <div className="overflow-x-auto">
        <RadioGroup
          value={converted.cards.find((c) => takes(c, value))?.source ?? null}
          onValueChange={(id: unknown) => {
            const c = converted.cards.find((k) => k.source === id);
            if (c) onPick({ ...value, ...Object.fromEntries(c.parts.map((p) => [p, c.source])) });
          }}
          aria-label={x.t("formats.picture")}
          render={<table />}
          className="table table-fixed border-separate border-spacing-1.5"
          style={{
            width: `min(100%, calc(${4 + 9.5 * ranges.length}rem * var(--words)))`,
            minWidth: `calc(${4 + 4 * ranges.length}rem * var(--words))`,
          }}
        >
          <colgroup>
            <col className="w-[calc(4rem*var(--words))]" />
          </colgroup>
          <thead>
            <tr>
              <td />
              {ranges.map((hdr) => (
                <th
                  key={String(hdr)}
                  scope="col"
                  className="ps-[9px] text-start text-xs font-medium text-muted-foreground"
                >
                  {hdr ? "HDR" : "SDR"}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {heights.map((h) => (
              <tr key={h}>
                <th
                  scope="row"
                  className="pe-1 text-start text-xs font-medium text-muted-foreground"
                >
                  {h ? x.t("code.choice.height", { n: h }) : x.t("formats.heightUnknown")}
                </th>
                {ranges.map((hdr) => {
                  const c = converted.cards.find(
                    (k) => (k.height ?? 0) === h && (k.hdr === true) === hdr,
                  );
                  return <td key={String(hdr)}>{c ? cardOf(c) : null}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </RadioGroup>
      </div>
    </div>
  );
}

// The picture's formats: a row per height, a column per codec, SDR and HDR
// side by side when both are offered. Frame rates above 30 show in the cell.
function PictureGrid({
  formats,
  cell,
  sizeOf,
  group,
  vr,
  lead,
}: {
  formats: ReadonlyArray<Format>;
  /** The item is a 360° picture. */
  vr: boolean;
  /** What opens it in place of the codecs' hint. */
  lead: React.ReactNode;
  cell: (f: Format, main: string, sub: React.ReactNode) => React.ReactNode;
  sizeOf: (f: Format) => string;
  /** The radio group's pick and its change. */
  group: Pick<React.ComponentProps<typeof RadioGroup>, "value" | "onValueChange">;
}) {
  const x = useText();
  const heights = [...new Set(formats.map((f) => pictureSizeOf(f) ?? 0))].sort((a, b) => b - a);
  const ranges = formats.some((f) => f.hdr) ? [false, true] : [false];
  const colOf = (f: Format) => columnOf(x.t, "video", f.videoCodec, f.container);
  const colsOf = (hdr: boolean) =>
    [...new Set(formats.filter((f) => !!f.hdr === hdr).map((f) => colOf(f).name))].sort(
      (a, b) =>
        colOf(formats.find((f) => colOf(f).name === a)!).place -
        colOf(formats.find((f) => colOf(f).name === b)!).place,
    );
  const columns = ranges.reduce((n, hdr) => n + colsOf(hdr).length, 0);
  return (
    <div role="group" aria-label={x.t("formats.picture")}>
      <h4 className="mb-1.5 text-xs font-semibold">
        <PartTitle kind="picture" />
        {vr ? ` · ${x.t("formats.vr")}` : ""}
      </h4>
      {lead ?? <p className="mb-1 text-xs text-muted-foreground">{x.t("formats.codecHint")}</p>}
      <div className="overflow-x-auto">
        <RadioGroup
          {...group}
          aria-label={x.t("formats.picture")}
          render={<table />}
          className="table table-fixed border-separate border-spacing-1.5"
          // Equal codec columns, each wide enough for a cell's words, never
          // wider than the pane; in a pane too narrow for them all, each
          // shrinks to what holds its longest word, such as WEBM, and the
          // grid scrolls rather than cut a word at the pane's edge.
          style={{
            width: `min(100%, calc(${4 + 9.5 * columns}rem * var(--words)))`,
            minWidth: `calc(${4 + 4 * columns}rem * var(--words))`,
          }}
        >
          <colgroup>
            <col className="w-[calc(4rem*var(--words))]" />
          </colgroup>
          <thead>
            {ranges.length > 1 ? (
              <tr>
                <td />
                {ranges.map((hdr) => (
                  <th
                    key={String(hdr)}
                    colSpan={colsOf(hdr).length}
                    className="ps-[9px] text-start text-xs font-medium text-muted-foreground"
                  >
                    {hdr ? "HDR" : "SDR"}
                  </th>
                ))}
              </tr>
            ) : null}
            <tr>
              <td />
              {ranges.flatMap((hdr) =>
                colsOf(hdr).map((c) => (
                  <th
                    key={`${hdr}${c}`}
                    scope="col"
                    title={
                      x.t(`codec.${colOf(formats.find((f) => colOf(f).name === c)!).code}`, {
                        defaultValue: "",
                      }) || undefined
                    }
                    // The cell's border and padding, so a codec's name starts where its cells' words do.
                    className="ps-[9px] text-start text-xs font-medium text-muted-foreground"
                  >
                    {c}
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody>
            {heights.map((h) => (
              <tr key={h}>
                <th
                  scope="row"
                  // On the line of its row's first cell's size, however many cells the row stacks.
                  className="pe-2 pt-[9px] text-start align-top text-xs font-medium text-muted-foreground tabular-nums"
                >
                  {h ? x.t("code.choice.height", { n: h }) : x.t("formats.heightUnknown")}
                </th>
                {ranges.flatMap((hdr) =>
                  colsOf(hdr).map((c) => {
                    // The site's best first: the offer lists it last (contract `Offer.formats`).
                    const here = formats
                      .filter(
                        (f) =>
                          (pictureSizeOf(f) ?? 0) === h && !!f.hdr === hdr && colOf(f).name === c,
                      )
                      .reverse();
                    return (
                      // A card keeps to its column: its words wrap rather than push into the next.
                      <td key={`${hdr}${c}`} className="align-top [&_button]:min-w-0">
                        <div className="flex flex-col gap-1.5">
                          {here.map((f) =>
                            cell(
                              f,
                              sizeOf(f),
                              <>
                                {f.frameRate && f.frameRate > 30 ? (
                                  // "60 fps" never breaks inside a card; in a narrow one it goes under its icon.
                                  <span className="me-1 inline-flex flex-wrap items-center gap-0.5">
                                    <Gauge className="size-3" aria-hidden />
                                    <span className="whitespace-nowrap">
                                      {x.t("code.choice.fps", { n: f.frameRate })}
                                    </span>
                                  </span>
                                ) : null}
                                {fileTypeWords(f.container)}
                              </>,
                            ),
                          )}
                        </div>
                      </td>
                    );
                  }),
                )}
              </tr>
            ))}
          </tbody>
        </RadioGroup>
      </div>
    </div>
  );
}
