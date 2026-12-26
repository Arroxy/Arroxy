import { type ComponentProps, useContext, useState } from "react";
import { X } from "lucide-react";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useText } from "@/i18n";
import { useStore } from "@/store";
import { ScreenCtx, useGo } from "@/view/nav";

/** Beside a place that asks for a cookies.txt file: a link that opens how to make one. */
export function CookiesFileHelp() {
  const x = useText();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs whitespace-normal underline decoration-primary/50"
          />
        }
      >
        {x.t("signIns.cookiesFile.how")}
      </PopoverTrigger>
      <CookiesFileSteps close={() => setOpen(false)} />
    </Popover>
  );
}

/**
 * How to make a cookies.txt file, as a popover's content; `close` closes it. It
 * names no browser extension, since whoever makes one can sell or change it and
 * it reads every sign-in: yt-dlp's page, which it links to, keeps the list of
 * those it trusts.
 */
export function CookiesFileSteps({
  close,
  ...at
}: { readonly close: () => void } & Pick<
  ComponentProps<typeof PopoverContent>,
  "anchor" | "finalFocus"
>) {
  const x = useText();
  const s = useStore();
  const go = useGo();
  const screen = useContext(ScreenCtx);
  return (
    <PopoverContent
      capped
      className="relative max-h-[min(70svh,var(--available-height))] w-96 gap-3 overflow-y-auto"
      align="start"
      {...at}
    >
      <PopoverHeader>
        <PopoverTitle>{x.t("signIns.cookiesFile.title")}</PopoverTitle>
      </PopoverHeader>
      <p>{x.t("signIns.cookiesFile.what")}</p>
      <ol className="flex list-decimal flex-col gap-2 ps-5">
        <li>
          {x.t("signIns.cookiesFile.add")}{" "}
          <a
            className="rounded-sm text-primary underline decoration-primary/50 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            href={APP_LINKS.cookiesFile}
            target="_blank"
            rel="noopener noreferrer"
          >
            {x.t("signIns.cookiesFile.trusted")}
          </a>
        </li>
        <li>{x.t("signIns.cookiesFile.export")}</li>
        <li>{x.t("signIns.cookiesFile.choose")}</li>
      </ol>
      <p className="text-muted-foreground">{x.t("signIns.cookiesFile.keep")}</p>
      {/* Not beside Explore itself, which would drop the sign-in begun there. */}
      {s.explore && screen !== "explore" ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <span className="min-w-0 flex-1">{x.t("signIns.cookiesFile.simpler")}</span>
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              // Closed first: a download's details may stand beside Explore already.
              close();
              // Whatever site Explore was opened for before is done with.
              void s.explore?.do({ _tag: "endSignIn" });
              go("explore");
            }}
          >
            {x.t("signIns.cookiesFile.explore")}
          </Button>
        </div>
      ) : null}
      {/* Last, so the box opens on its link; it also keeps Tab going round in it. */}
      <PopoverClose
        render={<Button variant="ghost" size="icon-xs" className="absolute end-3 top-3" />}
      >
        <X aria-hidden />
        <span className="sr-only">{x.t("common.close")}</span>
      </PopoverClose>
    </PopoverContent>
  );
}
