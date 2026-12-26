// The one editor of choices: a profile's, an add's options, a task's, a
// question's and the user's defaults all show it. What a question asks for its
// own sake stands first; then a search, which finds any choice, the line of
// the layers its colours name, the pinned choices (view/pins.ts), and every
// other one in its section, which folds and stays as the person left it
// (openSections.ts). Which rows those are and what each
// says is `editorOf`'s (view/choiceEditor.ts).
import { ChevronRight, Info, RotateCcw, Search, X } from "lucide-react";
import {
  type FocusEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Hinted } from "@/components/hint";
import { Steady, scrollerOf } from "@/components/steady";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { useFittingPlaceholder } from "@/hooks/use-fitting-placeholder";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useOffParts, useStore } from "@/store";
import { type Editor, type EditorInput, type Line, editorOf, rowOf } from "@/view/choiceEditor";
import { type Below, type Beneath, type Here, choiceGroups, legendLayers } from "@/view/choices";
import { EditAtCtx, useEditLayer } from "@/view/editLayer";
import { usePins } from "@/view/pins";
import { useWaited } from "@/view/plan";
import { profileNameOf } from "@/view/profile";
import { useUnsavedText } from "@/view/refused";
import { useReveal, useSectionLeft } from "./openSections";
import { ChoiceLine, SourceTag, WaitLine } from "./ChoiceLine";
import { kindDot, kindText } from "./layerColors";
import { SectionIcon, isSection } from "./SectionIcon";
import type { NamePiece } from "./words";

type Props = Omit<EditorInput, "below" | "edit" | "profile" | "led" | "pins" | "query" | "off"> & {
  /**
   * What the layers beneath give each choice, from `plan` (`beneathFrom`).
   * While `plan` is on its way the editor shows the wait, not rows
   * that would guess at what applies; refused, it says why and offers to
   * ask again, its rows usable as Automatic.
   */
  beneath: Beneath;
  /** The profile beneath, whose rows open it. */
  profileKey?: string | undefined;
  /** The file name these choices make, as `plan` renders it, shown under its pattern. */
  name?: ReadonlyArray<NamePiece> | undefined;
  /** The languages the link's tracks have, which a list of languages puts after the window's own. */
  site?: ReadonlyArray<string> | undefined;
  /** False where the place shows a few choices, which need no search. */
  search?: boolean;
  /** What the place says between the pinned choices and the others. */
  between?: ReactNode;
  /** The level of the sections' headings, one below the heading the editor sits under. */
  level?: 3 | 4;
};

