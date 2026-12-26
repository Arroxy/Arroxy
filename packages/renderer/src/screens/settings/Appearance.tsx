// Settings' Appearance: how this device's windows look.  Light or dark and
// the themes are picked from small drawings in their own colours, since a
// theme's name alone doesn't say what it looks like.
import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { Check, Moon, Palette, Sun } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useEffectEvent, useState } from "react";
import {
  accents,
  contrasts,
  glasses,
  glassOf,
  type Mode,
  ownHues,
  themeColours,
  themeGlass,
  themeHue,
  themeIds,
  type Tuning,
} from "@arroxy/client/themes";
import { useFound } from "@/components/find";
import { Hinted } from "@/components/hint";
import { useLanguageHint } from "@/components/language-hint";
import { Group, ResetMark, Row } from "@/components/page";
import { keysText } from "@/components/shortcut";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxItem,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { RadioApart, RadioGroup, RadioGroupCard } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider, SliderControl, SliderThumb } from "@/components/ui/slider";
import { useText } from "@/i18n";
import { languages, wordsFor } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { type Prefs, useStore } from "@/store";
import { useNoGlass } from "@/view/backdrop";
import { languageName } from "@/view/language";
import { fontFamily, installedFonts, paintText } from "@/view/text";
import { paintColours, useDark } from "@/view/theme";
import { ZOOMS } from "@/view/zoom";
import { usePrefReset } from "./device";

type ThemeId = Prefs["lightTheme"];
// The Language box's System entry, which no language tag can be.
const systemLanguage = "system";

/** `titles`: the row of the core's language for titles, which stands under the app's own. */
export function Appearance({ titles }: { titles: ReactNode }) {
  return (
    <>
      <LightOrDark />
      <Themes />
      <Colours />
      <TextGroup />
      <Language titles={titles} />
    </>
  );
}

/**
 * A setting picked from drawings, which take the page's width under its
 * name; `also`: more words that find it, such as the names in its drawings.
 */
function Drawings({
  title,
  values,
  also,
  reset,
  children,
}: {
  title: string;
  values: ReadonlyArray<string>;
  also: string;
  reset: ReturnType<typeof usePrefReset>;
  children: ReactNode;
}) {
  const found = useFound(title, { values, also });
  return (
    <section data-found={title} {...found} className="rounded-lg transition-colors">
      <h2 className="flex min-h-6 items-center gap-1 px-1 text-base font-semibold">
        {title}
        {reset ? <ResetMark {...reset} /> : null}
      </h2>
      <div data-control className="mt-3">
        {children}
      </div>
    </section>
  );
}

// Aurora's sky in a drawing: a still hint of it, since the sky itself moves behind the whole window.
const skyHint: Record<Mode, string> = {
  dark: "linear-gradient(100deg, transparent 8%, oklch(0.7 0.13 205 / 60%) 22%, transparent 36%, oklch(0.6 0.18 262 / 60%) 52%, transparent 66%, oklch(0.62 0.22 305 / 65%) 84%, transparent)",
  light:
    "linear-gradient(170deg, oklch(0.9 0.06 235), oklch(0.97 0.03 220) 45%, oklch(0.8 0.09 225) 75%, oklch(0.72 0.1 235))",
};

/**
 * A theme as the user has tuned it, for a drawing inside a window of another
 * theme: its colours as the variables the styles read, and the light behind
 * its glass, where this window can draw glass at all.
 */
function useInTheme(id: ThemeId, mode: Mode) {
  const { prefs } = useStore();
  const made = themeGlass(id, mode, prefs);
  const flat = useNoGlass(made?.backdrop) !== undefined;
  const glass = flat ? undefined : made;
  const tuning: Tuning = flat ? { ...prefs, glass: "off" } : prefs;
  const colours = Object.entries(themeColours(id, mode, tuning)).map(([n, c]) => [`--${n}`, c]);
  return {
    ...Object.fromEntries(colours),
    ...(glass === undefined
      ? // Not the glass of the window it is drawn in.
        { "--glass-nav": "initial", "--glass-stage": "initial" }
      : {
          backgroundImage:
            glass.backdrop._tag === "still" ? glass.backdrop.light : skyHint[glass.backdrop.mode],
        }),
  } as CSSProperties;
}

