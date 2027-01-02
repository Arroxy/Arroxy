// A profile's icon as the tile before its name, which opens a grid of the
// icons the core accepts, the current one marked, a click saving it.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Profile } from "@/store";
import { useText } from "@/i18n";
import { iconByCode, iconCodes } from "@/lib/profileIcons";
import { cn } from "@/lib/utils";
import { useEdit } from "@/view/edit";
import { profileIcon } from "./ProfileSwitcher";

export function IconPicker({ p }: { p: Profile }) {
  const edit = useEdit();
  const x = useText();
  const [open, setOpen] = useState(false);
  const Current = profileIcon(p);
  // A profile the core gives no icon shows the controls icon, so that is the one marked.
  const current = p.icon ?? "controls";
  const choose = (code: (typeof iconCodes)[number]) => {
    setOpen(false);
    if (code !== current)
      void edit([{ ref: p.ref, patch: { icon: code }, revision: p.revision } as never]);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            className="size-12 shrink-0 rounded-xl bg-primary/10 p-0 hover:bg-primary/20 aria-expanded:bg-primary/20"
            aria-label={x.t("profiles.icon.change", { name: x.t(`profiles.icon.name.${current}`) })}
          />
        }
      >
        <Current className="size-6 text-primary" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-0 p-2">
        <PopoverTitle className="sr-only">{x.t("profiles.icon.title")}</PopoverTitle>
        <div className="grid grid-cols-5 gap-1">
          {iconCodes.map((code) => {
            const Icon = iconByCode(code);
            const name = x.t(`profiles.icon.name.${code}`);
            return (
              <Tooltip key={code}>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={name}
                      aria-pressed={code === current}
                      className={cn(code === current && "border-primary bg-primary/5")}
                      onClick={() => choose(code)}
                    />
                  }
                >
                  <Icon className={cn(code === current && "text-primary")} aria-hidden />
                </TooltipTrigger>
                <TooltipContent>{name}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