export function ChoiceEditor({
  beneath,
  profileKey,
  name,
  site,
  between,
  search = true,
  level = 3,
  ...input
}: Props) {
  const x = useText();
  const s = useStore();
  const off = useOffParts();
  const edit = useEditLayer();
  const pins = usePins();
  // The choice a link led to, which shows its row until the person closes its section; that keeps nothing.
  const at = useContext(EditAtCtx);
  const [seenAt, setSeenAt] = useState(at);
  const [led, setLed] = useState(at);
  if (at !== seenAt) {
    setSeenAt(at);
    setLed(at);
  }
  useReveal(setLed);
  const [query, setQuery] = useState("");
  const id = useId();
  const Heading = `h${level}` as const;
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Its row has the focus once, when it first shows: one that shows again, as after a change that
  // moves it, takes none from what the person does now.
  const arrived = useRef<string>(undefined);
  useEffect(() => {
    if (at === arrived.current) return;
    const row =
      at === undefined
        ? undefined
        : root.current?.querySelector<HTMLElement>(`[data-choice="${rowOf(at)}"]`);
    if (at !== undefined && !row) return;
    arrived.current = at;
    row?.scrollIntoView({ block: "center" });
    row?.querySelector<HTMLElement>("[data-control]")?.focus();
  });
  // A row pinned or unpinned moves, and the focus goes with it: to its pin where it now stands, or
  // to its section's heading where that is closed. A press brings it into view only from the
  // keyboard, so a pointer that pins one row after another keeps its place.
  const turned = useRef<{
    choice: string;
    from: Element;
    was: string | null;
    section?: string;
    keyboard: boolean;
  }>(undefined);
  useEffect(() => {
    const t = turned.current;
    if (t === undefined) return;
    if (t.from.isConnected) {
      // Turned where it stands, as in what a search found: it has the focus still.
      if (t.from.getAttribute("aria-pressed") !== t.was) turned.current = undefined;
      return;
    }
    turned.current = undefined;
    if (document.activeElement !== document.body) return;
    const at =
      root.current?.querySelector<HTMLElement>(`[data-choice="${t.choice}"] [data-pin]`) ??
      root.current?.querySelector<HTMLElement>(`[data-choices-section="${t.section}"]`);
    at?.focus({ preventScroll: !t.keyboard });
  });
  // After the effect above, which has moved the focus of a row a pin took away.
  const keepsFocus = useRowFocus(root);
  if (beneath._tag === "waiting") return <Waiting rows={input.lead?.length ?? 4} />;
  const { below } = beneath;
  const editor = editorOf(x, {
    ...input,
    off,
    below,
    edit,
    led,
    query,
    pins,
    profile:
      profileKey === undefined
        ? undefined
        : { key: profileKey, name: profileNameOf(x.t, s.profiles, profileKey) },
  });
  const lines = (ls: ReadonlyArray<Line>) =>
    ls.map((l) => (
      <ChoiceLine
        key={l.key}
        line={l}
        name={name}
        site={site}
        onPin={(from, keyboard) => {
          const section = choiceGroups.find((g) => g.rows.some((r) => r.key === l.key))?.id;
          turned.current = {
            choice: l.key,
            from,
            was: from.getAttribute("aria-pressed"),
            keyboard,
            ...(section === undefined ? {} : { section }),
          };
        }}
      />
    ));
  return (
    // A container, so its rows' controls narrow where it is narrow (`choices-narrow`).
    <Steady at={root} className="@container/choices flex flex-col gap-3" onFocus={keepsFocus}>
      {beneath._tag === "failed" ? <Refused beneath={beneath} /> : null}
      {editor.asks.length ? (
        <section aria-labelledby={`${id}-asks`} className="mb-1 flex flex-col gap-1.5">
          <Heading id={`${id}-asks`} className="text-sm font-medium text-warning">
            {x.t("choices.asks", { by: editor.asker })}
          </Heading>
          <Card>{lines(editor.asks)}</Card>
        </section>
      ) : null}
      {search ? (
        <SearchBox
          at={box}
          query={query}
          onQuery={setQuery}
          enter={() =>
            root.current?.querySelector<HTMLElement>("[data-results] [data-control]")?.focus()
          }
        />
      ) : null}
      <Layers
        here={input.here ?? "download"}
        below={below}
        givesWay={input.givesWay === true}
        downloads={input.downloads}
      />
      {editor.found ? (
        <Results box={box} query={query.trim()} found={editor.found} lines={lines} />
      ) : (
        <>
          {input.lead ? (
            <Card>{lines(editor.lead)}</Card>
          ) : (
            <Pinned level={level} back={pins?.pins === undefined ? undefined : pins.back}>
              {editor.lead.length ? <Card>{lines(editor.lead)}</Card> : null}
            </Pinned>
          )}
          {editor.kept.length ? <Kept kept={editor.kept} lines={lines} /> : null}
          {between}
          {editor.sections.length ? (
            <div className="flex flex-col gap-1">
              {editor.sections.map((s) => (
                <Section
                  key={s.id}
                  section={s}
                  level={level}
                  led={led !== undefined && s.lines.some((l) => l.key === rowOf(led))}
                  onLeave={() => setLed(undefined)}
                  lines={lines}
                />
              ))}
            </div>
          ) : null}
        </>
      )}
    </Steady>
  );
}

