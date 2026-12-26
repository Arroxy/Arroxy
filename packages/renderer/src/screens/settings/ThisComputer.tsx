// Settings' This computer: what the desktop app does on the computer it
// runs on, which its shell carries out and a browser window has none of but
// the last group, the questions that may stop asking (Questions.tsx).
// Keeping downloads after the window closes, where the desktop shows the
// tray icon; the OS notifications, which on macOS start on before macOS has
// asked, so the row says macOS asks at the first one; the download shortcut, whose keys are
// recorded here; filling in copied links, which the shell watches for; and the `arroxy` command on the PATH,
// as the shell says it stands, with Install or Remove where they change it.
//
// **Users learn the CLI exists from the app and the website, never from an
// installer line:** first start's last screen and this row say it exists,
// with `arroxy --help`, and the website has a page for it.  Why: an installer line is easy to miss, and
// not every installer can show one.
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Group, Row } from "@/components/page";
import { Shortcut } from "@/components/shortcut";
import { hotkeyCompanions } from "@arroxy/contract/writes";
import {
  type Hotkey,
  hotkeyOs,
  type Keys,
  ofHotkey,
  parts,
  platform,
  recorded,
  usableHotkey,
} from "@/commands/keys";
import {
  type CommandState,
  type HotkeyState,
  type UnsavedLines,
  type Shell,
  useStore,
} from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useLineText } from "@/view/refused";
import { usePrefReset } from "./device";
import { Questions } from "./Questions";

/** A notifications hint with the button that opens macOS's Notifications pane. */
export function SystemSettingsHint({
  shell,
  children,
}: {
  shell: Shell | undefined;
  children: ReactNode;
}) {
  const x = useText();
  return (
    <span className="flex flex-col items-start gap-1.5">
      <span>{children}</span>
      <Button
        size="xs"
        variant="outline"
        onClick={() => void shell?.notifications.openSettings().catch(() => false)}
      >
        {x.t("firstStart.openSystemSettings")}
      </Button>
    </span>
  );
}

/** `children`: the core's settings that belong here, such as start at login. */
export function ThisComputer({ shell, children }: { shell: Shell; children: ReactNode }) {
  const s = useStore();
  const x = useText();
  // Undefined until the shell answers; a shell that can't tell has the icon.
  const [tray, setTray] = useState<boolean>();
  useEffect(() => {
    let shown = true;
    shell.tray().then(
      (t) => shown && setTray(t),
      () => shown && setTray(true),
    );
    return () => void (shown = false);
  }, [shell]);
  const closeReset = usePrefReset("closeToTray");
  const notifyReset = usePrefReset("notifications");
  const clipboardReset = usePrefReset("clipboardWatch");
  return (
    <>
      <Group title={x.t("settings.startAndClose")}>
        {children}
        {tray === false ? (
          <Row label={x.t("settings.closeQuits")} hint={x.t("settings.noTray")} />
        ) : (
          <Row
            label={x.pref("closeToTray")}
            hint={x.t("settings.closeToTrayHint")}
            reset={closeReset}
            also={x.t("settings.also.closeToTray")}
          >
            <Switch
              checked={s.prefs.closeToTray}
              onCheckedChange={(c) => s.setPrefs({ closeToTray: c })}
              aria-label={x.pref("closeToTray")}
            />
          </Row>
        )}
      </Group>
      <Group title={x.t("settings.notificationsTitle")}>
        <Row
          label={x.pref("notifications")}
          hint={
            platform === "mac" ? (
              <SystemSettingsHint shell={shell}>
                {x.t("settings.notificationsHint")} {x.t("settings.notificationsMacAsks")}
              </SystemSettingsHint>
            ) : (
              x.t("settings.notificationsHint")
            )
          }
          reset={notifyReset}
          also={`${x.t("settings.notificationsHint")} ${x.t("settings.also.notifications")}`}
        >
          <Switch
            checked={s.prefs.notifications}
            onCheckedChange={(c) => s.setPrefs({ notifications: c })}
            aria-label={x.pref("notifications")}
          />
        </Row>
      </Group>
      <Group title={x.t("settings.addingLinks")}>
        <HotkeyRow shell={shell} />
        <Row
          label={x.pref("clipboardWatch")}
          hint={x.t("settings.clipboardWatchHint")}
          reset={clipboardReset}
          also={x.t("settings.also.clipboardWatch")}
        >
          <Switch
            checked={s.prefs.clipboardWatch}
            onCheckedChange={(c) => s.setPrefs({ clipboardWatch: c })}
            aria-label={x.pref("clipboardWatch")}
          />
        </Row>
      </Group>
      <Group title={x.t("settings.commandLine")}>
        <CommandRow shell={shell} />
      </Group>
      <Questions />
    </>
  );
}

