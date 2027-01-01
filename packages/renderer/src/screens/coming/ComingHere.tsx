// A feature still to come, in the place it will have: its control as it will
// look, dimmed and out of reach, with the rocket of Coming soon on it.  Pressed,
// it says what it will do and takes an "I want this", as the feature's page
// does (ComingPage.tsx).  So nothing on a screen is a dead control.
import type { ReactNode } from "react";
import { Rocket } from "lucide-react";
import { type Area, comesLater } from "@arroxy/contract/areas";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useOff } from "@/store";
import { type ComingId, comingOf } from "@/view/coming";
import { WantThis } from "./WantThis";

/** A small button's look, for a locked one. */
export const pill =
  "flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-sm font-medium [&_svg]:size-4";

/** Whether a later release turns `area` on, so what it adds stands locked in its place (contract, areas.ts, `comesLater`). */
export const useComesLater = (area: Area): boolean =>
  useOff()?.has(area) === true && comesLater.includes(area);

/** `ComingHere` for what `area` adds: nothing once the core has it on, where the control itself stands. */
export function Later({ area, ...here }: { area: Area } & Parameters<typeof ComingHere>[0]) {
  return useComesLater(area) ? <ComingHere {...here} /> : null;
}

/** The controls that do a part of an entry, or what no entry has, so they say it in words of their own (`coming.own`). */
type Own = "edit" | "voiceNote" | "watchFolder";

/**
 * `children`: the control as it will look, which gets no press, focus or name of
 * its own here.  `inside`: the rocket stands within its corner, for one whose
 * edge would cut it off.  `id`: the Coming list's entry (view/coming.ts) it is,
 * which has its stage and its vote, and its words where it has no `own`.  One no
 * entry stands for takes no vote.
 */
export function ComingHere({
  id,
  own,
  inside = false,
  className,
  children,
}: {
  inside?: boolean;
  className?: string;
  children: ReactNode;
} & (
  | { readonly id: ComingId; readonly own?: Own }
  | { readonly id?: undefined; readonly own: Own }
)) {
  const x = useText();
  const words = `coming.${own === undefined ? id : `own.${own}`}`;
  const name = x.t(`${words}.name`);
  return (
    <span data-coming-here={own ?? id} className={cn("relative inline-flex", className)}>
      <span inert className="min-w-0 flex-1 opacity-60 [display:inherit]">
        {children}
      </span>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="block"
              aria-label={x.t("coming.here", { feature: name })}
              // Over the control, which shows through it.
              className="absolute inset-0 z-10 rounded-lg hover:bg-foreground/5 aria-expanded:bg-foreground/5 dark:hover:bg-foreground/5"
            />
          }
        >
          <span
            aria-hidden
            className={cn(
              "absolute flex size-4 items-center justify-center rounded-full border bg-popover text-muted-foreground",
              inside ? "end-2 top-2" : "-end-1 -top-1",
            )}
          >
            <Rocket className="size-2.5" />
          </span>
        </PopoverTrigger>
        <PopoverContent className="w-72">
          <PopoverHeader>
            <p className="text-xs text-muted-foreground">
              {x.t(`coming.line.${id === undefined ? "later" : comingOf(id)!.stage}`)}
            </p>
            <PopoverTitle>{x.t(`${words}.heading`)}</PopoverTitle>
            <PopoverDescription>{x.t(`${words}.body`)}</PopoverDescription>
          </PopoverHeader>
          {id === undefined ? null : <WantThis id={id} name={x.t(`coming.${id}.name`)} />}
        </PopoverContent>
      </Popover>
    </span>
  );
}