/** Arroxy's window drawn small in a theme's colours: its sidebar, the add bar, and rows in their states. */
function SmallWindow({ id, mode, className }: { id: ThemeId; mode: Mode; className?: string }) {
  const style = useInTheme(id, mode);
  const line = (x: number, y: number, width: number, colour: string, opacity = 1) => (
    <rect
      x={x}
      y={y}
      width={width}
      height={3}
      rx={1.5}
      fill={`var(--${colour})`}
      opacity={opacity}
    />
  );
  const row = (y: number, title: number) => (
    <>
      <rect
        x={64}
        y={y}
        width={22}
        height={13}
        rx={3}
        fill="var(--muted-foreground)"
        opacity={0.4}
      />
      {line(92, y + 2, title, "foreground", 0.8)}
    </>
  );
  return (
    <span
      aria-hidden
      style={style}
      className={cn(
        "absolute inset-0 bg-background forced-color-adjust-none rtl:-scale-x-100",
        className,
      )}
    >
      <svg viewBox="0 0 200 106" className="absolute inset-0 size-full">
        <rect width={54} height={106} fill="var(--glass-nav, var(--sidebar))" />
        <rect x={54} width={146} height={106} fill="var(--glass-stage, transparent)" />
        <rect x={54} width={0.75} height={106} fill="var(--border)" />
        <rect x={6} y={13} width={42} height={11} rx={3} fill="var(--muted)" />
        {line(11, 17, 24, "primary")}
        {line(11, 31, 16, "muted-foreground", 0.7)}
        {line(11, 41, 21, "muted-foreground", 0.7)}
        {line(11, 51, 13, "muted-foreground", 0.7)}
        <rect x={64.5} y={9.5} width={96} height={13} rx={4} fill="none" stroke="var(--field)" />
        <rect x={165} y={9} width={26} height={14} rx={7} fill="var(--primary)" />
        {row(36, 76)}
        {line(92, 44, 99, "muted")}
        {line(92, 44, 60, "primary")}
        {row(63, 58)}
        {line(92, 71, 40, "warning")}
        {row(90, 68)}
        {line(92, 98, 32, "muted-foreground", 0.7)}
      </svg>
    </span>
  );
}

function LightOrDark() {
  const s = useStore();
  const x = useText();
  const { theme, lightTheme, darkTheme } = s.prefs;
  const title = x.pref("theme");
  return (
    <Drawings
      title={title}
      values={(["system", "light", "dark"] as const).map((t) => x.t(`settings.themes.${t}`))}
      also={`${x.pref("lightTheme")} ${x.t("settings.also.theme")}`}
      reset={usePrefReset("theme")}
    >
      <RadioGroup
        value={theme}
        onValueChange={(v) => s.setPrefs({ theme: v as Prefs["theme"] })}
        aria-label={title}
        className="grid-cols-3"
      >
        {(["system", "light", "dark"] as const).map((t) => (
          <RadioGroupCard
            key={t}
            value={t}
            aria-label={x.t(`settings.themes.${t}`)}
            className="group rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span
              className={cn(
                "relative block aspect-[200/106] overflow-hidden rounded-lg border",
                t === theme ? "border-primary ring-2 ring-primary" : "group-hover:border-field",
              )}
            >
              <SmallWindow
                id={t === "dark" ? darkTheme : lightTheme}
                mode={t === "dark" ? "dark" : "light"}
              />
              {t === "system" ? (
                <SmallWindow
                  id={darkTheme}
                  mode="dark"
                  className="[clip-path:polygon(64%_0,100%_0,100%_100%,36%_100%)]"
                />
              ) : null}
            </span>
            <span
              className={cn(
                "flex items-center justify-center gap-1.5 px-1 pt-2 text-center text-sm font-medium",
                t === theme && "text-primary",
              )}
            >
              {t === theme ? <Check className="size-4 shrink-0" aria-hidden /> : null}
              <span className="min-w-0">{x.t(`settings.themes.${t}`)}</span>
            </span>
          </RadioGroupCard>
        ))}
      </RadioGroup>
    </Drawings>
  );
}

const pickOf = { light: "lightTheme", dark: "darkTheme" } as const;

