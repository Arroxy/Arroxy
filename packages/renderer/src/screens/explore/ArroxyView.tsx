// The Arroxy view of Explore: a page of a site as Arroxy's own screens show
// it, in place of the site's page. A left rail holds Following, the channels
// followed and a search; the main area shows Following, or the page the
// address names (a search, a channel or a playlist). Every address and every
// link stays the site's own, so flipping to the Original shows the same page.
import { Newspaper, RefreshCw, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type Followed, type SitePage, useFollowed } from "@/store";
import { useText } from "@/i18n";
import { byNewestUpload } from "@/view/arroxy";
import { useWaited } from "@/view/plan";
import { cn } from "@/lib/utils";
import { Rows, type RowDoes, RowsWaiting } from "./ArroxyRows";
import { FollowButton } from "./FollowButton";
import { Bar, looks, Problem } from "./ProblemBar";
import { type FollowingRead, type PageRead, useFollowingRead, usePageRead } from "./reads";
import { WatchScreen } from "./WatchScreen";

/** What the view asks of Explore. */
export type ArroxyDoes = RowDoes & {
  /** The address shown, which the view's page is read at. */
  readonly address: string;
  readonly following: boolean;
  readonly showFollowing: () => void;
  /** How often the toolbar's Reload asked the view to read its page again. */
  readonly reloads: number;
  /** Reads the page's address as a link looked up, as Download does; none where Download isn't offered. */
  readonly lookUp: (() => void) | undefined;
  /** What the core recognizes the address as, and its canonical form, with no request to the site; none until it says. */
  readonly recognized: { readonly kind: string; readonly canonical: string } | undefined;
};

