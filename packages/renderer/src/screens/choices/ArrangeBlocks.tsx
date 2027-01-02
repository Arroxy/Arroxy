// The blocks of a download's formats and choices, each as one line that stands
// where the block will, to be put in another order: in the Choose first panel
// in place of what it asks, and on a page of Settings.  A block, and a pinned
// choice inside its own, is dragged, moved by the arrow keys, or by the menu
// its handle opens.
import {
  type DragEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { placedAt } from "@arroxy/client/order";
import { GripVertical, Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type BlockId,
  type FormatBlock,
  blockName,
  isFormat,
  sectionOf,
  useChooseOrder,
  within,
} from "@/view/chooseOrder";
import type { Key } from "@/view/choices";
import { type Block, columnsOf, halves, runsOf, useRoom } from "@/view/columns";
import { usePins } from "@/view/pins";
import { SectionIcon } from "./SectionIcon";

/** What of a list moves where. `moved` takes what moved without a drag, `say` where each move put a thing. */
function useMover<Id extends string>(
  order: ReadonlyArray<Id>,
  keep: (next: ReadonlyArray<Id>) => void,
  nameOf: (id: Id) => string,
  moved: RefObject<string | undefined>,
  say: (words: string) => void,
) {
  const x = useText();
  const put = (id: Id, next: ReadonlyArray<Id>) => {
    if (next.every((k, i) => k === order[i])) return;
    keep(next);
    say(
      x.t("arrange.moved", {
        name: nameOf(id),
        at: x.number(next.indexOf(id) + 1),
        count: x.number(next.length),
      }),
    );
  };
  return {
    order,
    nameOf,
    put,
    /** One place earlier (-1) or later (1), or first of all. */
    move: (id: Id, to: 1 | -1 | "first") => {
      const on = to === "first" ? order[0] : order[order.indexOf(id) + to];
      if (on === undefined) return;
      moved.current = id;
      put(id, placedAt(order, id, on));
    },
  };
}
type Mover<Id extends string> = ReturnType<typeof useMover<Id>>;

/** Where a dragged thing would land: beside this one, before or after it. */
type Lands = "before" | "after" | undefined;

/**
 * Drags a thing to another place.  Nothing moves while it is held: a line
 * shows where it lands, so lines of any height never swap back and forth under
 * the pointer.  Let go outside the list, or with Escape, nothing has changed.
 * `across`: they stand in a row, so the line is upright.
 */
function useDrag<Id extends string>(m: Mover<Id>, across = false) {
  const [held, hold] = useState<Id>();
  const [at, setAt] = useState<{ readonly id: Id; readonly after: boolean }>();
  const over = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const drop = (e: DragEvent) => {
    if (held === undefined) return;
    over(e);
    if (at !== undefined && at.id !== held) {
      const rest = m.order.filter((k) => k !== held);
      rest.splice(rest.indexOf(at.id) + (at.after ? 1 : 0), 0, held);
      m.put(held, rest);
    }
    hold(undefined);
    setAt(undefined);
  };
  return {
    held,
    lands: (id: Id): Lands =>
      at?.id === id && held !== id ? (at.after ? "after" : "before") : undefined,
    // The gaps between the lines take it too, where the line last showed.
    list: { onDragOver: (e: DragEvent) => held !== undefined && over(e), onDrop: drop },
    of: (id: Id): HTMLAttributes<HTMLElement> => ({
      draggable: true,
      onDragStart: (e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", m.nameOf(id));
        hold(id);
      },
      onDragOver: (e) => {
        if (held === undefined) return;
        over(e);
        const box = e.currentTarget.getBoundingClientRect();
        const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
        const after = across
          ? e.clientX > box.left + box.width / 2 !== rtl
          : e.clientY > box.top + box.height / 2;
        if (at?.id !== id || at.after !== after) setAt({ id, after });
      },
      onDrop: drop,
      onDragEnd: () => {
        hold(undefined);
        setAt(undefined);
      },
    }),
  };
}

const Landing = ({ at, across = false }: { at: Lands; across?: boolean }) =>
  at === undefined ? null : (
    <span
      aria-hidden
      data-lands={at}
      className={cn(
        "pointer-events-none absolute z-10 rounded-full bg-primary",
        across
          ? ["inset-y-0.5 w-0.5", at === "before" ? "-inset-s-1" : "-inset-e-1"]
          : ["inset-x-0 h-0.5", at === "before" ? "-top-1" : "-bottom-1"],
      )}
    />
  );

/** What moves a thing without a drag: the arrow keys, or the menu a press opens. */
function Handle<Id extends string>({
  id,
  m,
  words,
  across = false,
}: {
  id: Id;
  m: Mover<Id>;
  words: "block" | "pin";
  across?: boolean;
}) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const first = m.order[0] === id;
  const last = m.order.at(-1) === id;
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const by =
      e.key === "ArrowUp"
        ? -1
        : e.key === "ArrowDown"
          ? 1
          : across && e.key === "ArrowLeft"
            ? rtl
              ? 1
              : -1
            : across && e.key === "ArrowRight"
              ? rtl
                ? -1
                : 1
              : undefined;
    if (by === undefined) return;
    e.preventDefault();
    m.move(id, by);
  };
  return (
    <>
      <Button
        ref={button}
        size="icon-xs"
        variant="ghost"
        data-handle={id}
        aria-label={x.t("arrange.move", { name: m.nameOf(id) })}
        aria-description={x.t("arrange.moveKeys")}
        aria-haspopup="menu"
        aria-expanded={open}
        className="cursor-grab text-muted-foreground"
        // A click, which a drag never ends in; a menu's own trigger would open as the drag begins.
        onClick={() => setOpen(true)}
        onKeyDown={keys}
      >
        <GripVertical aria-hidden />
      </Button>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuContent anchor={button} className="w-max min-w-40" finalFocus={button}>
          <DropdownMenuItem disabled={first} onClick={() => m.move(id, "first")}>
            {x.t(`arrange.${words}.first`)}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={first} onClick={() => m.move(id, -1)}>
            {x.t(`arrange.${words}.earlier`)}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={last} onClick={() => m.move(id, 1)}>
            {x.t(`arrange.${words}.later`)}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const noOrder = () => {};

/**
 * `order`: the blocks there are to arrange, as they stand now; the person's
 * others keep their places among them.  `formats`: how much room each of those
 * that are formats takes.  `pins`: the pinned choices, by name.  `whole`: as
 * `useChooseOrder` takes it.
 */
export function ArrangeBlocks({
  order: shown,
  formats,
  pins,
  whole,
}: {
  order: ReadonlyArray<BlockId>;
  formats: ReadonlyArray<Block<FormatBlock>>;
  pins: ReadonlyArray<{ readonly key: Key; readonly label: string }>;
  whole?: boolean | undefined;
}) {
  const x = useText();
  const { order, keep } = useChooseOrder(whole);
  const arrangePins = usePins()?.arrange;
  const list = useRef<HTMLDivElement>(null);
  const room = useRoom(list);
  const moved = useRef<string>(undefined);
  // Where the last move put a block or a pinned choice, for a screen reader.
  const [said, say] = useState("");
  // What moves to another column is drawn anew, its menu and the focus gone with the old one: its
  // handle there takes the focus.
  useEffect(() => {
    if (moved.current === undefined) return;
    const handle = list.current?.querySelector<HTMLElement>(`[data-handle="${moved.current}"]`);
    moved.current = undefined;
    if (document.activeElement === document.body) handle?.focus({ preventScroll: true });
    handle?.scrollIntoView({ block: "nearest" });
  });
  const blocks = useMover(
    shown,
    (next) => keep(within(order, next)),
    (id) => blockName(x, id),
    moved,
    say,
  );
  const pinned = useMover(
    pins.map((p) => p.key),
    arrangePins ?? noOrder,
    (k) => pins.find((p) => p.key === k)?.label ?? k,
    moved,
    say,
  );
  const drag = useDrag(blocks);
  const dragPin = useDrag(pinned, true);

  const line = (id: BlockId): ReactNode => (
    <div
      key={id}
      data-block={id}
      {...drag.of(id)}
      className={cn(
        "relative rounded-lg border bg-background",
        drag.held === id && "bg-muted opacity-60",
      )}
    >
      <Landing at={drag.lands(id)} />
      <div className="flex min-h-10 cursor-grab items-center gap-2 px-2 py-1 text-sm">
        <Handle id={id} m={blocks} words="block" />
        {id === "pinned" ? (
          <Pin aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <SectionIcon
            id={id === "together" ? "both" : isFormat(id) ? id : sectionOf(id)}
            className="text-muted-foreground"
          />
        )}
        <span className="min-w-0 font-medium">{blockName(x, id)}</span>
      </div>
      {id === "pinned" && arrangePins !== undefined && pins.length > 1 ? (
        <ul {...dragPin.list} className="flex flex-wrap gap-x-3 gap-y-0.5 ps-10 pe-2 pb-2">
          {pins.map((p) => (
            <li
              key={p.key}
              data-pinned={p.key}
              {...dragPin.of(p.key)}
              className={cn(
                "relative flex min-h-7 cursor-grab items-center gap-1 rounded-md pe-1.5 text-sm text-muted-foreground",
                dragPin.held === p.key && "bg-muted opacity-60",
              )}
            >
              <Landing at={dragPin.lands(p.key)} across />
              <Handle id={p.key} m={pinned} words="pin" across />
              {p.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );

  return (
    <div
      ref={list}
      data-arrange
      {...drag.list}
      className="@container/arrange flex flex-col gap-1.5"
    >
      {runsOf(shown, isFormat).map(({ is: areFormats, ids }, i) =>
        areFormats ? (
          columnsOf(
            ids.flatMap((id) => formats.find((b) => b.id === id) ?? []),
            room,
          ).map((row, j) => (
            <div key={`${i}.${j}`} className="flex items-start gap-1.5">
              {row.map((c, k) => (
                <div
                  key={k}
                  className={cn(
                    "flex min-w-0 flex-col gap-1.5",
                    k === row.length - 1 ? "flex-1" : "shrink-0",
                  )}
                  style={
                    k === row.length - 1
                      ? undefined
                      : { width: `calc(${c.width}rem * var(--words))` }
                  }
                >
                  {c.ids.map(line)}
                </div>
              ))}
            </div>
          ))
        ) : (
          <div key={i} className="contents">
            {runsOf(ids, (id) => id === "pinned").map(({ is: isPinned, ids: of }, j) =>
              isPinned ? (
                of.map(line)
              ) : (
                <div key={j} className="grid items-start gap-1.5 @min-[54rem]/arrange:grid-cols-2">
                  {halves(of).map((half, k) => (
                    <div key={k} className="flex min-w-0 flex-col gap-1.5">
                      {half.map(line)}
                    </div>
                  ))}
                </div>
              ),
            )}
          </div>
        ),
      )}
      <span role="status" className="sr-only">
        {said}
      </span>
    </div>
  );
}
