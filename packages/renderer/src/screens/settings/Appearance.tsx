// Settings' Appearance: how this device's windows look.  Light or dark and
// the themes are picked from small drawings in their own colours, since a
// theme's name alone doesn't say what it looks like.
import { Check, Moon, Sun } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { type Mode, themeColours, themeIds } from "@arroxy/client/themes";
import { useHidden } from "@/components/find";
import { Hinted } from "@/components/hint";
import { useLanguageHint } from "@/components/language-hint";
import { Group, ResetMark, Row } from "@/components/page";
import { keysText } from "@/components/shortcut";
import { Button } from "@/components/ui/button";
import { RadioApart, RadioGroup, RadioGroupCard } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useText } from "@/i18n";
import { languages, wordsFor } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { type Prefs, useStore } from "@/store";
import { languageName } from "@/view/language";
import { ZOOMS } from "@/view/zoom";
import { usePrefReset } from "./device";

type ThemeId = Prefs["lightTheme"];
// The Language box's System entry, which no language tag can be.
const systemLanguage = "system";

export function Appearance() {
  return (
    <>
      <LightOrDark />
      <Themes />
      <SizeAndLanguage />
    </>
  );
}

/**
 * A setting picked from drawings, which take the page's width under its
 * name; `also`: more words that find it, such as the names in its drawings.
 */
function Drawings({
  title,
  hint,
  also = "",
  reset,
  children,
}: {
  title: string;
  hint?: string;
  also?: string;
  reset: ReturnType<typeof usePrefReset>;
  children: ReactNode;
}) {
  const hidden = useHidden(title, `${hint ?? ""} ${also}`);
  return (
    <section data-found={title} hidden={hidden} className="rounded-lg transition-colors">
      <h2 className="flex min-h-6 items-center gap-1 px-1 text-base font-semibold">
        {title}
        {reset ? <ResetMark {...reset} /> : null}
      </h2>
      {hint ? <p className="px-1 text-xs text-muted-foreground">{hint}</p> : null}
      <div data-control className="mt-3">
        {children}
      </div>
    </section>
  );
}

/** A theme's colours as the variables the styles read, for a drawing inside a window of another theme. */
const inTheme = (id: ThemeId, mode: Mode) =>
  Object.fromEntries(
    Object.entries(themeColours(id, mode)).map(([name, colour]) => [`--${name}`, colour]),
  ) as CSSProperties;

/** Arroxy's window drawn small in a theme's colours: its sidebar, the add bar, and rows in their states. */
function SmallWindow({ id, mode, className }: { id: ThemeId; mode: Mode; className?: string }) {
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
      style={inTheme(id, mode)}
      className={cn(
        "absolute inset-0 bg-background forced-color-adjust-none rtl:-scale-x-100",
        className,
      )}
    >
      <svg viewBox="0 0 200 106" className="absolute inset-0 size-full">
        <rect width={54} height={106} fill="var(--sidebar)" />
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
    <Drawings title={title} also={x.pref("lightTheme")} reset={usePrefReset("theme")}>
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
 * accent.  The light discs are one group of radios and the dark ones another,
 * though a theme's two sit together.
 */
function Side({ id, mode }: { id: ThemeId; mode: Mode }) {
  const s = useStore();
  const x = useText();
  const on = s.prefs[pickOf[mode]] === id;
  const name = x.t(`settings.themeSide.${mode}`, { theme: x.t(`settings.theme.${id}`) });
  const Icon = mode === "light" ? Sun : Moon;
  return (
    <Hinted
      hint={name}
      render={
        <RadioApart
          group={pickOf[mode]}
          label={name}
          checked={on}
          onPick={() => s.setPrefs({ [pickOf[mode]]: id })}
          className={cn(
            "size-13 shrink-0 rounded-full p-[3px]",
            on ? "ring-2 ring-primary" : "hover:ring-2 hover:ring-field",
          )}
        />
      }
    >
      <span
        aria-hidden
        style={inTheme(id, mode)}
        className="pointer-events-none relative block size-full overflow-hidden rounded-full border border-field bg-background forced-color-adjust-none"
      >
        <span className="absolute inset-y-0 start-0 w-[30%] border-e bg-sidebar" />
        <span className="absolute top-[27%] start-[42%] h-[3px] w-[38%] rounded-full bg-foreground/80" />
        <span className="absolute top-[41%] start-[42%] h-[3px] w-[26%] rounded-full bg-muted-foreground/70" />
        <span className="absolute inset-x-0 bottom-0 h-[38%] bg-primary" />
      </span>
      {on ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -end-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background"
        >
          <Icon className="size-3" />
        </span>
      ) : null}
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
      hint={
        lightTheme === darkTheme
          ? x.t("settings.themesOne", { theme: nameOf(lightTheme) })
          : x.t("settings.themesTwo", { light: nameOf(lightTheme), dark: nameOf(darkTheme) })
      }
      also={themeIds.map(nameOf).join(" ")}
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

function SizeAndLanguage() {
  const s = useStore();
  const x = useText();
  const zoom = x.pref("zoom");
  const language = x.pref("language");
  // A language set elsewhere, such as by old Arroxy, that the window has no
  // catalog for is still listed, by its name, so the box can show it.
  const current = s.prefs.language;
  const languageHint = useLanguageHint(current);
  const words = current === "" ? undefined : wordsFor(current);
  const options = current === "" || words !== undefined ? languages : [...languages, current];
  const resets = { zoom: usePrefReset("zoom"), language: usePrefReset("language") };
  return (
    <Group title={x.t("settings.sizeAndLanguage")}>
      <Row
        label={zoom}
        hint={x.t("settings.zoomHint", { primary: keysText("Mod") })}
        reset={resets.zoom}
      >
        <Select
          value={String(s.prefs.zoom)}
          onValueChange={(v) => s.setPrefs({ zoom: Number(v) })}
          items={ZOOMS.map((z) => ({ value: String(z), label: x.percent(z / 100) }))}
        >
          <SelectTrigger size="sm" className="w-24" aria-label={zoom}>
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
      <Row label={language} hint={languageHint} reset={resets.language}>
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
    </Group>
  );
}