/** Rows read, or while they are, or why there are none; the end shows Show more when the site has more. */
function Listing({
  read,
  does,
  name,
  empty,
  reload,
}: {
  read: PageRead | FollowingRead;
  does: ArroxyDoes;
  name: string;
  empty: React.ReactNode;
  reload: () => void;
}) {
  const x = useText();
  const waited = useWaited(read.state === "loading", 100);
  if (read.state === "loading")
    return (
      <div aria-busy>
        {waited ? <RowsWaiting /> : null}
        <span className="sr-only" role="status">
          {waited ? x.t("explore.view.loading") : ""}
        </span>
      </div>
    );
  if (read.state === "failed")
    return <Problem problem={{ _tag: "route" }} does={does} reload={reload} />;
  return (
    <>
      {read.rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>
      ) : (
        <Rows rows={read.rows} does={does} name={name} reread={read.reread} />
      )}
      {read.more ? <Problem problem={read.more} does={does} reload={reload} /> : null}
      {read.showMore || read.loadingMore ? (
        <div className="flex justify-center p-4">
          <Button
            variant="outline"
            size="sm"
            disabled={read.showMore === undefined}
            onClick={read.showMore}
          >
            {x.t("explore.view.showMore")}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function Header({ page, does, reload }: { page: SitePage; does: ArroxyDoes; reload: () => void }) {
  const x = useText();
  const h = page.header;
  if (h === undefined) return null;
  if (h._tag === "search")
    return (
      <header className="border-b px-4 py-3">
        <h2 className="text-base font-semibold [overflow-wrap:anywhere]">
          {x.t("explore.view.results", { words: h.words })}
        </h2>
        {h.estimated !== undefined ? (
          <p className="text-xs text-muted-foreground">
            {x.t("explore.view.estimated", { count: h.estimated })}
          </p>
        ) : null}
      </header>
    );
  if (h._tag === "channel")
    return (
      <header className="border-b">
        <div className="flex items-start gap-3 px-4 pt-3 pb-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold [overflow-wrap:anywhere]">
              <bdi>{h.title}</bdi>
            </h2>
            <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
              {h.handle ? <bdi>{h.handle}</bdi> : null}
              {h.handle && h.subscribers !== undefined ? <span aria-hidden>·</span> : null}
              {h.subscribers !== undefined ? (
                <span className="tabular-nums">
                  {x.t("explore.view.subscribers", { count: h.subscribers })}
                </span>
              ) : null}
            </p>
            {h.description ? (
              <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                <bdi>{h.description}</bdi>
              </p>
            ) : null}
          </div>
          <FollowButton page={page} reload={reload} />
        </div>
        {/* Only the page shown, as words: the core gives no address for a channel's other pages yet. */}
        {/* A page the catalog has no word for shows none: the core's own code is no word for a person. */}
        {x.has(`explore.view.tab.${h.tab}`) ? (
          <p className="px-4">
            <span className="inline-block border-b-2 border-foreground pb-1.5 text-sm font-medium">
              {x.t(`explore.view.tab.${h.tab}`)}
            </span>
          </p>
        ) : null}
      </header>
    );
  if (h._tag === "playlist")
    return (
      <header className="border-b px-4 py-3">
        <h2 className="text-base font-semibold [overflow-wrap:anywhere]">
          <bdi>{h.title}</bdi>
        </h2>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {h.owner?.link ? (
            <Button
              data-names
              variant="link"
              size="block"
              className="min-h-6 w-auto max-w-full px-0 py-0 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => does.open(h.owner!.link!)}
            >
              <bdi>{h.owner.name}</bdi>
            </Button>
          ) : h.owner ? (
            <bdi>{h.owner.name}</bdi>
          ) : null}
          {h.count !== undefined ? (
            <span className="tabular-nums">{x.t("explore.view.videos", { count: h.count })}</span>
          ) : null}
          {h.updated ? <bdi>{h.updated}</bdi> : null}
        </p>
        {h.description ? (
          <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            <bdi>{h.description}</bdi>
          </p>
        ) : null}
      </header>
    );
  return null;
}

/** The page the address names: a search, a channel, a playlist or a video's. */
function PageScreen({ read, does }: { read: PageRead; does: ArroxyDoes }) {
  const x = useText();
  const page = read.state === "ready" ? read.page : undefined;
  // A video's page is its Watch screen from the moment the core recognizes it, whatever its read says.
  if (does.recognized?.kind === "watch")
    return (
      <WatchScreen
        key={does.address}
        read={read}
        does={does}
        canonical={does.recognized.canonical}
      />
    );
  const name = x.t(
    page?.header?._tag === "search" ? "explore.view.resultsList" : "explore.view.videosList",
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {page ? <Header page={page} does={does} reload={read.reload} /> : null}
      {page?.problem ? (
        <Problem problem={page.problem} does={does} reload={read.reload} />
      ) : (
        <>
          {page && page.unread > 0 ? (
            <Bar look={looks.info}>{x.t("explore.view.problem.partly")}</Bar>
          ) : null}
          {page && !page.viewable ? null : (
            <Listing
              read={read}
              does={does}
              name={name}
              empty={x.t("explore.view.nothing")}
              reload={read.reload}
            />
          )}
        </>
      )}
    </div>
  );
}

/** Following: the newest videos of the followed channels, and when they were checked. */
function FollowingScreen({ does }: { does: ArroxyDoes }) {
  const x = useText();
  const read = useFollowingRead(does.reloads);
  const followed = useFollowed();
  const ready = read.state === "ready" ? read : undefined;
  if (followed?.length === 0)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <h2 className="sr-only">{x.t("explore.view.following")}</h2>
        <FollowingEmpty />
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h2 className="sr-only">{x.t("explore.view.following")}</h2>
      <div className="flex min-h-12 items-center gap-2 border-b px-4 py-1.5">
        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {ready?.checked ? x.t("explore.view.checked", { time: x.relative(ready.checked) }) : null}
        </p>
        <Button size="sm" variant="outline" disabled={read.refreshing} onClick={read.refresh}>
          <RefreshCw className={read.refreshing ? "animate-spin" : ""} aria-hidden />
          {x.t("explore.view.refresh")}
        </Button>
      </div>
      {ready?.held ? <Problem problem={ready.held} does={does} reload={read.refresh} /> : null}
      <Listing
        read={read}
        does={does}
        name={x.t("explore.view.following")}
        empty={x.t("explore.view.nothing")}
        reload={read.refresh}
      />
    </div>
  );
}

/** Where a search will go, with why it can't yet: the core offers no search path. */
function SearchUnavailable() {
  const x = useText();
  return (
    <div role="search" aria-label={x.t("explore.view.search")} className="space-y-1">
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          disabled
          type="search"
          className="h-8 ps-8 text-sm"
          aria-label={x.t("explore.view.search")}
          aria-describedby="arroxy-search-why"
          placeholder={x.t("explore.view.search")}
        />
      </div>
      <p id="arroxy-search-why" className="px-1 text-xs text-muted-foreground">
        {x.t("explore.view.searchUnavailable")}
      </p>
    </div>
  );
}

function FollowingEmpty() {
  const x = useText();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-12 text-center">
      <Newspaper className="size-8 text-muted-foreground" aria-hidden />
      <p className="text-sm text-muted-foreground">{x.t("explore.view.followingEmpty")}</p>
    </div>
  );
}

function RailEntry({
  current,
  onClick,
  children,
}: {
  current: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "h-auto min-h-8 w-full min-w-0 justify-start gap-2 rounded-lg px-2 py-1 text-start whitespace-normal",
        current &&
          "bg-primary/10 text-primary ring-1 ring-primary/40 ring-inset hover:bg-primary/10 hover:text-primary",
      )}
    >
      {children}
    </Button>
  );
}

