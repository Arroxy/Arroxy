// The one editor of choices: a profile's, an add's options, a task's, a
// question's and the user's defaults all show it. A search on top finds any
// choice; under it the editor leads with the everyday choices, then the line of the layers its colours name, then All choices, a
// row that opens to every other one under its section's heading. Which rows
// those are and what each says is `editorOf`'s (view/choiceEditor.ts).
import { ChevronRight, Info, Search, SlidersHorizontal, X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { Hinted } from "@/components/hint";
import { useFind } from "@/components/find";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { useFittingPlaceholder } from "@/hooks/use-fitting-placeholder";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import { type Editor, type EditorInput, type Line, editorOf, rowOf } from "@/view/choiceEditor";
import { type Below, type Beneath, type Here, legendLayers } from "@/view/choices";
import { EditAtCtx, useEditLayer } from "@/view/editLayer";
import { useWaited } from "@/view/plan";
import { profileNameOf } from "@/view/profile";
import { useUnsavedText } from "@/view/refused";
import { useAllOpen, useReveal } from "./allOpen";
import { ChoiceLine, SourceTag, WaitLine } from "./ChoiceLine";
import { kindDot, kindText } from "./layerColors";
import { SectionIcon, isSection } from "./SectionIcon";
import type { NamePiece } from "./words";

type Props = Omit<EditorInput, "below" | "edit" | "profile" | "showKept" | "led" | "query"> & {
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
  /** False where the place has a search of its own, which finds these rows too. */
  search?: boolean;
  /** What the place says between the everyday choices and All choices. */
  between?: ReactNode;
  /** The level of All choices' heading, one below the heading the editor sits under; its sections' are one below it. */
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
  const edit = useEditLayer();
  const unsavedText = useUnsavedText();
  const [showKept, setShowKept] = useState(false);
  // The choice a link led to, which shows its row until the person closes All choices; that keeps nothing.
  const at = useContext(EditAtCtx);
  const [seenAt, setSeenAt] = useState(at);
  const [led, setLed] = useState(at);
  if (at !== seenAt) {
    setSeenAt(at);
    setLed(at);
  }
  useReveal(setLed);
  const [typed, setQuery] = useState("");
  // The screen's own search, where it has one, such as Settings', finds the rows here too.
  const screen = useFind();
  const query = screen || typed;
  // Its row has the focus once, when it first shows: one that shows again, as after a change that
  // moves it, takes none from what the person does now.
  const root = useRef<HTMLDivElement>(null);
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
  // A row its own action takes away, such as Undo on a value that does nothing now, hands the
  // focus it had to All choices, which it was in.
  const held = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (document.activeElement === document.body)
      root.current?.querySelector<HTMLElement>("[data-all]")?.focus();
  });
  const waiting = beneath._tag === "waiting";
  const cue = useWaited(waiting, 100);
  if (waiting)
    // Nothing under 0.1 s, then the placeholders.
    return (
      <section
        aria-label={x.t("choices.loading")}
        aria-busy
        hidden={!cue}
        className="@container/choices flex flex-col gap-3"
      >
        <Card>
          {(input.lead ?? [0, 1, 2, 3]).map((k) => (
            <WaitLine key={k} />
          ))}
        </Card>
      </section>
    );
  const { below } = beneath;
  const editor = editorOf(x, {
    ...input,
    below,
    edit,
    showKept,
    led,
    query,
    profile:
      profileKey === undefined
        ? undefined
        : { key: profileKey, name: profileNameOf(x.t, s.profiles, profileKey) },
  });
  const layers = (
    <Layers
      here={input.here ?? "download"}
      below={below}
      givesWay={input.givesWay === true}
      downloads={input.downloads}
      asking={input.asked !== undefined && Object.keys(input.asked).length > 0}
    />
  );
  const lines = (ls: ReadonlyArray<Line>) =>
    ls.map((l) => <ChoiceLine key={l.key} line={l} name={name} site={site} />);
  if (screen !== "")
    return editor.found?.lines.length ? (
      <div className="@container/choices">
        <Card>{lines(editor.found.lines)}</Card>
      </div>
    ) : null;
  return (
    // A container, so its rows' controls narrow where it is narrow (`choices-narrow`).
    <div
      ref={root}
      className="@container/choices flex flex-col gap-3"
      onFocus={(e) => {
        // A menu or panel of a row is drawn outside it.
        if (e.currentTarget.contains(e.target)) held.current = e.target.closest("[data-choice]");
      }}
    >
      {beneath._tag === "failed" ? (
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
      ) : null}
      {search ? (
        <SearchBox
          query={query}
          onQuery={setQuery}
          enter={() =>
            root.current?.querySelector<HTMLElement>("[data-results] [data-control]")?.focus()
          }
        />
      ) : null}
      {editor.found ? (
        <>
          {layers}
          <Results query={query.trim()} found={editor.found} lines={lines} />
        </>
      ) : (
        <>
          {editor.lead.length ? <Card>{lines(editor.lead)}</Card> : null}
          <AllChoices
            editor={editor}
            level={level}
            led={led !== undefined && !editor.lead.some((l) => l.key === rowOf(led))}
            onLeave={() => setLed(undefined)}
            lines={lines}
            layers={layers}
            between={
              <>
                {editor.kept.length ? (
                  <Kept names={editor.kept} shown={showKept} show={setShowKept} />
                ) : null}
                {between}
              </>
            }
          />
        </>
      )}
    </div>
  );
}