/** Finds a choice by its name, a value or another word for it; Escape clears it, Enter goes to the first found. */
function SearchBox({
  at,
  query,
  onQuery,
  enter,
}: {
  at: RefObject<HTMLDivElement | null>;
  query: string;
  onQuery: (to: string) => void;
  enter: () => void;
}) {
  const x = useText();
  const input = useRef<HTMLInputElement>(null);
  const name = x.t("choices.search.name");
  const hint = useFittingPlaceholder(input, x.t("choices.search.hint"), name);
  return (
    <div ref={at} className="relative">
      <Search
        className="pointer-events-none absolute inset-y-0 inset-s-2.5 my-auto size-4 text-muted-foreground"
        aria-hidden
      />
      <Input
        ref={input}
        type="search"
        className="h-8 ps-8 pe-8 text-sm [&::-webkit-search-cancel-button]:hidden"
        aria-label={name}
        placeholder={hint}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          // Keys that write a word in Japanese, Chinese or Korean, and shortcuts such as Download's.
          if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
          if (e.key === "Escape" && query !== "") {
            // Escape steps back once: this clears the search, the next closes the pane.
            e.stopPropagation();
            e.preventDefault();
            onQuery("");
          } else if ((e.key === "Enter" || e.key === "ArrowDown") && query !== "") {
            e.preventDefault();
            enter();
          }
        }}
      />
      {query === "" ? null : (
        <Button
          size="icon-xs"
          variant="ghost"
          className="absolute inset-y-0 inset-e-1 my-auto"
          aria-label={x.t("choices.search.clear")}
          onClick={() => {
            onQuery("");
            // The button goes with the text.
            input.current?.focus();
          }}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

// Found rows that would open past the end of what is in view bring their
// search to the top instead, so they stand right beneath what is typed.
function Results({
  box,
  query,
  found,
  lines,
}: {
  box: RefObject<HTMLDivElement | null>;
  query: string;
  found: NonNullable<Editor["found"]>;
  lines: (ls: ReadonlyArray<Line>) => ReactNode;
}) {
  const x = useText();
  const count = found.lines.length;
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const end = scrollerOf(at.current!)?.getBoundingClientRect().bottom ?? window.innerHeight;
    if (at.current!.getBoundingClientRect().bottom > end)
      box.current?.scrollIntoView({ block: "start" });
  }, [query, count, box]);
  return (
    <div ref={at} data-results className="flex flex-col gap-2">
      <p
        role="status"
        className={cn("text-xs text-muted-foreground", count > 0 && !found.guessed && "sr-only")}
      >
        {count === 0
          ? x.t("choices.search.none", { query })
          : found.guessed
            ? x.t("choices.search.closest", { query })
            : x.t("choices.search.found", { count })}
      </p>
      {count ? <Card>{lines(found.lines)}</Card> : null}
    </div>
  );
}

/** In place of an editor's rows while its plan is on its way: nothing under 0.1 s, then placeholders. */
export function Waiting({ rows }: { rows: number }) {
  const x = useText();
  const cue = useWaited(true, 100);
  return (
    <section
      aria-label={x.t("choices.loading")}
      aria-busy
      hidden={!cue}
      className="@container/choices flex flex-col gap-3"
    >
      <Card>
        {Array.from({ length: rows }, (_, k) => (
          <WaitLine key={k} />
        ))}
      </Card>
    </section>
  );
}

/** Over an editor's rows: the core refused its plan, why, and a way to ask again. */
export function Refused({ beneath }: { beneath: Extract<Beneath, { _tag: "failed" }> }) {
  const x = useText();
  const unsavedText = useUnsavedText();
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <p className="min-w-0 flex-1 basis-56">
        {x.t("choices.unknown")}
        {beneath.problems ? (
          <span className="block text-xs text-muted-foreground">
            {unsavedText({ lines: beneath.problems })}
          </span>
        ) : null}
      </p>
      <Button size="sm" variant="outline" onClick={beneath.retry}>
        {x.t("choices.askAgain")}
      </Button>
    </div>
  );
}

/**
 * Keeps the focus where a row's own action takes the row away, such as Undo
 * on a value that does nothing now: it goes to the heading of the row's
 * section under `root` (`data-choices-section`), or to the first one where the
 * section went with it; the page scrolls there only for someone who works by
 * the keys. For `onFocus` of the element around the rows.
 */
