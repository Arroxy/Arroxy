// One look or decision in the side pane (DESIGN.md "A look or a
// decision opens in the side pane"): a header naming what it is about, one
// body that scrolls, and a footer pinned to the bottom with the main action
// at its end and the rest on that button's arrow. `Split` says whether the
// pane is beside the main area or a page over it; as a page, Back
// stands where close was.
import {
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover } from "@/components/ui/popover";
import { useText } from "@/i18n";
import { type Area, keysOf, useArea, useCommand } from "@/commands/dispatch";
import type { CommandId } from "@/commands/table";
import { Hinted } from "@/components/hint";
import type { Keys } from "@/commands/keys";
import { cn } from "@/lib/utils";
import { type Corners, TopPlace, useButtonsAtEnd, useTopRow } from "@/view/topRow";
import { Covered } from "@/components/cover";
import { useMainFoot } from "@/components/main-foot";

/** Where `Split` shows the pane now: as a page, with `back` naming where Back leads. */
export const PaneForm = createContext<{ page: boolean; back: string }>({ page: false, back: "" });

/** How the pane shows, for what is drawn into it from elsewhere: its form, and which of the window's top corners it reaches. */
export type PaneShown = { page: boolean; back: string; top: Corners };

/**
 * Draws `children` into the pane's `slot` from a screen whose own area the
 * pane may cover: they take the form and the place the pane shows in, and, being the
 * pane's, are never covered by its page, so a popup opened in them keeps
 * its focus when it closes, and stays open as the pane turns into a page.
 */
export function InPane({
  slot,
  form,
  children,
}: {
  slot: HTMLElement;
  form: PaneShown;
  children: ReactNode;
}) {
  return createPortal(
    <Covered.Provider value={undefined}>
      <TopPlace value={form.top}>
        <PaneForm.Provider value={form}>{children}</PaneForm.Provider>
      </TopPlace>
    </Covered.Provider>,
    slot,
  );
}

/** The pane's area, for a command that works anywhere in it, such as Find's `/`; none outside one. */
export const PaneArea = createContext<Area | undefined>(undefined);

/** Binds a pane-scoped command to what it does, from inside the pane it works in (put it among the pane's children). */
export function PaneCommand({
  id,
  run,
  enabled,
}: {
  id: CommandId;
  run: () => void;
  enabled: () => boolean;
}) {
  const area = useContext(PaneArea);
  useCommand(id, run, { ...(area ? { area } : {}), enabled });
  return null;
}

/**
 * Whether Escape is free to step back a level: no menu, open list or dialog
 * takes it first. One that is closing stays in the page while it animates
 * away, marked `data-closed`, and takes no keys; a menu or dialog counts
 * unless so marked, since not every one is Base UI's (the tray's menu). A text field's Escape is the
 * command table's own rule.
 */
export const escapeIsFree = () =>
  !document.querySelector(
    "[role=menu]:not([data-closed]), [role=listbox][data-open], [role=dialog]:not([data-closed])",
  );

/** A pane's footer: its start says only what the pane says nowhere else; its end, the main action. */
export type PaneFoot = { note?: ReactNode; actions?: ReactNode };

/** What a pane's body puts in its header, and where Escape and Back step while it has a level of its own. */
export type PaneHead = {
  readonly extra?: ReactNode;
  readonly onEscape?: () => void;
  readonly backLabel?: string;
};

/**
 * The footer's row, pinned by `Pane` or sticky under a question outside one. On a pane that is
 * a page it is the main area's foot, so toasts rise above it, by its height (`useMainFoot`);
 * beside the main area it is the pane's own, and toasts don't move.
 */
export function PaneFooter({ note, actions, className }: PaneFoot & { className?: string }) {
  const foot = useMainFoot<HTMLElement>(useContext(PaneForm).page);
  return (
    <footer
      ref={foot}
      className={cn(
        "flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-t px-3 py-2",
        className,
      )}
    >
      {/* Where a note and the actions don't both fit, the note takes a line of its own over
          them rather than a column of a few words a line beside them; the actions stay at the end. */}
      {note ? (
        <span className="min-w-0 flex-[1_1_14rem] text-xs text-muted-foreground">{note}</span>
      ) : null}
      {actions ? <div className="ms-auto flex items-center gap-2">{actions}</div> : null}
    </footer>
  );
}

