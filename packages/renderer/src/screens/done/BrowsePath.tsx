// Where Done browses by site, beside its filters: the way in, and once in,
// the path Sites › <site> as one control, whose parts go back to their level
// and whose ✕ leaves.
import { useEffect, useRef } from "react";
import { ChevronRight, X } from "lucide-react";
import { OneLine } from "@/components/coded";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";

export function BrowsePath({
  browsing,
  site,
  onBrowse,
  onSites,
  onLeave,
}: {
  /** Whether Done shows sites or one site's downloads rather than all of them. */
  browsing: boolean;
  /** The site opened, when one is. */
  site: string | undefined;
  onBrowse: () => void;
  /** Back to the list of sites. */
  onSites: () => void;
  onLeave: () => void;
}) {
  const x = useText();
  // A level change takes away the control that had focus, so focus goes to where the path
  // now says the person is, or to the way back in once they have left.
  const box = useRef<HTMLDivElement>(null);
  const was = useRef({ browsing, site });
  useEffect(() => {
    if (was.current.browsing !== browsing || was.current.site !== site)
      box.current?.querySelector<HTMLElement>("[aria-current], [data-browse]")?.focus();
    was.current = { browsing, site };
  }, [browsing, site]);
  if (!browsing)
    return (
      <div ref={box}>
        <Button size="sm" variant="outline" data-browse="" onClick={onBrowse}>
          {x.t("done.browse")}
          <ChevronRight aria-hidden className="rtl:rotate-180" />
        </Button>
      </div>
    );
  const here =
    "rounded-sm px-1.5 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <div ref={box} className="flex min-w-0 items-center gap-1">
      <nav aria-label={x.t("done.pathLabel")} className="flex min-w-0 items-center gap-0.5">
        {site === undefined ? (
          <span aria-current="location" tabIndex={-1} className={here}>
            {x.t("done.sites")}
          </span>
        ) : (
          <>
            <Button size="sm" variant="ghost" className="px-1.5 text-primary" onClick={onSites}>
              {x.t("done.sites")}
            </Button>
            <ChevronRight
              aria-hidden
              className="size-3 shrink-0 text-muted-foreground rtl:rotate-180"
            />
            <span aria-current="location" tabIndex={-1} className={`${here} min-w-0 truncate`}>
              <OneLine>{x.name.site(site)}</OneLine>
            </span>
          </>
        )}
      </nav>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={x.t("done.leave")}
        title={x.t("done.leave")}
        onClick={onLeave}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}
