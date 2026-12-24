// Done browsed by site: the sites that hold downloads, most first, each with
// its count and when its latest ended, and above them the places last opened.
// A click opens a site's downloads.
import { ChevronRight } from "lucide-react";
import { OneLine } from "@/components/coded";
import { columnOfRows } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { SiteRow } from "@/view/sites";

/** The first letter of a name in a neutral tile, drawn from an attribute so it is no text: every site's own, never coloured. */
const Tile = ({ name }: { name: string }) => (
  <span
    aria-hidden
    data-letter={Array.from(name)[0]?.toUpperCase()}
    className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-medium text-muted-foreground before:content-[attr(data-letter)]"
  />
);

export function SitesList({
  rows,
  total,
  find,
  recent,
  latestText,
  onOpen,
}: {
  /** The sites to list, as the search leaves them. */
  rows: ReadonlyArray<SiteRow>;
  /** How many sites there are before the search. */
  total: number;
  /** The text searched, trimmed; empty for none. */
  find: string;
  /** The sites last opened that the list holds, newest first; not shown while searching. */
  recent: ReadonlyArray<string>;
  /** When a site's latest download ended, in words. */
  latestText: (iso: string) => string;
  onOpen: (site: string) => void;
}) {
  const x = useText();
  if (rows.length === 0)
    return (
      <p className="py-20 text-center text-sm text-muted-foreground">
        {find === "" ? x.t("done.noSites") : x.t("done.noSite", { text: find })}
      </p>
    );
  return (
    <div className={cn("min-h-0 flex-1 overflow-y-auto pb-6", columnOfRows)}>
      {recent.length > 0 && find === "" ? (
        <section aria-label={x.t("done.recent")} className="px-2 pb-3">
          <h3 className="pb-1.5 text-xs font-medium text-muted-foreground">{x.t("done.recent")}</h3>
          <ul className="flex flex-wrap gap-1.5">
            {recent.map((site) => (
              <li key={site}>
                <Button
                  size="sm"
                  variant="outline"
                  title={x.t("done.openSite", { site: x.name.site(site) })}
                  onClick={() => onOpen(site)}
                >
                  {x.name.site(site)}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">
        {find === ""
          ? x.t("done.sitesHead", { count: rows.length })
          : x.t("done.sitesFound", { shown: rows.length, count: total })}
      </h3>
      <ul aria-label={x.t("done.sites")}>
        {rows.map((r) => (
          <li key={r.site}>
            <Button
              variant="ghost"
              onClick={() => onOpen(r.site)}
              className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-start font-normal"
            >
              <Tile name={x.name.site(r.site)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  <OneLine>{x.name.site(r.site)}</OneLine>
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {r.latest === undefined
                    ? x.t("done.siteCount", { count: r.count })
                    : x.t("done.siteLine", { count: r.count, when: latestText(r.latest) })}
                </span>
              </span>
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
              />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
