// The last minute before Sleep when done puts the computer to sleep, on
// every screen: how long is left, and Cancel.
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Moon } from "lucide-react";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { useStore } from "@/store";
import { useAct } from "@/view/action";

const MINUTE = 60;
// This device's clock may differ from the core's, whose time it is: never more than the whole countdown is left.
const left = (at: string) =>
  Math.min(MINUTE, Math.max(0, Math.ceil((Date.parse(at) - Date.now()) / 1000)));

/**
 * The bar as it looks `seconds` before the sleep: `said` is what a screen
 * reader hears, `cancel` its button's own, absent where the core offers none.
 */
export function SleepCountdown({
  seconds,
  said,
  cancel,
}: {
  seconds: number;
  said?: string;
  cancel?: Pick<ComponentProps<typeof Button>, "ref" | "onClick"> | undefined;
}) {
  const x = useText();
  return (
    <TopBar label={x.t("sleep.label")} slot="sleep-bar" next="[data-sidebar=menu-button]">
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
  // Cancel takes the keyboard where nothing in the window has it, as when the
  // notification's click opened it: Enter then keeps the computer awake.
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const take = () => {
      if (document.activeElement === document.body) button.current?.focus();
    };
    take();
    window.addEventListener("focus", take);
    return () => window.removeEventListener("focus", take);
  }, []);
  return (
    <SleepCountdown
      seconds={seconds}
      said={said}
      cancel={cancel && { ref: button, onClick: () => void act(cancel) }}
    />
  );
}
