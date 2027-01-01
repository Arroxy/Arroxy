// What the Library's details are built of, a thing's and a list's alike: rows
// of what can be done, lines that lead on, facts, and the end of their menus.
import {
  ChevronRight,
  ExternalLink,
  LibraryBig,
  RotateCw,
  Undo2,
  Users,
  GraduationCap,
  List,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useContext } from "react";
import { ActionIcon } from "@/components/action-icon";
import { PaneForm } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAddFlow } from "@/screens/queue/addFlow";
import { type Action, type LibraryItem, useCounts } from "@/store";
import { useActionText } from "@/view/action";
import { everything, madeBy, type Picked, pick, shownBy } from "@/view/libraryEntries";
import { useGo, useItemPane } from "@/view/nav";
import { useLibrarySite } from "@/view/ownFolders";
import type { ItemActs } from "./useItemActs";

/** The action of an item's with this code, as the core offers it now. */
export const actionOf = (i: Pick<LibraryItem, "actions">, code: string): Action | undefined =>
  (i.actions as ReadonlyArray<Action>).find((a) => a.code === code);

/** A line of what can be done, after what it comes to. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="pt-1.5 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
    </>
  );
}
export const Chip = (props: ComponentProps<typeof Button>) => (
  <Button size="sm" variant="outline" {...props} />
);

/** Lines that lead to what the thing is tied to, under what ties them. */
export function Links({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-1">
      <h3 className="text-xs text-muted-foreground">{label}</h3>
      <ul className="flex flex-col divide-y overflow-hidden rounded-lg border">{children}</ul>
    </section>
  );
}
/** One of them; with no `onClick` it only says what it is. `does`: what a press does, where that isn't to show it. */
export function LinkLine({
  icon,
  title,
  sub,
  does,
  onClick,
  play,
}: {
  icon: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  does?: string;
  onClick?: (() => void) | undefined;
  /** A play button before it. */
  play?: ReactNode;
}) {
  const says = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {sub ? <span className="block truncate text-xs text-muted-foreground">{sub}</span> : null}
      </span>
    </>
  );
  return (
    <li className="@container/line flex">
      {play}
      {onClick === undefined ? (
        <span className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-sm">{says}</span>
      ) : (
        <Button
          variant="ghost"
          size="block"
          className="min-w-0 flex-1 items-center gap-2.5 rounded-none px-3 py-2 focus-visible:ring-inset"
          onClick={onClick}
        >
          {says}
          {does === undefined ? null : (
            // In little room it gives way to the line itself, which still says it to a screen reader.
            <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium @max-sm/line:sr-only">
              {does}
            </span>
          )}
          <ChevronRight
            aria-hidden
            className={cn(
              "text-muted-foreground rtl:-scale-x-100",
              does !== undefined && "@sm/line:hidden",
            )}
          />
        </Button>
      )}
    </li>
  );
}

/** A label with what it says, one line of the details. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="col-span-2 grid grid-cols-subgrid py-1.5 text-sm">
      <dt className="min-w-16 [overflow-wrap:anywhere] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** What makes a course of an item's folder or none of it, takes the item out of the Library, puts it back or trashes it, as far as it offers them, each with what runs it. */
export const lastActs = (item: LibraryItem, acts: ItemActs) =>
  (["make_course", "not_a_course", "put_back", "take_out", "move_to_trash"] as const).flatMap(
    (code) => {
      const action = actionOf(item, code);
      if (action === undefined) return [];
      const run = {
        make_course: () => acts.press(action),
        not_a_course: () => acts.press(action),
        put_back: () => acts.putBack([item]),
        take_out: () => acts.takeOut([item]),
        move_to_trash: () => acts.trash([item]),
      }[code];
      return [{ code, action, run: () => void run() }];
    },
  );

/** Those as a menu's last lines. */
export function LastItems({ item, acts }: { item: LibraryItem; acts: ItemActs }) {
  const x = useText();
  const label = useActionText();
  return lastActs(item, acts).map(({ code, action, run }) => (
    <DropdownMenuItem
      key={code}
      onClick={run}
      {...(code === "move_to_trash" ? { variant: "destructive" as const } : {})}
    >
      {code === "put_back" ? (
        <Undo2 aria-hidden />
      ) : code === "take_out" ? (
        <LibraryBig aria-hidden />
      ) : code === "make_course" ? (
        <GraduationCap aria-hidden />
      ) : code === "not_a_course" ? (
        <List aria-hidden />
      ) : (
        <ActionIcon code={code} />
      )}
      {code === "move_to_trash" ? x.t("common.asksFirst", { label: label(action) }) : label(action)}
    </DropdownMenuItem>
  ));
}

/** Shows the Library's things that are `to` alone, from whichever page the details stand beside. */
export function useOnly(): (to: Partial<Picked>) => void {
  const go = useGo();
  const itemPane = useItemPane();
  const { page: covers } = useContext(PaneForm);
  return (to) => {
    pick({ ...everything, ...to });
    if (covers) itemPane.show(undefined);
    go("library");
  };
}

/** Of an entry from a site: everything else by who made it, its page there and, where `again`, getting it once more. */
export function OfSite({ item, again }: { item: LibraryItem; again: boolean }) {
  const x = useText();
  const go = useGo();
  const flow = useAddFlow();
  const only = useOnly();
  const nameOf = useLibrarySite();
  const by = madeBy(item);
  const from = useCounts(by && shownBy({ ...everything, by }), "isList");
  const theirs = by === undefined ? 0 : (from ?? []).reduce((n, g) => n + g.count, 0);
  const site = nameOf(item.ref.site);
  const page = /^https?:\/\//i.test(item.link) ? item.link : undefined;
  return (
    <>
      {by !== undefined && theirs > 1 ? (
        <LinkLine
          icon={<Users aria-hidden />}
          title={<bdi>{by.name}</bdi>}
          sub={x.t("library.details.theirs", { count: theirs, site })}
          onClick={() => only({ by })}
        />
      ) : null}
      {page !== undefined ? (
        <LinkLine
          icon={<ExternalLink aria-hidden />}
          title={x.t("library.atSite", { site })}
          sub={
            item.gone ? (
              x.t("library.goneFrom", { site })
            ) : by !== undefined && theirs <= 1 ? (
              <bdi>{by.name}</bdi>
            ) : undefined
          }
          onClick={() => window.open(page, "_blank", "noopener,noreferrer")}
        />
      ) : null}
      {page !== undefined && again && !item.gone ? (
        <LinkLine
          icon={<RotateCw aria-hidden />}
          title={x.t("library.details.again")}
          sub={x.t("library.details.againHint")}
          onClick={() => {
            go("queue");
            void flow.take(item.link);
          }}
        />
      ) : null}
    </>
  );
}