/** One look or decision; Escape and Back close it, or step back out of it (`onEscape`). */
export function Pane({
  title,
  context,
  extra,
  note,
  actions,
  closeLabel,
  onClose,
  onEscape = onClose,
  backLabel,
  backTo,
  focusRef,
  readable,
  children,
}: PaneFoot & {
  title: ReactNode;
  /** One line under the title, such as who made it or its link. */
  context?: ReactNode;
  /** Controls beside close, such as a link to the site. */
  extra?: ReactNode;
  /** Close's accessible name, such as "Close details". */
  closeLabel: string;
  onClose: () => void;
  /** Escape's and Back's step where it isn't close, such as an editor's Cancel. */
  onEscape?: () => void;
  /** Where Back leads when it isn't where the page form says, as `onEscape` steps. */
  backLabel?: string;
  /**
   * The level this pane was opened from, named, which a control at the header's start returns
   * to (Back on a page), where the close button leaves for good, as a playlist's chooser
   * opened from a paste returns to the paste.
   */
  backTo?: { label: string; onClick: () => void };
  /** Where focus goes when it has nothing better in the pane: Back on a page, else the title, made focusable. */
  focusRef?: Ref<HTMLElement>;
  /** A body with nothing to press, such as a list of notes: the keyboard can focus it, to scroll it. */
  readable?: boolean;
  children: ReactNode;
}) {
  const { page, back } = useContext(PaneForm);
  const x = useText();
  const heading = useId();
  useCommand("pane.close", onEscape, { enabled: escapeIsFree });
  const area = useArea<HTMLDivElement>("pane");
  const top = useTopRow();
  // Beside the window's ×, the pane's own would be pressed for it.
  const buttonsAtEnd = useButtonsAtEnd();
  const close = (
    // Escape's key only where Escape closes too, not where it steps back.
    <Hinted
      hint={closeLabel}
      {...(onEscape === onClose ? { keys: keysOf("pane.close") } : {})}
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label={closeLabel}
          data-slot="pane-close"
        />
      }
    >
      <X aria-hidden />
    </Hinted>
  );
  return (
    <div {...area} data-pane="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* The screen bar's height, so the two borders meet in one line. */}
      <header
        className={cn(
          "@container/head flex min-h-12 shrink-0 items-center gap-2 border-b px-(--row-pad) py-1.5 [--row-pad:0.75rem]",
          top,
        )}
      >
        {page || !buttonsAtEnd ? null : close}
        {page ? (
          backTo ? (
            <BackButton
              label={x.t("pane.backTo", { screen: backTo.label })}
              onClick={backTo.onClick}
              buttonRef={focusRef}
              keyless
            />
          ) : (
            <BackButton label={backLabel ?? back} onClick={onEscape} buttonRef={focusRef} />
          )
        ) : backTo ? (
          <Button
            size="sm"
            variant="outline"
            className="max-w-[45%] shrink-0"
            onClick={backTo.onClick}
          >
            <ChevronLeft className="rtl:-scale-x-100" aria-hidden />
            <span className="truncate">{backTo.label}</span>
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h2
            id={heading}
            ref={page ? undefined : (focusRef as Ref<HTMLHeadingElement> | undefined)}
            tabIndex={focusRef && !page ? -1 : undefined}
            className="truncate rounded-sm text-sm leading-tight font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <bdi>{title}</bdi>
          </h2>
          {context ? (
            <p className="truncate text-xs leading-tight text-muted-foreground">{context}</p>
          ) : null}
        </div>
        {extra}
        {page || buttonsAtEnd ? null : close}
      </header>
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto",
          readable &&
            "outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
        )}
        {...(readable ? { role: "region", tabIndex: 0, "aria-labelledby": heading } : {})}
      >
        <PaneArea.Provider value={area}>{children}</PaneArea.Provider>
      </div>
      {note || actions ? <PaneFooter note={note} actions={actions} /> : null}
    </div>
  );
}

/** Back on a page, which Escape presses too; `label` says where it leads. */
export function BackButton({
  label,
  onClick,
  buttonRef,
  keyless,
}: {
  label: string;
  onClick: () => void;
  buttonRef?: Ref<HTMLElement> | undefined;
  /** Escape does something else than this Back, so its key isn't shown. */
  keyless?: boolean;
}) {
  const x = useText();
  return (
    <Hinted
      hint={label}
      {...(keyless ? {} : { keys: keysOf("pane.close") })}
      render={
        <Button
          ref={buttonRef as Ref<HTMLButtonElement> | undefined}
          size="sm"
          variant="outline"
          onClick={onClick}
          aria-label={label}
        />
      }
    >
      <ChevronLeft className="rtl:-scale-x-100" aria-hidden />
      {x.t("pane.back")}
    </Hinted>
  );
}

/** One of a split button's other actions, on its arrow. */
export type More = {
  key: string;
  label: ReactNode;
  hint?: ReactNode;
  /** Drawn before the label. */
  icon?: ReactNode;
  /** Ends or deletes what the pane shows: listed last, after a gap. */
  ends?: boolean;
  /** Shown but not offered now, such as while the main action is on its way. */
  disabled?: boolean;
} & (
  | { onClick: () => void; box?: undefined }
  | {
      onClick?: undefined;
      /** Opens a box beside the arrow: its popover's content, with a `PopoverClose` in it, given where it stands and what closes it. */
      box: (at: {
        readonly anchor: RefObject<HTMLButtonElement | null>;
        readonly finalFocus: RefObject<HTMLButtonElement | null>;
        readonly close: () => void;
      }) => ReactNode;
    }
);

