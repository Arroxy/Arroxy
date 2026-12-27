// The last minute before Sleep when done puts the computer to sleep, on
// every screen: how long is left, and Cancel.
import {
  type ComponentProps,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { Moon } from "lucide-react";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { typedIn } from "@/lib/direction";
import { useStore } from "@/store";
import { useAct } from "@/view/action";

const MINUTE = 60;
// What keeps the keyboard from Cancel: a field, and what is open over the screen
// (a list on the screen itself, such as Settings' sections, isn't `data-open`).
const KEEPS = `${typedIn}, [role$=dialog], [role=menu], [role=listbox][data-open]`;
// How long Cancel leaves Enter and Space alone once it took the keyboard, and
// after each letter: the window may come over an app the person is typing in.
const DEAF_MS = 1000;
// When the window last came to the front.  The app opens it for the countdown
// as this page draws the bar, so it may have come up to this long before.
let cameAt = -Infinity;
window.addEventListener("focus", () => (cameAt = performance.now()));
const JUST_CAME_MS = 2000;
// This device's clock may differ from the core's, whose time it is: never more than the whole countdown is left.
const left = (at: string) =>
  Math.min(MINUTE, Math.max(0, Math.ceil((Date.parse(at) - Date.now()) / 1000)));

/**
 * The bar as it looks `seconds` before the sleep: `said` is what a screen
 * reader hears, `cancel` its button's own, absent where the core offers none,
 * and `from` what Cancel took the keyboard from.
 */
export function SleepCountdown({
  seconds,
  said,
  cancel,
  from,
}: {
  seconds: number;
  said?: string;
  cancel?: Pick<ComponentProps<typeof Button>, "ref" | "onClick" | "onKeyDown"> | undefined;
  from?: RefObject<HTMLElement | null>;
}) {
  const x = useText();
  return (
    <TopBar
      label={x.t("sleep.label")}
      slot="sleep-bar"
      next="[data-sidebar=menu-button]"
      from={from}
    >
      <Moon className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 basis-[min(16rem,calc(100%-1.75rem))]">
        {/* Said once to a screen reader, not at every second. */}
        <span className="sr-only" role="status">
          {said}
        </span>
        <span aria-hidden className="tabular-nums">
          {x.t("sleep.in", { seconds })}
        </span>
      </span>
      {cancel ? (
        <Button size="sm" className="ms-auto shrink-0" {...cancel}>
          {x.t("sleep.cancel")}
        </Button>
      ) : null}
    </TopBar>
  );
}

/** The countdown to `at`, when the computer sleeps. */
export function SleepBar({ at }: { at: string }) {
  const x = useText();
  const act = useAct();
  const { queue } = useStore();
  const [seconds, setSeconds] = useState(() => left(at));
  useEffect(() => {
    setSeconds(left(at));
    const ticking = setInterval(() => setSeconds(left(at)), 1000);
    return () => clearInterval(ticking);
  }, [at]);
  // Said once the region is there: many screen readers pass over one that comes with its text.
  const [said, setSaid] = useState("");
  const soon = x.t("sleep.soon");
  useEffect(() => {
    const t = setTimeout(() => setSaid(soon), 200);
    return () => clearTimeout(t);
  }, [soon]);
  const cancel = queue.actions.find((a) => a.code === "dont_sleep");
  // Cancel takes the keyboard as the window comes back to the person, such as
  // for the countdown itself, so Enter keeps the computer awake. The window's
  // last button still has it then, and in a window nobody has used yet a Mac
  // gives it to the first button. In a window in use Cancel takes it only where
  // nothing has it. The button is state, as the bar draws it anew, without the
  // keyboard, wherever it moves: in a window just opened, at once.
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const from = useRef<HTMLElement>(null);
  const deafUntil = useRef(0);
  useEffect(() => {
    if (!button) return;
    const take = () => {
      const at = document.activeElement;
      if (at?.closest(KEEPS)) return;
      if (at !== button && at !== document.body) from.current = at as HTMLElement;
      deafUntil.current = performance.now() + DEAF_MS;
      button.focus();
    };
    if (
      document.activeElement === document.body ||
      !navigator.userActivation.hasBeenActive ||
      performance.now() - cameAt < JUST_CAME_MS
    )
      take();
    window.addEventListener("focus", take);
    return () => window.removeEventListener("focus", take);
  }, [button]);
  const typedOn = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      if (e.repeat || performance.now() < deafUntil.current) e.preventDefault();
    } else if (e.key.length === 1) deafUntil.current = performance.now() + DEAF_MS;
  };
  return (
    <SleepCountdown
      seconds={seconds}
      said={said}
      cancel={cancel && { ref: setButton, onClick: () => void act(cancel), onKeyDown: typedOn }}
      from={from}
    />
  );
}