export function useRowFocus(root: RefObject<HTMLElement | null>) {
  const held = useRef<{ row: Element; section: string | undefined; keys: boolean }>(undefined);
  useEffect(() => {
    if (!held.current || held.current.row.isConnected) return;
    const { section, keys } = held.current;
    held.current = undefined;
    if (document.activeElement !== document.body) return;
    const heads = [
      ...(root.current?.querySelectorAll<HTMLElement>("[data-choices-section]") ?? []),
    ];
    (heads.find((h) => h.dataset["choicesSection"] === section) ?? heads[0])?.focus({
      preventScroll: !keys,
    });
  });
  return (e: FocusEvent<HTMLElement>) => {
    // A menu or panel of a row is drawn outside it.
    if (!e.currentTarget.contains(e.target)) return;
    const row = e.target.closest("[data-choice]");
    const head = row?.closest("section")?.querySelector<HTMLElement>("[data-choices-section]");
    held.current = row
      ? {
          row,
          section: head?.dataset["choicesSection"],
          keys: e.target.matches(":focus-visible"),
        }
      : undefined;
  };
}

export const Card = ({ children }: { children: ReactNode }) => (
  <div data-ground="box" className="divide-y overflow-hidden rounded-lg border bg-background">
    {children}
  </div>
);

// Whether a heading stands on a page of its own, as Settings' do, and not in a pane, where they are smaller.
const onPage = (level: 2 | 3 | 4) => level === 2;

/**
 * The pinned choices under their heading, with the way back to the ones Arroxy
 * starts with once the person changed any. `section`: names the heading for
 * `useRowFocus`, where the pinned ones stand alone.
 */