// Which of a refusal's sentences fits this OS: what a modifier is called
// and what Alt alone does differ.
const refusedVariant = (why: string) =>
  why === "modifier" || why === "altAlone" ? (hotkeyOs === "mac" ? "Mac" : "Other") : "";

/** The words for why a shortcut for every app can't be had here. */
export const unavailableKey = (held: Extract<HotkeyState, { _tag: "unavailable" }>) =>
  held.reason === "xwayland_kde"
    ? "firstStart.shortcutXwaylandKde"
    : held.reason === "xwayland_kde5"
      ? "firstStart.shortcutXwaylandKde5"
      : held.reason === "xwayland"
        ? "firstStart.shortcutXwayland"
        : "firstStart.shortcutUnavailable";

/**
 * The user's act of asking for the shortcut with `hotkey`, once the shell
 * holds those keys: the shell reads the device's keys from the core itself,
 * so an ask sent when the user acts reaches it before them, and asks the
 * OS for the keys it has then.  Behind a portal the shell holds the keys
 * back as `unasked`, or `refused`; that is when the act is sent.
 */
export function useAskWhenHeld(shell: Shell) {
  const waiting = useRef<() => void>(undefined);
  useEffect(() => () => waiting.current?.(), []);
  return (hotkey: Hotkey | undefined) => {
    waiting.current?.();
    if (hotkey === undefined) return;
    const want = ofHotkey(hotkey);
    const ready = (h: HotkeyState) =>
      (h._tag === "unasked" || h._tag === "refused") && ofHotkey(h.keys) === want;
    let off = () => {};
    const done = () => {
      off();
      if (waiting.current === done) waiting.current = undefined;
    };
    const ask = () => {
      done();
      void shell.hotkey.ask().catch(() => undefined);
    };
    waiting.current = done;
    off = shell.hotkey.on((h) => {
      if (ready(h)) ask();
      // Held or turned away without a wait: nothing is left to ask.
      else if ("keys" in h && ofHotkey(h.keys) === want) done();
    });
    shell.hotkey.state().then(
      (h) => {
        if (waiting.current !== done) return;
        if (ready(h)) ask();
        // The shell already holds these keys: nothing is left to wait for.
        else if ("keys" in h && ofHotkey(h.keys) === want) done();
      },
      () => undefined,
    );
  };
}

/**
 * Records the next keys pressed as the download shortcut, for a Change button
 * (`button` holds its props): Escape or leaving keeps the old ones, and keys
 * the hotkey can't be say why, in `hint`, and wait for others. Recording keys
 * is asking for the shortcut, so it turns it on with them. While it records,
 * the shell lets go of the shortcut's keys, so pressing the keys it has now
 * records them rather than downloading the copied link; leaving the button,
 * as when the window loses focus, stops it.
 */