/**
 * One side of a theme as a disc: its page, a line of its words and its
 * accent, with a ring and `mark` while it is picked. The radio around it is
 * its caller's, a `group`, so the ring answers the pointer anywhere on it.
 */
export function ThemeDisc({
  id,
  mode,
  picked,
  mark,
}: {
  id: ThemeId;
  mode: Mode;
  picked: boolean;
  mark: ReactNode;
}) {
  const style = useInTheme(id, mode);
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none relative block size-13 shrink-0 rounded-full p-[3px]",
        // The ring gives way to the focus ring of a radio just as large.
        picked
          ? "ring-2 ring-primary group-has-focus-visible:ring-0"
          : "group-hover:ring-2 group-hover:ring-field",
      )}
    >
      <span
        style={style}
        className="relative block size-full overflow-hidden rounded-full border border-field bg-background forced-color-adjust-none"
      >
        <span className="absolute inset-y-0 start-0 w-[30%] border-e bg-[var(--glass-nav,var(--sidebar))]" />
        <span className="absolute top-[27%] start-[42%] h-[3px] w-[38%] rounded-full bg-foreground/80" />
        <span className="absolute top-[41%] start-[42%] h-[3px] w-[26%] rounded-full bg-muted-foreground/70" />
        <span className="absolute inset-x-0 bottom-0 h-[38%] bg-primary" />
      </span>
      {picked ? (
        <span className="absolute -end-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background *:size-3">
          {mark}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The disc that picks a theme for one side. The light discs are one group of
 * radios and the dark ones another, though a theme's two sit together.
 */
function Side({ id, mode }: { id: ThemeId; mode: Mode }) {
  const s = useStore();
  const x = useText();
  const picked = s.prefs[pickOf[mode]] === id;
  const name = x.t(`settings.themeSide.${mode}`, { theme: x.t(`settings.theme.${id}`) });
  return (
    <Hinted
      hint={name}
      render={
        <RadioApart
          group={pickOf[mode]}
          label={name}
          checked={picked}
          onPick={() => s.setPrefs({ [pickOf[mode]]: id })}
          className="group shrink-0 rounded-full"
        />
      }
    >
      <ThemeDisc id={id} mode={mode} picked={picked} mark={mode === "light" ? <Sun /> : <Moon />} />
    </Hinted>
  );
}

function Themes() {
  const s = useStore();
  const x = useText();
  const { lightTheme, darkTheme } = s.prefs;
  const nameOf = (id: ThemeId) => x.t(`settings.theme.${id}`);
  return (
    <Drawings
      title={x.pref("lightTheme")}
      values={themeIds.map(nameOf)}
      also={`${x.pref("theme")} ${x.t("settings.also.lightTheme")}`}
      reset={usePrefReset("lightTheme", "darkTheme")}
    >
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.75rem,1fr))] gap-3">
        {themeIds.map((id) => (
          <li key={id} className="flex flex-col items-center gap-1.5 rounded-lg border p-2 pt-3">
            <span className="flex gap-2.5">
              <Side id={id} mode="light" />
              <Side id={id} mode="dark" />
            </span>
            <Hinted
              hint={x.t("settings.themeBoth", { theme: nameOf(id) })}
              render={
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={x.t("settings.themeBoth", { theme: nameOf(id) })}
                  aria-pressed={lightTheme === id && darkTheme === id}
                  className="w-full"
                  onClick={() => s.setPrefs({ lightTheme: id, darkTheme: id })}
                />
              }
            >
              <span className="truncate">{nameOf(id)}</span>
            </Hinted>
          </li>
        ))}
      </ul>
    </Drawings>
  );
}

/**
 * A preference moved by a slider: the value shown, `move` to paint one
 * meanwhile, `keep` to write the one it is let go at, so a drag is one change
 * and not a hundred, and `drop` to forget one never let go, as when what holds
 * the slider closes under the drag.  A text size is painted only once let go:
 * the page's words would move the slider from under the pointer.
 */
