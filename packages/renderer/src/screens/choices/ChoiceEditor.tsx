// The one editor of choices: a profile's, an add's options, a task's, a
// question's and the user's defaults all show it. A search on top finds any
// choice; under it stand the line of the layers its colours name, the
// everyday choices, then every other one in its section, which folds and stays
// as the person left it (openSections.ts). Which rows those are and what each
// says is `editorOf`'s (view/choiceEditor.ts).
import { ChevronRight, Info, Search, X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { Hinted } from "@/components/hint";
import { useFind } from "@/components/find";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
import { useReveal, useSectionLeft } from "./openSections";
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
  /** What the place says between the everyday choices and the others. */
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
  const edit = useEditLayer();
  const unsavedText = useUnsavedText();
  const [showKept, setShowKept] = useState(false);
  // The choice a link led to, which shows its row until the person closes its section; that keeps nothing.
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
  // focus it had to its section's heading, or to the next one where the section went with it.
  const held = useRef<{ row: Element; section: string | undefined }>(undefined);
  useEffect(() => {
    if (!held.current || held.current.row.isConnected) return;
    const { section } = held.current;
    held.current = undefined;
    if (document.activeElement !== document.body) return;
    const heads = [
      ...(root.current?.querySelectorAll<HTMLElement>("[data-choices-section]") ?? []),
    ];
    (heads.find((h) => h.dataset["choicesSection"] === section) ?? heads[0])?.focus();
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
        if (!e.currentTarget.contains(e.target)) return;
        const row = e.target.closest("[data-choice]");
        const head = row?.closest("section")?.querySelector<HTMLElement>("[data-choices-section]");
        held.current = row ? { row, section: head?.dataset["choicesSection"] } : undefined;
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
      {/* The key to the rows' colours stands over the first of them and stays there while they
          scroll, at the very top of a page that scrolls inside its own padding (`--page-pad`). */}
      <div
        data-sticks
        className="sticky top-[calc(var(--page-pad,0px)*-1)] z-10 -my-1.5 bg-background py-1.5"
      >
        <Layers
          here={input.here ?? "download"}
          below={below}
          givesWay={input.givesWay === true}
          downloads={input.downloads}
          asking={input.asked !== undefined && Object.keys(input.asked).length > 0}
        />
      </div>
      {editor.found ? (
        <Results query={query.trim()} found={editor.found} lines={lines} />
      ) : (
        <>
          {editor.lead.length ? <Card>{lines(editor.lead)}</Card> : null}
          {editor.kept.length ? (
            <Kept names={editor.kept} shown={showKept} show={setShowKept} />
          ) : null}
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
 * A section of the choices past the everyday ones, which folds: closed, its
 * heading says which of its choices the question asks and which are set.
 */
function Section({
  section: s,
  level,
  led,
  onLeave,
  lines,
}: {
  section: Editor["sections"][number];
  level: 3 | 4;
  /** A link leads to a row inside, so it is open whatever the person left it. */
  led: boolean;
  onLeave: () => void;
  lines: (ls: ReadonlyArray<Line>) => ReactNode;
}) {
  const x = useText();
  const id = useId();
  const [left, leave] = useSectionLeft(s.id);
  // A question that opens it does so whatever the person left elsewhere, and what they do here
  // is about this question alone.
  const [here, setHere] = useState(true);
  const open = led || (s.opens ? here : left === true);
  const Heading = level === 4 ? "h4" : "h3";
  const named = s.telling.slice(0, 3);
  const asked = named.filter((l) => l.asked);
  return (
    <section aria-labelledby={`${id}-name`}>
      <Collapsible
        open={open}
        onOpenChange={(to) => {
          if (led) onLeave();
          if (s.opens) setHere(to);
          else leave(to);
        }}
      >
        {/* The button is its name alone, with the whole line to press: what the line says of the
            section describes it. */}
        <div
          data-ground="box"
          className="relative flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-md px-1 py-1 hover:bg-accent"
        >
          <Heading className="text-sm font-medium">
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
              {asked.length ? (
                <>
                  <SourceTag tone="asked">{x.t("choices.tag.asked")}</SourceTag>
                  <span>
                    {new Intl.ListFormat(x.lang, { type: "unit", style: "short" }).format(
                      asked.map((l) => l.label),
                    )}
                  </span>
                </>
              ) : null}
              {named
                .filter((l) => !l.asked)
                .map((l) => (
                  <SourceTag key={l.key} tone={l.tone}>
                    {l.label}
                  </SourceTag>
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
