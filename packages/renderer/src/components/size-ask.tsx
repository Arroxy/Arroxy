// The yes to a write's size (`view/size.ts`), asked in place of the buttons
// it stands for, so nothing else on the screen waits on it.
import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Action, Fill, WriteReport } from "@/store";
import { unsavedIn } from "@/view/refused";
import { type Size, sizeSkipped, sizeYes } from "@/view/size";

type Ask = {
  size: Size;
  /** The one download the ask is about, named in its question, so a new ask reads as new. */
  about?: string | undefined;
  /** The yes is on its way. */
  busy?: boolean;
  /** Why the last yes didn't land, said under the ask's words. */
  problem?: ReactNode;
  onYes: () => void;
  /** One level back, to the buttons the ask stood in for. */
  onBack: () => void;
  /**
   * Where focus goes when the ask goes away with focus in its buttons, however
   * it went (Back, Escape, a yes that started nothing or one that went
   * through): `returnTo` while it is there and enabled, else `fallback`.
   * Neither is needed by a caller that places focus itself.
   */
  returnTo?: RefObject<HTMLElement | null>;
  fallback?: RefObject<HTMLElement | null>;
  /** The notice line's size of button, rather than a pane's. */
  small?: boolean;
  /** A list's Download asking, by what its site calls its entries: the chooser's own one line, and Start all with Cancel. */
  list?: string | undefined;
  /** A list row's line, which warns: what the count means, said as an alert. */
  alert?: boolean;
};

/** The yes a size asks, in the window's words: its question, and why Arroxy asks. */
function useSizeText() {
  const x = useText();
  return (s: Size, about?: string, list?: string, alert?: boolean) => {
    // What the yes does, as the core says (`Size.paused`): start them, or add them paused.
    const k = s.paused ? ("size.paused." as const) : ("size." as const);
    return {
      title:
        list && s.count !== undefined
          ? alert
            ? x.t("size.listRow", { count: s.count, entryWord: list })
            : x.t(`${k}listTitle`, { count: s.count, entryWord: list })
          : about
            ? s.count === undefined
              ? x.t(`${k}unknownFrom`, { about })
              : x.t(s.known ? `${k}knownFrom` : `${k}upToFrom`, { count: s.count, about })
            : s.count === undefined
              ? x.t(`${k}unknown`)
              : x.t(s.known ? `${k}known` : `${k}upTo`, { count: s.count }),
      why:
        list && s.count !== undefined
          ? undefined
          : x.t(s.count === undefined ? `${k}notCounted` : `${k}many`),
    };
  };
}

/**
 * The ask's two halves, for a caller that places them apart, as a pane's
 * footer does: its words, and its buttons as a group the words name. Start
 * them calls `onYes`; Back or Escape `onBack`. Focus starts on Back, so a
 * second Enter on the button that opened the ask, or its key repeat, starts
 * nothing.
 */