/** Finds a choice by its name, a value or another word for it; Escape clears it, Enter goes to the first found. */
function SearchBox({
  query,
  onQuery,
  enter,
}: {
  query: string;
  onQuery: (to: string) => void;
  enter: () => void;
}) {
  const x = useText();
  const input = useRef<HTMLInputElement>(null);
  const name = x.t("choices.search.name");
  const hint = useFittingPlaceholder(input, x.t("choices.search.hint"), name);
  return (
    <div className="relative">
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

function Results({
  query,
  found,
  lines,
}: {
  query: string;
  found: NonNullable<Editor["found"]>;
  lines: (ls: ReadonlyArray<Line>) => ReactNode;
}) {
  const x = useText();
  const count = found.lines.length;
  return (
    <div data-results className="flex flex-col gap-2">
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

const Card = ({ children }: { children: ReactNode }) => (
  <div data-ground="box" className="divide-y overflow-hidden rounded-lg border bg-background">
    {children}
  </div>
);

/**
 * The layers' line, what the place says, and All choices: closed, what is set
 * inside and which sections it holds; open, the sections under their
 * headings, the layers' line staying at the top while they scroll.
 */
function AllChoices({
  editor,
  level,
  lines,
  layers,
  between,
  led,
  onLeave,
}: {
  editor: Editor;
  level: 3 | 4;
  /** A link leads to a row inside, so it is open whatever the person left it. */
  led: boolean;
  onLeave: () => void;
  lines: (ls: ReadonlyArray<Line>) => ReactNode;
  layers: ReactNode;
  between: ReactNode;
}) {
  const x = useText();
  const id = useId();
  const [left, leave] = useAllOpen();
  const { sections, alsoSet } = editor;
  const open = left || led;
  const Heading = level === 4 ? "h4" : "h3";
  const Section = level === 4 ? "h5" : "h4";
  const named = alsoSet.slice(0, 5);
  if (!sections.length)
    return (
      <>
        {layers}
        {between}
      </>
    );
  return (
    <>
      <div
        data-sticks={open ? "" : undefined}
        className={cn(
          // At the very top of a page that scrolls inside its own padding (`--page-pad`).
          open && "sticky top-[calc(var(--page-pad,0px)*-1)] z-10 -my-1.5 bg-background py-1.5",
        )}
      >
        {layers}
      </div>
      {between}
      {/* The button is its name alone, with the whole card to click: what the card says of the
              list describes it. */}
      <Collapsible
        open={open}
        onOpenChange={(to) => {
          onLeave();
          leave(to);
        }}
        data-ground="box"
        className="relative flex items-center gap-2.5 rounded-lg border bg-background px-3 py-2.5 text-sm hover:bg-accent"
      >
        <SlidersHorizontal className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <Heading>
            <CollapsibleTrigger
              data-all
              // The sections it opens follow the card, each under its own heading: no one panel to name.
              aria-controls={undefined}
              aria-describedby={open ? undefined : `${id}-inside`}
              className="block font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
            >
              {x.t("choices.allChoices")}
            </CollapsibleTrigger>
          </Heading>
          {open ? null : (
            <div id={`${id}-inside`} className="text-xs text-muted-foreground">
              {alsoSet.length ? (
                <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  <span>{x.t("choices.alsoSet")}</span>
                  {named.map((l) => (
                    <SourceTag key={l.key} tone={l.tone}>
                      {l.label}
                    </SourceTag>
                  ))}
                  {alsoSet.length > named.length ? (
                    <span>{x.t("choices.alsoMore", { count: alsoSet.length - named.length })}</span>
                  ) : null}
                </span>
              ) : null}
              <span className="mt-0.5 block">
                {editor.asksMore ? (
                  <span className="text-warning">{x.t("choices.asksMore")} </span>
                ) : null}
                {sectionNames(x, sections)}
              </span>
            </div>
          )}
        </div>
        <ChevronRight
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform rtl:-scale-x-100",
            open && "rotate-90 rtl:-rotate-90",
          )}
          aria-hidden
        />
      </Collapsible>
      {open
        ? sections.map((s) => (
            <section key={s.id} aria-labelledby={`${id}-${s.id}`} className="flex flex-col gap-1.5">
              <Section
                id={`${id}-${s.id}`}
                className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
              >
                {isSection(s.id) ? <SectionIcon id={s.id} /> : null}
                {s.title}
              </Section>
              <Card>{lines(s.lines)}</Card>
            </section>
          ))
        : null}
    </>
  );
}

// The sections All choices holds, the first few by name; those the everyday choices already speak for last.
const sectionNames = (x: ReturnType<typeof useText>, sections: Editor["sections"]) => {
  const spoken = (id: string) => id === "what" || id === "subtitles";
  const names = [
    ...sections.filter((s) => !spoken(s.id)),
    ...sections.filter((s) => spoken(s.id)),
  ].map((s) => s.title);
  const join = (ns: ReadonlyArray<string>) =>
    new Intl.ListFormat(x.lang, { type: "unit", style: "short" }).format(ns);
  return names.length > 4
    ? x.t("choices.sectionsMore", { names: join(names.slice(0, 4)) })
    : join(names);
};

/** The choices a profile holds values of for other kinds of download, and a way to see them. */
function Kept({
  names,
  shown,
  show,
}: {
  names: ReadonlyArray<string>;
  shown: boolean;
  show: (to: boolean) => void;
}) {
  const x = useText();
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>
        {names.length > 3
          ? x.t("choices.keptMany", { count: names.length })
          : x.t("choices.kept", {
              names: new Intl.ListFormat(x.lang).format(names),
              count: names.length,
            })}
      </span>
      <Button
        variant="link"
        size="xs"
        className="px-0"
        aria-expanded={shown}
        onClick={() => show(!shown)}
      >
        {x.t(shown ? "choices.keptHide" : "choices.keptShow")}
      </Button>
    </p>
  );
}

/**
 * The layers' line: the layers the rows' colours name (`legendLayers`),
 * lowest first, and the rule that the highest that sets a choice wins, as a
 * hint.
 */
function Layers({
  here,
  below,
  givesWay,
  downloads,
  asking,
}: {
  here: Here;
  below: Readonly<Record<string, Below>>;
  givesWay: boolean;
  downloads: number | "list" | undefined;
  /** Rows answer the download's question: the line keys them last. */
  asking: boolean;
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
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs">
      {items.map(([k, text], i) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          {i ? (
            <span className="text-muted-foreground" aria-hidden>
              →
            </span>
          ) : null}
          <span className={cn("h-3 w-1 rounded-full", kindDot[k])} aria-hidden />
          <span className={kindText[k]}>{text}</span>
        </span>
      ))}
      {asking ? (
        // The answer stands over every layer, and waits for Download.
        <span className="inline-flex items-center gap-1.5">
          <span className="text-muted-foreground" aria-hidden>
            ·
          </span>
          <span className="h-3 w-1 rounded-full bg-warning" aria-hidden />
          <span className="text-warning" title={x.t("choices.asked.hint")}>
            {x.t("choices.legend.asked")}
          </span>
        </span>
      ) : null}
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