function useMoved<K extends "accent" | "contrast" | "glass" | "textSize">(key: K) {
  const s = useStore();
  const held = s.prefs[key];
  // The moved value shows until the core has it. `sent`: what was let go on the
  // way there, as by keys pressed faster than the core answers.
  const [moved, setMoved] = useState<{
    readonly value: Prefs[K];
    readonly sent: ReadonlyArray<Prefs[K]>;
  }>();
  const [last, setLast] = useState(held);
  if (last !== held) {
    setLast(held);
    // An answer to an earlier key leaves the later one's value; any other change, such as a Reset, shows.
    if (moved !== undefined && (held === moved.value || !moved.sent.includes(held)))
      setMoved(undefined);
  }
  const paint = useEffectEvent((moved: Partial<Pick<Prefs, K>>) => {
    const look = { ...s.prefs, ...moved };
    if (key !== "textSize") return paintColours(look, { over: true });
    paintText(look);
    return undefined;
  });
  const { theme, lightTheme, darkTheme, contrast, accent, glass } = s.prefs;
  // Over whatever else of the look is kept meanwhile.
  const painted = key !== "textSize" || moved?.sent.includes(moved.value);
  useEffect(
    () =>
      moved === undefined || !painted ? undefined : paint({ [key]: moved.value } as Pick<Prefs, K>),
    [key, moved, painted, theme, lightTheme, darkTheme, contrast, accent, glass],
  );
  // Once nothing is moved, the window wears what is held again: colours by themselves, a size by painting it.
  const sized = moved !== undefined && key === "textSize";
  useEffect(() => (sized ? () => void paint({}) : undefined), [sized]);
  return {
    value: moved === undefined ? held : moved.value,
    move: (value: Prefs[K]) => setMoved((m) => ({ value, sent: m?.sent ?? [] })),
    keep: (value: Prefs[K]) => {
      // Let go where it was, with nothing on its way: no answer would come to end the move.
      if (value === held && !moved?.sent.length) return setMoved(undefined);
      setMoved((m) => ({ value, sent: [...(m?.sent ?? []), value] }));
      s.setPrefs(
        { [key]: value },
        {
          refused: () => {
            setMoved(undefined);
            return false;
          },
        },
      );
    },
    drop: () => setMoved((m) => (m?.sent.includes(m.value) ? m : undefined)),
  };
}

const dot =
  "flex size-7 shrink-0 items-center justify-center rounded-full outline-none forced-color-adjust-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** The offered accent nearest `hue`. */
const nearestTo = (hue: number) =>
  (Object.keys(accents) as Array<keyof typeof accents>).reduce((a, b) =>
    Math.abs(accents[b] - hue) < Math.abs(accents[a] - hue) ? b : a,
  );