/** The rail: a search, Following and the channels followed, the one with the newest upload first. */
function Rail({ does, shown }: { does: ArroxyDoes; shown: SitePage | undefined }) {
  const x = useText();
  const followed = useFollowed() ?? [];
  const channels = byNewestUpload(followed);
  // The channel whose page shows, by the page's own item rather than its address.
  const isShown = (c: Followed) =>
    !does.following && shown?.item?.site === c.ref.site && shown.item.id === c.ref.id;
  return (
    <nav
      aria-label={x.t("explore.view.railLabel")}
      className="flex w-44 shrink-0 flex-col gap-2 overflow-y-auto border-e bg-sidebar p-2 @max-lg/arroxy:w-36"
    >
      <SearchUnavailable />
      <RailEntry current={does.following} onClick={does.showFollowing}>
        <Newspaper className="size-4 shrink-0" aria-hidden />
        <span>{x.t("explore.view.following")}</span>
      </RailEntry>
      {channels.length > 0 ? (
        <>
          <h2 className="flex items-center gap-1.5 px-2 pt-2 text-xs font-medium text-muted-foreground">
            <Users className="size-3.5" aria-hidden />
            {x.t("explore.view.channels")}
          </h2>
          <ul className="space-y-0.5">
            {channels.map((c) => (
              <li key={`${c.ref.site} ${c.ref.id}`}>
                <RailEntry current={isShown(c)} onClick={() => does.open(c.link)}>
                  <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.message}</bdi>
                  {c.gone ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {x.t("explore.view.gone")}
                    </span>
                  ) : null}
                </RailEntry>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </nav>
  );
}

/** The Arroxy view, over the area Explore leaves for a page. */
export function ArroxyView({ does }: { does: ArroxyDoes }) {
  // Read here, not in the page's screen, so the rail knows which channel shows.
  const read = usePageRead(does.following ? undefined : does.address, does.reloads);
  return (
    <div
      data-ground="panel"
      className="@container/arroxy absolute inset-0 flex bg-background text-sm text-foreground"
    >
      <Rail does={does} shown={read.state === "ready" ? read.page : undefined} />
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {does.following ? <FollowingScreen does={does} /> : <PageScreen read={read} does={does} />}
      </div>
    </div>
  );
}
