// What the offered update brings, in its release page's own words: a card on
// the buttons that take or lead to the update (update-bar.tsx), and the same
// below Arroxy's version in Settings, Updates and tools, which is how the
// keyboard and a finger reach them.  Both are there as soon as the update is,
// at the size they keep, while the words are still on their way.
import { type ComponentProps, type ReactElement, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Offered, useOffered, useUpdate } from "@/view/update";

type Line = Offered["lines"][number];

/** A line's words, its first ones standing out where it has a lead. */
const words = (l: Line) => (
  <>
    {l.lead === undefined ? null : <span className="font-medium text-foreground">{l.lead} </span>}
    {l.text}
  </>
);

/** Its lines, which are English in every language and shown as they are, points that follow each other as one list. `heading`: what a heading of theirs is where they stand. */
function Lines({ offered, heading: Heading }: { offered: Offered; heading: "h3" | "p" }) {
  const blocks: Array<Line | Array<Line>> = [];
  for (const l of offered.lines) {
    const last = blocks.at(-1);
    if (l.kind !== "point") blocks.push(l);
    else if (Array.isArray(last)) last.push(l);
    else blocks.push([l]);
  }
  return (
    <div className="flex flex-col gap-2" lang="en" dir="ltr">
      {blocks.map((b, i) =>
        Array.isArray(b) ? (
          <ul key={i} className="flex list-disc flex-col gap-2 ps-4">
            {b.map((l, n) => (
              <li key={n}>{words(l)}</li>
            ))}
          </ul>
        ) : b.kind === "heading" ? (
          <Heading key={i} className="mt-1 font-semibold text-foreground">
            {b.text}
          </Heading>
        ) : (
          <p key={i}>{words(b)}</p>
        ),
      )}
    </div>
  );
}

/** The lines, or that they are being read, or that they couldn't be, with a way to try again. */
function Brought({
  offered,
  read,
  heading,
}: {
  offered: ReturnType<typeof useOffered>[0];
  read: () => void;
  heading: "h3" | "p";
}) {
  const x = useText();
  if (typeof offered !== "string") return <Lines offered={offered} heading={heading} />;
  return (
    <div className="flex flex-col items-start gap-3">
      <div
        role="status"
        // A wait too short to be seen says nothing.
        className={cn(
          "flex items-center gap-2",
          offered === "loading" && "animate-in fade-in fill-mode-both delay-100",
        )}
      >
        {offered === "loading" ? <Spinner aria-hidden /> : null}
        {x.t(offered === "loading" ? "whatsNew.loading" : "whatsNew.noCore")}
      </div>
      {offered === "failed" ? (
        <Button size="sm" variant="outline" onClick={read}>
          {x.t("whatsNew.retry")}
        </Button>
      ) : null}
    </div>
  );
}

/** The link to the release's page; nothing from a core that doesn't say where it is. */
function Changelog({ page }: { page: string | undefined }) {
  const x = useText();
  if (page === undefined) return null;
  return (
    <a
      className="flex w-fit items-center gap-1.5 rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      href={page}
      target="_blank"
      rel="noopener noreferrer"
    >
      {x.t("update.changelog")}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

/**
 * A button of the update with a card of what the update brings, open as soon as the pointer or the
 * focus reaches it; the button alone while `off`, or while no update is offered. `render` is told
 * whether there is a card.
 */
export function WithOffered({
  off,
  render,
  ...at
}: { off: boolean; render: (card: boolean) => ReactElement } & Pick<
  ComponentProps<typeof HoverCardContent>,
  "side" | "align" | "sideOffset"
>) {
  const x = useText();
  const u = useUpdate();
  const [offered, read] = useOffered();
  const [open, setOpen] = useState(false);
  const card = !off && u !== undefined;
  // Once pressed, the button leads elsewhere: its card stays shut until the pointer or the focus leaves it.
  const pressed = useRef(false);
  const left = () => void (pressed.current = false);
  return (
    <HoverCard
      open={open && card}
      onOpenChange={(next) => {
        if (next && !pressed.current && !off) read();
        setOpen(next && !pressed.current);
      }}
    >
      <HoverCardTrigger
        delay={0}
        render={render(card)}
        onClick={() => {
          pressed.current = true;
          setOpen(false);
        }}
        onPointerLeave={left}
        onBlur={left}
      />
      {u === undefined ? null : (
        <HoverCardContent
          {...at}
          // Beside the narrow sidebar's icons, never over them.  One height, so nothing moves as
          // the words arrive.
          className="h-[min(26rem,var(--available-height))] w-[min(24rem,calc(100vw-4.5rem))]"
        >
          <p className="px-4 pt-4 pb-2 font-semibold">
            {x.t("update.brings", { version: u.version })}
          </p>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 text-muted-foreground">
            <Brought offered={offered} read={read} heading="p" />
          </div>
          {u.page === undefined ? null : (
            <div className="border-t px-4 py-2.5">
              <Changelog page={u.page} />
            </div>
          )}
        </HoverCardContent>
      )}
    </HoverCard>
  );
}

/** The same as a row of Settings, scrolled within its height; nothing while no update is offered. */
export function OfferedRow() {
  const x = useText();
  const u = useUpdate();
  const [offered, read] = useOffered();
  const box = useRef<HTMLDivElement>(null);
  if (u === undefined) return null;
  const title = x.t("update.brings", { version: u.version });
  return (
    <Row
      label={title}
      hint={
        <div className="mt-1 flex flex-col gap-2 text-sm">
          <div
            ref={box}
            role="group"
            aria-label={title}
            // Focusable, so the keyboard can scroll it.
            tabIndex={0}
            className="h-80 overflow-y-auto rounded-lg border p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Brought
              offered={offered}
              // Try again goes as it is pressed: the keyboard's focus stays on the box.
              read={() => {
                box.current?.focus();
                read();
              }}
              heading="h3"
            />
          </div>
          <Changelog page={u.page} />
        </div>
      }
    />
  );
}
