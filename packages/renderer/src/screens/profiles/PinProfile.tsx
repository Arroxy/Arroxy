// The pin that keeps a profile on the download bar, one press away, as every
// list of profiles that has room for it shows it.
import { Pin } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { QUICK_PROFILES } from "@arroxy/contract/writes";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/hint";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Profile, useStore } from "@/store";
import { profileName } from "@/view/profile";
import { useQuickProfiles } from "@/view/quickProfiles";

/**
 * `p`'s pin: lit while it is kept there.  Unlit, it shows as the pointer or the
 * keyboard is on its row, a `group/pin`, or always to a finger.  With the bar
 * full it says so in place of pinning one more.  None for this device's own
 * profile, which always stands there, unless it is pinned for the day another
 * is, and then until the focus leaves the pin just taken off; nor from a core
 * that keeps none.
 */
export function PinProfile({
  p,
  className,
  onBlur,
  ...rest
}: { p: Profile } & ComponentProps<typeof Button>) {
  const x = useText();
  const own = useStore().prefs.activeProfile === p.ref.key;
  const quick = useQuickProfiles();
  const on = quick?.keys.some((k) => k === p.ref.key) === true;
  const [pressed, setPressed] = useState(false);
  const place = cn("size-7 shrink-0 pointer-coarse:size-9", className);
  // Its place is kept, so the rows' ends stay in line.
  if (quick === undefined || (own && !on && !pressed))
    return <span aria-hidden className={place} />;
  const profile = profileName(x.t, p);
  const full = !on && quick.full;
  return (
    <Hinted
      hint={
        full
          ? x.t("quick.full", { most: QUICK_PROFILES })
          : x.t(on ? "quick.remove" : "quick.add", { profile })
      }
      side="inline-end"
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          {...rest}
          // One name, whose state says the rest.
          aria-label={x.t("quick.add", { profile })}
          aria-pressed={on}
          disabled={full}
          focusableWhenDisabled
          onClick={() => {
            setPressed(true);
            quick.toggle(p.ref.key);
          }}
          onBlur={(e) => {
            setPressed(false);
            onBlur?.(e);
          }}
          className={cn(
            place,
            on
              ? "text-primary hover:text-primary"
              : "text-muted-foreground opacity-0 group-hover/pin:opacity-100 group-has-focus-visible/pin:opacity-100 pointer-coarse:opacity-100",
          )}
        />
      }
    >
      <Pin aria-hidden className={cn("size-3.5", on && "fill-current")} />
    </Hinted>
  );
}
