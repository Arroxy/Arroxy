// First start: the steps a device's window walks a user through once, over
// the whole window (DESIGN.md, "First start").  The core owns the list: the
// device's `welcome` notice names the steps and the core's own choices asked
// within them, and its Dismiss ends it.  Each control writes when it changes,
// as its Settings row does, and starts at the value it has; the wizard never
// resets one.  What it shows follows the core's answers: after the import
// is answered the list changes, and a step the user is on stays until they
// leave it, so answering the usage reports question never takes it away.
import { useMainFoot } from "@/components/main-foot";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ClipboardPaste,
  FolderOpen,
  Globe,
  Info,
  Keyboard,
  LogIn,
  Monitor,
  Moon,
  Palette,
  Sparkles,
  Sun,
  Terminal,
} from "lucide-react";
import type { Read } from "@arroxy/contract/codec";
import type { FirstStartStep } from "@arroxy/contract/codes";
import { themeIds } from "@arroxy/client/themes";
import { Mascot } from "@/components/mascot";
import { keysText } from "@/components/shortcut";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupCard, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type Keys, ofHotkey } from "@/commands/keys";
import { cn } from "@/lib/utils";
import { TopStrip } from "@/view/topRow";
import { useText } from "@/i18n";
import { useLanguageHint } from "@/components/language-hint";
import { AskLanguage } from "@/components/ask-language";
import { languages, wordsFor } from "@/lib/i18n";
import { type Device, type Shell, useStore } from "@/store";
import { languageName } from "@/view/language";
import { useDark } from "@/view/theme";
import { usePick } from "@/view/pick";
import { usePress } from "@/view/press";
import { unsaved, unsavedToast } from "@/view/refused";
import { servesLinks, useLinks } from "@/view/links";
import { builtInLine, profileName, shownProfilesOf } from "@/view/profile";
import { bareWords, valueText } from "@/view/value";
import type { Key } from "@/view/choices";
import { codeKey } from "@arroxy/client/text";
import { parsePlace } from "@arroxy/contract/base";
import { GlassRow, ThemeDisc } from "@/screens/settings/Appearance";
import { useHotkeyState } from "@/screens/settings/ThisComputer";
import { LoginRow } from "@/screens/settings/SettingsScreen";
import { CameOverCard } from "@/screens/upgrade/CameOver";
import { type Imported, toldShort } from "@/screens/upgrade/oldData";
import { useImportQuestion } from "@/screens/upgrade/question";
import { KeptNotice } from "@/screens/upgrade/UpgradeImport";
import { DoneDemo } from "./DoneDemo";
import { ImportActions, ImportStep } from "./ImportStep";
import { Item, NotificationsRow, ShortcutRow } from "./Rows";

type Step = Read<typeof FirstStartStep.strict>;
type Welcome = {
  readonly steps: ReadonlyArray<Step>;
  readonly asks: ReadonlyArray<"folder" | "login">;
  readonly folders: {
    readonly sorted: ReadonlyArray<{
      readonly place: string;
      readonly types: ReadonlyArray<string>;
    }>;
    readonly one: string;
  };
};
type Notice = Device["notices"][number];

/** The device's open `welcome` notice, if any, with what it lists. */
export const welcomeOf = (
  device: Device | undefined,
): { readonly notice: Notice; readonly welcome: Welcome } | undefined => {
  const notice = device?.notices.find((n) => n.code === "welcome");
  return notice === undefined ? undefined : { notice, welcome: notice.params as Welcome };
};

// The order steps keep, whichever of them the core lists.
const canon: ReadonlyArray<Step> = [
  "import",
  "news",
  "welcome",
  "downloads",
  "background",
  "privacy",
];