function Accent() {
  const s = useStore();
  const x = useText();
  const mode: Mode = useDark() ? "dark" : "light";
  const id = s.prefs[pickOf[mode]];
  const { contrast } = s.prefs;
  const own = useMoved("accent");
  // Without glass, as the themes' discs are: glass lightens every accent until they look alike.
  const colour = (accent: number | undefined) =>
    themeColours(id, mode, { contrast, accent, glass: "off" })["primary"];
  const ready = Object.entries(accents) as ReadonlyArray<[keyof typeof accents, number]>;
  const picked = own.value;
  const isOwn = picked !== undefined && !ready.some(([, hue]) => hue === picked);
  const chosen = "border-primary bg-primary/10 text-primary ring-1 ring-primary dark:bg-primary/10";
  const name = x.pref("accent");
  // The strip shows the colours themselves; between two stops the browser mixes them.
  const strip = Array.from({ length: 11 }, (_, i) => ownHues[0] + i * 15).map(colour);
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <RadioGroup
        value={isOwn ? "own" : String(picked ?? "theme")}
        onValueChange={(v) => s.setPrefs({ accent: v === "theme" ? null : Number(v) })}
        aria-label={name}
        className="flex w-auto flex-wrap items-center gap-2.5"
      >
        <RadioGroupCard
          value="theme"
          className={cn(
            buttonVariants({ size: "sm", variant: "outline" }),
            picked === undefined && chosen,
          )}
        >
          <span
            aria-hidden
            className="size-3.5 rounded-full forced-color-adjust-none"
            style={{ background: colour(undefined) }}
          />
          {x.t("settings.accentTheme")}
        </RadioGroupCard>
        {ready.map(([k, hue]) => (
          <Hinted
            key={k}
            hint={x.t(`settings.accents.${k}`)}
            render={
              <RadioGroupCard
                value={String(hue)}
                aria-label={x.t(`settings.accents.${k}`)}
                style={{ background: colour(hue) }}
                className={cn(
                  dot,
                  picked === hue && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
                )}
              />
            }
          >
            {picked === hue ? (
              <Check className="size-4 text-primary-foreground" aria-hidden />
            ) : null}
          </Hinted>
        ))}
      </RadioGroup>
      <Popover onOpenChange={(open) => open || own.drop()}>
        <PopoverTrigger
          render={
            <Button
              size="sm"
              variant="outline"
              aria-pressed={isOwn}
              className={cn(isOwn && chosen)}
            />
          }
        >
          {isOwn ? (
            <span
              className="size-3.5 rounded-full bg-primary forced-color-adjust-none"
              aria-hidden
            />
          ) : (
            <Palette aria-hidden />
          )}
          {x.t("settings.accentOwn")}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <PopoverHeader>
            <PopoverTitle>{x.t("settings.accentOwnTitle")}</PopoverTitle>
            <PopoverDescription>{x.t("settings.accentOwnHint")}</PopoverDescription>
          </PopoverHeader>
          <SliderPrimitive.Root
            value={picked ?? themeHue(id, mode)}
            min={ownHues[0]}
            max={ownHues[1]}
            onValueChange={(v) => own.move(v as number)}
            onValueCommitted={(v) => own.keep(v as number)}
            thumbAlignment="edge"
          >
            <SliderControl className="h-8">
              <SliderPrimitive.Track
                className="h-4 w-full rounded-full forced-color-adjust-none"
                style={{
                  background: `linear-gradient(to ${x.dir === "rtl" ? "left" : "right"} in oklch, ${strip.join(", ")})`,
                }}
              >
                <SliderThumb
                  label={name}
                  valueText={(hue) => `${x.t(`settings.accents.${nearestTo(hue)}`)} ${hue}`}
                  className="size-6 rounded-full border-2 border-background bg-primary shadow-md ring-1 ring-foreground/40 outline-none has-focus-visible:ring-3 has-focus-visible:ring-ring"
                />
              </SliderPrimitive.Track>
            </SliderControl>
          </SliderPrimitive.Root>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** The sizes Text size offers, in px. */
const textSizes = { min: 11, max: 24 } as const;

/**
 * What a slider stands at, beside its track: as wide as the longest value of
 * the page's sliders in the window's language, so the track keeps its length
 * as the value changes, and the sliders line up.
 */
function SliderValue({ children }: { children: string }) {
  const x = useText();
  return (
    <span
      aria-hidden
      className="grid shrink-0 text-end text-sm whitespace-nowrap tabular-nums *:col-start-1 *:row-start-1"
    >
      {[
        ...contrasts.map((c) => x.t(`settings.contrasts.${c}`)),
        ...glasses.map((g) => x.t(`settings.glasses.${g}`)),
        x.t("settings.textSizeAt", { size: textSizes.max }),
      ].map((word, i) => (
        <span key={i} className="invisible">
          {word}
        </span>
      ))}
      <span>{children}</span>
    </span>
  );
}

function Colours() {
  const x = useText();
  const contrast = useMoved("contrast");
  const accentName = x.pref("accent");
  const contrastName = x.pref("contrast");
  const resets = {
    accent: usePrefReset("accent"),
    contrast: usePrefReset("contrast"),
    glass: usePrefReset("glass"),
  };
  const step = (n: number) => x.t(`settings.contrasts.${contrasts[n] ?? "standard"}`);
  const at = contrasts.indexOf(contrast.value);
  return (
    <Group title={x.t("settings.colours")}>
      <Row
        label={accentName}
        reset={resets.accent}
        values={Object.keys(accents).map((k) => x.t(`settings.accents.${k}`))}
        also={x.t("settings.also.accent")}
      >
        <Accent />
      </Row>
      <Row label={contrastName} reset={resets.contrast} also={x.t("settings.also.contrast")}>
        <span className="flex w-[calc(16rem*var(--words))] max-w-full items-center gap-3">
          <Slider
            label={contrastName}
            valueText={step}
            value={at}
            min={0}
            max={contrasts.length - 1}
            step={1}
            onValueChange={(v) => contrast.move(contrasts[v as number] ?? "standard")}
            onValueCommitted={(v) => contrast.keep(contrasts[v as number] ?? "standard")}
          />
          <SliderValue>{step(at)}</SliderValue>
        </span>
      </Row>
      <GlassRow reset={resets.glass} />
    </Group>
  );
}

/** Glass, or why the window is flat while it is picked; `narrow`: in a column narrower than the page's. */
export function GlassRow({
  icon,
  reset,
  narrow = false,
}: {
  icon?: ReactNode;
  reset?: ReturnType<typeof usePrefReset>;
  narrow?: boolean;
}) {
  const s = useStore();
  const x = useText();
  const mode = useDark() ? "dark" : "light";
  const id = s.prefs[pickOf[mode]];
  const glass = useMoved("glass");
  const name = x.pref("glass");
  const picked = glassOf(id, glass.value);
  const step = (n: number) => x.t(`settings.glasses.${glasses[n] ?? "off"}`);
  const at = glasses.indexOf(picked);
  // The pick is kept where it can't be drawn, and its row says why the window is flat.
  const made = themeGlass(id, mode, { ...s.prefs, glass: picked });
  const cannot = useNoGlass(made?.backdrop);
  const off = picked === "off" ? undefined : made === undefined ? "contrast" : cannot?.why;
  return (
    <Row
      label={name}
      hint={off === undefined ? undefined : x.t(`settings.noGlass.${off}`)}
      icon={icon}
      reset={reset}
      also={x.t("settings.also.glass")}
    >
      <span
        className={cn(
          "flex max-w-full items-center gap-3",
          narrow ? "w-[calc(13.5rem*var(--words))]" : "w-[calc(16rem*var(--words))]",
        )}
      >
        <Slider
          label={name}
          valueText={step}
          value={at}
          min={0}
          max={glasses.length - 1}
          step={1}
          onValueChange={(v) => glass.move(glasses[v as number] ?? "off")}
          onValueCommitted={(v) => glass.keep(glasses[v as number] ?? "off")}
        />
        <SliderValue>{step(at)}</SliderValue>
      </span>
    </Row>
  );
}

interface FontItem {
  /** What the preference holds; null: Arroxy's own, nothing set. */
  readonly font: string | null;
  readonly label: string;
}

function Font({ label }: { label: string }) {
  const s = useStore();
  const x = useText();
  const { font } = s.prefs;
  const [installed, setInstalled] = useState<ReadonlyArray<string>>([]);
  // A browser would ask before it lists the computer's fonts, or can't, as on
  // a phone, so only the app offers them.
  const app = s.shell !== undefined;
  const sample = x.t("settings.title");
  useEffect(() => {
    if (!app) return;
    let shown = true;
    installedFonts(sample).then(
      (names) => shown && setInstalled(names),
      () => {},
    );
    return () => void (shown = false);
  }, [app, sample]);
  const own: FontItem = { font: null, label: x.t("settings.fontArroxy") };
  const items: ReadonlyArray<FontItem> = [
    own,
    { font: "system", label: x.t("settings.fontSystem") },
    // One picked but not listed, as before the list arrives, still shows in the box.
    ...(font === undefined || font === "system" || installed.includes(font) ? [] : [font])
      .concat(installed)
      .map((name) => ({ font: name, label: name })),
  ];
  const picked = items.find((i) => i.font === (font ?? null)) ?? own;
  const pick = (i: FontItem | null) => i !== null && s.setPrefs({ font: i.font });
  if (!app)
    return (
      <Select
        value={picked}
        onValueChange={pick}
        isItemEqualToValue={(a, b) => a.font === b.font}
        items={items.map((i) => ({ value: i, label: i.label }))}
      >
        <SelectTrigger size="sm" className="min-w-52" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.font} value={i}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  return (
    <Combobox
      items={items}
      value={picked}
      onValueChange={pick}
      isItemEqualToValue={(a, b) => a.font === b.font}
    >
      <ComboboxTrigger aria-label={label} className="w-52">
        <ComboboxValue />
      </ComboboxTrigger>
      <ComboboxContent
        search={x.t("settings.fontFind", { count: installed.length })}
        empty={x.t("settings.fontNone")}
      >
        {(i: FontItem) => (
          <ComboboxItem key={i.font} value={i}>
            <span style={{ fontFamily: `${fontFamily(i.font ?? undefined)}, var(--font-ui)` }}>
              {i.label}
            </span>
          </ComboboxItem>
        )}
      </ComboboxContent>
    </Combobox>
  );
}

function TextGroup() {
  const s = useStore();
  const x = useText();
  const font = x.pref("font");
  const textSize = x.pref("textSize");
  const zoom = x.pref("zoom");
  const size = useMoved("textSize");
  const px = (n: number) => x.t("settings.textSizeAt", { size: n });
  const resets = {
    font: usePrefReset("font"),
    textSize: usePrefReset("textSize"),
    zoom: usePrefReset("zoom"),
  };
  return (
    <Group title={x.t("settings.text")}>
      <Row
        label={font}
        // Where the box offers two fonts, why it offers no more.
        hint={s.shell === undefined ? x.t("settings.fontHintBrowser") : undefined}
        reset={resets.font}
        also={x.t("settings.also.font")}
      >
        <Font label={font} />
      </Row>
      <Row
        label={textSize}
        hint={x.t("settings.textSizeHint")}
        reset={resets.textSize}
        also={x.t("settings.also.textSize")}
      >
        <span className="flex w-[calc(16rem*var(--words))] max-w-full items-center gap-3">
          <Slider
            label={textSize}
            valueText={px}
            value={size.value}
            {...textSizes}
            step={1}
            onValueChange={(v) => size.move(v as number)}
            onValueCommitted={(v) => size.keep(v as number)}
          />
          <SliderValue>{px(size.value)}</SliderValue>
        </span>
      </Row>
      <Row
        label={zoom}
        hint={x.t("settings.zoomHint", { primary: keysText("Mod") })}
        reset={resets.zoom}
        also={x.t("settings.also.zoom")}
      >
        <Select
          value={String(s.prefs.zoom)}
          onValueChange={(v) => s.setPrefs({ zoom: Number(v) })}
          items={ZOOMS.map((z) => ({ value: String(z), label: x.percent(z / 100) }))}
        >
          <SelectTrigger size="sm" className="w-[calc(6rem*var(--words))]" aria-label={zoom}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ZOOMS.map((z) => (
              <SelectItem key={z} value={String(z)}>
                {x.percent(z / 100)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
    </Group>
  );
}

function Language({ titles }: { titles: ReactNode }) {
  const s = useStore();
  const x = useText();
  const language = x.pref("language");
  // A language set elsewhere, such as by old Arroxy, that the window has no
  // catalog for is still listed, by its name, so the box can show it.
  const current = s.prefs.language;
  const languageHint = useLanguageHint(current);
  const words = current === "" ? undefined : wordsFor(current);
  const options = current === "" || words !== undefined ? languages : [...languages, current];
  const reset = usePrefReset("language");
  return (
    <Group title={language}>
      <Row
        label={language}
        hint={languageHint}
        reset={reset}
        // Each by its name in the window's language and its own.
        values={options.map((l) => `${languageName(l, x.lang)} ${languageName(l, l)}`)}
        also={x.t("settings.also.language")}
      >
        {/* System is a value of its own: Base UI reads "" as none, which
            would draw System in the placeholder's grey. */}
        <Select
          value={current === "" ? systemLanguage : (words ?? current)}
          onValueChange={(v) =>
            s.setPrefs({ language: v === systemLanguage ? null : (v as string) })
          }
          items={[
            { value: systemLanguage, label: x.t("settings.languageSystem") },
            ...options.map((l) => ({ value: l, label: languageName(l, x.lang) })),
          ]}
        >
          <SelectTrigger size="sm" className="min-w-52" aria-label={language}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={systemLanguage}>{x.t("settings.languageSystem")}</SelectItem>
            {options.map((l) => (
              <SelectItem key={l} value={l}>
                {languageName(l, x.lang)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      {titles}
    </Group>
  );
}