export function useSizeAsk({
  size,
  about,
  busy = false,
  problem,
  onYes,
  onBack,
  returnTo,
  fallback,
  small,
  list,
  alert,
}: Ask): {
  words: ReactNode;
  buttons: ReactNode;
} {
  const x = useText();
  const text = useSizeText()(size, about, list, alert);
  const title = useId();
  const why = useId();
  const button = small ? "xs" : "sm";
  const group = useRef<HTMLDivElement>(null);
  const targets = useRef({ returnTo, fallback });
  targets.current = { returnTo, fallback };
  // Layout cleanups run before the group leaves the page, so focus can still be seen in it;
  // the move waits for the commit to finish, so the target is read as the same commit left it,
  // and a group still on the page then (Strict Mode's trial unmount) hands nothing back.
  useLayoutEffect(() => {
    const node = group.current;
    return () => {
      if (!node?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (node.isConnected) return;
        const { returnTo: to, fallback: other } = targets.current;
        const ready = (e: HTMLElement | null | undefined) =>
          e?.isConnected && !(e as HTMLButtonElement).disabled ? e : undefined;
        (ready(to?.current) ?? ready(other?.current))?.focus();
      });
    };
  }, []);
  return {
    words: (
      <>
        <span
          id={title}
          role={alert && list && size.count !== undefined ? "alert" : undefined}
          className="font-semibold text-foreground"
        >
          {text.title}
        </span>{" "}
        {text.why ? <span id={why}>{text.why}</span> : null}
        {problem ? (
          <span role="alert" className="block text-destructive">
            {problem}
          </span>
        ) : null}
      </>
    ),
    buttons: (
      <div
        ref={group}
        role="group"
        aria-labelledby={title}
        aria-describedby={text.why ? why : undefined}
        className="flex shrink-0 items-center gap-2"
        onKeyDown={(e) => {
          // One level back: the ask, not the pane around it (the command table skips a
          // prevented key).
          if (e.key !== "Escape") return;
          e.preventDefault();
          if (!busy) onBack();
        }}
      >
        <Button
          size={button}
          disabled={busy}
          focusableWhenDisabled
          aria-busy={busy || undefined}
          onClick={onYes}
        >
          {busy ? <Spinner aria-hidden className="size-3" /> : null}
          {list && size.count !== undefined
            ? x.t(size.paused ? "size.paused.all" : "size.startAll", { count: size.count })
            : x.t(size.paused ? "size.paused.yes" : "size.yes")}
        </Button>
        <Button
          size={button}
          variant="outline"
          autoFocus
          disabled={busy}
          focusableWhenDisabled
          onClick={onBack}
        >
          {x.t(list && size.count !== undefined ? "size.cancel" : "size.back")}
        </Button>
      </div>
    ),
  };
}

/** The ask on a line of its own: its words, then its buttons. */
export function SizeAsk({ className, ...ask }: Ask & { className?: string }) {
  const { words, buttons } = useSizeAsk(ask);
  return (
    <div className={cn("flex basis-full flex-col gap-2", className)}>
      <p className="text-muted-foreground">{words}</p>
      {buttons}
    </div>
  );
}

/**
 * Runs a line of actions through `run`, asking the yes to one's size first
 * where the action says its size asks one, or the core skipped it for want
 * of it. While it asks, `ask` stands in for the line's buttons, and its yes
 * goes as the line now holds the action (`current`): refused, or answered
 * with no report, as for a call that failed, `run` says why (`useAct` does,
 * in a toast) and the ask stays to try again. When the ask goes away, focus
 * returns to the action's button,
 * which `button(code)` binds, or to the line (`line`) once it is gone.
 */
export function useActionAsk(
  run: (a: Action, fills?: ReadonlyArray<Fill>) => Promise<WriteReport | undefined> | undefined,
  current: ReadonlyArray<Action>,
): {
  press: (a: Action) => Promise<void>;
  ask: ReactNode;
  button: (code: string) => (b: HTMLButtonElement | null) => void;
  line: RefObject<HTMLDivElement | null>;
} {
  const [sizing, setSizing] = useState<{ readonly code: string; readonly size: Size }>();
  const [busy, setBusy] = useState(false);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const line = useRef<HTMLDivElement>(null);
  const asked = sizing && current.find((a) => a.code === sizing.code);
  const back = () => {
    setSizing(undefined);
  };
  const returnTo = {
    get current() {
      return sizing ? (buttons.current[sizing.code] ?? null) : null;
    },
  };
  const send = async (a: Action, shown?: Size) => {
    const yes = shown !== undefined;
    setBusy(true);
    try {
      const r = await run(a, yes ? sizeYes(a, shown) : []);
      // A call that didn't land, which `run` said why: the ask stays.
      if (r === undefined) return;
      const size = sizeSkipped(r);
      if (size) return setSizing({ code: a.code, size });
      // A yes the core refused, which `run` said why: the ask stays.
      if (yes && unsavedIn(r)) return;
      if (yes) back();
    } finally {
      setBusy(false);
    }
  };
  return {
    press: async (a) => {
      if (a.size?.ask) return setSizing({ code: a.code, size: a.size });
      await send(a);
    },
    // An action the line no longer holds has nothing left to ask about.
    ask:
      sizing && asked ? (
        <SizeAsk
          small
          className="ps-6"
          size={sizing.size}
          busy={busy}
          onYes={() => void send(asked, sizing.size)}
          onBack={back}
          returnTo={returnTo}
          fallback={line}
        />
      ) : undefined,
    button: (code) => (b) => {
      buttons.current[code] = b;
    },
    line,
  };
}