export function useKeyRecorder(shell: Shell) {
  const s = useStore();
  const x = useText();
  const line = useLineText();
  const [recording, setRecording] = useState(false);
  const askFor = useAskWhenHeld(shell);
  useEffect(() => {
    if (!recording) return;
    shell.hotkey.pause(true).catch(() => {});
    return () => void shell.hotkey.pause(false).catch(() => {});
  }, [shell, recording]);
  // Why the last keys pressed can't be the shortcut: the window's reason
  // (`recorded`), or the core's, for keys its own OS keeps, which needn't
  // be the window's OS, so it reads without the window's key names.
  const [refused, setRefused] = useState<
    | {
        why: NonNullable<Extract<ReturnType<typeof recorded>, { _tag: "refused" }>>["why"];
        keys: Keys;
      }
    | { core: UnsavedLines[number] }
  >();
  const stop = useCallback(() => {
    setRecording(false);
    setRefused(undefined);
  }, []);
  // The button leaving, whatever the reason, ends the recording: a button
  // that is gone gets no blur to end it, and the shortcut's keys would stay
  // let go of.  A stable callback, so only unmounting runs its cleanup.
  const ref = useCallback(() => stop, [stop]);
  const shown = (k: Keys) => parts(k).join(platform === "mac" ? "" : "+");
  /** What the row says while it records: to press the keys, or why the last ones can't be. */
  const hint = !recording
    ? undefined
    : refused && "core" in refused
      ? line(refused.core)
      : refused
        ? x.t(`settings.hotkeyRefused.${refused.why}${refusedVariant(refused.why)}`, {
            keys: shown(refused.keys),
            primary: shown("Mod"),
            hold: x
              .lists({ type: "disjunction" })
              .format(
                hotkeyCompanions(hotkeyOs).map((m) => shown(m === "shift" ? "Shift" : "Alt")),
              ),
            alt: shown("Alt"),
          })
        : x.t("settings.hotkeyPress");
  const button = {
    ref,
    "aria-pressed": recording,
    onClick: () => setRecording(true),
    onBlur: stop,
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if (!recording) return;
      const held = e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
      // Tab and Shift+Tab leave, which keeps the old keys.
      if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !held) return stop();
      const r = recorded(e.nativeEvent);
      if (r === undefined) return;
      if (r._tag === "refused") return setRefused(r);
      // Kept, the keys show once the core has them; refused, the
      // row records again, saying why, unless the user moved on.
      const target = e.currentTarget;
      askFor(r.hotkey);
      s.setPrefs(
        { hotkey: r.hotkey, hotkeyOn: true },
        {
          refused: (why) => {
            askFor(undefined);
            const core =
              "lines" in why
                ? why.lines.find((w) => w.kind === "problem" && w.code === "hotkey_os_keys")
                : undefined;
            if (core === undefined || document.activeElement !== target) return false;
            setRecording(true);
            setRefused({ core });
            return true;
          },
        },
      );
      stop();
    },
  };
  return { recording, refused: refused !== undefined, hint, button };
}

/**
 * The download shortcut: its keys, Change, which records the next keys
 * pressed (`useKeyRecorder`), and its switch. While the OS refuses the keys
 * it shows, the hint says so instead.
 */