export function FirstStart({
  notice,
  welcome,
  onWhatsNew,
}: {
  notice: Notice;
  welcome: Welcome;
  onWhatsNew: (open: boolean) => void;
}) {
  const s = useStore();
  // The footer, at the window's foot, which toasts rise above.
  const foot = useMainFoot<HTMLDivElement>();
  const x = useText();
  const dismiss = notice.actions.find((a) => a.code === "dismiss");
  const [key, setKey] = useState<Step | "done">(welcome.steps[0] ?? "done");
  // Whether the import's question was the first step, which counts in "n of N".
  const sawImport = useRef(welcome.steps[0] === "import");
  const [leaving, setLeaving] = useState(false);
  const imp = useImportQuestion(key === "import");
  const command = useCommandAdded(s.shell);
  const listed = welcome.steps;
  // The step the user is on stays in the list while it is open.
  const steps = canon.filter((k) => listed.includes(k) || k === key);
  // Once the import is answered the core lists what follows: move on to it.
  useEffect(() => {
    if (key === "import" && !listed.includes("import")) setKey(listed[0] ?? "done");
  }, [key, listed]);
  useEffect(() => {
    if (key === "import") sawImport.current = true;
  }, [key]);
  const i = steps.indexOf(key as Step);
  const done = key === "done";
  // What's new is asked for before the dismiss, so the queue's window that
  // replaces this one already holds it however soon the core's answer comes.
  const finish = async (news?: boolean) => {
    if (dismiss === undefined) return;
    setLeaving(true);
    if (news) onWhatsNew(true);
    const no = await unsaved(s.send(dismiss, undefined, { quiet: true }));
    setLeaving(false);
    if (no === undefined) return;
    onWhatsNew(false);
    s.toast({ key: "firstStart.notFinished" });
  };
  // Each step opens with focus on its first control, or on its title where it
  // has none (Done), so Tab and a screen reader start from the step.  The
  // import's controls arrive once it is read.
  const body = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Whether the person last used the keyboard: only then does a control focused
  // for them show its focus ring.
  const keyboard = useRef(false);
  useEffect(() => {
    const keys = () => void (keyboard.current = true);
    const pointer = () => void (keyboard.current = false);
    window.addEventListener("keydown", keys, true);
    window.addEventListener("pointerdown", pointer, true);
    return () => {
      window.removeEventListener("keydown", keys, true);
      window.removeEventListener("pointerdown", pointer, true);
    };
  }, []);
  const reading = key === "import" ? imp.loaded._tag : undefined;
  useEffect(() => {
    if (reading === "loading") return;
    const box = body.current;
    // Only what a person can reach: the demonstration's stand-ins are hidden.
    const first = [
      ...(box?.querySelectorAll<HTMLElement>(
        "input, button, [role=radio], [role=switch], [role=combobox]",
      ) ?? []),
    ].find((el) => !el.matches(":disabled") && !el.closest('[aria-hidden="true"]'));
    // A radio group is entered at the radio it has picked.
    (
      (first?.getAttribute("role") === "radio"
        ? first
            .closest<HTMLElement>("[role=radiogroup]")
            ?.querySelector<HTMLElement>('[role=radio][aria-checked="true"]')
        : null) ??
      first ??
      document.getElementById(titleId)
    )?.focus({ preventScroll: true, focusVisible: keyboard.current } as FocusOptions);
  }, [key, reading, titleId]);
  const go = (to: number) => setKey(steps[to] ?? "done");
  const counted = steps.length + (sawImport.current && !steps.includes("import") ? 1 : 0);
  const n = i + 1 + (sawImport.current && !steps.includes("import") ? 1 : 0);
  // The core's report of the import is the story of a device whose steps came after it: not a later device's.
  const upgraded =
    s.queue.notices.some((q) => q.code === "updated") &&
    (sawImport.current || steps.includes("news"));
  return (
    <div
      data-ground="panel"
      className="flex h-full flex-col bg-background"
      data-testid="first-start"
    >
      <TopStrip>
        <StepMascot step={key} />
      </TopStrip>
      {/* The scrollbar's room at both sides, so the step's middle stays under the mascot. */}
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-auto px-6 pt-2 pb-4 [scrollbar-gutter:stable_both-edges]">
        <div
          // Done's column is as wide as its demonstration needs for the add bar's buttons to carry their words.
          className={cn("flex w-full flex-col gap-5", done ? "max-w-[37rem]" : "max-w-lg")}
        >
          <Heading step={key} asks={welcome.asks} id={titleId} />
          {done ? null : <LanguageLine />}
          <div ref={body} role="group" aria-labelledby={titleId} className="contents">
            {key === "import" ? (
              <ImportStep q={imp} />
            ) : key === "welcome" ? (
              <LanguageAndLook />
            ) : key === "downloads" ? (
              <Downloads welcome={welcome} />
            ) : key === "background" ? (
              <Background welcome={welcome} />
            ) : key === "news" ? (
              <News welcome={welcome} />
            ) : key === "privacy" ? (
              <Privacy />
            ) : (
              <Done upgraded={upgraded} command={command} />
            )}
          </div>
        </div>
      </div>
      <div ref={foot} className="flex flex-wrap items-center gap-2 border-t px-6 py-3">
        {key === "import" && imp.loaded._tag === "ready" ? (
          <KeptNotice className="flex-[1_1_18rem]" />
        ) : null}
        {!done && key !== "import" ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {x.t("firstStart.count", { n: x.number(n), total: x.number(counted) })}
          </span>
        ) : null}
        <div className="ms-auto flex gap-2">
          {done ? (
            <>
              {upgraded ? (
                <Button variant="outline" disabled={leaving} onClick={() => void finish(true)}>
                  {x.t("firstStart.whatsNew")}
                </Button>
              ) : null}
              <Button disabled={leaving} onClick={() => void finish()}>
                {x.t("firstStart.start")} <ArrowRight className="rtl:rotate-180" aria-hidden />
              </Button>
            </>
          ) : key === "import" ? (
            <ImportActions q={imp} />
          ) : (
            <>
              <Button variant="outline" onClick={() => setKey("done")}>
                {x.t("firstStart.skip")}
              </Button>
              {i > 0 ? (
                <Button variant="outline" onClick={() => go(i - 1)}>
                  {x.t("firstStart.back")}
                </Button>
              ) : null}
              <Button onClick={() => go(i + 1)}>{x.t("firstStart.next")}</Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * First start's one offer to ask for the language the person asked for that
 * Arroxy has no words for, which the Language row says, while the device's
 * record has it (`language_offer`): Ask for the language, and Dismiss, which
 * ends it for good, as a vote does.
 */
function LanguageLine() {
  const s = useStore();
  const x = useText();
  const [leaving, setLeaving] = useState(false);
  const notice = s.device?.notices.find((n) => n.code === "language_offer");
  if (notice === undefined) return null;
  const language = (notice.params as { readonly language?: unknown }).language;
  const ask = notice.actions.find((a) => a.code === "ask_for_language");
  const dismiss = notice.actions.find((a) => a.code === "dismiss");
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm">
      <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">{x.code("notice", notice)}</span>
      <div className="flex items-center gap-2">
        {typeof language === "string" ? <AskLanguage language={language} action={ask} /> : null}
        {dismiss === undefined ? null : (
          <Button
            variant="outline"
            size="xs"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              // The line stays where its Dismiss isn't saved, to try again.
              void unsaved(s.send(dismiss, undefined, { quiet: true })).then((no) => {
                setLeaving(false);
                if (no) s.toast(unsavedToast(no));
              });
            }}
          >
            {x.action(dismiss)}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The mascot over `step`, in the window's top row, which would else stand
 * empty: the middle is clear of the window's buttons on every system.  He
 * stands as far down on every step, further in a taller window, and stays as
 * the step scrolls; a low window has him no taller than the row, and zooming
 * in never gives him more than a share of the window's height.
 */
function StepMascot({ step }: { step: Step | "done" }) {
  const big = step === "welcome" || step === "import";
  return (
    <Mascot
      pose={step === "done" ? "finished" : big ? "hi" : "choosing"}
      waves="first start"
      className={cn(
        "mt-[clamp(0.75rem,15vh_-_6.4rem,4rem)] [@media(max-height:700px)]:mt-1 [@media(max-height:700px)]:h-10",
        big ? "h-[min(6rem,13vh)]" : "h-[min(3.5rem,13vh)]",
      )}
    />
  );
}

function Heading({
  step,
  asks,
  id,
}: {
  step: Step | "done";
  /** What the welcome still asks: a folder already chosen isn't named as asked. */
  asks: Welcome["asks"];
  id: string;
}) {
  const x = useText();
  const title = x.t(`firstStart.title.${step}`);
  const about = step === "downloads" && !asks.includes("folder") ? "quality" : step;
  const lead =
    step === "import"
      ? x.t("upgradeImport.lead")
      : x.t(`firstStart.lead.${about}`, { defaultValue: "" });
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <h1 id={id} tabIndex={-1} className="text-lg font-semibold outline-none">
        {title}
      </h1>
      {lead === "" ? null : (
        <p className={cn("text-sm text-muted-foreground", step !== "done" && "max-w-md")}>{lead}</p>
      )}
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      {title ? <h2 className="px-1 text-xs font-medium text-muted-foreground">{title}</h2> : null}
      <div className="divide-y rounded-xl border bg-card">{children}</div>
    </section>
  );
}

function LanguageAndLook() {
  const s = useStore();
  const x = useText();
  const current = s.prefs.language;
  // First start's offer (`LanguageLine`) asks for the language while it stands.
  const offered = s.device?.notices.some((n) => n.code === "language_offer") === true;
  const languageHint = useLanguageHint(current, !offered);
  const words = current === "" ? undefined : wordsFor(current);
  const options = current === "" || words !== undefined ? languages : [...languages, current];
  const label = x.pref("language");
  const system = "system";
  const themeIcon = { system: Monitor, light: Sun, dark: Moon } as const;
  return (
    <Card>
      <Item
        icon={<Globe aria-hidden />}
        label={label}
        hint={languageHint ?? x.t("firstStart.languageHint")}
      >
        <Select
          value={current === "" ? system : (words ?? current)}
          onValueChange={(v) => s.setPrefs({ language: v === system ? null : (v as string) })}
          items={[
            { value: system, label: x.t("settings.languageSystem") },
            ...options.map((l) => ({ value: l, label: languageName(l, x.lang) })),
          ]}
        >
          <SelectTrigger size="sm" className="min-w-38" aria-label={label}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={system}>{x.t("settings.languageSystem")}</SelectItem>
            {options.map((l) => (
              <SelectItem key={l} value={l}>
                {languageName(l, x.lang)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Item>
      <Item icon={<Monitor aria-hidden />} label={x.pref("theme")}>
        <ToggleGroup
          value={[s.prefs.theme]}
          onValueChange={(v) => v[0] && s.setPrefs({ theme: v[0] as typeof s.prefs.theme })}
          size="sm"
          variant="outline"
          className="items-stretch"
        >
          {(["system", "light", "dark"] as const).map((t) => {
            const Icon = themeIcon[t];
            return (
              // On a small phone each word goes under its icon.
              <ToggleGroupItem
                key={t}
                value={t}
                className="h-auto min-h-7 shrink flex-wrap content-center py-0.5 whitespace-normal"
              >
                <Icon aria-hidden /> {x.t(`settings.themes.${t}`)}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      </Item>
      <Theme />
      <GlassRow icon={<Sparkles aria-hidden />} narrow />
    </Card>
  );
}

/**
 * The theme, for light and dark at once, as discs of the side the window
 * shows: each pick is seen on the whole window as it is made. Settings
 * offers a theme of its own for each side.
 */
function Theme() {
  const s = useStore();
  const x = useText();
  const mode = useDark() ? "dark" : "light";
  const picked = s.prefs[mode === "dark" ? "darkTheme" : "lightTheme"];
  const label = x.pref("lightTheme");
  return (
    <div>
      <Item icon={<Palette aria-hidden />} label={label} />
      <RadioGroup
        value={picked}
        onValueChange={(v) => {
          const id = v as typeof picked;
          s.setPrefs({ lightTheme: id, darkTheme: id });
        }}
        aria-label={label}
        className="grid-cols-[repeat(auto-fit,minmax(calc(3.5rem*var(--words)),1fr))] gap-x-0 gap-y-2 px-2.5 pt-1 pb-3"
      >
        {themeIds.map((id) => (
          <RadioGroupCard
            key={id}
            value={id}
            className="group flex flex-col items-center gap-1.5 rounded-lg py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ThemeDisc id={id} mode={mode} picked={picked === id} mark={<Check />} />
            <span
              className={cn("text-center text-xs", picked === id && "font-medium text-primary")}
            >
              {x.t(`settings.theme.${id}`)}
            </span>
          </RadioGroupCard>
        ))}
      </RadioGroup>
    </div>
  );
}

// The profiles offered for new downloads: the plain quality ones, and the
// device's own whatever it is.
const offered = new Set(["best", "1080p", "720p", "audio"]);

function Downloads({ welcome }: { welcome: Welcome }) {
  const s = useStore();
  const x = useText();
  const pick = usePick();
  const asked = welcome.asks.includes("folder");
  const folder = (s.defaults.spec as { choices?: { folder?: unknown } }).choices?.folder;
  const one = typeof folder === "string";
  const write = (value: string | null) =>
    s
      .edit([
        {
          ref: s.defaults.ref,
          patch: { choices: { folder: value } } as never,
          revision: s.defaults.revision,
        },
      ])
      .then(
        (r) => r.results[0]?.outcome === "changed" || s.toast({ key: "firstStart.notSaved" }),
        () => s.toast({ key: "firstStart.notSaved" }),
      );
  // A folder as a person writes it: a place by where the core has it, under their home folder as `~/…`.
  const { homeShort } = x.name;
  const folderText = (v: string) => {
    const place = parsePlace(v);
    const at = place === undefined ? undefined : x.name?.placeFolder(place.place);
    if (place === undefined) return homeShort(v);
    if (at === undefined) return valueText(bareWords(x), "folder" as Key, v);
    const sep = at.includes("\\") ? "\\" : "/";
    return [homeShort(at.replace(/[\\/]+$/, "")), ...place.under].join(sep);
  };
  // Where each kind of download goes under Sorted by kind, by the places the core ships.
  const placeOf = (type: string) => {
    const place = welcome.folders.sorted.find((p) => p.types.includes(type))?.place;
    return place === undefined
      ? ""
      : x.t(`firstStart.placeName.${place}`, {
          defaultValue: valueText(bareWords(x), "folder" as Key, place),
        });
  };
  const links = useLinks();
  const sortedHint = x.t("firstStart.sortedHint", {
    general: placeOf("general"),
    music: placeOf("music"),
    pictures: placeOf("pictures"),
    channels: placeOf("channels"),
  });
  const shown = shownProfilesOf(s.profiles).filter(
    (p) =>
      (p.builtIn !== undefined && offered.has(p.builtIn as string)) ||
      p.ref.key === s.prefs.activeProfile,
  );
  return (
    <div className="flex flex-col gap-4">
      {asked ? (
        <Card title={x.t("firstStart.whereTheyGo")}>
          <RadioGroup
            value={one ? "one" : "sorted"}
            onValueChange={(v) => void write(v === "one" ? welcome.folders.one : null)}
            className="gap-0 divide-y"
          >
            <Label row className="flex min-w-0 cursor-pointer items-center gap-3 px-4 py-3">
              <RadioGroupItem value="sorted" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium">{x.t("firstStart.sorted")}</span>
                <span className="text-xs text-muted-foreground">{sortedHint}</span>
              </div>
            </Label>
            <Label row className="flex min-w-0 cursor-pointer items-center gap-3 px-4 py-3">
              <RadioGroupItem value="one" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium">{x.t("firstStart.oneFolder")}</span>
                <span className="truncate text-xs text-muted-foreground" dir="ltr">
                  {folderText(one ? folder : welcome.folders.one)}
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={!one}
                onClick={(e) => {
                  e.preventDefault();
                  void pick("folder", x.t("firstStart.pickTitle"), {
                    use: async (path) => {
                      await write(path);
                      return { done: path };
                    },
                  });
                }}
              >
                <FolderOpen aria-hidden /> {x.t("firstStart.change")}
              </Button>
            </Label>
          </RadioGroup>
        </Card>
      ) : null}
      <Card title={x.pref("activeProfile")}>
        <RadioGroup
          value={s.prefs.activeProfile ?? ""}
          onValueChange={(v) => s.setPrefs({ activeProfile: v as string })}
          className="gap-0 divide-y"
        >
          {shown.map((p) => (
            <Label row key={p.ref.key} className="flex cursor-pointer items-center gap-3 px-4 py-3">
              <RadioGroupItem value={p.ref.key} />
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">
                  <bdi>{profileName(x.t, p)}</bdi>
                </span>
                <span className="text-xs text-muted-foreground">
                  {p.builtIn !== undefined && offered.has(p.builtIn as string)
                    ? x.t(`firstStart.profileHint.${p.builtIn}`)
                    : builtInLine(x.t, p)}
                </span>
              </div>
            </Label>
          ))}
        </RadioGroup>
        {servesLinks(s) && (links.one || links.kinds.some((l) => l.on)) ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground" role="status">
              {x.t(links.one ? "firstStart.oneProfile" : "firstStart.soundByItself")}
            </p>
            <Button size="sm" variant="outline" onClick={() => void links.setOne(!links.one)}>
              {x.t(links.one ? "firstStart.byLink" : "firstStart.useOne")}
            </Button>
          </div>
        ) : null}
      </Card>
      <p className="px-1 text-xs text-muted-foreground">{x.t("firstStart.qualityNote")}</p>
    </div>
  );
}

function Background({ welcome }: { welcome: Welcome }) {
  const s = useStore();
  const x = useText();
  return (
    <Card>
      <NotificationsRow shell={s.shell} />
      {welcome.asks.includes("login") ? (
        <LoginRow shell={s.shell} icon={<LogIn aria-hidden />} />
      ) : null}
      <Item
        icon={<ClipboardPaste aria-hidden />}
        label={x.pref("clipboardWatch")}
        hint={x.t("firstStart.clipboardHint")}
      >
        <Switch
          checked={s.prefs.clipboardWatch}
          onCheckedChange={(c) => s.setPrefs({ clipboardWatch: c })}
          aria-label={x.pref("clipboardWatch")}
        />
      </Item>
      {s.shell === undefined ? null : <ShortcutRow shell={s.shell} />}
    </Card>
  );
}

/** What the core says came over from the earlier Arroxy, when it has been answered. */
const useImported = () => {
  const s = useStore();
  return (
    s.queue.notices.find((q) => q.code === "updated")?.params as
      | { readonly imported?: Imported }
      | undefined
  )?.imported;
};

function News({ welcome }: { welcome: Welcome }) {
  const s = useStore();
  const x = useText();
  const imported = useImported();
  const came = imported !== undefined && imported.came.settings > 0;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {x.t(
          welcome.asks.includes("login")
            ? came
              ? "firstStart.newLeadCame"
              : "firstStart.newLead"
            : came
              ? "firstStart.newLeadCameOne"
              : "firstStart.newLeadOne",
        )}
      </p>
      <Card>
        <NotificationsRow shell={s.shell} />
        {welcome.asks.includes("login") ? (
          <LoginRow shell={s.shell} icon={<LogIn aria-hidden />} />
        ) : null}
      </Card>
    </div>
  );
}

// A press writes the setting, as the notice's own actions do, since the
// notice goes with the first answer while this step stays.  A radio already
// shown picked reports no press, so the last one shows at once (`usePress`).
function Privacy() {
  const s = useStore();
  const x = useText();
  const setting = s.settings.find((r) => r.ref.key === "usage_reports");
  // None until the user answers: what an unanswered one ships as isn't an answer.
  const held = (setting?.spec as { readonly value?: boolean } | undefined)?.value;
  const { shown, press } = usePress(held, setting?.revision, (allow) =>
    unsaved(
      s.edit([
        { ref: { _tag: "setting", key: "usage_reports" }, patch: { value: allow } } as never,
      ]),
    ),
  );
  const answer = async (allow: boolean) => {
    if ((await press(allow)) !== undefined) s.toast({ key: "firstStart.notSaved" });
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{x.t("firstStart.reportsWhat")}</p>
      <Card>
        <RadioGroup
          value={shown === undefined ? "" : shown ? "allow" : "decline"}
          onValueChange={(v) => void answer(v === "allow")}
          className="gap-0 divide-y"
        >
          <Label row className="flex cursor-pointer items-center gap-3 px-4 py-3">
            <RadioGroupItem value="allow" />
            <span className="text-sm font-medium">
              {x.t(codeKey("action", "allow_usage_reports"))}
            </span>
          </Label>
          <Label row className="flex cursor-pointer items-center gap-3 px-4 py-3">
            <RadioGroupItem value="decline" />
            <span className="text-sm font-medium">
              {x.t(codeKey("action", "decline_usage_reports"))}
            </span>
          </Label>
        </RadioGroup>
      </Card>
    </div>
  );
}

// Whether a new terminal runs the command Arroxy itself put on the PATH: not
// another program's, a link its package made or one the user removed.  False
// until the shell answers, once the app's start has added the command and the
// PATH was read, which can take seconds, so it is asked when first start
// opens, for its last step.
function useCommandAdded(shell: Shell | undefined) {
  const [added, setAdded] = useState(false);
  useEffect(() => {
    let shown = true;
    shell?.command.state().then(
      (c) => shown && setAdded(c._tag === "installed"),
      // What stands is unknown, so it is not promised; Settings says why.
      () => undefined,
    );
    return () => void (shown = false);
  }, [shell]);
  return added;
}

/**
 * Done's other ways to use Arroxy, each shown only where it works: the
 * download shortcut while the OS gives Arroxy the keys, and the terminal
 * where Arroxy added its command.
 */
function OtherWays({
  shell,
  keys,
  command,
}: {
  shell: Shell;
  keys: Keys | undefined;
  command: boolean;
}) {
  const x = useText();
  const held = useHotkeyState(shell);
  // Until the shell answers, and while the OS holds the keys or does not offer them, no promise.
  const hotkey = held?._tag === "registered" ? keys : undefined;
  if (hotkey === undefined && !command) return null;
  return (
    <div className="w-full">
      <Card>
        {hotkey === undefined ? null : (
          <Item
            icon={<Keyboard aria-hidden />}
            label={x.t("firstStart.hotkeyWay", { keys: keysText(hotkey) })}
            hint={x.t("firstStart.hotkeyWayHint")}
          />
        )}
        {command ? (
          <Item
            icon={<Terminal aria-hidden />}
            label={x.t("firstStart.terminalWay")}
            hint={x
              .t("firstStart.terminalWayHint", { arroxy: "\uE000", help: "\uE001" })
              .split(/([\uE000\uE001])/)
              .map((part, i) =>
                part === "\uE000" || part === "\uE001" ? (
                  <code key={i} className="font-mono whitespace-nowrap" dir="ltr">
                    {part === "\uE000" ? "arroxy" : "arroxy --help"}
                  </code>
                ) : (
                  part
                ),
              )}
          />
        ) : null}
      </Card>
    </div>
  );
}

function Done({ upgraded, command }: { upgraded: boolean; command: boolean }) {
  const s = useStore();
  const x = useText();
  const imported = useImported();
  const waits = s.queue.notices.some((n) => n.code === "usage_reports_unanswered");
  const keys =
    s.prefs.hotkeyOn && s.prefs.hotkey !== undefined ? ofHotkey(s.prefs.hotkey) : undefined;
  return (
    <div className="flex flex-col items-center gap-5">
      <DoneDemo />
      {s.shell !== undefined ? <OtherWays shell={s.shell} keys={keys} command={command} /> : null}
      {upgraded && imported !== undefined && toldShort(x, imported).sentences.length > 0 ? (
        <div className="w-full">
          <Card title={x.t("firstStart.fromEarlier")}>
            <CameOverCard imported={imported} />
          </Card>
        </div>
      ) : null}
      {waits ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Info className="size-3.5" aria-hidden /> {x.t("firstStart.reportsWait")}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">{x.t("firstStart.inSettings")}</p>
    </div>
  );
}
