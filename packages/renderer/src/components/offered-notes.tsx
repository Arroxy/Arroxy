// What the offered update brings, in its release page's own words: a card on
// the buttons that take or lead to the update (update-bar.tsx), and the same
// below Arroxy's version in Settings, Updates and tools, which is how the
// keyboard and a finger reach them.
import { type ComponentProps, type ReactElement, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Row } from "@/components/page";
import { useText } from "@/i18n";
import { type Offered, useOffered } from "@/view/update";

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

function Changelog({ offered }: { offered: Offered }) {
  const x = useText();
  return (
    <a
      className="flex w-fit items-center gap-1.5 rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      href={offered.page}
      target="_blank"
      rel="noopener noreferrer"
    >
      {x.t("update.changelog")}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

/**
 * A button of the update with a card of what the update brings; the button alone while `off`, or
 * where its page wasn't read. `render` is told whether there is a card.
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
  const [offered, read] = useOffered();
  const [open, setOpen] = useState(false);
  const card = !off && offered !== undefined;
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
        render={render(card)}
        onClick={() => {
          pressed.current = true;
          setOpen(false);
        }}
        onPointerLeave={left}
        onBlur={left}
      />
      {offered === undefined ? null : (
        <HoverCardContent
          {...at}
          // Beside the narrow sidebar's icons, never over them.
          className="max-h-[min(26rem,var(--available-height))] w-[min(24rem,calc(100vw-4.5rem))]"
        >
          <p className="px-4 pt-4 pb-2 font-semibold">
            {x.t("update.brings", { version: offered.version })}
          </p>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 text-muted-foreground">
            <Lines offered={offered} heading="p" />
          </div>
          <div className="border-t px-4 py-2.5">
            <Changelog offered={offered} />
          </div>
        </HoverCardContent>
      )}
    </HoverCard>
  );
}

/** The same as a row of Settings, scrolled within a height; nothing where its page wasn't read. */
export function OfferedRow() {
  const x = useText();
  const [offered] = useOffered();
  if (offered === undefined) return null;
  const title = x.t("update.brings", { version: offered.version });
  return (
    <Row
      label={title}
      hint={
        <div className="mt-1 flex flex-col gap-2 text-sm">
          <div
            role="group"
            aria-label={title}
            // Focusable, so the keyboard can scroll it.
            tabIndex={0}
            className="max-h-80 overflow-y-auto rounded-lg border p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Lines offered={offered} heading="h3" />
          </div>
          <Changelog offered={offered} />
        </div>
      }
    />
  );
}