/**
 * A pane's main action, filled, with its other actions on the arrow beside
 * it; `quiet` draws it outlined, for a main action that only ends things.
 */
export function SplitButton({
  label,
  onClick,
  disabled,
  busy = false,
  quiet,
  more,
  moreLabel,
  hint,
  why,
  describedBy,
}: {
  label: ReactNode;
  onClick: () => void;
  /** What the main button does, and its shortcut, shown in its tooltip. */
  hint?: { readonly text: string; readonly keys: Keys };
  disabled?: boolean;
  /** Why the main button is disabled: its hint then, for which it keeps the pointer and focus. */
  why?: string | undefined;
  /** The id of the line that says why the main button is disabled. */
  describedBy?: string | undefined;
  /** The main action is on its way: off, keeping focus, and marked busy. */
  busy?: boolean;
  quiet?: boolean;
  more: ReadonlyArray<More>;
  /** The arrow's accessible name. */
  moreLabel: string;
}) {
  const variant = quiet ? "outline" : "default";
  const arrow = useRef<HTMLButtonElement>(null);
  // The box asked for in the menu, by its item's key, and the one open. It opens once the
  // menu has closed, which gives focus back to the arrow and would take it from the box.
  const asked = useRef<string>(undefined);
  const [box, setBox] = useState<string>();
  // Its item gone, the box is closed for good: the item back later opens nothing by itself.
  if (box !== undefined && !more.some((m) => m.key === box)) setBox(undefined);
  const kept = more.filter((m) => !m.ends);
  const ends = more.filter((m) => m.ends);
  const item = (m: More) => (
    <DropdownMenuItem
      key={m.key}
      disabled={m.disabled ?? false}
      onClick={
        m.onClick ??
        (() => {
          asked.current = m.key;
        })
      }
    >
      {m.icon}
      <span className="flex flex-col">
        {m.label}
        {m.hint ? <span className="text-xs text-muted-foreground">{m.hint}</span> : null}
      </span>
    </DropdownMenuItem>
  );
  // A label with a path in it wraps inside the group rather than push the arrow off the pane.
  const wraps =
    "h-auto min-h-7 min-w-0 shrink py-0.5 text-start whitespace-normal [overflow-wrap:anywhere]";
  const main = (
    <Button
      size="sm"
      // Held, it stays hoverable, so its hint says why; it is drawn dim all the same.
      className={cn(wraps, why !== undefined && "opacity-50")}
      variant={variant}
      disabled={(disabled ?? false) || busy}
      focusableWhenDisabled={busy || why !== undefined}
      aria-busy={busy || undefined}
      aria-describedby={describedBy}
      aria-keyshortcuts={hint?.keys}
      onClick={onClick}
    />
  );
  return (
    <ButtonGroup className="max-w-full shrink-0">
      {hint ? (
        <Hinted
          hint={why ?? hint.text}
          {...(why === undefined ? { keys: hint.keys } : {})}
          render={main}
        >
          {label}
        </Hinted>
      ) : (
        <Button
          size="sm"
          className={wraps}
          variant={variant}
          disabled={(disabled ?? false) || busy}
          focusableWhenDisabled={busy}
          aria-busy={busy || undefined}
          aria-describedby={describedBy}
          onClick={onClick}
        >
          {label}
        </Button>
      )}
      {more.length ? (
        <DropdownMenu
          onOpenChangeComplete={(open) => {
            if (!open && asked.current !== undefined) setBox(asked.current);
            asked.current = undefined;
          }}
        >
          <DropdownMenuTrigger
            render={
              <Button
                ref={arrow}
                size="icon-sm"
                variant={variant}
                aria-label={moreLabel}
                className={cn("h-auto", !quiet && "border-s! border-primary-foreground/20")}
              />
            }
          >
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            {kept.map(item)}
            {kept.length && ends.length ? <DropdownMenuSeparator /> : null}
            {ends.map(item)}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {more.map((m) =>
        m.box ? (
          <Popover
            key={m.key}
            // With no trigger of its own, Tab past its end would lead nowhere: it goes round,
            // which Base UI does only for a box with a `PopoverClose`.
            modal="trap-focus"
            open={box === m.key}
            onOpenChange={(open) => {
              if (!open) setBox(undefined);
            }}
          >
            {m.box({ anchor: arrow, finalFocus: arrow, close: () => setBox(undefined) })}
          </Popover>
        ) : null,
      )}
    </ButtonGroup>
  );
}
