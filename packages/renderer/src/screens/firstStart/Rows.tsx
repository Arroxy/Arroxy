// The rows first start's steps share: one line of words and controls that
// never wraps its controls under its words, the notifications row and the
// download shortcut's row with its way to try it.  Their words are first
// start's own; the keys, the recorder and the switches are the app's.
import { type ReactNode, useEffect, useState } from "react";
import { Bell, CircleCheck, Info, Keyboard } from "lucide-react";
import { type Keys, ofHotkey, platform, usableHotkey } from "@/commands/keys";
import { keysText } from "@/components/shortcut";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import { type Shell, useStore } from "@/store";
import {
  unavailableKey,
  useAskWhenHeld,
  useHotkeyReading,
  useKeyRecorder,
  heldFor,
  SystemSettingsHint,
} from "@/screens/settings/ThisComputer";

/** A row: its icon, words and hint, and its controls beside them, or under them where the row is too narrow for both. */
export function Item({
  icon,
  label,
  hint,
  children,
}: {
  icon: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-[calc(8.5rem*var(--words))] items-center gap-3">
        <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&>*]:size-4">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{label}</div>
          {hint ? <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div> : null}
        </div>
      </div>
      {children === undefined || children === null ? null : (
        <div className="flex max-w-full items-center gap-2">{children}</div>
      )}
    </div>
  );
}

/** The shortcut's keys as one pill. */
export function KeysPill({ keys }: { keys: Keys }) {
  return (
    <kbd
      dir="ltr"
      className="rounded-md border bg-background px-2 py-0.5 font-sans text-xs whitespace-nowrap text-muted-foreground"
    >
      {keysText(keys)}
    </kbd>
  );
}

const KEYS = "\u0001";
/** A sentence of the catalog with `{keys}` where the keys' pill goes. */
export const withKeys = (text: (keys: string) => string, keys: Keys | undefined) =>
  text(KEYS)
    .split(KEYS)
    .flatMap((part, i) =>
      i === 0 ? [part] : [keys ? <KeysPill key={i} keys={keys} /> : "", part],
    );

/** Notifications: where the OS asks permission (macOS), Allow… sends a test one. */
export function NotificationsRow({ shell }: { shell: Shell | undefined }) {
  const s = useStore();
  const x = useText();
  const [sent, setSent] = useState(false);
  const asks = platform === "mac" && shell !== undefined;
  const on = s.prefs.notifications;
  const label = x.pref("notifications");
  const hint = !asks
    ? x.t("settings.notificationsHint")
    : !on
      ? x.t("firstStart.notificationsOff")
      : !sent
        ? x.t("firstStart.notificationsAsk")
        : null;
  return (
    <Item
      icon={<Bell aria-hidden />}
      label={label}
      hint={
        hint ?? (
          <SystemSettingsHint shell={shell}>
            {x.t("firstStart.notificationsSent")}
          </SystemSettingsHint>
        )
      }
    >
      {asks && on && !sent ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setSent(true);
            void shell.notifications.test().catch(() => undefined);
          }}
        >
          {x.t("firstStart.allow")}
        </Button>
      ) : (
        <Switch
          checked={on}
          onCheckedChange={(c) => s.setPrefs({ notifications: c })}
          aria-label={label}
        />
      )}
    </Item>
  );
}

// The states of trying the shortcut that only the window knows; how the OS
// holds the keys is the shell's `HotkeyState`.  A press while trying is the
// wizard's own and adds nothing, and nothing waits for it.
type Trial = "idle" | "listening" | "asking" | "caught" | "nothing";

/**
 * The download shortcut: its keys and switch, Try it while the OS gives the
 * keys, and what the try finds, with Change… where another app has the keys.
 */