export function Pinned({
  level,
  back,
  section,
  children,
}: {
  level: 2 | 3 | 4;
  back: (() => void) | undefined;
  section?: string;
  children: ReactNode;
}) {
  const x = useText();
  const id = useId();
  const Heading = `h${level}` as const;
  if (!children && !back) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1.5">
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-2 px-1">
        <Heading
          id={id}
          tabIndex={-1}
          data-choices-section={section}
          className={cn(
            "outline-none",
            onPage(level) ? "text-base font-semibold" : "text-xs font-medium text-muted-foreground",
          )}
        >
          {x.t("choices.pinned")}
        </Heading>
        {back ? (
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              // The button goes with the change; the pins' heading stays.
              document.getElementById(id)?.focus();
              back();
            }}
          >
            <RotateCcw aria-hidden />
            {x.t("choices.pinsBack")}
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/**
 * A section of the choices past the pinned ones, which folds: closed, its
 * heading names those that are set, by whose value each is. `starts`: open
 * where the person never touched it, and so remembered apart from the
 * sections that start closed: closing one there says nothing of here.
 * `finding`: what a search shows it whole for, so it is open whatever the
 * person left it, until they close it for that search.
 */
export function Section({
  section: s,
  level,
  starts = false,
  finding,
  led,
  onLeave,
  lines,
}: {
  section: Editor["sections"][number];
  level: 2 | 3 | 4;
  starts?: boolean;
  finding?: string | undefined;
  /** A link leads to a row inside, so it is open whatever the person left it. */
  led: boolean;
  onLeave: () => void;
  lines: (ls: ReadonlyArray<Line>) => ReactNode;
}) {
  const x = useText();
  const id = useId();
  const [left, leave] = useSectionLeft(starts ? `${s.id}.open` : s.id);
  const [closedFor, setClosedFor] = useState<string>();
  const open = finding === undefined ? led || (left ?? starts) : closedFor !== finding;
  const Heading = `h${level}` as const;
  const named = s.telling.slice(0, 3);
  const by = [...new Set(named.map((l) => l.tag))].map((tag) => ({
    tag,
    of: named.filter((l) => l.tag === tag),
  }));
  return (
    <section aria-labelledby={`${id}-name`}>
      <Collapsible
        open={open}
        onOpenChange={(to) => {
          if (finding !== undefined) return setClosedFor(to ? undefined : finding);
          if (led) onLeave();
          leave(to);
        }}
      >
        {/* The button is its name alone, with the whole line to press: what the line says of the
            section describes it. */}
        <div
          data-ground="box"
          className="relative flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-md px-1 py-1 hover:bg-muted/50"
        >
          <Heading className={onPage(level) ? "text-base font-semibold" : "text-sm font-medium"}>
            <CollapsibleTrigger
              data-choices-section={s.id}
              aria-describedby={open || !named.length ? undefined : `${id}-inside`}
              className="group flex items-center gap-1.5 text-start outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-3 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
            >
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 rtl:-scale-x-100 rtl:group-data-panel-open:-rotate-90"
                aria-hidden
              />
              {isSection(s.id) ? <SectionIcon id={s.id} className="text-muted-foreground" /> : null}
              <span id={`${id}-name`}>{s.name}</span>
            </CollapsibleTrigger>
          </Heading>
          {open || !named.length ? null : (
            <span
              id={`${id}-inside`}
              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground"
            >
              {by.map(({ tag, of }) => (
                <span key={tag} className="inline-flex flex-wrap items-center gap-x-1.5">
                  {tag === undefined ? null : <SourceTag tone={of[0]!.tone}>{tag}</SourceTag>}
                  <span>
                    {x.lists({ type: "unit", style: "short" }).format(of.map((l) => l.label))}
                  </span>
                </span>
              ))}
              {s.telling.length > named.length ? (
                <span>{x.t("choices.alsoMore", { count: s.telling.length - named.length })}</span>
              ) : null}
            </span>
          )}
        </div>
        <CollapsibleContent className="mt-0.5 mb-2">
          <Card>{lines(s.lines)}</Card>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

/** The choices a profile holds values of for other kinds of download, and a way to see them, right under it. */
function Kept({
  kept,
  lines,
}: {
  kept: Editor["kept"];
  lines: (ls: ReadonlyArray<Line>) => ReactNode;
}) {
  const x = useText();
  const [shown, show] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span>
          {kept.length > 3
            ? x.t("choices.keptMany", { count: kept.length })
            : x.t("choices.kept", {
                names: x.lists().format(kept.map((l) => l.label)),
                count: kept.length,
              })}
        </span>
        <Button
          variant="link"
          size="xs"
          className="px-0 underline decoration-primary/50"
          aria-expanded={shown}
          onClick={() => show(!shown)}
        >
          {x.t(shown ? "choices.keptHide" : "choices.keptShow")}
        </Button>
      </p>
      {shown ? <Card>{lines(kept)}</Card> : null}
    </div>
  );
}

/**
 * The layers' line: the layers the rows' colours name (`legendLayers`),
 * lowest first, and the rule that the highest that sets a choice wins, as a
 * hint. It stands over the first of the rows and stays there while they
 * scroll, at the very top of a page that scrolls inside its own padding
 * (`--page-pad`).
 */
export function Layers({
  here,
  below,
  givesWay = false,
  downloads,
}: {
  here: Here;
  below: Readonly<Record<string, Below>>;
  givesWay?: boolean;
  downloads?: number | "list" | undefined;
}) {
  const x = useText();
  const items = legendLayers(here, below, givesWay).map(
    ({ kind, words }) =>
      [
        kind,
        words === "downloadHere" && downloads !== undefined && downloads !== 1
          ? x.t("choices.legend.downloadsHere", {
              of: downloads === "list" ? "list" : "downloads",
              count: downloads === "list" ? 0 : downloads,
            })
          : x.t(`choices.legend.${words}`),
      ] as const,
  );
  const rule = x.t("choices.legend.rule");
  return (
    <div
      data-sticks
      className="sticky top-[calc(var(--page-pad,0px)*-1)] z-10 -my-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 bg-background px-1 py-1.5 text-xs"
    >
      {items.map(([k, text], i) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          {i ? (
            <span className="inline-block text-muted-foreground rtl:-scale-x-100" aria-hidden>
              →
            </span>
          ) : null}
          <span className={cn("h-3 w-1 rounded-full", kindDot[k])} aria-hidden />
          <span className={kindText[k]}>{text}</span>
        </span>
      ))}
      <Hinted
        hint={rule}
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
            aria-label={rule}
          />
        }
      >
        <Info aria-hidden />
      </Hinted>
    </div>
  );
}
