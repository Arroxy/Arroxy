// The words on the picture: how they look, when they come and what stands under
// them are the person's picks, seen on the picture as each is made.
import { type ReactNode, useSyncExternalStore } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import { languageName } from "@/view/language";
import { useLines } from "./FilePlayer";
import { type Look, look, putShift, SIZES, useShift } from "./places";
import { LANDS_MS, type Line, lineAt } from "./player";
import { type Kept, type Played, usePlayed } from "./room";

/** How much one press moves them, in ms. */
const STEP_MS = 100;

/** The file's other texts, one to a language, that can stand under the words on the picture. */
const othersOf = ({ file, shown }: Played): ReadonlyArray<Kept> => {
  const main = shown ?? file.texts.find((t) => t.current && t.source !== "translated");
  const others = new Map<string, Kept>();
  // The person's pick of a site's two in one language is the one written by hand.
  for (const t of [...file.texts].sort(
    (a, b) => Number(a.source === "automatic") - Number(b.source === "automatic"),
  ))
    if (t.language !== undefined && t.language !== main?.language && !t.earlier)
      if (!others.has(t.language)) others.set(t.language, t);
  return [...others.values()];
};

/** What is said now of `lines`, each text by its own times. */
const useSaid = (lines: ReadonlyArray<Line>, shift: number): string | undefined => {
  const { player } = usePlayed();
  const at = useSyncExternalStore(player.watch, () =>
    lineAt(lines, player.at() - shift + LANDS_MS),
  );
  return lines[at]?.text;
};

/** `sample`: words stand there while none are said, so that a change of their look is seen. */
export function Subtitles({ sample }: { sample: boolean }) {
  const x = useText();
  const played = usePlayed();
  const { size, up, ground, second } = look.use();
  const shift = useShift(played.file);
  const said =
    useSaid(played.lines, shift) ?? (sample ? x.t("playing.subtitles.sample") : undefined);
  const other = othersOf(played).find((t) => t.language === second);
  // Up by its share of the picture over the controls, less as much of its own height, so at the top it is whole.
  const place = {
    bottom: `calc(4rem + (100% - 4.5rem) * ${up / 100})`,
    translate: `0 ${up}%`,
    fontSize: `calc(clamp(0.8rem, 3.6cqw, 2rem) * ${SIZES[size]})`,
  };
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-[6%] flex flex-col items-center gap-[0.15em] text-center leading-tight font-medium text-balance text-white"
      style={place}
    >
      {said ? <Words ground={ground}>{said}</Words> : null}
      {other === undefined ? null : <Under key={other.language} text={other} shift={shift} />}
    </div>
  );
}
function Under({ text, shift }: { text: Kept; shift: number }) {
  const { file } = usePlayed();
  const said = useSaid(useLines(file, text), shift);
  const { ground } = look.use();
  return said ? (
    <Words ground={ground} className="text-[0.85em] font-normal">
      {said}
    </Words>
  ) : null;
}
const Words = ({
  ground,
  className,
  children,
}: {
  ground: boolean;
  className?: string;
  children: ReactNode;
}) => (
  <p dir="auto" className={className}>
    <span
      className={
        ground
          ? "rounded-[0.2em] bg-black/80 box-decoration-clone px-[0.35em] py-[0.08em]"
          : "[text-shadow:0_0_2px_#000,0_1px_4px_#000,0_0_1px_#000]"
      }
    >
      {children}
    </span>
  </p>
);

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-7 items-center gap-3">
    <span aria-hidden className="w-32 shrink-0 text-muted-foreground">
      {label}
    </span>
    <span className="flex min-w-0 flex-1 items-center justify-end gap-1">{children}</span>
  </div>
);

/** How they look and when they come, in the player's panel; `touched`: one was picked, so they are to be seen. */
export function SubtitleSettings({ touched }: { touched: () => void }) {
  const x = useText();
  const played = usePlayed();
  const { file } = played;
  const now = look.use();
  const shift = useShift(file);
  const put = (to: Partial<Look>) => {
    look.put({ ...now, ...to });
    touched();
  };
  const move = (ms: number) => {
    putShift(file, ms);
    touched();
  };
  const others = othersOf(played);
  const other = others.find((t) => t.language === now.second)?.language;
  const none = x.t("playing.subtitles.secondNone");
  const name = (tag: string | undefined) => (tag === undefined ? none : languageName(tag, x.lang));
  const when = x.t("playing.subtitles.shiftIs", { seconds: shift / 1000 });
  return (
    <section
      aria-label={x.t("playing.subtitles.heading")}
      className="flex flex-col gap-1.5 border-t pt-3"
    >
      <h3 className="font-medium">{x.t("playing.subtitles.heading")}</h3>
      <Row label={x.t("playing.subtitles.size")}>
        <Slider
          label={x.t("playing.subtitles.size")}
          valueText={(v) => x.percent(SIZES[v] ?? 1)}
          value={now.size}
          min={0}
          max={SIZES.length - 1}
          onValueChange={(size) => put({ size })}
        />
      </Row>
      <Row label={x.t("playing.subtitles.up")}>
        <Slider
          label={x.t("playing.subtitles.up")}
          valueText={(v) => x.percent(v / 100)}
          value={now.up}
          step={5}
          onValueChange={(up) => put({ up })}
        />
      </Row>
      <Row label={x.t("playing.subtitles.ground")}>
        <Switch
          aria-label={x.t("playing.subtitles.ground")}
          checked={now.ground}
          onCheckedChange={(ground) => put({ ground })}
        />
      </Row>
      <Row label={x.t("playing.subtitles.shift")}>
        {shift === 0 ? null : (
          <Press label={x.t("playing.subtitles.shiftNone")} onClick={() => move(0)}>
            <RotateCcw aria-hidden />
          </Press>
        )}
        <Press label={x.t("playing.subtitles.earlier")} onClick={() => move(shift - STEP_MS)}>
          <Minus aria-hidden />
        </Press>
        <output className="min-w-14 text-center tabular-nums">{when}</output>
        <Press label={x.t("playing.subtitles.later")} onClick={() => move(shift + STEP_MS)}>
          <Plus aria-hidden />
        </Press>
      </Row>
      {others.length === 0 ? null : (
        <Row label={x.t("playing.subtitles.second")}>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${x.t("playing.subtitles.second")}: ${name(other)}`}
                  className="min-w-0"
                />
              }
            >
              <span className="truncate">{name(other)}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuRadioGroup
                value={other ?? ""}
                onValueChange={(v) => put({ second: v === "" ? undefined : String(v) })}
              >
                <DropdownMenuRadioItem closeOnClick value="">
                  {none}
                </DropdownMenuRadioItem>
                {others.map((t) => (
                  <DropdownMenuRadioItem key={t.language} closeOnClick value={t.language!}>
                    {name(t.language)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </Row>
      )}
    </section>
  );
}

function Press({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Hinted
      hint={label}
      render={<Button size="icon-sm" variant="ghost" aria-label={label} onClick={onClick} />}
    >
      {children}
    </Hinted>
  );
}