export function ShortcutRow({ shell }: { shell: Shell }) {
  const s = useStore();
  const x = useText();
  const [trial, setTrial] = useState<Trial>("idle");
  const { state: held, failed } = useHotkeyReading(shell);
  const rec = useKeyRecorder(shell);
  const askFor = useAskWhenHeld(shell);
  useEffect(() => {
    let live = true;
    // Once caught, the press is the app's again: the next one downloads.
    const caught = shell.hotkey.caught(() => {
      if (!live) return;
      setTrial("caught");
      void shell.hotkey.tryIt(false).catch(() => undefined);
    });
    return () => {
      live = false;
      caught();
      void shell.hotkey.tryIt(false).catch(() => undefined);
    };
  }, [shell]);
  const keys = s.prefs.hotkey === undefined ? undefined : ofHotkey(s.prefs.hotkey);
  const label = x.pref("hotkeyOn");
  const icon = <Keyboard aria-hidden />;
  const unavailable = held?._tag === "unavailable" ? held : undefined;
  const about = heldFor(held, s.prefs.hotkey);
  const taken = about?._tag === "taken";
  // Keys this app can't use, as a newer core may allow, whether the switch is
  // on or not: none shown, Change offered.
  const unreadable =
    (s.prefs.hotkey !== undefined && !usableHotkey(s.prefs.hotkey)) || about?._tag === "unreadable";
  const needsModifier = about?._tag === "needs_modifier";
  const refused = about?._tag === "refused";
  const stopTrial = () => {
    setTrial("idle");
    void shell.hotkey.tryIt(false).catch(() => undefined);
  };
  // New keys are untried: what the last try found is no longer about them.
  useEffect(() => {
    setTrial((t) => (t === "nothing" ? "idle" : t));
  }, [s.prefs.hotkey]);
  // Turning the shortcut off ends a trial.
  useEffect(() => {
    if (!s.prefs.hotkeyOn && trial !== "idle") stopTrial();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only the switch ends it
  }, [s.prefs.hotkeyOn]);
  // Behind a portal the first ask opens the desktop's own question, and
  // `allowed` is the user saying they answered it.
  const start = (allowed?: boolean) => {
    setTrial("listening");
    shell.hotkey.tryIt(true).then(
      (h) => {
        // The shell answers how the shortcut stands after the ask, and tells
        // the change, which `useHotkeyReading` shows.
        if (h._tag === "refused")
          setTrial((t) => (t !== "listening" ? t : allowed ? "idle" : "asking"));
      },
      () => undefined,
    );
  };
  if (unavailable)
    return <Item icon={icon} label={label} hint={x.t(unavailableKey(unavailable))} />;
  // The shell couldn't say how the shortcut stands, and hasn't told since.
  if (failed && held === undefined)
    return <Item icon={icon} label={label} hint={x.t("firstStart.shortcutUnknown")} />;
  const change = (
    <Button
      size="sm"
      variant="outline"
      aria-label={rec.recording ? undefined : x.t("settings.hotkeyChangeName")}
      {...rec.button}
    >
      {x.t(rec.recording ? "settings.hotkeyRecording" : "firstStart.change")}
    </Button>
  );
  if (needsModifier)
    return (
      <Item
        icon={icon}
        label={label}
        hint={
          <span role="status">
            {rec.hint ??
              x.t("firstStart.shortcutNeedsModifierKde5", { keys: keys ? keysText(keys) : "" })}
          </span>
        }
      >
        {keys ? <KeysPill keys={keys} /> : null}
        {change}
      </Item>
    );
  if (unreadable)
    return (
      <Item
        icon={icon}
        label={label}
        hint={<span role="status">{rec.hint ?? x.t("settings.hotkeyUnreadable")}</span>}
      >
        {change}
      </Item>
    );
  if (taken)
    return (
      <Item
        icon={icon}
        label={label}
        hint={
          <span role="status">
            {rec.hint ?? x.t("firstStart.shortcutTaken", { keys: keys ? keysText(keys) : "" })}
          </span>
        }
      >
        {keys ? <KeysPill keys={keys} /> : null}
        {change}
      </Item>
    );
  const panel = (text: ReactNode, mark: ReactNode, buttons: ReactNode) => (
    <div
      role="status"
      className="mx-4 mb-3 flex items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm"
    >
      {mark}
      <span className="flex-1">{text}</span>
      {buttons}
    </div>
  );
  const info = <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
  const keyboard = <Keyboard className="size-4 shrink-0 text-primary" aria-hidden />;
  const again = (
    <Button size="xs" variant="outline" onClick={() => start(true)}>
      {x.t("firstStart.tryAgain")}
    </Button>
  );
  const changeSmall = (
    <Button
      size="xs"
      variant="outline"
      aria-label={rec.recording ? undefined : x.t("settings.hotkeyChangeName")}
      {...rec.button}
    >
      {x.t(rec.recording ? "settings.hotkeyRecording" : "firstStart.change")}
    </Button>
  );
  const notNow = (
    <Button size="xs" variant="outline" onClick={stopTrial}>
      {x.t("firstStart.notNow")}
    </Button>
  );
  const sentence = (key: string) => withKeys((k) => x.t(key, { keys: k }), keys);
  const below = !s.prefs.hotkeyOn
    ? undefined
    : trial === "caught"
      ? panel(
          sentence("firstStart.shortcutCaught"),
          <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />,
          again,
        )
      : trial === "asking"
        ? panel(
            sentence("firstStart.shortcutAsking"),
            keyboard,
            <>
              <Button size="xs" variant="outline" onClick={() => start(true)}>
                {x.t("firstStart.allowed")}
              </Button>
              {notNow}
            </>,
          )
        : trial === "nothing" || (trial === "idle" && refused)
          ? panel(
              rec.hint ??
                sentence(
                  trial === "nothing" ? "firstStart.shortcutNothing" : "firstStart.shortcutRefused",
                ),
              info,
              <>
                {again}
                {changeSmall}
              </>,
            )
          : trial === "listening"
            ? panel(
                sentence("firstStart.shortcutListening"),
                keyboard,
                <>
                  <Button size="xs" variant="outline" onClick={() => setTrial("nothing")}>
                    {x.t("firstStart.nothingHappens")}
                  </Button>
                  {notNow}
                </>,
              )
            : undefined;
  return (
    <div className="flex flex-col">
      <Item icon={icon} label={label} hint={x.t("firstStart.hotkeyHint")}>
        {keys ? <KeysPill keys={keys} /> : null}
        {s.prefs.hotkeyOn && trial === "idle" && !refused ? (
          <Button size="sm" variant="outline" onClick={() => start()}>
            {x.t("firstStart.tryIt")}
          </Button>
        ) : null}
        <Switch
          checked={s.prefs.hotkeyOn}
          onCheckedChange={(c) => {
            s.setPrefs({ hotkeyOn: c });
            // Behind a Wayland portal turning it on is what asks the desktop for its keys.
            askFor(c ? s.prefs.hotkey : undefined);
          }}
          aria-label={label}
        />
      </Item>
      {below}
    </div>
  );
}