function HotkeyRow({ shell }: { shell: Shell }) {
  const s = useStore();
  const x = useText();
  const { state: held, failed: cantTell } = useHotkeyReading(shell);
  const askFor = useAskWhenHeld(shell);
  const forShown = s.prefs.hotkeyOn ? heldFor(held, s.prefs.hotkey) : undefined;
  const taken = forShown?._tag === "taken";
  // Keys this app can't use, as a newer core may allow, whether the switch is
  // on or not: none shown, Change offered.
  const unreadable =
    (s.prefs.hotkey !== undefined && !usableHotkey(s.prefs.hotkey)) ||
    forShown?._tag === "unreadable";
  // Keys the desktop shows other apps only with a modifier held, set while it did so.
  const needsModifier = forShown?._tag === "needs_modifier";
  const reset = usePrefReset("hotkeyOn", "hotkey");
  const { recording, refused, hint: recordingHint, button } = useKeyRecorder(shell);
  const shown = (k: Keys) => parts(k).join(platform === "mac" ? "" : "+");
  // Where no shortcut for every app can be had, the row says why and offers
  // none: its switch is drawn off and disabled, and the saved preference
  // waits underneath for a desktop that can.
  const unavailable = held?._tag === "unavailable" ? held : undefined;
  // The same where the shell can't say how the shortcut stands.
  const noShortcut = unavailable !== undefined || cantTell;
  const idle = taken
    ? x.t("settings.hotkeyTaken", { keys: shown(ofHotkey(forShown.keys)) })
    : unreadable
      ? x.t("settings.hotkeyUnreadable")
      : needsModifier
        ? x.t("firstStart.shortcutNeedsModifierKde5", { keys: shown(ofHotkey(forShown.keys)) })
        : unavailable
          ? x.t(unavailableKey(unavailable))
          : cantTell
            ? x.t("firstStart.shortcutUnknown")
            : x.t("settings.hotkeyHint");
  const hint = recordingHint ?? idle;
  return (
    <Row
      label={x.pref("hotkeyOn")}
      also={`${x.t("settings.hotkeyHint")} ${x.t("settings.also.hotkeyOn")}`}
      hint={
        // One live region throughout, so the first words of recording are read out too.
        // The hint shown before recording holds the row's height under it, so
        // starting or stopping moves nothing below; only a longer refusal grows it.
        <span className="grid">
          <span
            role="status"
            className={cn(
              "col-start-1 row-start-1",
              refused
                ? "text-foreground"
                : (taken || unreadable || needsModifier) && !recording
                  ? "text-warning"
                  : undefined,
            )}
          >
            {hint}
          </span>
          {recording ? (
            <span aria-hidden className="invisible col-start-1 row-start-1">
              {idle}
            </span>
          ) : null}
        </span>
      }
      reset={reset}
    >
      <span className="flex items-center gap-2">
        {s.prefs.hotkey && !noShortcut && !unreadable ? (
          <Shortcut
            keys={ofHotkey(s.prefs.hotkey)}
            className={
              recording || !s.prefs.hotkeyOn || taken || needsModifier
                ? "text-muted-foreground"
                : ""
            }
          />
        ) : null}
        {noShortcut ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={recording ? undefined : x.t("settings.hotkeyChangeName")}
            {...button}
          >
            {x.t(recording ? "settings.hotkeyRecording" : "settings.hotkeyChange")}
          </Button>
        )}
        <Switch
          checked={s.prefs.hotkeyOn && !noShortcut}
          disabled={noShortcut}
          onCheckedChange={(c) => {
            s.setPrefs({ hotkeyOn: c });
            // Behind a Wayland portal turning it on is what asks the desktop for its keys.
            askFor(c ? s.prefs.hotkey : undefined);
          }}
          aria-label={x.pref("hotkeyOn")}
        />
      </span>
    </Row>
  );
}

/**
 * `held` when it is about `hotkey`, the keys the window shows; undefined for
 * a state about other keys, such as the ones before Change, which says
 * nothing of the new ones until the shell tells.  A state with no keys is
 * about whatever keys are set.
 */
export const heldFor = (held: HotkeyState | undefined, hotkey: Hotkey | undefined) =>
  held === undefined ||
  !("keys" in held) ||
  (hotkey !== undefined && ofHotkey(held.keys) === ofHotkey(hotkey))
    ? held
    : undefined;

/**
 * How the OS holds the shortcut, as the shell says, until the row goes;
 * undefined until it answers, or if it can't.
 */
export function useHotkeyState(shell: Shell) {
  return useHotkeyReading(shell).state;
}

/**
 * `useHotkeyState`, and whether the shell failed to say how the shortcut
 * stands, which leaves the state undefined for good.
 */
export function useHotkeyReading(shell: Shell) {
  const [state, setState] = useState<HotkeyState>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let shown = true;
    // The bridge's order: listen, then read. A change heard before the
    // answer is newer than it, so it wins.
    const stop = shell.hotkey.on((h) => shown && setState(h));
    shell.hotkey.state().then(
      (h) => shown && setState((now) => now ?? h),
      () => shown && setFailed(true),
    );
    return () => {
      shown = false;
      stop();
    };
  }, [shell]);
  return { state, failed: failed && state === undefined };
}

// What each state of the command offers, as `CommandState` says each
// verb changes it.
const offers = (c: CommandState): ReadonlyArray<"install" | "remove"> =>
  c._tag === "installed"
    ? ["remove"]
    : c._tag === "off_path"
      ? ["install", "remove"]
      : c._tag === "unknown"
        ? c.where === undefined
          ? ["install"]
          : ["remove"]
        : c._tag === "removed" || c._tag === "missing"
          ? ["install"]
          : (c._tag === "by_package" || c._tag === "elsewhere") && c.left !== undefined
            ? ["remove"]
            : [];

