// A button whose press may take the core a while, as a Pause of thousands of
// downloads does: it shows at once that the press was taken.
import { type ComponentProps, type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * A button that works from its press until what `press` returns has settled,
 * well or not: marked busy, a spinner in its icon's place, keeping focus and
 * taking no other press. A press that returns nothing, as one that asks
 * first, leaves it as it is. Why a call failed is `press`'s to say. Give it a
 * `key` for each action, or the next action in its place would show as working.
 */
export function WorkingButton({
  press,
  icon,
  disabled,
  focusableWhenDisabled,
  children,
  // A hint around it adds its own, which closes the hint.
  onClick,
  ...props
}: ComponentProps<typeof Button> & {
  press: () => Promise<unknown> | undefined;
  icon?: ReactNode;
}) {
  const [working, setWorking] = useState(false);
  return (
    <Button
      {...props}
      disabled={disabled === true || working}
      focusableWhenDisabled={focusableWhenDisabled === true || working}
      aria-busy={working || undefined}
      onClick={(e) => {
        onClick?.(e);
        const call = press();
        if (call === undefined) return;
        setWorking(true);
        const ended = () => setWorking(false);
        call.then(ended, ended);
      }}
    >
      {working ? <Spinner aria-hidden className={cn(children && "size-3")} /> : icon}
      {children}
    </Button>
  );
}