/** The `arroxy` command's row: how it stands, with Install or Remove. */
export function CommandRow({ shell }: { shell: Shell }) {
  const s = useStore();
  const x = useText();
  const [state, setState] = useState<CommandState>();
  // Why the shell couldn't say how the command stands.
  const [unread, setUnread] = useState<{ readonly by: unknown }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let shown = true;
    shell.command.state().then(
      (c) => shown && setState(c),
      (e: unknown) => shown && setUnread({ by: e }),
    );
    return () => void (shown = false);
  }, [shell]);
  // The pressed button is disabled while its call runs and goes away once
  // the state changes, either of which drops focus to the page: it goes
  // back to that button if it is still there, else to the row's first.
  const buttons = useRef<HTMLSpanElement>(null);
  const [settled, setSettled] = useState<{ op: "install" | "remove" }>();
  useEffect(() => {
    if (!settled || document.activeElement !== document.body) return;
    const row = buttons.current;
    (
      row?.querySelector<HTMLElement>(`[data-op="${settled.op}"]`) ?? row?.querySelector("button")
    )?.focus({
      preventScroll: true,
    });
  }, [settled]);
  const run = (op: "install" | "remove") => {
    setBusy(true);
    shell.command[op]()
      .then(setState, (e: unknown) =>
        s.toast({
          key: "settings.cliNotChanged",
          values: { reason: x.failure(e) },
        }),
      )
      .finally(() => {
        setBusy(false);
        setSettled({ op });
      });
  };
  const where = state && "where" in state ? state.where : undefined;
  // A sentence with the command's path and name in it, set as code is, and
  // `left`, the path of the app's own that `at` shadows.
  const withPath = (key: string, at = where, left?: string) =>
    x
      .t(key, { where: "\uE000", arroxy: "\uE001", left: "\uE002" })
      .split(/([\uE000-\uE002])/)
      .map((part, i) =>
        part === "\uE000" || part === "\uE002" ? (
          <code
            key={i}
            className="font-mono [overflow-wrap:anywhere]"
            dir="ltr"
            title={part === "\uE000" ? at : left}
          >
            {x.name.homeShort((part === "\uE000" ? at : left) ?? "")}
          </code>
        ) : part === "\uE001" ? (
          <code key={i} className="font-mono" dir="ltr">
            arroxy
          </code>
        ) : (
          part
        ),
      );
  // Where the command exists, an agent app added from Agents runs it, so
  // Remove stops that app too (`agentHost`, packages/shell/src/command.ts).
  // An own command another shadows may be the one an app added earlier runs.
  const usedByAgents =
    state?._tag === "installed" ||
    state?._tag === "off_path" ||
    state?._tag === "unknown" ||
    (state !== undefined && "left" in state && state.left !== undefined);
  const hint =
    state === undefined ? (
      unread === undefined ? undefined : (
        x.t("settings.cliNotRead", { reason: x.failure(unread.by) })
      )
    ) : state._tag === "installed" ? (
      <>
        {withPath("settings.cliState.installed")}{" "}
        <code className="font-mono" dir="ltr">
          arroxy --help
        </code>
        .
      </>
    ) : state._tag === "unsupported" ? (
      withPath(`settings.cliUnsupported.${state.reason}`)
    ) : state._tag === "by_package" && state.left !== undefined ? (
      <>
        {withPath("settings.cliState.by_package")} {withPath("settings.cliLeft", state.left)}
      </>
    ) : state._tag === "elsewhere" && state.left !== undefined ? (
      withPath("settings.cliElsewhereLeft", where, state.left)
    ) : (
      withPath(`settings.cliState.${state._tag}${state._tag === "unknown" && where ? "At" : ""}`)
    );
  const hintWithAgents =
    usedByAgents && where ? (
      <>
        {hint} {x.t("settings.cliAgentsUse")}
      </>
    ) : (
      hint
    );
  return (
    <Row label={x.t("settings.cli")} hint={hintWithAgents} also={x.t("settings.also.cli")}>
      {state ? (
        <span ref={buttons} className="flex flex-wrap gap-2">
          {offers(state).map((op) => (
            <Button
              key={op}
              data-op={op}
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run(op)}
              aria-label={x.t(
                op === "install" ? "settings.cliInstallName" : "settings.cliRemoveName",
              )}
            >
              {op === "install" ? <Terminal aria-hidden /> : null}
              {x.t(op === "install" ? "settings.cliInstall" : "settings.cliRemove")}
            </Button>
          ))}
        </span>
      ) : null}
    </Row>
  );
}
